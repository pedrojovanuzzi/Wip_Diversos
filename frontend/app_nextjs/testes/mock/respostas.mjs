/**
 * Respostas do backend de mentira usado nos testes das páginas.
 *
 * Cada entrada: [método, caminho (string exata ou RegExp, sem o /api), resposta].
 * A resposta pode ser um valor (vira JSON) ou uma função (req, corpo, url) que
 * devolve { status, json }, só o valor, ou { invalido: "motivo" } quando o
 * pedido veio errado (o teste da página falha com o motivo).
 *
 * Tela nova chamando uma rota que não está aqui → o teste dela falha com
 * "rota sem mock". Acrescente a rota abaixo, no formato que a API devolve.
 */

// Usuários de teste: o token decide o nível (o cookie "user" guarda o token).
export const USUARIOS = {
  "teste-n0": { id: 900, login: "teste.n0", permission: 0 },
  "teste-n1": { id: 901, login: "teste.n1", permission: 1 },
  "teste-n2": { id: 902, login: "teste.n2", permission: 2 },
  "teste-n5": { id: 905, login: "teste.n5", permission: 5 },
};

const HOJE = "2026-11-26";
const conversaWhatsapp = {
  id: 1,
  user: { id: 10, nome: "Cliente Teste", telefone: "5518999990000" },
  messages: [
    { conv_id: 1, sender_id: 10, content: "Olá", timestamp: `${HOJE}T15:00:00.000Z` },
    { conv_id: 1, sender_id: 1, content: "Oi, tudo bem?", timestamp: `${HOJE}T15:01:00.000Z` },
  ],
};
const funcionario = { id: 1, name: "Fulano Teste", role: "Técnico", cpf: "00000000000", active: true };

const titulo = {
  id: 501, tipo: "mensalidade", status: "aberto", datavenc: "2026-12-10", datapag: null,
  nossonum: "123", valor: "99.90", valorpag: null, coletor: null, formapag: null,
  num_retornos: 0, linhadig: null, uuid_lanc: "u-501", obs: null, recibo: null,
  referencia: "12/2026", percmulta: "2", percmora: "1", atrelados: [], valorTotal: 99.9,
  notas: 0, bolix: null,
};

// ---------- gráfico de instalações ----------
const CAT = { instalacao: 3, renovacao: 1, migracao: 0, mudanca: 1, troca: 0, cancelamento: 1 };
const CRESC = { instalacao: 10, renovacao: null, migracao: null, mudanca: 0, troca: null, cancelamento: -5 };
const meses12 = (f) => Array.from({ length: 12 }, (_, i) => f(i + 1));
const bloco = { range: { start: "2026-10-01", end: "2026-10-31" }, totals: CAT, growth: CRESC };
const serieAno = (year) => ({ year, totals: CAT, netGrowth: 2, cancellationRate: 10 });
const grafico = {
  stats: [{ day: 1, ...CAT }],
  totals: CAT,
  yearTotals: CAT,
  comparisons: { previousMonth: bloco, previousYearSameMonth: bloco, previousYear: bloco },
  performance: {
    daysInMonth: 30, activeDays: 1,
    avgPerDay: { instalacao: 0.1, renovacao: 0, cancelamento: 0 },
    peakInstallDay: { day: 1, total: 3 }, lowInstallDay: { day: 1, total: 3 },
    netGrowth: { month: 2, year: 2, previousMonth: 1, previousYearSameMonth: 1, previousYear: 10 },
    cancellationRate: { month: 10, year: 10, previousMonth: null, previousYearSameMonth: null, previousYear: null },
  },
  month: 11, year: 2026,
};
const tendencia = {
  year: 2026,
  currentYear: { totals: CAT, monthly: meses12((month) => ({ month, ...CAT })), cumulative: meses12((month) => ({ month, totals: CAT })) },
  previousYear: { year: 2025, totals: CAT, monthly: meses12((month) => ({ month, ...CAT })), cumulative: meses12((month) => ({ month, totals: CAT })) },
  comparisons: {
    yearGrowth: CRESC, yearGrowthFullYear: CRESC,
    monthOverMonth: meses12((month) => ({ month, growth: CRESC })),
    yearOverYear: meses12((month) => ({ month, growth: CRESC })),
    cutoffMonth: 11, comparableTotals: { current: CAT, previous: CAT },
  },
  movingAverage: meses12((month) => ({ month, instalacao: 3, cancelamento: 1 })),
};

// ---------- CODEF ----------
const linhaCodef = (mes, nome) => ({
  mes, nome, rob: 1000, descontos: 0, rol: 1000, pessoal: 100, link: 100, manutencao: 0,
  aluguel: 0, energia: 0, marketing: 0, outras: 0, totalDespesas: 200, ebitda: 800,
  tributoDas: 50, tributoOutros: 0, cargaTributaria: 5, emprestimos: 0, caixa: 0,
  dividaLiquida: 0, capex: 0, financeiro: 0, naoClassificado: 0, creditoCheio: 100,
  creditoReduzidoAluguel: 0, creditoRegimeEspecifico: 0, semCredito: 100, creditoNaoClassificado: 0,
  creditoFornecedorSimples: 0, creditoFornecedorSemNota: 0, baseCreditoIcms: 0,
  manualPreenchido: false,
  fechado: true, observacao: null,
});

export const RESPOSTAS = [
  // ---------- login / layout ----------
  ["POST", "/auth/validate", (req) => {
    const token = (req.headers.authorization || "").replace(/^Bearer /, "");
    const user = USUARIOS[token];
    return user ? { user, token } : { status: 401, json: { message: "Token Inválido" } };
  }],
  ["GET", "/Pix/notificacoesPagamentos", { pagamentos: [], alertas: [], pendencias: [] }],

  // ---------- equipe ----------
  ["GET", /^\/auditoria\/filtros$/, { usuarios: ["teste.n5"], modulos: ["auth"] }],
  ["GET", "/auditoria", {
    registros: [{
      id: 1, user_id: 905, user_login: "teste.n5", acao: "LOGIN", modulo: "auth", metodo: "POST",
      rota: "/api/auth/login", status_code: 200, descricao: "Entrou", dados: null, ip: "127.0.0.1",
      user_agent: "teste", criado_em: `${HOJE}T12:00:00.000Z`,
    }],
    total: 1, pagina: 1, paginas: 1,
  }],
  ["GET", "/auth/users", { usuarios: [{ id: 905, login: "teste.n5", permission: 5 }], proximoId: 906 }],
  ["GET", "/time-tracking/employee", [funcionario]],
  ["GET", "/time-tracking/map-records", []],
  ["GET", /^\/time-tracking\/records\/date\/\d+$/, []],
  ["GET", /^\/time-tracking\/records\/\d+$/, []],
  ["GET", /^\/time-tracking\/overtime\//, []],
  ["GET", "/phone-location", [
    { id: 1, device_id: "cel-1", person_name: "Técnico Teste", latitude: -22.03, longitude: -48.91, accuracy: 10,
      battery: 80, active: true, last_position_at: new Date().toISOString(), // a tela oculta no mapa quem passa de 12 h
      created_at: "2026-10-01T12:00:00.000Z", updated_at: "2026-10-30T12:00:00.000Z" },
    { id: 2, device_id: "cel-2", person_name: "Outro Técnico", latitude: null, longitude: null, accuracy: null,
      battery: null, active: true, last_position_at: null,
      created_at: "2026-10-01T12:00:00.000Z", updated_at: "2026-10-01T12:00:00.000Z" },
  ]],
  ["DELETE", /^\/phone-location\/\d+$/, {}],
  ["GET", "/notificacao-app/logins", {
    tecnicos: [{ id: 3, nome: "Técnico Teste" }, { id: 4, nome: "Outro Técnico" }],
    logins: [
      { id: 1, login: "tecnico.teste", ativo: true, tecnicos: [3, 4], aparelhos: [
        { id: 1, nome: "Samsung SM-A155M", visto_em: `${HOJE} 12:00`, conectado: true },
        { id: 2, nome: "Motorola moto g54", visto_em: `${HOJE} 08:00`, conectado: false },
      ] },
      { id: 2, login: "desativado", ativo: false, tecnicos: [4], aparelhos: [] },
    ],
  }],
  ["GET", "/files/list", []],

  // ---------- xadrez ----------
  ["GET", "/xadrez", { id: 1, modo: "humano", cor: "w", nivel: 2, lances: "e2e4 e7e5", versao: 3 }],

  // ---------- atendimento ----------
  ["GET", "/solicitacao-servico", { data: [], links_abertos: [], totalPages: 0, page: 1 }],
  ["GET", "/service-links/catalogo", [{
    id: "instalacao", nome: "Instalação", descricao: "Instalação de internet", valor: 350,
    permiteGratisFidelidade: false, permiteValorCustomizado: true, parDeLinks: false,
    clienteNovo: true, analiseManual: false,
  }]],
  ["GET", "/chamados-ficha", { data: [], totalPages: 1, page: 1 }],
  ["GET", "/chamados/fila/versao", { versao: "teste" }],
  ["GET", "/chamados/fila", {
    versao: "teste",
    chamados: [
      { id: 4, chamado: "28102610203040", assunto: "SEM CONEXAO", login: "cliente.atendido", nome: "Cliente Atendido",
        atendente: "admin", prioridade: "alta", tecnico: 3, tecnico_nome: "Técnico Teste", tecnicos: [{ id: 3, nome: "Técnico Teste" }, { id: 5, nome: "Outro Técnico" }],
        abertura: "2026-10-28 10:20", visita: "2026-10-29 09:00", urgente_desde: "2026-10-28 10:20",
        atendimento_em: "2026-10-30 12:00", atendimento_por: "admin",
        enderecos: [{ rotulo: "Endereço", texto: "Rua de Teste, 123\nCasa 2\nCentro\nCidade Teste - SP\nCEP 00000-000",
          busca: "Rua de Teste, 123, Centro, Cidade Teste - SP, 00000-000" }] },
      { id: 1, chamado: "30102614581278", assunto: "SEM CONEXAO", login: "cliente.teste", nome: "Cliente Teste",
        atendente: "admin", prioridade: "alta", tecnico: 3, tecnico_nome: "Técnico Teste", tecnicos: [{ id: 3, nome: "Técnico Teste" }],
        abertura: "2026-10-30 14:58", visita: "2026-10-31 09:00",
        urgente_desde: "2026-10-30 16:20", visualizar_em: "2026-10-30 17:00", visualizar_por: "admin" },
      { id: 2, chamado: "30102615034840", assunto: "INSTALACAO", login: "outro.cliente", nome: "Outro Cliente",
        atendente: "admin", prioridade: "normal", tecnico: 0, tecnico_nome: null, tecnicos: [],
        abertura: "2026-10-30 15:03", visita: null, urgente_desde: null },
      { id: 3, chamado: "29102610203040", assunto: "LENTIDAO", login: "cliente.pronto", nome: "Cliente Pronto",
        atendente: "admin", prioridade: "alta", tecnico: 3, tecnico_nome: "Técnico Teste", tecnicos: [{ id: 3, nome: "Técnico Teste" }],
        abertura: "2026-10-29 10:20", visita: "2026-10-30 09:00", urgente_desde: "2026-10-29 10:20",
        concluido_em: "2026-10-30 11:00", concluido_por: "admin" },
      { id: 5, chamado: "30102616000000", assunto: "CANCELAMENTO PELA EMPRESA", login: "cliente.cancelado", nome: "Cliente Cancelado",
        atendente: "admin", prioridade: "normal", tecnico: 3, tecnico_nome: "Técnico Teste", tecnicos: [{ id: 3, nome: "Técnico Teste" }],
        abertura: "2026-10-30 16:00", visita: null, urgente_desde: null, pode_avisar: true, aviso: null },
    ],
    tecnicos: [{ id: 3, nome: "Técnico Teste", abertos: 3 }, { id: 5, nome: "Outro Técnico", abertos: 1 }],
    assuntos: ["SEM CONEXAO", "INSTALACAO"],
    // Mais de 20 assuntos: o gráfico mostra 20 e junta o resto em "Outros".
    fechados30: [
      { assunto: "SEM CONEXAO", total: 30 },
      { assunto: "LENTIDAO", total: 29 },
      { assunto: "INSTALACAO", total: 28 },
      { assunto: "INADIMPLENCIA", total: 27 },
      { assunto: "MUDANCA DE ENDERECO", total: 26 },
      { assunto: "TROCA DE EQUIPAMENTO", total: 25 },
      { assunto: "CANCELAMENTO", total: 24 },
      { assunto: "RENOVACAO", total: 23 },
      { assunto: "MIGRACAO", total: 22 },
      { assunto: "ROMPIMENTO", total: 21 },
      { assunto: "TROCA DE SENHA", total: 20 },
      { assunto: "ROTEADOR", total: 19 },
      { assunto: "TELEFONIA", total: 18 },
      { assunto: "CAMERA", total: 17 },
      { assunto: "TV", total: 16 },
      { assunto: "CONFIGURACAO", total: 15 },
      { assunto: "FONTE QUEIMADA", total: 14 },
      { assunto: "CABO SOLTO", total: 13 },
      { assunto: "SINAL ALTO", total: 12 },
      { assunto: "RETIRADA", total: 11 },
      { assunto: "VISITA TECNICA", total: 10 },
      { assunto: "ORCAMENTO", total: 9 },
      { assunto: "OUTRO ASSUNTO", total: 8 },
    ],
  }],
  ["GET", "/solicitacao-servico/consultas-cpf", {
    mes: "2026-12", total: 12, bot: 9, web: 3, manuais: 1, falhas: 1,
  }],
  ["GET", /^\/chamados\/fila\/\d+\/mensagens$/, {
    mensagens: [{ id: 1, msg: "Sem internet desde cedo", tipo: "cliente", atendente: "", data: "2026-10-30 14:58" }],
  }],
  ["GET", /^\/chamados\/fila\/\d+\/aviso$/, {
    texto: "Olá, Cliente Cancelado.\n\nInformamos que foi aberto o chamado nº 30102616000000.", numero: "5514999998888",
    modelo: "cancelamento_pela_empresa",
    ultimo: { numero: "5514999998888", situacao: "entregue", erro: null, em: "2026-10-30 17:00", por: "admin" },
  }],
  ["GET", "/chamados/fila/clientes", {
    clientes: [{ login: "cliente.teste", nome: "Cliente Teste", ativo: true }],
  }],
  ["GET", /^\/service-links\/publico\/[^/]+$/, {
    servico: { id: "instalacao", nome: "Instalação" }, etapa: "identificar", cliente: null,
    cadastros: null, formas_pagamento: [], campos: [], resultado: null,
  }],
  ["GET", "/feedback/resumo", {
    internet: [{ note: 10, count: 3 }], service: [{ note: 9, count: 1 }], responseTime: [],
    recommend: [{ note: 1, count: 2 }], solved: [], technician: [],
  }],
  ["GET", /^\/feedback\/NoteFeedbackOpnion/, []],
  ["GET", /^\/feedback\/[^/]+$/, { used: false }],
  ["GET", "/zapsign-templates", []],
  ["GET", "/whatsapp-test/flows", []],

  // ---------- financeiro / fiscal ----------
  ["GET", "/mensalidades/clientes", {
    clientes: [{
      id: 1, uuid: null, login: "cliente.teste", nome: "Cliente Teste", plano: "100MB", ip: "10.0.0.2",
      ramal: null, bloqueado: "nao", cli_ativado: "s", status_corte: "full", observacao: null,
      rem_obs: null, abertos: 1, automatico: false,
    }],
    total: 1,
  }],
  ["GET", /^\/mensalidades\/clientes\/[^/]+\/faturas$/, {
    cliente: { login: "cliente.teste", nome: "Cliente Teste", plano: "100MB", email: null, obs: null },
    automatico: { automatico: false, atualizadoPor: null, atualizadoEm: null },
    abertos: [titulo], pagos: [], totalAberto: 99.9, provedor: null,
    mkauthUrl: "http://mkauth.teste", nivel: 5,
  }],
  ["GET", "/mensalidades/relatorio", { linhas: [] }],
  ["GET", "/codef", {
    ano: 2026, base: "vencimento", tributos: "todos",
    meses: [linhaCodef(10, "Outubro")], total: linhaCodef(0, "Total"), planos: [], naoClassificados: [], fornecedores: [],
  }],
  ["GET", "/licenca/mensalidades", []],
  ["GET", "/chamados/analytics/instalacoes", grafico],
  ["GET", "/chamados/analytics/instalacoes/trend", tendencia],
  ["GET", "/chamados/analytics/instalacoes/anos", {
    startYear: 2022, endYear: 2026, yearsShown: 5, ytdReference: { month: 11, day: 26 },
    series: [serieAno(2025), serieAno(2026)], seriesYtd: [serieAno(2025), serieAno(2026)],
    yearOverYear: [{ year: 2026, growth: CRESC }], yearOverYearYtd: [{ year: 2026, growth: CRESC }],
    overallGrowth: CRESC, overallGrowthFullYear: CRESC, averagePerYear: CAT,
  }],
  ["GET", "/chamados/analytics/clientes/ativados", {
    startYear: 2025, endYear: 2026, series: [{ year: 2026, total: 100, desativados: 5 }],
    yearOverYear: [{ year: 2026, growth: 5 }], overallGrowth: 5,
  }],
  ["GET", "/chamados/analytics/instalacoes/diagnostico", { breakdown: [{ assunto: "Instalação", total: 3 }] }],
  ["GET", "/chamados/analytics/instalacoes/historico-mensal", {
    startYear: 2022, endYear: 2026, series: [{ year: 2026, monthly: meses12((month) => ({ month, ...CAT })) }],
  }],
  ["GET", "/chamados/analytics/clientes/mensal", { year: 2026, series: meses12((month) => ({ month, total: 100 })) }],
  ["POST", "/nfse/BuscarClientes", []],
  // Um com valor (dá para marcar) e um com total zero (checkbox desativado).
  ["POST", "/nfse/BuscarClientesServicos", [
    { login: "CLIENTE1", nome: "Cliente Um", cidade: "Arealva", qtd_streamer: 1, nome_streamer: "WatchTV Brasil", valor_streamer: 49.9, valor_total: 49.9 },
    { login: "CLIENTE2", nome: "Cliente Dois", cidade: "Arealva", qtd_streamer: 1, nome_streamer: "WatchTV Brasil", valor_streamer: 0, valor_total: 0 },
  ]],
  ["GET", "/nfse/ultimoRps", { ultimoRps: 10 }],
  // Um título a gerar e um que já tem NFCom (ja_gerada: aparece, mas não marca).
  ["POST", "/NFCom/buscarClientes", [
    { login: "CLIENTE1", cpf_cnpj: "123", cli_ativado: "s", desconto: 0, ja_gerada: false, nfcom: null,
      fatura: { titulo: "266506", login: "CLIENTE1", datavenc: "21/12/2026", tipo: "mensalidade", valor: "99.90" } },
    { login: "CLIENTE2", cpf_cnpj: "456", cli_ativado: "s", desconto: 0, ja_gerada: true, nfcom: "1234",
      fatura: { titulo: "266400", login: "CLIENTE2", datavenc: "10/12/2026", tipo: "mensalidade", valor: "89.90" } },
  ]],
  ["GET", "/NFCom/getNfcomByChaveDeOlhoNoImposto", { Chave: "" }],
  ["GET", "/NFCom/declaracaoQuitacao/declaranteDefaults", {}],
  ["GET", "/NFCom/declaracaoQuitacao/listar", []],
  ["GET", "/licenca/listar", []],

  // ---------- serviços do cliente ----------
  ["GET", "/sercontratos/clientes", { clientes: [] }],
  ["GET", "/cameras/admin/planos", { plans: [] }],
  ["GET", "/cameras/admin/clientes", { items: [] }],
  ["GET", /^\/cameras\/setup\/[^/]+$/, { login: "cliente.teste" }],
  ["GET", "/streaming", { items: [] }],
  ["GET", "/tv-wip", { contas: [], total: 0, paginas: 1, resumo: { ativas: 0, desativadas: 0 } }],
  ["GET", "/tv-wip/pacotes", { pacotes: [] }],
  ["GET", /^\/watchtv-conta\/[^/]+$/, { nome: "Cliente Teste", substituiConta: false }],

  // ---------- rede ----------
  ["GET", "/ClientAnalytics/ClientList", []],
  // abrir com ?pppoe= busca o cliente e, em seguida, desconexões, sinal e Mikrotik
  ["POST", "/ClientAnalytics/info", (req, corpo) =>
    typeof corpo?.pppoe === "string"
      ? { user: { suspensao: false, sinal_onu: "-20.5", pppoe_up: true, ip_duplicado: false }, suspensao: false }
      : { invalido: "info sem pppoe" }],
  ["POST", "/ClientAnalytics/Desconections", { desconexoes: [] }],
  ["POST", "/ClientAnalytics/SinalOnu", { respostaTelnet: null }],
  ["POST", "/ClientAnalytics/Mikrotik", { tests: null, conectado: false }],
  ["POST", "/ClientAnalytics/TempoReal", []],
  ["GET", "/ClientAnalytics/Consumo", {
    range: { start: "2026-10-28", end: "2026-11-26" },
    totals: { download: 0, upload: 0, total: 0 }, topConsumers: [], timeSeries: [],
  }],
  ["GET", "/monitor-rede", {
    agora: "2026-12-10T12:00:00.000Z",
    hosts: [
      { id: 1, nome: "Borda", endereco: "10.0.0.1", tipo: "ping", porta: null, intervalo: 30,
        timeout_ms: 2000, falhas_para_cair: 2, pai_id: null, grupo: "Núcleo", pos_x: 40, pos_y: 40,
        ativo: true, situacao: "ok", situacao_desde: "2026-12-10T10:00:00.000Z", latencia_ms: 3,
        falhas_seguidas: 0, ultima_mensagem: "Respondeu em 3 ms",
        ultima_verificacao: "2026-12-10T11:59:50.000Z", disponibilidade_24h: 100,
        avisar: true, alerta_queda_em: null, ultimo_alerta_em: null,
        historico: [{ t: 1, ms: 3 }, { t: 2, ms: 4 }, { t: 3, ms: null }, { t: 4, ms: 3 }] },
      { id: 2, nome: "Torre Centro", endereco: "10.0.1.1", tipo: "tcp", porta: 8291, intervalo: 30,
        timeout_ms: 2000, falhas_para_cair: 2, pai_id: 1, grupo: "Torres", pos_x: 260, pos_y: 160,
        ativo: true, situacao: "caido", situacao_desde: "2026-12-10T11:50:00.000Z", latencia_ms: null,
        falhas_seguidas: 4, ultima_mensagem: "Porta 8291 não respondeu a tempo",
        ultima_verificacao: "2026-12-10T11:59:50.000Z", disponibilidade_24h: 97.5, historico: [],
        avisar: true, alerta_queda_em: "2026-12-10T11:53:00.000Z", ultimo_alerta_em: "2026-12-10T11:53:00.000Z" },
    ],
  }],
  ["GET", /^\/monitor-rede\/\d+\/eventos$/, { eventos: [] }],
  ["GET", "/monitor-rede/config", {
    whatsapp_ativo: false, numeros: [], espera_minutos: 3, repetir_minutos: 30, avisar_volta: true,
  }],
  ["GET", "/pm2-logs", []],

  // ---------- Assistente de IA ----------
  ["GET", "/assistente-ia/situacao", { online: true, modelo: "qwen2.5:7b", baixado: true }],
  ["POST", "/assistente-ia/perguntar", (req, corpo) =>
    typeof corpo?.pergunta === "string" && corpo.pergunta.trim()
      ? {
          resposta: "Temos **3003** clientes ativos.\n\n| Status | Total |\n|---|---|\n| Ativos | 3003 |",
          consultas: [{ ferramenta: "consultar", banco: "mkauth", sql: "SELECT COUNT(*) FROM sis_cliente LIMIT 100", linhas: 1 }],
          modelo: "qwen2.5:7b",
          ms: 1200,
        }
      : { invalido: "perguntar sem pergunta" }],
  ["POST", "/ServerLogs/AccessFile", (req, corpo) =>
    typeof corpo?.path === "string" ? { content: "linha 1\nlinha 2" } : { invalido: "AccessFile sem path" }],

  // ---------- WhatsApp ----------
  ["GET", "/whatsapp/assuntos", { assuntos: ["CANCELAMENTO PELA EMPRESA", "SEM CONEXAO"] }],
  ["GET", "/whatsapp/modelos", { modelos: [
    { nome: "cancelamento_pela_empresa", titulo: "Cancelamento pela empresa", assunto: "CANCELAMENTO PELA EMPRESA",
      parametros: ["{nome}", "{chamado}"], corpo: "Olá, {{1}}.\n\nFoi aberto o chamado nº {{2}}." },
    { nome: "bem_vindo", titulo: "Boas-vindas", parametros: [], corpo: null },
  ] }],
  ["GET", "/whatsapp/conversations", { conversations: [conversaWhatsapp] }],
  ["GET", "/whatsapp/Lastconversation", [conversaWhatsapp]],
  ["POST", "/whatsapp/conversation", (req, corpo) =>
    corpo?.id !== undefined && corpo?.id !== null && corpo?.id !== ""
      ? { conversations: [conversaWhatsapp] }
      : { invalido: "conversation sem id" }],
  ["GET", "/ClientAnalytics/ClientsWithoutQueue", []],
  ["GET", "/ClientAnalytics/Logs", []],
  ["GET", /^\/ClientAnalytics\/Monitor\/[^/]+$/, {
    monitor: { id: 1, pppoe: "cliente.teste", status: "encerrado", criado_em: `${HOJE}T12:00:00.000Z` },
    eventos: [],
  }],
  ["GET", "/servidores-acesso", []],
  ["GET", "/ServerLogs", []],
  // O caminho precisa chegar como texto (pegou um bug: a constante vinha de um
  // arquivo "use client" e o servidor mandava o corpo sem o path).
  ["POST", "/ServerLogs/FoldersRecursion", (req, corpo) =>
    typeof corpo?.path === "string" ? [] : { invalido: "FoldersRecursion sem path" }],
  ["GET", /^\/DosProtect\//, []],
];
