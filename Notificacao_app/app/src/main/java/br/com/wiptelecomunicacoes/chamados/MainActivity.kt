package br.com.wiptelecomunicacoes.chamados

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.app.NotificationManager
import android.content.Intent
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.concurrent.thread

/** Tela única: entrada (sem login) ou situação da conexão e últimos avisos. */
class MainActivity : Activity() {
    private lateinit var sessao: Sessao
    private lateinit var coluna: LinearLayout
    private var situacao: TextView? = null
    private var alertas: LinearLayout? = null
    private var lista: LinearLayout? = null
    private var ultimoNaTela = -1L

    override fun onCreate(estado: Bundle?) {
        super.onCreate(estado)
        sessao = Sessao(this)
        coluna = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(24))
        }
        setContentView(ScrollView(this).apply {
            isFillViewport = true
            addView(coluna)
        })
        montar()
    }

    override fun onResume() {
        super.onResume()
        AvisosService.aoMudar = ::atualizar
        AvisosService.ligar(this)
        ultimoNaTela = -1
        atualizar()
    }

    override fun onPause() {
        AvisosService.aoMudar = null
        super.onPause()
    }

    override fun onRequestPermissionsResult(codigo: Int, permissoes: Array<String>, respostas: IntArray) = atualizar()

    private fun montar() {
        coluna.removeAllViews()
        situacao = null
        alertas = null
        lista = null
        ultimoNaTela = -1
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
        situacao = texto("", 15f, negrito = true).also { coluna.addView(it, margem(12, 0)) }
        alertas = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }.also { coluna.addView(it) }
        coluna.addView(texto("Últimos avisos", 18f, negrito = true), margem(24, 4))
        lista = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }.also { coluna.addView(it) }
        val sair = botao("Sair", cheio = false)
        sair.setOnClickListener {
            AlertDialog.Builder(this)
                .setTitle("Sair do app?")
                .setMessage("Este celular deixa de receber os chamados novos.")
                .setPositiveButton("Sair") { _, _ -> sair() }
                .setNegativeButton("Cancelar", null)
                .show()
        }
        coluna.addView(sair, margem(24, 0))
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
        if (ultimoNaTela != sessao.ultimo) buscarAvisos()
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
        val marca = sessao.ultimo
        ultimoNaTela = marca
        thread {
            val avisos = runCatching { Api.avisos(token) }
            runOnUiThread {
                val l = lista ?: return@runOnUiThread
                val dados = avisos.getOrNull()
                if (dados == null) {
                    // Tenta de novo na próxima mudança (ex.: a conexão voltou).
                    ultimoNaTela = -1
                    if (l.childCount == 0) l.addView(texto("Não foi possível carregar os avisos.", 15f, R.color.texto_fraco))
                    return@runOnUiThread
                }
                l.removeAllViews()
                if (dados.isEmpty()) l.addView(texto("Nenhum aviso ainda.", 15f, R.color.texto_fraco))
                dados.forEach { l.addView(cartao(it), margem(8, 0)) }
            }
        }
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

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun margem(cima: Int, baixo: Int) = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
        topMargin = dp(cima)
        bottomMargin = dp(baixo)
    }

    private fun texto(t: String, tamanho: Float, cor: Int = R.color.texto, negrito: Boolean = false) =
        TextView(this).apply {
            text = t
            textSize = tamanho
            setTextColor(getColor(cor))
            if (negrito) setTypeface(typeface, Typeface.BOLD)
        }

    private fun caixa(fundo: Int, borda: Int) = GradientDrawable().apply {
        cornerRadius = dp(8).toFloat()
        setColor(getColor(fundo))
        setStroke(dp(1), getColor(borda))
    }

    private fun campo(tipo: Int, dica: String) = EditText(this).apply {
        inputType = tipo
        setAutofillHints(dica)
        setSingleLine()
        textSize = 16f
        setTextColor(getColor(R.color.texto))
        background = caixa(R.color.cartao, R.color.borda)
        minHeight = dp(48)
        setPadding(dp(12), dp(8), dp(12), dp(8))
    }

    private fun botao(t: String, cheio: Boolean) = Button(this).apply {
        text = t
        isAllCaps = false
        textSize = 16f
        stateListAnimator = null
        minHeight = dp(48)
        gravity = Gravity.CENTER
        setTextColor(getColor(if (cheio) R.color.sobre_destaque else R.color.texto))
        background = if (cheio) caixa(R.color.destaque, R.color.destaque) else caixa(R.color.cartao, R.color.borda)
    }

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
    }
}
