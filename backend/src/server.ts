import "reflect-metadata";
// Primeiro de tudo: sem JWT_SECRET este import já derruba o processo, antes de
// os outros abrirem banco, Redis ou agendamento.
import "./utils/jwt";

import { App } from "./app"
import { initQueues } from "./controller/whatsapp/index";
import ClientMonitorService from "./services/ClientMonitorService";
import StreamingTesteService from "./services/StreamingTesteService";
import TvWipService from "./services/TvWipService";
import MonitorRedeService from "./services/MonitorRedeService";
import notificacaoApp from "./services/NotificacaoAppService";

// Handler async de rota que rejeita derruba o processo inteiro no Node >= 15
// (unhandled rejection = throw). Um erro de API externa não pode tirar o
// backend do ar: registramos e seguimos.
process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection] Promise rejeitada sem tratamento:", reason);
});

process.on("uncaughtException", (error) => {
  console.error("[uncaughtException] Exceção não tratada:", error);
});

const app = new App();
app.server.listen(3000, () => {
  initQueues();
  // Retoma os monitoramentos de clientes que ficaram ativos antes do restart.
  ClientMonitorService.start().catch((error) =>
    console.error("[ClientMonitorService] Falha ao iniciar:", error),
  );
  // Encerra as assinaturas de teste da Watch TV quando o prazo vence.
  StreamingTesteService.start();
  // TV WIP gratis: varredura diaria que desativa quem deixou de ser cliente.
  TvWipService.start();
  // Monitor de rede: testa os equipamentos cadastrados (ping/TCP/HTTP).
  MonitorRedeService.start();
  // App dos técnicos: acha o técnico trocado direto no MK-Auth, para avisar também.
  notificacaoApp.start();
});