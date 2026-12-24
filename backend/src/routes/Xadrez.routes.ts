import { Router } from "express";
import Xadrez from "../controller/Xadrez";
import AuthGuard from "../middleware/AuthGuard";
import { semAuditoria } from "../utils/auditoria";

// Partidas da tela /xadrez, salvas no banco para continuar em outro computador
// e para duas pessoas jogarem cada uma no seu. A tela é de qualquer usuário
// logado (requireUser(0)), então basta o AuthGuard; o controller só deixa
// mexer na partida quem joga nela. Lances ficam fora da auditoria.
const router = Router();

// Partidas do usuário (a mais recente primeiro) e as abertas esperando adversário.
router.get("/", AuthGuard, Xadrez.listar);
// Uma partida do usuário. Com ?versao=n responde 204 se nada mudou: é o que as
// telas abertas consultam a cada segundo e meio.
router.get("/:id", AuthGuard, Xadrez.buscar);
// Partida nova. Contra o computador e "2 jogadores aqui" recomeçam a que estava salva.
router.post("/", AuthGuard, semAuditoria, Xadrez.criar);
// Entra no lugar vazio de uma partida aberta por outra pessoa.
router.post("/:id/entrar", AuthGuard, semAuditoria, Xadrez.entrar);
// Faz um lance ("e2e4"); 409 se a partida mudou em outro computador.
router.post("/:id/lances", AuthGuard, semAuditoria, Xadrez.lance);
// Volta 1 ou 2 lances (não vale contra outra pessoa).
router.post("/:id/voltar", AuthGuard, semAuditoria, Xadrez.voltar);
// Troca a dificuldade do computador no meio da partida.
router.put("/:id/nivel", AuthGuard, semAuditoria, Xadrez.nivel);
// Desiste da partida online, ou cancela se ninguém entrou ainda.
router.post("/:id/desistir", AuthGuard, semAuditoria, Xadrez.desistir);

export default router;
