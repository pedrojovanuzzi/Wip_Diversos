package br.com.wiptelecomunicacoes.chamados

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.NotificationManager
import android.content.Intent
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.concurrent.thread

/** Tela única: entrada (sem login) ou situação da conexão e últimos avisos. */
class MainActivity : Tela() {
    private lateinit var sessao: Sessao
    private var situacao: TextView? = null
    private val relogio = Handler(Looper.getMainLooper())
    /** Avisos de teste na tela, com o cartão e o texto da contagem. */
    private val contagens = mutableListOf<Triple<Aviso, View, TextView>>()
    private var botaoSair: View? = null
    private var toques = 0
    private var ultimoToque = 0L
    private var alertas: LinearLayout? = null
    private var lista: LinearLayout? = null
    /** Revisão da lista que está na tela; -1 = buscar. */
    private var naTela = -1

    override fun onCreate(estado: Bundle?) {
        super.onCreate(estado)
        sessao = Sessao(this)
        montar()
    }

    override fun onResume() {
        super.onResume()
        AvisosService.aoMudar = ::atualizar
        AvisosService.ligar(this)
        naTela = -1
        atualizar()
    }

    override fun onPause() {
        AvisosService.aoMudar = null
        relogio.removeCallbacksAndMessages(null)
        esconderSair()
        super.onPause()
    }

    /**
     * O botão Sair fica escondido, para ninguém deslogar sem querer: aparece com
     * 5 toques seguidos no Voltar. Por isso o Voltar não fecha esta tela.
     */
    @Deprecated("O substituto só existe no Android 13 ou mais novo")
    override fun onBackPressed() {
        val sair = botaoSair
        if (sair == null) {
            @Suppress("DEPRECATION")
            super.onBackPressed()
            return
        }
        val agora = SystemClock.elapsedRealtime()
        toques = if (agora - ultimoToque > INTERVALO_MS) 1 else toques + 1
        ultimoToque = agora
        if (toques < TOQUES_SAIR) return
        sair.visibility = View.VISIBLE
        // Espera ganhar tamanho e rola até ele, se a lista estiver no meio.
        sair.post { sair.requestRectangleOnScreen(Rect(0, 0, sair.width, sair.height)) }
    }

    private fun esconderSair() {
        toques = 0
        botaoSair?.visibility = View.GONE
    }

    override fun onRequestPermissionsResult(codigo: Int, permissoes: Array<String>, respostas: IntArray) = atualizar()

    private fun montar() {
        coluna.removeAllViews()
        situacao = null
        botaoSair = null
        alertas = null
        lista = null
        naTela = -1
        if (sessao.token == null) montarEntrada() else montarPrincipal()
    }

    // ---------- entrada ----------

    private fun montarEntrada() {
        coluna.addView(texto(getString(R.string.app_name), 26f, negrito = true))
        coluna.addView(texto("Entre com o login e a senha que a empresa passou.", 15f, R.color.texto_fraco), margem(4, 24))

        coluna.addView(texto("Login", 14f, negrito = true))
        val login = campo(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD, View.AUTOFILL_HINT_USERNAME)
        coluna.addView(login, margem(4, 16))
        coluna.addView(texto("Senha", 14f, negrito = true))
        val senha = campo(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD, View.AUTOFILL_HINT_PASSWORD)
        senha.imeOptions = EditorInfo.IME_ACTION_DONE
        coluna.addView(senha, margem(4, 8))

        val erro = texto("", 14f, R.color.erro).apply { visibility = View.GONE }
        coluna.addView(erro, margem(4, 4))

        val entrar = botao("Entrar", cheio = true)
        coluna.addView(entrar, margem(12, 0))
        entrar.setOnClickListener {
            // performClick (Enter do teclado) ignora o botão desabilitado.
            if (!entrar.isEnabled) return@setOnClickListener
            val l = login.text.toString().trim()
            val s = senha.text.toString()
            if (l.isEmpty() || s.isEmpty()) {
                erro.text = "Preencha o login e a senha."
                erro.visibility = View.VISIBLE
                return@setOnClickListener
            }
            entrar.isEnabled = false
            entrar.text = "Entrando..."
            erro.visibility = View.GONE
            thread {
                val falha = try {
                    val fabricante = Build.MANUFACTURER.replaceFirstChar { it.uppercase() }
                    val r = Api.entrar(l, s, "$fabricante ${Build.MODEL}")
                    sessao.abrir(r.getString("token"), r.getString("login"), r.getLong("ultimo"))
                    null
                } catch (e: ErroApi) {
                    e.message
                } catch (e: Exception) {
                    "Sem conexão com o servidor. Confira a internet e tente de novo."
                }
                runOnUiThread {
                    if (isDestroyed) return@runOnUiThread
                    if (falha == null) {
                        montar()
                        AvisosService.ligar(this)
                        pedirNotificacao()
                        atualizar()
                    } else {
                        erro.text = falha
                        erro.visibility = View.VISIBLE
                        entrar.isEnabled = true
                        entrar.text = "Entrar"
                    }
                }
            }
        }
        senha.setOnEditorActionListener { _, acao, _ ->
            (acao == EditorInfo.IME_ACTION_DONE).also { if (it) entrar.performClick() }
        }
    }

    // ---------- principal ----------

    private fun montarPrincipal() {
        coluna.addView(texto(getString(R.string.app_name), 26f, negrito = true))
        coluna.addView(texto("Login: ${sessao.login}", 15f, R.color.texto_fraco), margem(4, 0))
        val sair = botao("Sair", cheio = false)
        sair.setOnClickListener {
            AlertDialog.Builder(this)
                .setTitle("Sair do app?")
                .setMessage("Este celular deixa de receber os chamados novos.")
                .setPositiveButton("Sair") { _, _ -> sair() }
                .setNegativeButton("Cancelar", null)
                .show()
        }
        // Logo abaixo do login, para aparecer sem rolar até o fim da lista.
        coluna.addView(sair, margem(12, 0))
        botaoSair = sair
        esconderSair()
        situacao = texto("", 15f, negrito = true).also { coluna.addView(it, margem(12, 0)) }
        alertas = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }.also { coluna.addView(it) }
        coluna.addView(texto("Últimos avisos", 18f, negrito = true), margem(24, 4))
        lista = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }.also { coluna.addView(it) }
    }

    private fun atualizar() {
        // O servidor pode ter encerrado a sessão com a tela aberta.
        if ((sessao.token == null) != (situacao == null)) montar()
        val s = situacao ?: return
        val (rotulo, cor) = when (AvisosService.estado) {
            AvisosService.Estado.CONECTADO -> "Conectado: você recebe os chamados novos" to R.color.ok
            AvisosService.Estado.CONECTANDO -> "Conectando..." to R.color.texto_fraco
            else -> "Sem conexão com o servidor. Tentando de novo..." to R.color.erro
        }
        s.text = rotulo
        s.setTextColor(getColor(cor))
        mostrarAlertas()
        if (naTela != AvisosService.revisao) buscarAvisos()
    }

    private fun mostrarAlertas() {
        val a = alertas ?: return
        a.removeAllViews()
        val nm = getSystemService(NotificationManager::class.java)
        val canal = nm.getNotificationChannel(App.CANAL_CHAMADOS)
        if (!nm.areNotificationsEnabled() || canal?.importance == NotificationManager.IMPORTANCE_NONE) {
            alerta(a, "As notificações estão desligadas: você não será avisado.", "Ligar notificações") {
                startActivity(
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName),
                )
            }
        }
        if (!getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)) {
            alerta(a, "A economia de bateria pode atrasar os avisos com a tela apagada.", "Liberar o app", ::liberarBateria)
        }
    }

    @SuppressLint("BatteryLife")
    private fun liberarBateria() {
        startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
    }

    private fun buscarAvisos() {
        val token = sessao.token ?: return
        val marca = AvisosService.revisao
        naTela = marca
        thread {
            val avisos = runCatching { Api.avisos(token) }
            runOnUiThread {
                val l = lista ?: return@runOnUiThread
                // Já há uma busca mais nova.
                if (marca < naTela) return@runOnUiThread
                val dados = avisos.getOrNull()
                if (dados == null) {
                    // Tenta de novo na próxima mudança (ex.: a conexão voltou).
                    naTela = -1
                    if (l.childCount == 0) l.addView(texto("Não foi possível carregar os avisos.", 15f, R.color.texto_fraco))
                    return@runOnUiThread
                }
                l.removeAllViews()
                contagens.clear()
                dados.forEach { l.addView(cartao(it), margem(8, 0)) }
                contar()
            }
        }
    }

    /** Atualiza a contagem dos avisos de teste e tira os que venceram, a cada segundo. */
    private fun contar() {
        relogio.removeCallbacksAndMessages(null)
        val l = lista ?: return
        contagens.removeAll { (aviso, cartao, rotulo) ->
            // Arredonda para cima: "1 s" fica até o fim.
            val segundos = (aviso.restaMs!! + 999) / 1000
            rotulo.text = "Some em $segundos s"
            (segundos <= 0).also { if (it) l.removeView(cartao) }
        }
        if (l.childCount == 0) l.addView(texto("Nenhum chamado com você agora.", 15f, R.color.texto_fraco))
        if (contagens.isNotEmpty()) relogio.postDelayed(::contar, 1000)
    }

    private fun sair() {
        val token = sessao.token
        sessao.fechar()
        stopService(Intent(this, AvisosService::class.java))
        getSystemService(NotificationManager::class.java).cancelAll()
        // Sem internet o aparelho só some do painel quando o login for alterado lá.
        if (token != null) thread { runCatching { Api.sair(token) } }
        montar()
    }

    private fun pedirNotificacao() {
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
    }

    // ---------- peças da tela ----------

    private fun alerta(pai: LinearLayout, mensagem: String, acao: String, aoTocar: () -> Unit) {
        val c = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = caixa(R.color.alerta, R.color.alerta_borda)
            setPadding(dp(14), dp(12), dp(14), dp(12))
        }
        c.addView(texto(mensagem, 15f))
        c.addView(botao(acao, cheio = true).apply { setOnClickListener { aoTocar() } }, margem(10, 0))
        pai.addView(c, margem(12, 0))
    }

    private fun cartao(a: Aviso) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = caixa(R.color.cartao, R.color.borda)
        setPadding(dp(14), dp(12), dp(14), dp(12))
        addView(texto(a.titulo, 16f, negrito = true))
        addView(texto(a.texto, 15f), margem(4, 0))
        addView(texto("Recebido em ${a.quando}", 13f, R.color.texto_fraco), margem(6, 0))
        if (a.temChamado) {
            addView(texto("Ver endereço e dados do cliente", 15f, R.color.link, negrito = true), margem(10, 0))
            foreground = toque()
            setOnClickListener { startActivity(ChamadoActivity.abrir(this@MainActivity, a.id)) }
        }
        if (a.someEm != null) {
            val rotulo = texto("", 15f, R.color.link, negrito = true)
            addView(rotulo, margem(10, 0))
            contagens.add(Triple(a, this, rotulo))
        }
    }

    private companion object {
        const val TOQUES_SAIR = 5
        /** Mais que isto entre dois toques recomeça a conta. */
        const val INTERVALO_MS = 2_000L
    }
}
