package br.com.wiptelecomunicacoes.chamados

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection

/**
 * Mantém uma conexão aberta com o servidor e mostra cada aviso que chega.
 * Serviço em primeiro plano (por isso o aviso fixo): é o que deixa o Android
 * manter o app vivo com a tela apagada, sem depender do Firebase.
 */
class AvisosService : Service() {
    enum class Estado { PARADO, CONECTANDO, CONECTADO, SEM_CONEXAO }

    private lateinit var sessao: Sessao
    private val trava = Object()
    @Volatile private var ativo = false
    @Volatile private var conexao: HttpURLConnection? = null
    private var redeVoltou = false
    /** Falta conferir quais chamados ainda são do técnico. Só na thread da conexão. */
    private var conferir = false
    private var linha: Thread? = null
    private var acordado: PowerManager.WakeLock? = null

    private val rede = object : ConnectivityManager.NetworkCallback() {
        private var atual: Network? = null

        override fun onAvailable(network: Network) {
            val trocou = atual != null && atual != network
            atual = network
            // Trocou de Wi-Fi para 4G (ou o contrário): a conexão antiga morreu sem avisar.
            if (trocou) derrubarConexao()
            synchronized(trava) {
                redeVoltou = true
                trava.notifyAll()
            }
        }

        override fun onLost(network: Network) = derrubarConexao()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        sessao = Sessao(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Obrigatório logo após startForegroundService, mesmo que vá parar em seguida.
        mostrarFixo()
        if (sessao.token == null) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        agendarVigia(this)
        if (linha == null) {
            ativo = true
            acordado = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "WipChamados:conexao")
                .apply { acquire() }
            getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(rede)
            linha = Thread(::manterConectado, "avisos").apply { start() }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        ativo = false
        if (linha != null) {
            getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(rede)
            derrubarConexao()
            synchronized(trava) { trava.notifyAll() }
            linha = null
        }
        acordado?.release()
        acordado = null
        mudarEstado(Estado.PARADO)
        vigentes = null
        super.onDestroy()
    }

    /** disconnect() fecha o socket: fora da thread principal, onde o Android proíbe rede. */
    private fun derrubarConexao() {
        val c = conexao ?: return
        Thread { runCatching { c.disconnect() } }.start()
    }

    private fun manterConectado() {
        var esperaMs = ESPERA_MIN_MS
        while (ativo) {
            val token = sessao.token ?: break
            synchronized(trava) { redeVoltou = false }
            mudarEstado(Estado.CONECTANDO)
            try {
                receber(token) { esperaMs = ESPERA_MIN_MS }
            } catch (e: ErroApi) {
                if (e.status == 401) {
                    // Só vale para o token desta tentativa: o técnico pode ter entrado de novo.
                    if (ativo && sessao.token == token) sessaoEncerrada()
                    return
                }
                Log.w(TAG, "servidor recusou: ${e.status}")
            } catch (e: Exception) {
                Log.i(TAG, "conexão caiu: $e")
            }
            if (!ativo) return
            mudarEstado(Estado.SEM_CONEXAO)
            synchronized(trava) {
                // Volta antes da hora se a internet voltar.
                if (!redeVoltou) trava.wait(esperaMs) else trava.wait(ESPERA_MIN_MS)
            }
            esperaMs = (esperaMs * 2).coerceAtMost(ESPERA_MAX_MS)
        }
    }

    /** Lê o canal (Server-Sent Events) até a conexão cair. */
    private fun receber(token: String, aoConectar: () -> Unit) {
        val c = Api.abrir("/eventos?depois=${sessao.ultimo}", token, LEITURA_MS)
        conexao = c
        try {
            c.setRequestProperty("Accept", "text/event-stream")
            Api.conferir(c)
            mudarEstado(Estado.CONECTADO)
            aoConectar()
            // Enquanto estava sem conexão algum chamado pode ter ido para outro técnico.
            conferir = true
            c.inputStream.bufferedReader().use { leitor ->
                while (ativo) {
                    // O servidor manda uma linha a cada 25 s; sem nada em LEITURA_MS, caiu.
                    val texto = leitor.readLine() ?: return
                    if (texto == ": mudou") conferir = true
                    if (texto.startsWith("data:")) receberAviso(Aviso(JSONObject(texto.substring(5))))
                    // Se falhar, tenta de novo na próxima linha (no máximo 25 s depois).
                    if (conferir && texto.startsWith(":")) conferirChamados(token)
                }
            }
        } finally {
            conexao = null
            c.disconnect()
        }
    }

    /** Tira da barra e da tela o chamado que não está mais com o técnico. */
    private fun conferirChamados(token: String) {
        val ids = try {
            Api.avisos(token).map { it.id }.toSet()
        } catch (e: Exception) {
            Log.i(TAG, "não deu para conferir os chamados: $e")
            return
        }
        conferir = false
        if (!ativo || sessao.token != token) return
        val nm = getSystemService(NotificationManager::class.java)
        nm.activeNotifications
            .filter { it.tag == "aviso" && it.id.toLong() !in ids }
            .forEach { nm.cancel(it.tag, it.id) }
        if (ids == vigentes) return
        vigentes = ids
        revisao++
        avisarTela()
    }

    private fun receberAviso(a: Aviso) {
        if (!ativo || a.id <= sessao.ultimo) return
        val resta = a.restaMs
        val n = Notification.Builder(this, App.CANAL_CHAMADOS)
            .setSmallIcon(R.drawable.ic_aviso)
            .setColor(getColor(R.color.destaque))
            .setContentTitle(a.titulo)
            .setContentText(a.texto.substringBefore('\n'))
            .setStyle(Notification.BigTextStyle().bigText(a.texto))
            .setCategory(Notification.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(if (a.temChamado) abrirChamado(a.id) else abrirApp())
            .apply {
                // Teste: o Android mostra a contagem e tira da barra sozinho.
                if (resta != null) {
                    setTimeoutAfter(resta.coerceAtLeast(1))
                    setWhen(System.currentTimeMillis() + resta)
                    setShowWhen(true)
                    setUsesChronometer(true)
                    setChronometerCountDown(true)
                }
            }
            .build()
        getSystemService(NotificationManager::class.java).notify("aviso", a.id.toInt(), n)
        sessao.ultimo = a.id
        vigentes = vigentes?.plus(a.id)
        revisao++
        avisarTela()
    }

    /** Senha trocada, login desativado ou excluído no painel. */
    private fun sessaoEncerrada() {
        sessao.fechar()
        val n = Notification.Builder(this, App.CANAL_CHAMADOS)
            .setSmallIcon(R.drawable.ic_aviso)
            .setColor(getColor(R.color.destaque))
            .setContentTitle("Você saiu do app")
            .setContentText("Entre de novo para continuar recebendo chamados.")
            .setAutoCancel(true)
            .setContentIntent(abrirApp())
            .build()
        getSystemService(NotificationManager::class.java).notify("sessao", 1, n)
        avisarTela()
        stopSelf()
    }

    private fun abrirApp(): PendingIntent = PendingIntent.getActivity(
        this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
    )

    /** Abre o chamado com a tela principal atrás, para o Voltar cair nela. */
    private fun abrirChamado(aviso: Long): PendingIntent = PendingIntent.getActivities(
        this,
        aviso.toInt(),
        arrayOf(
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            ChamadoActivity.abrir(this, aviso),
        ),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun mostrarFixo() {
        val n = Notification.Builder(this, App.CANAL_SERVICO)
            .setSmallIcon(R.drawable.ic_aviso)
            .setColor(getColor(R.color.destaque))
            .setContentTitle(getString(R.string.aviso_fixo))
            .setOngoing(true)
            .setContentIntent(abrirApp())
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(ID_FIXO, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(ID_FIXO, n)
        }
    }

    private fun mudarEstado(novo: Estado) {
        if (estado == novo) return
        estado = novo
        avisarTela()
    }

    companion object {
        private const val TAG = "WipChamados"
        private const val ID_FIXO = 1
        private const val LEITURA_MS = 70_000
        private const val ESPERA_MIN_MS = 2_000L
        private const val ESPERA_MAX_MS = 60_000L
        private const val VIGIA_MS = 15 * 60_000L

        @Volatile var estado = Estado.PARADO
            private set

        /** Avisos de chamados que ainda são do técnico; nulo até a primeira conferência. */
        @Volatile var vigentes: Set<Long>? = null
            private set

        /** Muda quando a lista de avisos muda. Só a thread da conexão altera. */
        @Volatile var revisao = 0
            private set

        /** A tela aberta, se houver: chamada na thread principal quando algo muda. */
        @Volatile var aoMudar: (() -> Unit)? = null
        private val principal = Handler(Looper.getMainLooper())
        private fun avisarTela() { principal.post { aoMudar?.invoke() } }

        fun ligar(contexto: Context) {
            if (Sessao(contexto).token == null) return
            try {
                contexto.startForegroundService(Intent(contexto, AvisosService::class.java))
            } catch (e: Exception) {
                // Android 12+ pode proibir em segundo plano sem a liberação da bateria.
                Log.w(TAG, "não deu para ligar o serviço: $e")
                agendarVigia(contexto)
            }
        }

        /** Alarme que religa o serviço se o fabricante do celular o matar. */
        fun agendarVigia(contexto: Context) {
            contexto.getSystemService(AlarmManager::class.java).setAndAllowWhileIdle(
                AlarmManager.ELAPSED_REALTIME_WAKEUP,
                SystemClock.elapsedRealtime() + VIGIA_MS,
                PendingIntent.getBroadcast(
                    contexto, 0, Intent(contexto, ReligarReceiver::class.java), PendingIntent.FLAG_IMMUTABLE,
                ),
            )
        }
    }
}
