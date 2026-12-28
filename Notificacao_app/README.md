# Wip Chamados (app dos técnicos)

App Android que notifica o técnico quando um chamado é atrelado a ele na fila de
chamados (`/chamados/fila`) ou direto no MK-Auth, ao trocar o técnico ou ao abrir um chamado já
com técnico. Pela fila o aviso sai na hora; pelo MK-Auth, em até 10 segundos.

Os logins são criados na página **App dos técnicos** (`/notificacoes-app`, nível 5),
onde cada login recebe um ou mais funcionários do MK-Auth.

## Como funciona

Não usa Firebase. O app mantém uma conexão aberta com o backend
(`GET /api/notificacao-app/app/eventos`, Server-Sent Events) num serviço em primeiro
plano, por isso existe um aviso fixo na barra. Todo aviso é gravado no banco antes de
ser enviado: o que sair com o celular sem internet chega quando ele reconectar.

Quando o chamado é concluído, fechado, passa para outro técnico ou fica sem técnico, o backend manda a linha `: mudou` e o
app busca a lista de novo: o chamado some da tela e a notificação sai da barra.

- `AvisosService.kt`: conexão, reconexão e notificações.
- `ReligarReceiver.kt`: religa ao reiniciar o celular, atualizar o app ou pelo alarme de 15 min.
- `MainActivity.kt`: entrada, situação da conexão e últimos avisos.
- `ChamadoActivity.kt`: chamado aberto pelo aviso, com endereço, contato, rede e mensagens. As seções
  vêm prontas de `backend/src/services/notificacaoAppDetalhes.ts`: campo novo ali não precisa de APK novo.
- `Tela.kt`: base das duas telas (botões, campos e cartões).
- Backend: `services/NotificacaoAppService.ts` e `controller/NotificacaoApp.ts`.

As conexões ficam na memória do backend: ele precisa rodar em **um processo só** no pm2
(não usar modo cluster).

## Instalar no celular

1. Mande o `app-release.apk` para o técnico e instale (o Android pede para permitir a fonte).
2. Entre com o login e a senha e aceite as notificações.
3. Toque em **Liberar o app** no aviso de bateria. Sem isso o Android pode atrasar os avisos.
4. Em Xiaomi, Samsung, Motorola e outros, ligue também o "início automático" do app e tire-o
   da lista de apps suspensos, nas configurações do fabricante.
5. Na página App dos técnicos, use **Testar** com o app conectado. O teste some sozinho em 30 segundos.

Para sair do login (trocar de técnico no aparelho), aperte o **Voltar do celular 5 vezes seguidas** na
tela principal: o botão **Sair** aparece. Dentro do chamado, **Concluir chamado** pede a senha do login
e marca como concluído na fila; quem fecha é o escritório.

"Forçar parada" nas configurações do Android desliga os avisos até o app ser aberto de novo.

## Gerar o APK

Precisa do JDK 17 e do Android SDK 35 (`ANDROID_HOME`).

```bash
./gradlew :app:assembleRelease   # app/build/outputs/apk/release/app-release.apk (produção)
./gradlew :app:assembleDebug     # aponta para o backend deste PC, visto do emulador
./gradlew :app:assembleDebug -PapiUrl=http://192.168.0.10:3000/api   # celular na rede local
```

A cada versão nova, aumente `versionCode` e `versionName` em `app/build.gradle.kts`.

A pasta `assinatura/` tem a chave que assina o APK e a senha dela. Fica fora do git:
**guarde uma cópia**. Sem ela não dá para atualizar o app instalado, só desinstalar e
instalar de novo.
