package br.com.wiptelecomunicacoes.chamados

import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.widget.LinearLayout
import android.widget.Toast
import org.json.JSONObject
import kotlin.concurrent.thread

/** Dados do chamado e do cliente. As seções e os campos vêm prontos do servidor. */
class ChamadoActivity : Tela() {
    /** Conclusão a caminho: o aviso de que o chamado sumiu pode chegar antes da resposta. */
    private var concluindo = false

    override fun onCreate(estado: Bundle?) {
        super.onCreate(estado)
        carregar()
    }

    override fun onNewIntent(novo: Intent) {
        super.onNewIntent(novo)
        intent = novo
        carregar()
    }

    override fun onResume() {
        super.onResume()
        AvisosService.aoMudar = ::fecharSePerdeu
        fecharSePerdeu()
    }

    override fun onPause() {
        AvisosService.aoMudar = null
        super.onPause()
    }

    /** O chamado foi concluído, fechado ou foi para outro técnico com a tela aberta: some daqui também. */
    private fun fecharSePerdeu() {
        val vigentes = AvisosService.vigentes ?: return
        if (isFinishing || concluindo || intent.getLongExtra(AVISO, 0) in vigentes) return
        Toast.makeText(this, "Este chamado foi concluído, fechado ou passou para outro técnico.", Toast.LENGTH_LONG).show()
        finish()
    }

    private fun comecar(titulo: String) {
        coluna.removeAllViews()
        coluna.addView(botao("Voltar", cheio = false).apply { setOnClickListener { finish() } }, margem(0, 16))
        coluna.addView(texto(titulo, 22f, negrito = true))
    }

    private fun carregar() {
        val id = intent.getLongExtra(AVISO, 0)
        val token = Sessao(this).token ?: return finish()
        comecar("Chamado")
        coluna.addView(texto("Carregando...", 16f, R.color.texto_fraco), margem(12, 0))
        thread {
            val r = runCatching { Api.chamado(token, id) }
            runOnUiThread {
                if (isDestroyed || id != intent.getLongExtra(AVISO, 0)) return@runOnUiThread
                r.fold(::mostrar) { e ->
                    comecar("Chamado")
                    val motivo = if (e is ErroApi) e.message!! else "Sem conexão com o servidor. Confira a internet."
                    coluna.addView(texto(motivo, 16f, R.color.erro), margem(12, 12))
                    coluna.addView(botao("Tentar de novo", cheio = true).apply { setOnClickListener { carregar() } })
                }
            }
        }
    }

    private fun mostrar(dados: JSONObject) {
        comecar(dados.getString("titulo"))
        val secoes = dados.getJSONArray("secoes")
        for (i in 0 until secoes.length()) {
            val s = secoes.getJSONObject(i)
            coluna.addView(texto(s.getString("titulo"), 18f, negrito = true), margem(20, 8))
            val cartao = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = caixa(R.color.cartao, R.color.borda)
                setPadding(dp(14), dp(4), dp(14), dp(12))
            }
            val campos = s.getJSONArray("campos")
            for (j in 0 until campos.length()) campo(cartao, campos.getJSONObject(j))
            coluna.addView(cartao)
        }
        coluna.addView(
            botao("Concluir chamado", cheio = true).apply { setOnClickListener { pedirSenha() } }, margem(24, 0),
        )
    }

    /** Confirma a conclusão com a senha do login. Senha errada não fecha a janela. */
    private fun pedirSenha() {
        val senha = campo(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD, View.AUTOFILL_HINT_PASSWORD)
        val erro = texto("", 15f, R.color.erro).apply { visibility = View.GONE }
        val corpo = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(8), dp(24), 0)
            addView(texto("Digite a senha do seu login (${Sessao(context).login}) para confirmar.", 15f), margem(0, 12))
            addView(senha)
            addView(erro, margem(8, 0))
        }
        val janela = AlertDialog.Builder(this)
            .setTitle("Concluir chamado")
            .setView(corpo)
            .setPositiveButton("Concluir", null)
            .setNegativeButton("Cancelar", null)
            .show()
        val confirmar = janela.getButton(AlertDialog.BUTTON_POSITIVE)
        // Aqui e não no Builder, que fecharia a janela a cada toque.
        confirmar.setOnClickListener {
            val token = Sessao(this).token ?: return@setOnClickListener finish()
            val id = intent.getLongExtra(AVISO, 0)
            val digitada = senha.text.toString()
            confirmar.isEnabled = false
            concluindo = true
            erro.visibility = View.GONE
            thread {
                val falha = try {
                    Api.concluir(token, id, digitada)
                    null
                } catch (e: ErroApi) {
                    e.message
                } catch (e: Exception) {
                    "Sem conexão com o servidor. Confira a internet e tente de novo."
                }
                runOnUiThread {
                    if (isDestroyed) return@runOnUiThread
                    if (falha == null) {
                        janela.dismiss()
                        Toast.makeText(this, "Chamado concluído.", Toast.LENGTH_LONG).show()
                        finish()
                    } else {
                        erro.text = falha
                        erro.visibility = View.VISIBLE
                        confirmar.isEnabled = true
                        concluindo = false
                    }
                }
            }
        }
    }

    private fun campo(pai: LinearLayout, c: JSONObject) {
        val valor = c.getString("valor")
        pai.addView(texto(c.getString("rotulo"), 13f, R.color.texto_fraco), margem(10, 0))
        // Dá para selecionar e copiar (PPPoE, serial, endereço).
        pai.addView(texto(valor, 17f).apply { setTextIsSelectable(true) }, margem(1, 0))
        val alvo = c.optString("alvo")
        when (c.optString("tipo")) {
            "fone" -> pai.addView(acao("Ligar", Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", alvo, null))), margem(6, 4))
            "mapa" -> pai.addView(
                acao("Abrir no mapa", Intent(Intent.ACTION_VIEW, Uri.parse(MAPA + Uri.encode(alvo)))), margem(6, 4),
            )
        }
    }

    private fun acao(rotulo: String, abrir: Intent) = botao(rotulo, cheio = true).apply {
        setOnClickListener {
            try {
                startActivity(abrir)
            } catch (e: ActivityNotFoundException) {
                Toast.makeText(context, "Nenhum aplicativo neste celular abre isto.", Toast.LENGTH_LONG).show()
            }
        }
    }

    companion object {
        private const val AVISO = "aviso"
        private const val MAPA = "https://www.google.com/maps/search/?api=1&query="

        fun abrir(contexto: Context, aviso: Long): Intent =
            Intent(contexto, ChamadoActivity::class.java).putExtra(AVISO, aviso)
    }
}
