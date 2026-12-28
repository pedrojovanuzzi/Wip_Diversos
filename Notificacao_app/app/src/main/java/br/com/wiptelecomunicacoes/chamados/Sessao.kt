package br.com.wiptelecomunicacoes.chamados

import android.content.Context

/** Login guardado no aparelho. Só o token fica salvo, nunca a senha. */
class Sessao(contexto: Context) {
    private val prefs = contexto.applicationContext.getSharedPreferences("sessao", Context.MODE_PRIVATE)

    val token: String? get() = prefs.getString("token", null)
    val login: String get() = prefs.getString("login", "") ?: ""

    /** Id do último aviso já mostrado: ao reconectar, o servidor manda os seguintes. */
    var ultimo: Long
        get() = prefs.getLong("ultimo", 0)
        set(v) { prefs.edit().putLong("ultimo", v).commit() }

    fun abrir(token: String, login: String, ultimo: Long) {
        prefs.edit().putString("token", token).putString("login", login).putLong("ultimo", ultimo).commit()
    }

    fun fechar() { prefs.edit().clear().commit() }
}
