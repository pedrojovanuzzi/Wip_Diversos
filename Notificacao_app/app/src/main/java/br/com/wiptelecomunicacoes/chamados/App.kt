package br.com.wiptelecomunicacoes.chamados

import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CANAL_CHAMADOS, "Chamados novos", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Quando um chamado é atrelado a você"
                enableVibration(true)
                lockscreenVisibility = Notification.VISIBILITY_PRIVATE
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CANAL_SERVICO, "Conexão com o servidor", NotificationManager.IMPORTANCE_MIN).apply {
                description = "Aviso fixo que mantém o app recebendo chamados"
                setShowBadge(false)
            },
        )
    }

    companion object {
        const val CANAL_CHAMADOS = "chamados"
        const val CANAL_SERVICO = "servico"
    }
}
