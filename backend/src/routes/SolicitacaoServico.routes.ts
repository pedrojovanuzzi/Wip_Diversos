import { Router } from "express";
import SolicitacaoServicoController from "../controller/SolicitacaoServico";
import AuthGuard from "../middleware/AuthGuard";
import { protegido } from "../middleware/PermissionGuard";

const router: Router = Router();

router.get("/", AuthGuard, (req, res) => SolicitacaoServicoController.list(req, res));
// Quantas consultas de CPF (Consult Center) houve no mês (?mes=AAAA-MM), por
// origem bot/web, para a linha embaixo dos gráficos da /chamados/fila (nível 2).
router.get("/consultas-cpf", protegido(2), SolicitacaoServicoController.totalConsultasCpf);
router.post("/consultar-cpf/:id", AuthGuard, (req, res) => SolicitacaoServicoController.consultarCpf(req, res));
router.post("/consultar-cpf-manual/:id", AuthGuard, (req, res) => SolicitacaoServicoController.consultarCpfManual(req, res));
router.get("/:id/links", AuthGuard, (req, res) => SolicitacaoServicoController.linksEnvio(req, res));
router.post("/ignorar-consulta/:id", AuthGuard, (req, res) => SolicitacaoServicoController.ignorarConsulta(req, res));
router.post("/instalacao-paga/:id", AuthGuard, (req, res) => SolicitacaoServicoController.instalacaoPaga(req, res));
router.post("/finalizar/:id", AuthGuard, (req, res) => SolicitacaoServicoController.finalizar(req, res));
router.post("/cancelar/:id", AuthGuard, (req, res) => SolicitacaoServicoController.cancelar(req, res));
router.post("/marcar-pago/:id", AuthGuard, (req, res) => SolicitacaoServicoController.marcarPago(req, res));
router.post("/criar-sem-assinatura/:id", AuthGuard, (req, res) => SolicitacaoServicoController.criarSemAssinatura(req, res));
router.post("/enviar-assinatura/:id", AuthGuard, (req, res) => SolicitacaoServicoController.enviarAssinatura(req, res));
router.post("/gerar-contrato-manual/:id", AuthGuard, (req, res) => SolicitacaoServicoController.gerarContratoManual(req, res));

export default router;
