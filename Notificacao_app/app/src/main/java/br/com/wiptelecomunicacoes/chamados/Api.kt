package br.com.wiptelecomunicacoes.chamados

import android.os.SystemClock
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Resposta de erro do servidor, com a mensagem que ele mandou. */
class ErroApi(val status: Int, mensagem: String) : IOException(mensagem)

data class Aviso(
    val id: Long,
    val titulo: String,
    val texto: String,
    val criadoEm: String,
    /** Falso no aviso de teste, que não tem chamado para abrir. */
    val temChamado: Boolean,
    /** Só no aviso de teste: quando ele some, em SystemClock.elapsedRealtime(). */
    val someEm: Long?,
) {
    constructor(j: JSONObject) : this(
        j.getLong("id"), j.getString("titulo"), j.getString("texto"), j.getString("criado_em"), !j.isNull("chamado"),
        if (j.isNull("restam")) null else SystemClock.elapsedRealtime() + j.getLong("restam") * 1000,
    )

    /** Milissegundos até sumir; nulo se não some sozinho. */
    val restaMs: Long? get() = someEm?.let { it - SystemClock.elapsedRealtime() }

    /** "aaaa-mm-dd hh:mm" -> "dd/mm hh:mm". */
    val quando: String
        get() = if (criadoEm.length < 16) criadoEm
        else "${criadoEm.substring(8, 10)}/${criadoEm.substring(5, 7)} ${criadoEm.substring(11, 16)}"
}

object Api {
    private const val BASE = "${BuildConfig.API_URL}/notificacao-app/app"

    fun abrir(caminho: String, token: String?, leituraMs: Int = 20_000): HttpURLConnection =
        (URL(BASE + caminho).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15_000
            readTimeout = leituraMs
            useCaches = false
            token?.let { setRequestProperty("Authorization", "Bearer $it") }
        }

    /** Lança [ErroApi] se a resposta não for 200. */
    fun conferir(c: HttpURLConnection) {
        val status = c.responseCode
        if (status == 200) return
        val corpo = c.errorStream?.bufferedReader()?.use { it.readText() } ?: ""
        val mensagem = runCatching { JSONObject(corpo).getString("message") }
            .getOrDefault("O servidor respondeu com erro ($status).")
        throw ErroApi(status, mensagem)
    }

    private fun pedir(caminho: String, token: String?, corpo: JSONObject?): JSONObject {
        val c = abrir(caminho, token)
        try {
            if (corpo != null) {
                c.requestMethod = "POST"
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { it.write(corpo.toString().toByteArray()) }
            }
            conferir(c)
            return JSONObject(c.inputStream.bufferedReader().use { it.readText() })
        } finally {
            c.disconnect()
        }
    }

    fun entrar(login: String, senha: String, aparelho: String): JSONObject =
        pedir("/login", null, JSONObject().put("login", login).put("senha", senha).put("aparelho", aparelho))

    fun avisos(token: String): List<Aviso> {
        val a = pedir("/avisos", token, null).getJSONArray("avisos")
        return List(a.length()) { Aviso(a.getJSONObject(it)) }
    }

    fun chamado(token: String, aviso: Long): JSONObject = pedir("/avisos/$aviso", token, null)

    fun concluir(token: String, aviso: Long, senha: String) {
        pedir("/avisos/$aviso/concluir", token, JSONObject().put("senha", senha))
    }

    fun sair(token: String) { pedir("/sair", token, JSONObject()) }
}
