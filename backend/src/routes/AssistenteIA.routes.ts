import { Router } from "express";
import AssistenteIA from "../controller/AssistenteIA";
import { protegido } from "../middleware/PermissionGuard";

// Assistente de IA (tela /assistente-ia): responde perguntas da equipe lendo
// os bancos com um modelo local (Ollama). Só leitura, validada em
// services/assistenteIA/sqlSeguro.ts. Nível 2 (operação); CPF e localização
// saem mascarados para quem não é nível 5.
const router = Router();
const operador = protegido(2);

// Diz se o Ollama está no ar e se o modelo já foi baixado.
router.get("/situacao", operador, AssistenteIA.situacao);
// Faz uma pergunta; o assistente consulta os bancos e devolve a resposta e os SQLs usados.
router.post("/perguntar", operador, AssistenteIA.perguntar);

export default router;
