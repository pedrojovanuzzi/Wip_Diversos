import { Router } from "express";
import MonitorRede from "../controller/MonitorRede";
import { protegido } from "../middleware/PermissionGuard";
import { semAuditoria } from "../utils/auditoria";

// Monitor de rede (tela /monitor-rede): equipamentos testados por ping, porta
// TCP ou HTTP pelo MonitorRedeService. Ver e testar é operação (nível 2, igual
// às outras telas de rede); cadastrar, editar, mover no mapa e remover é
// nível 5, porque o servidor passa a acessar o endereço cadastrado.
const router = Router();
const operador = protegido(2);
const admin = protegido(5);

// Avisos por WhatsApp (template monitor_rede_alerta): quem recebe e as regras
// contra falso positivo. Tem telefones, então nível 5. Ficam antes de "/:id".
router.get("/config", admin, MonitorRede.config);
// Salva a configuração dos avisos.
router.put("/config", admin, MonitorRede.salvarConfig);
// Manda uma mensagem de teste do template para os números informados (ou os salvos).
router.post("/config/teste", admin, MonitorRede.testarAviso);

// Situação atual de todos os equipamentos, com a latência recente e a
// disponibilidade das últimas 24h. A tela chama a cada poucos segundos.
router.get("/", operador, MonitorRede.listar);
// Histórico de quedas e voltas de um equipamento.
router.get("/:id/eventos", operador, MonitorRede.eventos);
// Testa o equipamento na hora, sem esperar o intervalo.
router.post("/:id/testar", operador, semAuditoria, MonitorRede.testar);
// Adiciona um equipamento ao monitor.
router.post("/", admin, MonitorRede.criar);
// Edita o cadastro (endereço, tipo, intervalo, pai, pausar/religar).
router.put("/:id", admin, MonitorRede.atualizar);
// Salva a posição do equipamento no mapa (arrastar não entra na auditoria).
router.put("/:id/posicao", admin, semAuditoria, MonitorRede.posicao);
// Remove o equipamento e o histórico dele.
router.delete("/:id", admin, MonitorRede.remover);

export default router;
