package br.com.wiptelecomunicacoes.chamados

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Religa o serviço quando o celular reinicia, o app é atualizado ou o alarme de vigia toca. */
class ReligarReceiver : BroadcastReceiver() {
    override fun onReceive(contexto: Context, intent: Intent) = AvisosService.ligar(contexto)
}
