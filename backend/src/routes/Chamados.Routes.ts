import { Router } from "express";
import Chamados from "../controller/Chamados";
import AuthGuard from "../middleware/AuthGuard";
import { protegido } from "../middleware/PermissionGuard";

const router: Router = Router();

// Fila de chamados em aberto (prioridade, prazo de visita, PPPoE e técnico) e
// os fechados por assunto, para a tela /chamados/fila: nos últimos 30 dias ou de
// ?fechados_de= a ?fechados_ate= (aaaa-mm-dd, os dois dias inclusos). Nos
// de prioridade alta/crítica, `urgente_desde` diz desde quando o cliente espera.
// Ordem: em atendimento primeiro, depois os em espera; em cada grupo, prioridade
// mais alta, depois prazo, depois abertura.
// Os marcados como concluídos vêm no fim, com `concluido_em` e `concluido_por`.
// Os em atendimento trazem `atendimento_em` e `atendimento_por`.
// `enderecos` traz o endereço completo do cadastro do cliente.
// Nível 2: mostra login, nome e endereço dos clientes.
router.get("/fila", protegido(2), Chamados.fila);
// Versão da fila: muda quando algum chamado em aberto muda (aqui ou no MK-Auth).
// A tela consulta a cada 5 segundos e só recarrega quando ela é outra.
router.get("/fila/versao", protegido(2), Chamados.versaoFila);
// Busca cliente por login (PPPoE) ou nome, para abrir chamado novo na fila.
router.get("/fila/clientes", protegido(2), Chamados.buscarClienteFila);
// Abre um chamado novo no MK-Auth (sis_suporte + primeira mensagem no sis_msg).
router.post("/fila", protegido(2), Chamados.criarFila);
// Muda o técnico, a prioridade, a data de visita e/ou o assunto de um chamado em aberto
// (grava no MK-Auth e registra no log de atividades dele).
router.put("/fila/:id", protegido(2), Chamados.alterarFila);
// Marca um chamado em aberto como concluído (fim da fila, aguardando ser
// fechado) ou o devolve para a espera, mesmo que antes estivesse em atendimento. No MK-Auth ele continua aberto. Para concluir,
// o chamado precisa ter técnico.
router.put("/fila/:id/concluido", protegido(2), Chamados.concluirFila);
// Marca um chamado em aberto como em atendimento (topo da fila, linha azul e
// tempo contado de novo a partir da marca) ou o devolve para a espera. Corpo: { atendimento: boolean }.
router.put("/fila/:id/atendimento", protegido(2), Chamados.atenderFila);
// Marca um chamado em aberto como "precisa visualizar" (destaque na fila de todos) ou tira a
// marca; a tela tira sozinha quando alguém abre as mensagens dele. Corpo: { visualizar: boolean }.
router.put("/fila/:id/visualizar", protegido(2), Chamados.visualizarFila);
// Mensagens (respostas) de um chamado, da mais antiga para a mais nova.
router.get("/fila/:id/mensagens", protegido(2), Chamados.mensagensFila);
// Responde um chamado em aberto (grava no sis_msg do MK-Auth como provedor).
router.post("/fila/:id/mensagens", protegido(2), Chamados.responderFila);
// Prévia do aviso por WhatsApp ao cliente do chamado: texto pronto, número e o último aviso
// mandado. Só para assunto que tem modelo (ex.: CANCELAMENTO PELA EMPRESA).
router.get("/fila/:id/aviso", protegido(2), Chamados.previaAvisoFila);
// Manda o aviso por WhatsApp (template da Meta) e guarda quem mandou, o texto e a situação da
// entrega. Quem já foi avisado só recebe de novo com { reenviar: true }.
router.post("/fila/:id/aviso", protegido(2), Chamados.avisarFila);
// Fecha um chamado em aberto, que já tenha técnico, com o motivo (grava no MK-Auth e registra no log
// de atividades dele).
router.post("/fila/:id/fechar", protegido(2), Chamados.fecharFila);

//Routes
router.get("/", AuthGuard, Chamados.showMonth);
router.get("/year", AuthGuard, Chamados.showYear);
router.get("/all", AuthGuard, Chamados.showAll);
router.get("/returns/month", AuthGuard, Chamados.returnMonth);
router.get("/returns/year", AuthGuard, Chamados.returnYear);
router.get("/analytics/instalacoes", AuthGuard, Chamados.getInstallationStats);
router.get(
  "/analytics/instalacoes/trend",
  AuthGuard,
  Chamados.getInstallationMonthlyTrend,
);
router.get(
  "/analytics/instalacoes/anos",
  AuthGuard,
  Chamados.getInstallationYearlyComparison,
);
router.get("/analytics/agents", AuthGuard, Chamados.getAgentStats);
router.get(
  "/analytics/clientes/ativados",
  AuthGuard,
  Chamados.getClientesAtivadosComparison,
);
router.get(
  "/analytics/instalacoes/diagnostico",
  AuthGuard,
  Chamados.getInstallationAssuntosBreakdown,
);
router.get(
  "/analytics/instalacoes/historico-mensal",
  AuthGuard,
  Chamados.getInstallationMonthlyHistory,
);
router.get(
  "/analytics/clientes/mensal",
  AuthGuard,
  Chamados.getClientesAtivadosMensal,
);

export default router;
