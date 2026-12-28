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
// Manda uma notificação de teste para os aparelhos do login.
router.post("/logins/:id/teste", protegido(5), NotificacaoApp.testar);

// Entrada do app no celular do técnico. Pública porque é ela que confere o login
// e a senha. Devolve o token do aparelho, que não serve para o painel.
router.post("/app/login", loginLimiter, NotificacaoApp.entrar);
// Canal aberto (Server-Sent Events) por onde os avisos chegam no celular.
// ?depois= é o id do último aviso já mostrado; manda os seguintes.
// A linha ": mudou" diz que algum chamado saiu do técnico: o app busca a lista de novo.
router.get("/app/eventos", sessaoNotificacaoApp, NotificacaoApp.eventos);
// Últimos 50 avisos do login, para a tela do app. Chamado que passou para outro
// técnico não vem mais.
router.get("/app/avisos", sessaoNotificacaoApp, NotificacaoApp.avisos);
// Chamado de um aviso, com endereço, contato e rede do cliente e as mensagens. Só
// enquanto o chamado estiver com um dos técnicos do login. Sem CPF nem senhas.
router.get("/app/avisos/:id", sessaoNotificacaoApp, NotificacaoApp.detalhes);
// Sai do app neste aparelho.
router.post("/app/sair", sessaoNotificacaoApp, NotificacaoApp.sair);

export default router;
