import { Router } from "express";
import rateLimit from "express-rate-limit";
import NotificacaoApp from "../controller/NotificacaoApp";
import { protegido } from "../middleware/PermissionGuard";
import { sessaoNotificacaoApp } from "../middleware/SessaoNotificacaoApp";

const router: Router = Router();

// Contra força bruta: 10 tentativas erradas por IP a cada 15 min. Login certo
// não conta, para não travar todos os técnicos na mesma rede.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Muitas tentativas. Tente novamente em alguns minutos." },
});

// Senha errada ao concluir: 10 a cada 15 min por login do app.
const senhaLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `app-${req.sessaoApp?.loginId}`,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Muitas tentativas. Tente novamente em alguns minutos." },
});

// Logins do app de notificação dos técnicos, com os funcionários atrelados e os
// aparelhos de cada um, e a lista de funcionários do MK-Auth para escolher.
router.get("/logins", protegido(5), NotificacaoApp.listar);
// Cria um login do app. Corpo: { login, senha, tecnicos: number[] }.
router.post("/logins", protegido(5), NotificacaoApp.criar);
// Muda login, senha, funcionários e/ou ativo. Trocar a senha ou desativar tira
// o login de todos os aparelhos. Corpo: { login?, senha?, tecnicos?, ativo? }.
router.put("/logins/:id", protegido(5), NotificacaoApp.alterar);
// Exclui o login, os aparelhos e os avisos dele.
router.delete("/logins/:id", protegido(5), NotificacaoApp.excluir);
// Manda uma notificação de teste para os aparelhos do login. Ela some do app em 30 s.
router.post("/logins/:id/teste", protegido(5), NotificacaoApp.testar);

// Entrada do app no celular do técnico. Pública porque é ela que confere o login
// e a senha. Devolve o token do aparelho, que não serve para o painel.
router.post("/app/login", loginLimiter, NotificacaoApp.entrar);
// Canal aberto (Server-Sent Events) por onde os avisos chegam no celular.
// ?depois= é o id do último aviso já mostrado; manda os seguintes.
// A linha ": mudou" diz que algum chamado saiu do técnico, foi concluído ou fechado: o app busca a lista de novo.
router.get("/app/eventos", sessaoNotificacaoApp, NotificacaoApp.eventos);
// Últimos 50 avisos do login, para a tela do app. Não vem chamado concluído,
// fechado ou que passou para outro técnico, nem teste com mais de 30 s.
router.get("/app/avisos", sessaoNotificacaoApp, NotificacaoApp.avisos);
// Chamado de um aviso, com endereço, contato, login e senha PPPoE e rede do cliente
// e as mensagens. Só enquanto o chamado estiver aberto, sem concluir e com um dos técnicos do
// login. Sem CPF nem dados financeiros.
router.get("/app/avisos/:id", sessaoNotificacaoApp, NotificacaoApp.detalhes);
// Marca o chamado do aviso como concluído, igual ao botão da fila (não fecha no
// MK-Auth). Corpo: { senha }, a do próprio login do app, para confirmar.
router.post("/app/avisos/:id/concluir", sessaoNotificacaoApp, senhaLimiter, NotificacaoApp.concluir);
// Sai do app neste aparelho.
router.post("/app/sair", sessaoNotificacaoApp, NotificacaoApp.sair);

export default router;
