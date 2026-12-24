import { Router } from "express";
import Xadrez from "../controller/Xadrez";
import AuthGuard from "../middleware/AuthGuard";
import { semAuditoria } from "../utils/auditoria";

// Tabuleiro da tela /xadrez, um só para todos: qualquer usuário logado mexe nos
// dois lados (a tela é requireUser(0)). Lances ficam fora da auditoria.
const router = Router();

// O tabuleiro salvo. Com ?versao=n responde 204 se nada mudou: é o que as telas
// abertas consultam a cada segundo e meio.
router.get("/", AuthGuard, Xadrez.buscar);
// Salva o tabuleiro inteiro; 409 se ele mudou em outro computador.
router.put("/", AuthGuard, semAuditoria, Xadrez.salvar);

export default router;
