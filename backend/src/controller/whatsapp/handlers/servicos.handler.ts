import { validarCPF, verificaType } from "../utils/validation";
import { writeMessageLog } from "../utils/logging";
import { sendServiceEmail } from "../services/email.service";
import { deleteSession, saveSession } from "../services/session.service";
import ApiMkDataSource from "../../../database/API_MK";
import MkauthDataSource from "../../../database/MkauthSource";
import AppDataSource from "../../../database/DataSource";
import { ClientesEntities as Sis_Cliente } from "../../../entities/ClientesEntities";
import { SisPlano } from "../../../entities/SisPlano";
import { Faturas as Record } from "../../../entities/Faturas";
import Sessions from "../../../entities/APIMK/Sessions";
import { SolicitacaoServico } from "../../../entities/SolicitacaoServico";
import Pix from "../../Pix";
import ZapSign from "../../ZapSign";
import moment from "moment-timezone";
import { v4 as uuidv4 } from "uuid";
import {
  MensagensComuns,
  MensagemBotao,
  MensagemTermos,
  MensagemLista,
  MensagemFlowEndereco,
  MensagemFlowTrocaPlano,
  MensagemFlowWifiExtendido,
  MensagemFlowTrocaTitularidadeContato,
  MensagemFlowTrocaTitularidadeContratacao,
  MensagemFlowMudancaComodo,
  Finalizar,
  boasVindas,
  whatsappOutgoingQueue,
} from "../services/messaging.service";
import { url as waUrl, token as waToken } from "../config";
import {
  getPlanosDoSistema,
  getPlanosWifiExtendido,
} from "../services/plano.service";
import { criarChamadoMkauth } from "../services/chamado.service";
import { VALOR_STREAMER } from "../../../config/servicosAdicionais";
import {
  cobrancaProporcional,
  dataBR,
  reais,
  textoCobrancaProporcional,
} from "../../../services/cobrancaProporcional";
import {
  pedirAceiteTermoSva,
  precisaAceitarTermoSva,
} from "./termoSva.handler";
import {
  celularValido,
  emailValido,
  impedimentoPlanoComSva,
  impedimentoWatchTv,
} from "../../../services/streamingCadastro";
import { diasDeTesteUsados } from "../../../services/streamingTesteHistorico";

const FLOW_TROCA_TITULARIDADE_CONTATO =
  process.env.WA_FLOW_TROCA_TITULARIDADE_CONTATO ||
  process.env.WA_FLOW_TROCA_TITULARIDADE_CONTATO_ID ||
  "TROCA_TITULARIDADE_CONTATO";

const FLOW_TROCA_TITULARIDADE_CONTRATACAO =
  process.env.WA_FLOW_TROCA_TITULARIDADE_CONTRATACAO ||
  process.env.WA_FLOW_TROCA_TITULARIDADE_CONTRATACAO_ID ||
  "TROCA_TITULARIDADE_CONTRATACAO";

// --- Coleta de dados genérica ---
interface Pergunta {
  campo: string;
  pergunta: string;
}

function normalizarCelularWhatsapp(celular: string): string {
  const somenteNumeros = (celular || "").replace(/\D/g, "");
  if (somenteNumeros.startsWith("55") && somenteNumeros.length >= 12) {
    return somenteNumeros;
  }
  if (somenteNumeros.length === 10 || somenteNumeros.length === 11) {
    return `55${somenteNumeros}`;
  }
  return somenteNumeros;
}

async function coletarDados(
  celular: any,
  texto: any,
  session: any,
  type: any,
  perguntas: Pergunta[],
  mensagemInicial: string,
  onComplete: () => Promise<void>,
) {
  if (type !== "text" && type !== "interactive" && type !== undefined) {
    await MensagensComuns(
      celular,
      "*Desculpe* eu sou um Robô e não entendo áudios ou imagens 😞\n🙏🏻Por gentileza, Digite",
    );
    return;
  }

  if (!session.dadosCadastro || session.ultimaPergunta === null) {
    await MensagensComuns(celular, mensagemInicial);
    session.dadosCadastro = {};
    session.ultimaPergunta = perguntas[0].campo;
    await MensagensComuns(celular, perguntas[0].pergunta);
    return;
  }

  const ultimaPergunta = session.ultimaPergunta;
  if (ultimaPergunta) {
    if (ultimaPergunta === "cpf") {
      const cpfValido = validarCPF(texto);
      if (!cpfValido) {
        await MensagensComuns(
          celular,
          "❌ *CPF* inválido. Por favor, insira um *CPF* válido.",
        );
        return;
      }
    }

    session.dadosCadastro[ultimaPergunta] = texto;
    console.log(`Resposta para ${ultimaPergunta}:`, texto);
    console.log("Dados atualizados:", session.dadosCadastro);
  }

  const proximaPerguntaIndex =
    perguntas.findIndex((q) => q.campo === ultimaPergunta) + 1;

  if (proximaPerguntaIndex < perguntas.length) {
    const proximaPergunta = perguntas[proximaPerguntaIndex].pergunta;
    session.ultimaPergunta = perguntas[proximaPerguntaIndex].campo;
    console.log("Próxima pergunta:", proximaPergunta);
    await MensagensComuns(celular, proximaPergunta);
  } else {
    session.dadosCompleto = { ...session.dadosCadastro };
    session.dadosCadastro = null;
    session.ultimaPergunta = null;
    await onComplete();
  }
}

const perguntasBasicas: Pergunta[] = [
  { campo: "nome", pergunta: "➡️ Digite seu *nome completo*:" },
  { campo: "cpf", pergunta: "➡️ Digite seu *CPF/CNPJ*:" },
  { campo: "celular", pergunta: "➡️ Digite seu *Celular* com *DDD*:" },
];

async function gerarLancamentoServicoMudancaComodo(session: any) {
  const valor = process.env.SERVIDOR_HOMOLOGACAO === "true" ? 1 : 200;
  const cpf = (session.cpf || "").trim();
  const loginSessao = session.login;

  let cliente: Sis_Cliente | null = null;
  const clientesRepository = MkauthDataSource.getRepository(Sis_Cliente);

  if (loginSessao) {
    cliente = await clientesRepository.findOne({
      where: { login: loginSessao, cli_ativado: "s" },
    });
  }

  if (!cliente && cpf) {
    cliente = await clientesRepository.findOne({
      where: { cpf_cnpj: cpf.replace(/\s/g, ""), cli_ativado: "s" },
    });
  }

  if (!cliente) {
    return null;
  }

  const faturasRepository = MkauthDataSource.getRepository(Record);
  return await faturasRepository.save({
    login: cliente.login,
    nome: cliente.nome || cliente.login,
    tipo: "servicos",
    valor: valor.toFixed(2),
    datavenc: new Date(),
    processamento: new Date(),
    status: "aberto",
    recibo: `SRV-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
    obs: "Serviço: Mudança de Cômodo - Gerado automaticamente via WhatsApp Bot",
    valorger: "completo",
    aviso: "nao",
    imp: "nao",
    tipocob: "fat",
    cfop_lanc: "5307",
    referencia: moment().format("MM/YYYY"),
    uuid_lanc: uuidv4().slice(0, 16),
  });
}

async function salvarSolicitacaoMudancaComodo(
  session: any,
  dados: any,
  celularConversa: string,
) {
  const repo = AppDataSource.getRepository(SolicitacaoServico);
  const novaSolicitacao = new SolicitacaoServico();

  novaSolicitacao.servico = "Mudança de Cômodo";
  novaSolicitacao.login_cliente = session.login || "Desconhecido";
  novaSolicitacao.data_solicitacao = new Date();
  novaSolicitacao.assinado = false;
  novaSolicitacao.pago = false;
  novaSolicitacao.id_fatura = session.idFatura || null;
  novaSolicitacao.gratis =
    session.formaPagamento === "Grátis" ||
    session.formaPagamento === "Grátis (Fidelidade)"
      ? 1
      : 0;
  novaSolicitacao.dados = {
    ...dados,
    nome: session.nome || dados.nome || "Não informado",
    cpf: session.cpf || dados.cpf || "Não informado",
    email: session.email || dados.email || "financeiro@wiptelecom.com.br",
    telefone: session.celularCliente || celularConversa,
    telefone_conversa: celularConversa,
    login: session.login || "Não informado",
    endereco: session.endereco_comodo || "Não informado",
    rg: session.rg || "Não informado",
    forma_pagamento: session.formaPagamento || "Não informada",
    valor: session.formaPagamento === "Paga com Pix" ? "200.00" : "0.00",
    valor_plano: session.valor_plano_atual || "",
    bairro: session.bairro || "",
    cidade: session.cidade || "",
    estado: session.estado || "",
    cep: session.cep || "",
    plano: session.plano_comodo || "",
    vencimento: session.vencimento || "",
    termo: session.contrato_cliente || "",
  };

  return await repo.save(novaSolicitacao);
}

async function salvarSolicitacaoAlteracaoPlano(
  session: any,
  celularConversa: string,
) {
  const repo = AppDataSource.getRepository(SolicitacaoServico);
  const novaSolicitacao = new SolicitacaoServico();

  novaSolicitacao.servico = "Alteração de Plano";
  novaSolicitacao.login_cliente = session.login || "Desconhecido";
  novaSolicitacao.data_solicitacao = new Date();
  novaSolicitacao.assinado = false;
  novaSolicitacao.pago = true;
  novaSolicitacao.gratis = 1;
  novaSolicitacao.dados = {
    nome: session.nome || "Não informado",
    cpf: session.cpf || "Não informado",
    email: session.email || "financeiro@wiptelecom.com.br",
    telefone: session.celularCliente || celularConversa,
    telefone_conversa: celularConversa,
    login: session.login || "Não informado",
    endereco: session.endereco_troca_plano || "Não informado",
    numero: session.numero_troca_plano || "",
    bairro: session.bairro_troca_plano || "",
    cidade: session.cidade_troca_plano || "",
    estado: session.estado_troca_plano || "",
    cep: session.cep_troca_plano || "",
    vencimento: session.venc_troca_plano || "",
    termo: session.contrato_cliente || "",
    rg: session.rg || "Não informado",
    plano: session.planoEscolhido || "Não informado",
    // Plano combo: para onde vai o link de cadastro da Watch TV.
    celular_link_watch: session.celularLinkWatch || "",
    observacao: session.observacaoTrocaPlano || "",
    valor: "0.00",
    valor_plano: session.valor_plano_atual || "",
  };

  return await repo.save(novaSolicitacao);
}

async function salvarSolicitacaoWifiExtendido(
  session: any,
  celularConversa: string,
) {
  const repo = AppDataSource.getRepository(SolicitacaoServico);
  const novaSolicitacao = new SolicitacaoServico();

  novaSolicitacao.servico = "Wifi Extendido";
  novaSolicitacao.login_cliente = session.login || "Desconhecido";
  novaSolicitacao.data_solicitacao = new Date();
  novaSolicitacao.assinado = false;
  novaSolicitacao.pago = true;
  novaSolicitacao.gratis = 1;
  novaSolicitacao.dados = {
    nome: session.nome || "Não informado",
    cpf: session.cpf || "Não informado",
    email: session.email || "financeiro@wiptelecom.com.br",
    telefone: session.celularCliente || celularConversa,
    telefone_conversa: celularConversa,
    login: session.login || "Não informado",
    endereco: session.endereco_wifi_extendido || "Não informado",
    numero: session.numero_wifi_extendido || "",
    bairro: session.bairro_wifi_extendido || "",
    cidade: session.cidade_wifi_extendido || "",
    estado: session.estado_wifi_extendido || "",
    cep: session.cep_wifi_extendido || "",
    vencimento: session.venc_wifi_extendido || "",
    termo: session.contrato_cliente || "",
    rg: session.rg || "Não informado",
    plano: session.planoEscolhido || "Não informado",
    // Combo com streaming: para onde vai o link de cadastro da Watch TV.
    celular_link_watch: session.celularLinkWatch || "",
    observacao: session.observacaoWifiExtendido || "",
    valor: "0.00",
    valor_plano: session.valor_plano_atual || "",
  };

  return await repo.save(novaSolicitacao);
}

/**
 * Manda o link do documento que acompanha o contrato, quando existir.
 *
 * O plano combo gera dois documentos no ZapSign — o contrato do plano e o
 * Termo de Adesão SVA — e o cliente assina os dois. Sem esta mensagem ele
 * receberia só o primeiro link, e o termo ficaria pendente para sempre.
 */
async function enviarLinkDocumentoExtra(celular: any, zapResponse: any) {
  const extra = zapResponse?.documento_extra;
  if (!extra?.sign_url) return;
  await MensagensComuns(
    celular,
    `📄 *${extra.nome || "Documento adicional"}:* ${extra.sign_url}\n\n` +
      `Assine também este documento para concluirmos. 🚀`,
  );
}

// --- Watch TV (SVA) ---

/**
 * Quanto entra na próxima fatura pela Watch TV contratada agora.
 *
 * Mesma função usada pelo site: o cliente ouve o mesmo valor nos dois canais.
 */
async function cobrancaWatchTv(session: any) {
  // Dias de teste grátis entram na conta: quem testou e ficou já usou o
  // serviço nesses dias.
  const login = String(session.login_watch_tv || session.login || "").trim();
  return cobrancaProporcional(
    VALOR_STREAMER,
    Number(session.venc_watch_tv) || 1,
    new Date(),
    await diasDeTesteUsados(login),
  );
}

/**
 * Solicitação de contratação da Watch TV.
 *
 * O Contrato de SVA é gerado logo depois, em concluirWatchTv, e vai ao
 * cliente na própria conversa. O Termo de Adesão SVA não entra aqui: ele
 * acompanha o plano combo no cadastro, junto do contrato do plano.
 */
async function salvarSolicitacaoWatchTv(session: any, celularConversa: string) {
  const repo = AppDataSource.getRepository(SolicitacaoServico);
  const nova = new SolicitacaoServico();
  const proporcional = await cobrancaWatchTv(session);

  nova.servico = "Watch TV";
  nova.login_cliente = session.login || "Desconhecido";
  nova.data_solicitacao = new Date();
  nova.assinado = false;
  nova.pago = false;
  nova.gratis = 0;
  nova.dados = {
    nome: session.nome || "Não informado",
    cpf: session.cpf || "Não informado",
    email: session.email || "",
    telefone: session.celularCliente || celularConversa,
    telefone_conversa: celularConversa,
    login: session.login || "Não informado",
    endereco: session.endereco_watch_tv || "Não informado",
    numero: session.numero_watch_tv || "",
    bairro: session.bairro_watch_tv || "",
    cidade: session.cidade_watch_tv || "",
    estado: session.estado_watch_tv || "",
    cep: session.cep_watch_tv || "",
    vencimento: session.venc_watch_tv || "",
    termo: session.contrato_cliente || "",
    rg: session.rg || "Não informado",
    plano: session.plano_watch_tv || "Não informado",
    // Contato do aplicativo: por padrão o mesmo do cadastro, e o atendimento
    // ajusta na tela se o cliente pedir outro.
    // Informados pelo cliente no atendimento; o cadastro é só o fallback.
    email_watch: session.email_watch || session.email || "",
    celular_watch:
      session.celular_watch || session.celularCliente || celularConversa,
    // Para onde vai o link de cadastro da Watch TV, pedido logo acima.
    celular_link_watch: session.celular_watch || "",
    // Sem Pix: a assinatura entra na mensalidade. O que se registra é o
    // proporcional aos dias até o próximo vencimento, para o atendimento
    // lançar na fatura — mesma conta que o site faz.
    forma_pagamento: "proxima_fatura",
    valor: reais(VALOR_STREAMER),
    valor_sva: reais(VALOR_STREAMER),
    valor_proporcional: reais(proporcional.valor),
    dias_proporcional: String(proporcional.dias),
    vencimento_proporcional: dataBR(proporcional.vencimento),
    cobranca_proporcional: textoCobrancaProporcional(proporcional),
    valor_plano: session.valor_plano_atual || "",
  };

  return repo.save(nova);
}

/** Guarda os dados do cadastro escolhido na sessão. */
function aplicarCadastroWatchTv(session: any, cliente: any, cpf: string) {
  session.login = cliente.login;
  session.nome = cliente.nome;
  session.email = cliente.email;
  session.rg = cliente.rg;
  session.celularCliente = cliente.celular;
  session.endereco_watch_tv = cliente.endereco || "";
  session.numero_watch_tv = cliente.numero || "";
  session.bairro_watch_tv = cliente.bairro || "";
  session.cidade_watch_tv = cliente.cidade || "";
  session.estado_watch_tv = cliente.estado || "";
  session.cep_watch_tv = cliente.cep || "";
  session.venc_watch_tv = cliente.venc || "";
  session.contrato_cliente = cliente.termo || "";
  session.plano_watch_tv = cliente.plano || "";
  session.dadosCompleto = {
    nome: cliente.nome,
    cpf,
    email: cliente.email,
    rg: cliente.rg,
    celular: cliente.celular,
    login: cliente.login,
    endereco: `${cliente.endereco}, ${cliente.numero}`,
  };
}

/**
 * Pergunta o contato de acesso antes de fechar o pedido.
 *
 * É com esse e-mail e celular que a conta da Watch TV é criada — só que
 * depois da assinatura, porque é a criação da conta que dispara o e-mail de
 * boas-vindas e não faz sentido liberar antes de o contrato existir.
 */
async function pedirContatoWatchTv(celular: any, session: any) {
  session.watchTvStep = "ask_email";
  await MensagensComuns(
    celular,
    `📺 Cadastro selecionado: *${session.login}*

` + `📧 Qual *e-mail* você quer usar para entrar no aplicativo da Watch TV?`,
  );
}

/** Fecha o pedido: grava a solicitação e abre o chamado no cadastro. */
async function concluirWatchTv(celular: any, session: any) {
  const solicitacao = await salvarSolicitacaoWatchTv(session, celular);
  const proporcional = await cobrancaWatchTv(session);

  const resumo =
    `Contratação da Watch TV solicitada pelo WhatsApp.\n\n` +
    `Cliente: ${session.nome || "-"}\n` +
    `Login: ${session.login || "-"}\n` +
    `CPF/CNPJ: ${session.cpf || "-"}\n` +
    `Endereço: ${session.endereco_watch_tv || "-"}, ${session.numero_watch_tv || "-"}\n` +
    `Assinatura: R$ ${reais(VALOR_STREAMER)} por mês, na mensalidade.\n` +
    `Cobrança: ${textoCobrancaProporcional(proporcional)}\n\n` +
    `O Contrato de SVA foi enviado ao cliente pelo WhatsApp; o proporcional ` +
    `entra na fatura pelo atendimento.`;

  try {
    await criarChamadoMkauth(
      "CONTRATACAO WATCH TV",
      session,
      resumo,
      solicitacao,
    );
  } catch (e: any) {
    // A solicitação já está salva: o atendimento vê na tela mesmo sem chamado.
    console.error("[WatchTV] Falha ao abrir o chamado:", e?.message || e);
  }

  // O Contrato de SVA sai aqui mesmo, na conversa aberta (texto, sem
  // template). Se o ZapSign falhar, o atendimento envia pela tela de
  // solicitações ("Enviar assinatura"), que reaproveita o mesmo documento.
  let signUrl: string | null = null;
  try {
    const zapResponse = await ZapSign.createContratoSva(solicitacao.dados);
    signUrl = zapResponse?.signers?.[0]?.sign_url ?? null;
    if (signUrl) {
      solicitacao.token_zapsign = zapResponse.token;
      solicitacao.dados = { ...solicitacao.dados, sign_url: signUrl };
      await AppDataSource.getRepository(SolicitacaoServico).save(solicitacao);
    }
    if (signUrl) {
      await MensagensComuns(
        celular,
        `✅ *Pedido registrado!*\n\n` +
          `💰 Não há nada a pagar agora: a assinatura entra na sua mensalidade.\n\n` +
          `📄 *Assine o Contrato de SVA para liberarmos a Watch TV:* ${signUrl}\n\n` +
          `Assim que você assinar, enviamos o link para criar a sua conta. 🚀`,
      );
      await enviarLinkDocumentoExtra(celular, zapResponse);
    }
  } catch (e: any) {
    // A resposta do ZapSign diz o motivo (template, campo, token); fica no
    // log e na solicitação, para o atendimento ver na tela.
    const motivo = e?.response?.data
      ? JSON.stringify(e.response.data)
      : e?.message || String(e);
    console.error(
      `[WatchTV] Falha ao gerar o Contrato de SVA da solicitação ${solicitacao.id}:`,
      motivo,
    );
    try {
      solicitacao.dados = {
        ...solicitacao.dados,
        contrato_erro: { data: new Date().toISOString(), motivo },
      };
      await AppDataSource.getRepository(SolicitacaoServico).save(solicitacao);
    } catch {
      // Sem gravar o motivo, o log acima ainda tem.
    }
  }

  if (!signUrl) {
    await MensagensComuns(
      celular,
      `✅ *Pedido registrado!*\n\nNão conseguimos gerar o *Contrato de SVA* ` +
        `agora; nossa equipe envia o link para assinar por aqui em instantes.\n\n` +
        `💰 Não há nada a pagar agora: a assinatura entra na sua mensalidade.`,
    );
  }

  // Pela marca, não por deleteSession: a fila grava a sessão depois do
  // handler e a traria de volta parada em "ask_celular" (pedido em dobro).
  session._deleted = true;
}

/**
 * Watch TV: pede o CPF, mostra os cadastros para o cliente escolher em qual
 * quer o serviço e envia o pedido para a tela de solicitações.
 */
/**
 * Manda a lista de cadastros do cliente.
 *
 * Todos aparecem, inclusive os que já têm o serviço — esconder um endereço
 * faria o cliente procurar o que sumiu. Quem já tem vai marcado na descrição
 * e, se for tocado, a lista volta.
 */
async function enviarListaWatchTv(celular: any, session: any, titulo: string) {
  // A lista de 10 é o teto do WhatsApp; acima disso a mensagem é recusada.
  const linhas = (session.structuredDataWatchTv || [])
    .slice(0, 10)
    .map((c: any) => ({
      id: `watchtv_${c.index}`,
      title: c.titulo,
      // O aviso vai na própria linha: o cliente vê antes de tocar.
      description: (c.jaTem
        ? `JÁ TEM A WATCH TV — ${c.endereco || ""}, ${c.numero || ""}`
        : `${c.endereco || ""}, ${c.numero || ""} - ${c.bairro || ""}`
      ).slice(0, 72),
    }));

  await MensagemLista(celular, titulo, {
    sections: [{ title: "Seus cadastros", rows: linhas }],
  });
  await MensagensComuns(celular, "👉🏻 Caso queira cancelar digite *início*");
}

export async function iniciarWatchTv(
  celular: any,
  texto: any,
  session: any,
  _type: any,
) {
  if (!session.watchTvStep) {
    session.watchTvStep = "ask_cpf";
    // O preço vem antes do CPF: o cliente decide se quer seguir sabendo
    // quanto custa, em vez de descobrir só no fim.
    await MensagensComuns(
      celular,
      `📺 *Watch TV*\n\nO streaming da Wip por *R$ ${VALOR_STREAMER.toFixed(2).replace(".", ",")}* ` +
        `por mês, cobrado junto da sua mensalidade.\n\n` +
        `Para contratar, digite o *CPF/CNPJ* do titular do cadastro.`,
    );
    return;
  }

  if (session.watchTvStep === "ask_cpf") {
    const cpf = texto.replace(/[^\d]+/g, "");

    if (!validarCPF(texto) && cpf.length !== 14 && cpf.length !== 11) {
      await MensagensComuns(
        celular,
        "❌ *CPF/CNPJ* inválido. Por favor, verifique e digite novamente.",
      );
      return;
    }

    session.cpf = cpf;
    const cadastros = await MkauthDataSource.getRepository(Sis_Cliente).find({
      select: {
        id: true,
        nome: true,
        endereco: true,
        login: true,
        numero: true,
        bairro: true,
        cidade: true,
        estado: true,
        cep: true,
        venc: true,
        termo: true,
        email: true,
        rg: true,
        cpf_cnpj: true,
        celular: true,
        plano: true,
      },
      where: { cpf_cnpj: cpf, cli_ativado: "s" },
    });

    if (cadastros.length === 0) {
      await MensagensComuns(
        celular,
        "🙁 Seu cadastro *não* foi *encontrado*, verifique se digitou corretamente o seu *CPF/CNPJ* ou digite *início* para voltar.",
      );
      return;
    }

    // A Watch TV é única por cadastro. Os que já têm continuam na lista, mas
    // marcados: esconder um endereço faria o cliente achar que sumiu.
    const jaTem = new Map<string, boolean>();
    for (const c of cadastros) {
      jaTem.set(String(c.login), !!(await impedimentoWatchTv(c.login)));
    }
    const elegiveis = cadastros.filter((c) => !jaTem.get(String(c.login)));

    if (elegiveis.length === 0) {
      await MensagensComuns(
        celular,
        `📺 *${cadastros.length > 1 ? "Todos os seus cadastros já têm a Watch TV" : "Você já tem a Watch TV"}*

` +
          `Se estiver com dificuldade para acessar, fale com o nosso atendimento.

` +
          `Digite *início* para voltar ao menu.`,
      );
      session._deleted = true;
      return;
    }

    if (cadastros.length > 1) {
      let indice = 1;
      session.structuredDataWatchTv = cadastros.map((c) => ({
        index: indice++,
        // O título é o que volta do WhatsApp quando o cliente toca na opção,
        // e o limite dele é 24 caracteres — por isso é o identificador.
        titulo: String(c.login || "").slice(0, 24),
        jaTem: !!jaTem.get(String(c.login)),
        nome: c.nome,
        endereco: c.endereco,
        login: c.login,
        numero: c.numero,
        bairro: c.bairro,
        cidade: c.cidade,
        estado: c.estado,
        cep: c.cep,
        venc: c.venc,
        termo: c.termo,
        plano: c.plano,
        email: c.email,
        rg: c.rg,
        celular: c.celular,
      }));
      session.watchTvStep = "select_address";

      await enviarListaWatchTv(
        celular,
        session,
        "🔍 Encontramos mais de um cadastro. Toque abaixo e escolha em qual deseja a *Watch TV*.",
      );
      return;
    }

    aplicarCadastroWatchTv(session, cadastros[0], cpf);
    await pedirContatoWatchTv(celular, session);
    return;
  }

  if (session.watchTvStep === "ask_email") {
    const email = String(texto || "").trim();
    if (!emailValido(email)) {
      await MensagensComuns(
        celular,
        "❌ E-mail inválido. Digite no formato *nome@provedor.com*.",
      );
      return;
    }
    session.email_watch = email;
    session.watchTvStep = "ask_celular";
    // Este celular recebe o link de cadastro da Watch TV quando o serviço
    // ficar pronto (template watch_tv_cadastro).
    await MensagemBotao(
      celular,
      `📧 Anotado: *${email}*\n\n` +
        `📱 Assim que a Watch TV estiver pronta, enviamos pelo WhatsApp o ` +
        `*link para você criar a sua conta*. Para qual *celular com DDD* ` +
        `devemos mandar?\n\nOu toque abaixo para usar este mesmo número.`,
      "Usar este número",
    );
    return;
  }

  if (session.watchTvStep === "ask_celular") {
    // Sem o 55: o mesmo formato do celular informado no cadastro.
    const cel = String(
      String(texto || "").trim().toLowerCase() === "usar este número"
        ? celular
        : texto,
    )
      .replace(/\D/g, "")
      .replace(/^55(?=\d{10,11}$)/, "");
    if (!celularValido(cel)) {
      await MensagemBotao(
        celular,
        "❌ Celular inválido. Digite com DDD, por exemplo *14999998888*.\n\n" +
          "Ou toque abaixo para usar este mesmo número.",
        "Usar este número",
      );
      return;
    }
    session.celular_watch = cel;
    await concluirWatchTv(celular, session);
    return;
  }

  if (session.watchTvStep === "select_address") {
    const t = String(texto || "").toLowerCase();
    if (t === "inicio" || t === "início") {
      session._deleted = true;
      await MensagensComuns(celular, "Tudo bem, voltamos ao início. 👋");
      return;
    }

    const lista = session.structuredDataWatchTv || [];
    const escolhido = String(texto || "").trim();

    // A resposta da lista chega como o título da linha (o PPPoE). O número
    // digitado continua valendo para quem responde por texto.
    const cadastro =
      lista.find(
        (c: any) => String(c.titulo).toUpperCase() === escolhido.toUpperCase(),
      ) || lista.find((c: any) => c.index === Number(escolhido));

    if (!cadastro) {
      await MensagensComuns(
        celular,
        "❌ Não identifiquei esse cadastro. Toque em *Ver opções* na mensagem acima e escolha um da lista, ou digite *início* para cancelar.",
      );
      return;
    }

    // Escolheu um cadastro que já tem: avisa e devolve a lista, em vez de
    // encerrar o atendimento — o outro endereço ainda pode ser contratado.
    if (await impedimentoWatchTv(cadastro.login)) {
      await enviarListaWatchTv(
        celular,
        session,
        `📺 O cadastro *${cadastro.login}* já tem a Watch TV. Escolha outro abaixo.`,
      );
      return;
    }

    aplicarCadastroWatchTv(session, cadastro, session.cpf);
    await pedirContatoWatchTv(celular, session);
    return;
  }
}

// --- Mudança de Cômodo ---
export async function iniciarMudancaComodo(
  celular: any,
  texto: any,
  session: any,
  type: any,
) {
  if (type !== "text" && type !== "interactive" && type !== undefined) {
    await MensagensComuns(
      celular,
      "*Desculpe* eu sou um Robô e não entendo áudios ou imagens 😞\n🙏🏻Por gentileza, Digite",
    );
    return;
  }

  if (!session.mudancaComodoStep) {
    session.mudancaComodoStep = "ask_cpf";
    await MensagensComuns(
      celular,
      "Para iniciar a mudança de cômodo, por favor digite o seu *CPF/CNPJ*:",
    );
    session.stage = "mudanca_comodo";
    return;
  }

  if (session.mudancaComodoStep === "ask_cpf") {
    const cpf = texto.replace(/[^\d]+/g, "");
    const cpfValido = validarCPF(texto);

    if (!cpfValido && cpf.length !== 14 && cpf.length !== 11) {
      await MensagensComuns(
        celular,
        "❌ *CPF/CNPJ* inválido. Por favor, verifique e digite novamente.",
      );
      return;
    }

    session.cpf = cpf;
    const sis_cliente = await MkauthDataSource.getRepository(Sis_Cliente).find({
      select: {
        id: true,
        nome: true,
        endereco: true,
        login: true,
        numero: true,
        termo: true,
        email: true,
        rg: true,
        cpf_cnpj: true,
        celular: true,
        plano: true,
        bairro: true,
        cidade: true,
        estado: true,
        cep: true,
        venc: true,
      },
      where: { cpf_cnpj: cpf, cli_ativado: "s" },
    });

    if (sis_cliente.length > 1) {
      let currentIndex = 1;
      const structuredData = sis_cliente.map((client) => ({
        index: currentIndex++,
        id: Number(client.id),
        nome: client.nome,
        endereco: client.endereco,
        login: client.login,
        numero: client.numero,
        termo: client.termo,
        plano: client.plano,
        cpf,
        email: client.email,
        rg: client.rg,
        celular: client.celular,
        bairro: client.bairro,
        cidade: client.cidade,
        estado: client.estado,
        cep: client.cep,
        venc: client.venc,
      }));

      session.structuredDataComodo = structuredData;
      session.mudancaComodoStep = "select_address";

      let messageText =
        "🔍 Encontramos mais de um *Cadastro!* Digite o *Número* para o qual deseja realizar a Mudança de Cômodo 👇🏻\n\n";
      structuredData.forEach((client) => {
        messageText += `*${client.index}* Nome: ${client.nome}, Endereço: ${client.endereco} N: ${client.numero}\n\n`;
      });
      messageText += "👉🏻 Caso queira cancelar digite *início*";

      await MensagensComuns(celular, messageText);
      return;
    }

    if (sis_cliente.length === 1) {
      session.login = sis_cliente[0].login;
      session.nome = sis_cliente[0].nome;
      session.email = sis_cliente[0].email;
      session.rg = sis_cliente[0].rg;
      session.endereco_comodo = `${sis_cliente[0].endereco}, ${sis_cliente[0].numero}`;
      session.contrato_cliente = sis_cliente[0].termo || "";
      session.celularCliente = sis_cliente[0].celular;
      session.bairro = sis_cliente[0].bairro || "";
      session.cidade = sis_cliente[0].cidade || "";
      session.estado = sis_cliente[0].estado || "";
      session.cep = sis_cliente[0].cep || "";
      session.vencimento = sis_cliente[0].venc || "";
      session.plano_comodo = sis_cliente[0].plano || "";
      const _planoComodoSingle = sis_cliente[0].plano
        ? await MkauthDataSource.getRepository(SisPlano).findOne({
            where: { nome: sis_cliente[0].plano },
          })
        : null;
      session.valor_plano_atual = _planoComodoSingle?.valor || "0,00";
      session.dadosCompleto = {};

      await MensagemTermos(
        celular,
        "Termos Mudança de Cômodo",
        "📄 Para dar *continuidade*, é preciso que *leia* o *Termo* abaixo e escolha como deseja seguir com a solicitação.",
        "Ler Termos",
        "https://wipdiversos.wiptelecomunicacoes.com.br/doc/mudanca_comodo",
      );
      await MensagemBotao(
        celular,
        "📝 Este serviço pode ser realizado de 2 formas: *Grátis* renovação contratual 12 meses ou *Paga* via Pix.",
        "Grátis",
        "Paga",
      );
      session.stage = "choose_type_comodo";
      return;
    }

    await MensagensComuns(
      celular,
      "🙁 Seu cadastro *não* foi *encontrado*, verifique se digitou corretamente o seu *CPF/CNPJ* ou digite *início* para voltar.",
    );
    return;
  }

  if (session.mudancaComodoStep === "select_address") {
    if (texto.toLowerCase() === "inicio" || texto.toLowerCase() === "início") {
      session.mudancaComodoStep = undefined;
      session.structuredDataComodo = undefined;
      session.login = undefined;
      session.endereco_comodo = undefined;
      await boasVindas(celular);
      await MensagemBotao(
        celular,
        "Escolha um Botão",
        "Boleto/Pix",
        "Serviços/Contratação",
        "Falar com Atendente",
      );
      session.stage = "options_start";
      return;
    }

    const selectedIndex = parseInt(texto, 10) - 1;

    if (
      !isNaN(selectedIndex) &&
      selectedIndex >= 0 &&
      selectedIndex < session.structuredDataComodo.length
    ) {
      const selectedClient = session.structuredDataComodo[selectedIndex];
      session.login = selectedClient.login;
      session.nome = selectedClient.nome;
      session.email = selectedClient.email;
      session.rg = selectedClient.rg;
      session.endereco_comodo = `${selectedClient.endereco}, ${selectedClient.numero}`;
      session.contrato_cliente = selectedClient.termo || "";
      session.celularCliente = selectedClient.celular;
      session.bairro = selectedClient.bairro || "";
      session.cidade = selectedClient.cidade || "";
      session.estado = selectedClient.estado || "";
      session.cep = selectedClient.cep || "";
      session.vencimento = selectedClient.venc || "";
      session.plano_comodo = selectedClient.plano || "";
      const _planoComodoSelected = selectedClient.plano
        ? await MkauthDataSource.getRepository(SisPlano).findOne({
            where: { nome: selectedClient.plano },
          })
        : null;
      session.valor_plano_atual = _planoComodoSelected?.valor || "0,00";
      session.dadosCompleto = {};

      await MensagemTermos(
        celular,
        "Termos Mudança de Cômodo",
        "📄 Para dar *continuidade*, é preciso que *leia* o *Termo* abaixo e escolha como deseja seguir com a solicitação.",
        "Ler Termos",
        "https://wipdiversos.wiptelecomunicacoes.com.br/doc/mudanca_comodo",
      );
      await MensagemBotao(
        celular,
        "📝 Este serviço pode ser realizado de 2 formas: *Grátis* renovação contratual 12 meses ou *Paga* via Pix.",
        "Grátis",
        "Paga",
      );
      session.stage = "choose_type_comodo";
      return;
    }

    await MensagensComuns(
      celular,
      "⚠️ Opção *inválida*, por favor digite o número correto da opção desejada.",
    );
    return;
  }

  if (session.mudancaComodoStep === "flow") {
    try {
      const payload = JSON.parse(texto);
      if (payload.flow_token) {
        let dadosFlow = session.dadosCadastro;
        try {
          const dbSession = await ApiMkDataSource.getRepository(
            Sessions,
          ).findOne({
            where: { celular },
          });
          if (dbSession && dbSession.dados) {
            dadosFlow = dbSession.dados.dadosCadastro;
            session.dadosCadastro = dadosFlow;
          }
        } catch (e) {
          console.error("Erro ao recarregar sessão (Cômodo):", e);
        }

        if (!dadosFlow || Object.keys(dadosFlow).length === 0) {
          const observacao =
            payload.observacao || payload.nome || payload.descricao || "";
          dadosFlow = { observacao };
          session.dadosCadastro = dadosFlow;
        }

        const dadosSolicitacao = {
          nome: session.nome,
          cpf: session.cpf,
          login: session.login,
          email: session.email,
          rg: session.rg,
          endereco: session.endereco_comodo,
          celular: session.celularCliente,
          termo: session.contrato_cliente || "",
          bairro: session.bairro || "",
          cidade: session.cidade || "",
          estado: session.estado || "",
          cep: session.cep || "",
          vencimento: session.vencimento || "",
          plano: session.plano_comodo || "",
          valor_plano: session.valor_plano_atual || "",
          observacao: dadosFlow?.observacao || "Sem observação",
        };

        const resumoMudanca =
          `🧱 *Nova Solicitação de Mudança de Cômodo*\n\n` +
          `👤 *Nome:* ${dadosSolicitacao.nome}\n` +
          `📄 *CPF:* ${dadosSolicitacao.cpf}\n` +
          `📱 *Celular:* ${dadosSolicitacao.celular}\n` +
          `🔑 *Login Escolhido:* ${dadosSolicitacao.login}\n` +
          `📍 *Endereço:* ${dadosSolicitacao.endereco}\n` +
          `📝 *Observação:* ${dadosSolicitacao.observacao}\n` +
          `💰 *Forma de Pagamento:* ${session.formaPagamento || "Não informada"}`;

        const resumoEmailHtml =
          `<h3>Solicitação de Mudança de Cômodo</h3>` +
          `<p><b>Nome:</b> ${dadosSolicitacao.nome}</p>` +
          `<p><b>CPF:</b> ${dadosSolicitacao.cpf}</p>` +
          `<p><b>Celular:</b> ${dadosSolicitacao.celular}</p>` +
          `<p><b>Login Escolhido:</b> ${dadosSolicitacao.login}</p>` +
          `<p><b>Endereço:</b> ${dadosSolicitacao.endereco}</p>` +
          `<p><b>Observação:</b> ${dadosSolicitacao.observacao}</p>` +
          `<p><b>Forma de Pagamento:</b> ${session.formaPagamento || "Não informada"}</p>`;

        try {
          sendServiceEmail(resumoEmailHtml);
        } catch (e) {
          console.error("Erro ao enviar email de mudança de cômodo:", e);
        }

        let lancamento = null;
        if (session.formaPagamento === "Paga com Pix") {
          try {
            lancamento = await gerarLancamentoServicoMudancaComodo(session);
            if (lancamento) {
              session.idFatura = lancamento.id;
            }
          } catch (e) {
            console.error("Erro ao gerar lançamento da mudança de cômodo:", e);
          }
        }

        let solicitacaoSalva: SolicitacaoServico | null = null;
        try {
          solicitacaoSalva = await salvarSolicitacaoMudancaComodo(
            session,
            dadosSolicitacao,
            celular,
          );
        } catch (e) {
          console.error("Erro ao salvar solicitação de mudança de cômodo:", e);
        }

        try {
          await criarChamadoMkauth(
            "MUDANCA DE COMODO",
            session,
            resumoMudanca,
            solicitacaoSalva,
          );
        } catch (e) {
          console.error(
            "[Chamado] Erro ao criar chamado de mudança de cômodo:",
            e,
          );
        }

        await Finalizar(resumoMudanca, celular, true, undefined, solicitacaoSalva, dadosSolicitacao.nome);

        if (session.formaPagamento === "Paga com Pix" && lancamento) {
          try {
            const pixController = new Pix();
            const pixData = await pixController.gerarPixServico({
              idLancamento: lancamento.id,
              valor: lancamento.valor,
              pppoe: lancamento.login,
              cpf: session.cpf || dadosSolicitacao.cpf,
            });

            await MensagensComuns(
              celular,
              "✅ Solicitação registrada! Assim que o pagamento for confirmado, nossa equipe irá agendar a sua Mudança de Cômodo. Obrigado pela confiança! 👍",
            );
            await MensagensComuns(
              celular,
              `✨ *Aqui está seu PIX para pagamento da Mudança de Cômodo:*\n\n💰 *Valor:* R$ ${lancamento.valor}\n\n🔗 *Link para QR Code:* ${pixData.link}`,
            );
          } catch (e) {
            console.error("Erro ao gerar PIX da mudança de cômodo:", e);
            await MensagensComuns(
              celular,
              "✅ Recebemos a sua solicitação!\nEntraremos em contato em breve para concluir o envio da cobrança. Obrigado pela confiança!",
            );
          }
          // Sessão encerrada: o pagamento será confirmado pelo webhook do Pix,
          // não há mais interação esperada do usuário aqui.
          session._deleted = true;
        } else {
          try {
            const payloadZap = {
              ...(solicitacaoSalva?.dados || dadosSolicitacao),
              valor: "0.00",
            };
            const zapResponse = await ZapSign.createContractMudancaComodo(
              payloadZap as any,
            );
            const zapSignUrl = zapResponse.signers[0].sign_url;

            if (solicitacaoSalva) {
              solicitacaoSalva.token_zapsign = zapResponse.token;
              await AppDataSource.getRepository(SolicitacaoServico).save(
                solicitacaoSalva,
              );
            }

            await MensagensComuns(
              celular,
              "✅ Recebemos a sua solicitação!\nAqui está o link com Termo de Mudança de Cômodo para assinatura. Obrigado pela confiança!",
            );
            await MensagensComuns(
              celular,
              `📄 *Aqui está o seu Link de Assinatura:* ${zapSignUrl}\n\nPor favor, *Assine* para formalizarmos o serviço! 🚀`,
            );
            session.stage = "awaiting_signature_link";
          } catch (e) {
            console.error(
              "Erro ao gerar link de assinatura da mudança de cômodo grátis:",
              e,
            );
            await MensagensComuns(
              celular,
              "✅ Recebemos a sua solicitação!\nEntraremos em contato em breve para enviar o link com Termo de Mudança de Cômodo. Obrigado pela confiança!",
            );
            session.stage = "awaiting_signature_link";
          }
        }

        session.mudancaComodoStep = null;
        session.dadosCadastro = null;
        return;
      }
    } catch (e) {
      await MensagensComuns(
        celular,
        "📋 Por favor, preencha o *formulário* acima para continuar.",
      );
    }
  }
}

// --- Wifi Estendido ---
export async function iniciarWifiEstendido(
  celular: any,
  texto: any,
  session: any,
  type: any,
) {
  await coletarDados(
    celular,
    texto,
    session,
    type,
    perguntasBasicas,
    "🔤 Pronto, agora vamos coletar todos os *Dados* para realizar o Wifi Estendido",
    async () => {
      await MensagemTermos(
        celular,
        "Finalizando....",
        `*Em breve, enviaremos o link para assinatura dos demais documentos, para formalização do contrato.*\nEnquanto isso, leia o contrato de SCM, padrão entre o provedor e todos os clientes, devidamente registrado em cartório.`,
        "Ler o contrato",
        "https://wipdiversos.wiptelecomunicacoes.com.br/doc/contrato",
      );
      await MensagemBotao(celular, "Escolha a Opção", "Sim Concordo", "Não");
      session.stage = "choose_est";
    },
  );
}

// --- Alteração de Titularidade ---
async function selecionarCadastroTitularidade(
  celular: any,
  session: any,
  cliente: any,
) {
  session.login = cliente.login;
  session.nome = cliente.nome;
  session.email = cliente.email;
  session.rg = cliente.rg;
  session.contrato_cliente = cliente.termo || "";
  session.celularCliente = cliente.celular;
  const _planoTitularidade = cliente.plano
    ? await MkauthDataSource.getRepository(SisPlano).findOne({
        where: { nome: cliente.plano },
      })
    : null;
  session.valor_plano_atual = _planoTitularidade?.valor || "0,00";
  session.dadosCompleto = {
    nome: cliente.nome,
    cpf: session.cpf,
    email: cliente.email,
    rg: cliente.rg,
    celular: cliente.celular,
    login: cliente.login,
    endereco: `${cliente.endereco}, ${cliente.numero}`,
    bairro: cliente.bairro || "",
    cidade: cliente.cidade || "",
    estado: cliente.estado || "",
    cep: cliente.cep || "",
    plano: cliente.plano || "",
    vencimento: cliente.venc || "",
  };
  await MensagemTermos(
    celular,
    "Termos Alteração de Titularidade",
    "📄 Para dar *continuidade*, leia o *Termo de Alteração de Titularidade* abaixo e em seguida informe os dados de contato da pessoa que receberá a titularidade.",
    "Ler Termos",
    "https://wipdiversos.wiptelecomunicacoes.com.br/doc/troca_de_titularidade",
  );
  session.stage = "awaiting_troca_titularidade_contato_flow";
  await saveSession(celular, session);
  await MensagemFlowTrocaTitularidadeContato(
    celular,
    FLOW_TROCA_TITULARIDADE_CONTATO,
    "📱 Informar Contato",
  );
}

export async function iniciarTrocaTitularidade(
  celular: any,
  texto: any,
  session: any,
  type: any,
) {
  if (type !== "text" && type !== "interactive" && type !== undefined) {
    await MensagensComuns(
      celular,
      "*Desculpe* eu sou um Robô e não entendo áudios ou imagens 😞\n🙏🏻Por gentileza, Digite",
    );
    return;
  }

  if (!session.trocaTitularidadeStep) {
    session.trocaTitularidadeStep = "ask_cpf";
    await MensagensComuns(
      celular,
      "Para iniciar a alteração de titularidade, por favor digite o seu *CPF/CNPJ* (do titular atual):",
    );
    session.stage = "troca_titularidade";
    return;
  }

  if (session.trocaTitularidadeStep === "ask_cpf") {
    const cpf = texto.replace(/[^\d]+/g, "");
    const cpfValido = validarCPF(texto);

    if (!cpfValido && cpf.length !== 14 && cpf.length !== 11) {
      await MensagensComuns(
        celular,
        "❌ *CPF/CNPJ* inválido. Por favor, verifique e digite novamente.",
      );
      return;
    }

    session.cpf = cpf;
    const sis_cliente = await MkauthDataSource.getRepository(Sis_Cliente).find({
      select: {
        id: true,
        nome: true,
        endereco: true,
        login: true,
        numero: true,
        termo: true,
        email: true,
        rg: true,
        cpf_cnpj: true,
        celular: true,
        plano: true,
        bairro: true,
        cidade: true,
        estado: true,
        cep: true,
        venc: true,
      },
      where: { cpf_cnpj: cpf, cli_ativado: "s" },
    });

    if (sis_cliente.length > 1) {
      let currentIndex = 1;
      const structuredData = sis_cliente.map((client) => ({
        index: currentIndex++,
        id: Number(client.id),
        nome: client.nome,
        endereco: client.endereco,
        login: client.login,
        numero: client.numero,
        termo: client.termo,
        plano: client.plano,
        cpf,
        email: client.email,
        rg: client.rg,
        celular: client.celular,
        bairro: client.bairro || "",
        cidade: client.cidade || "",
        estado: client.estado || "",
        cep: client.cep || "",
        venc: client.venc || "",
      }));

      session.structuredDataTitularidade = structuredData;
      session.trocaTitularidadeStep = "select_cadastro";

      let messageText =
        "🔍 Encontramos mais de um *Cadastro!* Digite o *Número* para o qual deseja realizar a Alteração de Titularidade 👇🏻\n\n";
      structuredData.forEach((client) => {
        messageText += `*${client.index}* Nome: ${client.nome}, Endereço: ${client.endereco} N: ${client.numero}\n\n`;
      });
      messageText += "👉🏻 Caso queira cancelar digite *início*";

      await MensagensComuns(celular, messageText);
      return;
    }

    if (sis_cliente.length === 1) {
      await selecionarCadastroTitularidade(celular, session, sis_cliente[0]);
      return;
    }

    await MensagensComuns(
      celular,
      "🙁 Seu cadastro *não* foi *encontrado*, verifique se digitou corretamente o seu *CPF/CNPJ* ou digite *início* para voltar.",
    );
    return;
  }

  if (session.trocaTitularidadeStep === "select_cadastro") {
    if (texto.toLowerCase() === "inicio" || texto.toLowerCase() === "início") {
      session.trocaTitularidadeStep = undefined;
      session.structuredDataTitularidade = undefined;
      await boasVindas(celular);
      await MensagemBotao(
        celular,
        "Escolha um Botão",
        "Boleto/Pix",
        "Serviços/Contratação",
        "Falar com Atendente",
      );
      session.stage = "options_start";
      return;
    }

    const selectedIndex = parseInt(texto, 10) - 1;

    if (
      !isNaN(selectedIndex) &&
      selectedIndex >= 0 &&
      selectedIndex < session.structuredDataTitularidade.length
    ) {
      const selectedClient = session.structuredDataTitularidade[selectedIndex];
      await selecionarCadastroTitularidade(celular, session, selectedClient);
      return;
    }

    await MensagensComuns(
      celular,
      "⚠️ Opção *inválida*, por favor digite o número correto da opção desejada.",
    );
  }
}

// --- Troca de Plano ---
export async function iniciarTrocaPlano(
  celular: any,
  texto: any,
  session: any,
  type: any,
) {
  if (type !== "text" && type !== "interactive" && type !== undefined) {
    await MensagensComuns(
      celular,
      "*Desculpe* eu sou um Robô e não entendo áudios ou imagens 😞\n🙏🏻Por gentileza, Digite",
    );
    return;
  }

  if (!session.trocaPlanoStep) {
    session.trocaPlanoStep = "ask_cpf";
    await MensagensComuns(
      celular,
      "Para iniciar a alteração de plano, por favor digite o seu *CPF/CNPJ*:",
    );
    session.stage = "troca_plano";
    return;
  }

  if (session.trocaPlanoStep === "ask_cpf") {
    const cpf = texto.replace(/[^\d]+/g, "");
    const cpfValido = validarCPF(texto);

    if (!cpfValido && cpf.length !== 14 && cpf.length !== 11) {
      await MensagensComuns(
        celular,
        "❌ *CPF/CNPJ* inválido. Por favor, verifique e digite novamente.",
      );
      return;
    }

    session.cpf = cpf;
    const sis_cliente = await MkauthDataSource.getRepository(Sis_Cliente).find({
      select: {
        id: true,
        nome: true,
        endereco: true,
        login: true,
        numero: true,
        bairro: true,
        cidade: true,
        estado: true,
        cep: true,
        venc: true,
        termo: true,
        email: true,
        rg: true,
        cpf_cnpj: true,
        celular: true,
        plano: true,
      },
      where: { cpf_cnpj: cpf, cli_ativado: "s" },
    });

    if (sis_cliente.length > 1) {
      let currentIndex = 1;
      const structuredData = sis_cliente.map((client) => ({
        index: currentIndex++,
        id: Number(client.id),
        nome: client.nome,
        endereco: client.endereco,
        login: client.login,
        numero: client.numero,
        bairro: client.bairro,
        cidade: client.cidade,
        estado: client.estado,
        cep: client.cep,
        venc: client.venc,
        termo: client.termo,
        plano: client.plano,
        cpf,
        email: client.email,
        rg: client.rg,
        celular: client.celular,
      }));

      session.structuredDataTrocaPlano = structuredData;
      session.trocaPlanoStep = "select_address";

      let messageText =
        "🔍 Encontramos mais de um *Cadastro!* Digite o *Número* para o qual deseja realizar a Alteração de Plano 👇🏻\n\n";
      structuredData.forEach((client) => {
        messageText += `*${client.index}* Nome: ${client.nome}, Endereço: ${client.endereco} N: ${client.numero}\n\n`;
      });
      messageText += "👉🏻 Caso queira cancelar digite *início*";

      await MensagensComuns(celular, messageText);
      return;
    }

    if (sis_cliente.length === 1) {
      session.login = sis_cliente[0].login;
      session.nome = sis_cliente[0].nome;
      session.email = sis_cliente[0].email;
      session.rg = sis_cliente[0].rg;
      session.endereco_troca_plano = sis_cliente[0].endereco || "";
      session.numero_troca_plano = sis_cliente[0].numero || "";
      session.bairro_troca_plano = sis_cliente[0].bairro || "";
      session.cidade_troca_plano = sis_cliente[0].cidade || "";
      session.estado_troca_plano = sis_cliente[0].estado || "";
      session.cep_troca_plano = sis_cliente[0].cep || "";
      session.venc_troca_plano = sis_cliente[0].venc || "";
      session.contrato_cliente = sis_cliente[0].termo || "";
      session.celularCliente = sis_cliente[0].celular;
      const _planoTrocaSingle = sis_cliente[0].plano
        ? await MkauthDataSource.getRepository(SisPlano).findOne({
            where: { nome: sis_cliente[0].plano },
          })
        : null;
      session.valor_plano_atual = _planoTrocaSingle?.valor || "0,00";
      session.dadosCompleto = {
        nome: sis_cliente[0].nome,
        cpf,
        email: sis_cliente[0].email,
        rg: sis_cliente[0].rg,
        celular: sis_cliente[0].celular,
        login: sis_cliente[0].login,
        endereco: `${sis_cliente[0].endereco}, ${sis_cliente[0].numero}`,
      };

      await MensagemTermos(
        celular,
        "Termos Alteração de Plano",
        "📄 Para dar *continuidade*, é preciso que *leia* o *Termo abaixo* e escolha a opção que deseja",
        "Ler Termos",
        "https://wipdiversos.wiptelecomunicacoes.com.br/doc/altera_plano",
      );
      await MensagemBotao(celular, "Escolha a Opção", "Sim Concordo", "Não");
      session.stage = "choose_type_troca_plano";
      return;
    }

    await MensagensComuns(
      celular,
      "🙁 Seu cadastro *não* foi *encontrado*, verifique se digitou corretamente o seu *CPF/CNPJ* ou digite *início* para voltar.",
    );
    return;
  }

  if (session.trocaPlanoStep === "select_address") {
    if (texto.toLowerCase() === "inicio" || texto.toLowerCase() === "início") {
      session.trocaPlanoStep = undefined;
      session.structuredDataTrocaPlano = undefined;
      session.login = undefined;
      await boasVindas(celular);
      await MensagemBotao(
        celular,
        "Escolha um Botão",
        "Boleto/Pix",
        "Serviços/Contratação",
        "Falar com Atendente",
      );
      session.stage = "options_start";
      return;
    }

    const selectedIndex = parseInt(texto, 10) - 1;

    if (
      !isNaN(selectedIndex) &&
      selectedIndex >= 0 &&
      selectedIndex < session.structuredDataTrocaPlano.length
    ) {
      const selectedClient = session.structuredDataTrocaPlano[selectedIndex];
      session.login = selectedClient.login;
      session.nome = selectedClient.nome;
      session.email = selectedClient.email;
      session.rg = selectedClient.rg;
      session.endereco_troca_plano = selectedClient.endereco || "";
      session.numero_troca_plano = selectedClient.numero || "";
      session.bairro_troca_plano = selectedClient.bairro || "";
      session.cidade_troca_plano = selectedClient.cidade || "";
      session.estado_troca_plano = selectedClient.estado || "";
      session.cep_troca_plano = selectedClient.cep || "";
      session.venc_troca_plano = selectedClient.venc || "";
      session.contrato_cliente = selectedClient.termo || "";
      session.celularCliente = selectedClient.celular;
      const _planoTrocaSelected = selectedClient.plano
        ? await MkauthDataSource.getRepository(SisPlano).findOne({
            where: { nome: selectedClient.plano },
          })
        : null;
      session.valor_plano_atual = _planoTrocaSelected?.valor || "0,00";
      session.dadosCompleto = {
        nome: selectedClient.nome,
        cpf: session.cpf,
        email: selectedClient.email,
        rg: selectedClient.rg,
        celular: selectedClient.celular,
        login: selectedClient.login,
        endereco: `${selectedClient.endereco}, ${selectedClient.numero}`,
      };

      await MensagemTermos(
        celular,
        "Termos Alteração de Plano",
        "📄 Para dar *continuidade*, é preciso que *leia* o *Termo abaixo* e escolha a opção que deseja",
        "Ler Termos",
        "https://wipdiversos.wiptelecomunicacoes.com.br/doc/altera_plano",
      );
      await MensagemBotao(celular, "Escolha a Opção", "Sim Concordo", "Não");
      session.stage = "choose_type_troca_plano";
      return;
    }

    await MensagensComuns(
      celular,
      "⚠️ Opção *inválida*, por favor digite o número correto da opção desejada.",
    );
  }
}

// --- Renovação Contratual ---
export async function iniciarRenovacao(
  celular: any,
  texto: any,
  session: any,
  type: any,
) {
  await coletarDados(
    celular,
    texto,
    session,
    type,
    perguntasBasicas,
    "🔤 Pronto, agora vamos coletar todos os *Dados* para realizar a *Renovação Contratual*",
    async () => {
      await MensagemTermos(
        celular,
        "Finalizando....",
        `*Em breve, enviaremos o link para assinatura dos demais documentos, para formalização do contrato.*\nEnquanto isso, leia o contrato de SCM, padrão entre o provedor e todos os clientes, devidamente registrado em cartório.`,
        "Ler o contrato",
        "https://wipdiversos.wiptelecomunicacoes.com.br/doc/contrato",
      );
      await MensagemTermos(
        celular,
        "Termos Renovação Contratual",
        "📄 Para dar *continuidade*, é preciso que *leia* o *Termo abaixo* e escolha a opção que deseja",
        "Ler Termos",
        "https://wipdiversos.wiptelecomunicacoes.com.br/doc/renovacao",
      );
      await MensagemBotao(celular, "Escolha a Opção", "Sim Concordo", "Não");
      session.stage = "choose_type_renovacao";
    },
  );
}

// --- Handlers de Stage auxiliares ---

export function logAndEmailFinalize(session: any) {
  writeMessageLog({
    messages: session.msgDadosFinais,
    timestamp: new Date().toISOString(),
  });
  sendServiceEmail(session.msgDadosFinais);
}

export async function handleChooseTypePayment(
  celular: any,
  texto: any,
  session: any,
) {
  if (texto === "Pix") {
    if (session.service === "mudanca_endereco") {
      if (texto !== "Pix") {
        await MensagensComuns(
          celular,
          "⚠️ No momento, a forma de pagamento disponível para mudança de endereço é *Pix*.",
        );
        return;
      }

      session.formaPagamento = "Paga com Pix";

      await MensagensComuns(
        celular,
        "🫱🏻‍🫲🏼 *Parabéns* estamos quase lá...\nAgora, por favor, preencha o formulário abaixo com os dados do seu *Novo Endereço*.",
      );
      await MensagemFlowEndereco(
        celular,
        "mudanca_endereco",
        "Preencher Formulário",
      );
      session.stage = "awaiting_mudanca_flow";
    } else if (session.service === "mudanca_comodo") {
      if (texto !== "Pix") {
        await MensagensComuns(
          celular,
          "⚠️ No momento, a forma de pagamento disponível para mudança de cômodo é *Pix*.",
        );
        return;
      }
      session.formaPagamento = "Paga com Pix";
      await MensagensComuns(
        celular,
        "🫱🏻‍🫲🏼 *Parabéns* estamos quase lá...\nAgora, por favor, preencha o formulário abaixo para concluir a sua *mudança de cômodo*.",
      );
      await MensagemFlowMudancaComodo(
        celular,
        "mudanca_comodo",
        "Preencher Formulário",
      );
      session.mudancaComodoStep = "flow";
      session.stage = "mudanca_comodo";
    }
  } else {
    await MensagensComuns(celular, "Invalido, aperte em um Botão da lista");
  }
}

export async function handleChooseTypeComodo(
  celular: any,
  texto: any,
  session: any,
) {
  if (texto.toLowerCase() === "paga") {
    await MensagemBotao(celular, "Escolha Forma de Pagamento", "Pix");
    session.stage = "choose_type_payment";
  } else if (
    texto.toLowerCase() === "grátis" ||
    texto.toLowerCase() === "gratis"
  ) {
    session.formaPagamento = "Grátis (Fidelidade)";
    await MensagensComuns(
      celular,
      "🫱🏻‍🫲🏼 *Parabéns* estamos quase lá...\nAgora, por favor, preencha o formulário abaixo para concluir a sua *mudança de cômodo*.",
    );
    await MensagemFlowMudancaComodo(
      celular,
      "mudanca_comodo",
      "Preencher Formulário",
    );
    session.mudancaComodoStep = "flow";
    session.stage = "mudanca_comodo";
  } else {
    await MensagensComuns(
      celular,
      "Opção Invalída, Selecione a Opção da Lista",
    );
  }
}

export async function handleChooseTypeEndereco(
  celular: any,
  texto: any,
  session: any,
) {
  if (texto.toLowerCase() === "paga") {
    await MensagemBotao(celular, "Escolha Forma de Pagamento", "Pix");
    session.stage = "choose_type_payment";
  } else if (
    texto.toLowerCase() === "grátis" ||
    texto.toLowerCase() === "gratis"
  ) {
    session.formaPagamento = "Grátis (Fidelidade)";
    await MensagensComuns(
      celular,
      "🫱🏻‍🫲🏼 *Parabéns* estamos quase lá...\nAgora, por favor, preencha o formulário abaixo com os dados do seu *Novo Endereço*.",
    );
    await MensagemFlowEndereco(
      celular,
      "mudanca_endereco",
      "Preencher Formulário",
    );
    session.stage = "awaiting_mudanca_flow";
  } else {
    await MensagensComuns(
      celular,
      "Opção Invalída, Selecione a Opção da Lista",
    );
  }
}

export async function handleAwaitingTrocaTitularidadeContatoFlow(
  celular: any,
  texto: any,
  session: any,
) {
  try {
    const payload = JSON.parse(texto);
    console.log(
      "[TrocaTitularidadeContato] payload recebido:",
      JSON.stringify(payload),
    );

    const nome = (payload.nome || "").trim();
    const rawCelular = String(payload.celular_destino || payload.celular || "");
    const celularDestino = normalizarCelularWhatsapp(rawCelular);

    console.log(
      "[TrocaTitularidadeContato] nome:",
      nome,
      "| celularDestino:",
      celularDestino,
    );

    const partesNome = nome.split(/\s+/).filter(Boolean);
    if (partesNome.length < 2) {
      console.log(
        "[TrocaTitularidadeContato] Falhou: nome com menos de 2 partes:",
        nome,
      );
      await MensagensComuns(
        celular,
        "⚠️ Por favor, informe o *nome completo* (nome e sobrenome) do novo titular.",
      );
      await MensagemFlowTrocaTitularidadeContato(
        celular,
        FLOW_TROCA_TITULARIDADE_CONTATO,
        "📱 Preencher novamente",
      );
      return;
    }

    if (celularDestino.length < 12) {
      console.log(
        "[TrocaTitularidadeContato] Falhou: celular inválido, length:",
        celularDestino.length,
      );
      await MensagemFlowTrocaTitularidadeContato(
        celular,
        FLOW_TROCA_TITULARIDADE_CONTATO,
        "📱 Preencher novamente",
      );
      return;
    }

    session.dadosTitularidadeContato = {
      nome,
      celular_origem: celular,
      celular_destino: celularDestino,
    };

    // Dados do titular para usar depois na criação do documento
    const dadosTitular = {
      login: session.login || session.dadosCompleto?.login || "",
      nome: session.dadosCompleto?.nome || session.nome || "Não informado",
      cpf: session.dadosCompleto?.cpf || session.cpf || "Não informado",
      email:
        session.dadosCompleto?.email ||
        session.email ||
        "financeiro@wiptelecom.com.br",
      telefone:
        session.dadosCompleto?.celular || session.celularCliente || celular,
      telefone_conversa: celular,
      endereco: session.dadosCompleto?.endereco || "Não informado",
      rg: session.dadosCompleto?.rg || session.rg || "Não informado",
      termo: session.contrato_cliente || "",
      valor_plano: session.valor_plano_atual || "",
      bairro: session.dadosCompleto?.bairro || "",
      cidade: session.dadosCompleto?.cidade || "",
      estado: session.dadosCompleto?.estado || "",
      cep: session.dadosCompleto?.cep || "",
      plano: session.dadosCompleto?.plano || "",
      vencimento: session.dadosCompleto?.vencimento || "",
      nome_novo_titular: nome,
      celular_novo_titular: celularDestino,
      celular_destino: celularDestino,
    };

    // Salva a solicitação sem token (doc será criado após o novo titular preencher os dados)
    const repo = AppDataSource.getRepository(SolicitacaoServico);
    const novaSolicitacao = new SolicitacaoServico();
    novaSolicitacao.servico = "Alteração de Titularidade Titular";
    novaSolicitacao.login_cliente =
      session.login || session.dadosCompleto?.login || "Desconhecido";
    novaSolicitacao.data_solicitacao = new Date();
    novaSolicitacao.assinado = false;
    novaSolicitacao.pago = false;
    novaSolicitacao.gratis = 1;
    novaSolicitacao.token_zapsign = undefined;
    novaSolicitacao.dados = { ...dadosTitular };
    await repo.save(novaSolicitacao);

    // Configura sessão do novo titular diretamente no banco
    const sessionDestino = {
      stage: "awaiting_novo_titular_autorizacao",
      service: "troca_titularidade",
      celular_titular: celular,
      dados_titular: dadosTitular,
      solicitacao_id_titular: novaSolicitacao.id,
      dadosTitularidadeContato: {
        nome,
        celular_origem: celular,
        celular_destino: celularDestino,
      },
    };
    await saveSession(celularDestino, sessionDestino);

    // Notifica o novo titular via template aceita_titularidade
    const phoneRaw = String(celularDestino).replace(/\D/g, "");
    const phoneTo = phoneRaw.startsWith("55") ? phoneRaw : "55" + phoneRaw;
    await whatsappOutgoingQueue.add(
      "send-template",
      {
        url: waUrl,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: phoneTo,
          type: "template",
          template: {
            name: "aceita_titularidade",
            language: { code: "pt_BR" },
            components: [
              {
                type: "body",
                parameters: [
                  {
                    type: "text",
                    parameter_name: "titular",
                    text:
                      session.dadosCompleto?.nome || session.nome || "Titular",
                  },
                ],
              },
            ],
          },
        },
        headers: {
          Authorization: `Bearer ${waToken}`,
          "Content-Type": "application/json",
        },
      },
      {
        removeOnComplete: true,
        removeOnFail: false,
        attempts: 3,
        backoff: { type: "exponential", delay: 5000 },
      },
    );

    await MensagensComuns(
      celular,
      `✅ Perfeito! Enviamos uma mensagem para *${nome}* solicitando autorização.\n\nAguarde a confirmação do novo titular para prosseguirmos. 🚀`,
    );
    session.stage = "awaiting_novo_titular_acceptance";
    await saveSession(celular, session);
    return;
  } catch (error) {
    await MensagemFlowTrocaTitularidadeContato(
      celular,
      FLOW_TROCA_TITULARIDADE_CONTATO,
      "📱 Informar Contato",
    );
  }
}

export async function handleNovoTitularAutorizacao(
  celular: any,
  texto: any,
  session: any,
) {
  const celularTitular = session.celular_titular;
  const t = texto.toLowerCase();

  if (t === "sim") {
    const planosDoSistema = await getPlanosDoSistema();
    await MensagensComuns(
      celular,
      "✅ Ótimo! Por favor, preencha o formulário abaixo com os seus dados para gerarmos os documentos de assinatura.",
    );
    await MensagemFlowTrocaTitularidadeContratacao(
      celular,
      FLOW_TROCA_TITULARIDADE_CONTRATACAO,
      "📋 Preencher Dados",
      planosDoSistema,
    );
    session.stage = "awaiting_troca_titularidade_contratacao_flow";
    await saveSession(celular, session);

    if (celularTitular && !session.autorizacaoEnviada) {
      session.autorizacaoEnviada = true;
      await MensagensComuns(
        celularTitular,
        "✅ O novo titular *autorizou* o recebimento dos links de assinatura! Estamos aguardando o preenchimento dos dados.",
      );
    }
  } else if (t === "não" || t === "nao") {
    await MensagensComuns(
      celular,
      "Certo, sua escolha foi registrada. O processo de alteração de titularidade foi *cancelado*. Obrigado!",
    );

    if (celularTitular) {
      await MensagensComuns(
        celularTitular,
        `🚫 Infelizmente o *novo titular* (${session.dadosTitularidadeContato?.nome || "indicado"}) *não autorizou* o recebimento dos links de assinatura.\n\nO processo de Alteração de Titularidade foi encerrado. Entre em contato conosco para mais informações.`,
      );
      await deleteSession(celularTitular);
    }

    session._deleted = true;
  } else {
    await MensagensComuns(
      celular,
      "Por favor, responda *Sim* ou *Não* para continuar.",
    );
  }
}

export async function handleAwaitingTrocaTitularidadeContratacaoFlow(
  celular: any,
  texto: any,
  session: any,
) {
  try {
    const dadosFlow = JSON.parse(texto);
    if (!dadosFlow || !dadosFlow.nome) {
      await MensagensComuns(
        celular,
        "📋 Preencha o formulário de *alteração de titularidade* para continuar.",
      );
      return;
    }

    session.dadosCompleto = {
      ...dadosFlow,
      contato_solicitacao: session.dadosTitularidadeContato || {},
    };

    try {
      const dadosTitular = session.dados_titular || {};
      const celularTitular =
        session.celular_titular || dadosTitular.telefone_conversa;

      // Cria o documento de Alteração de Titularidade com dados de AMBOS
      const payloadZapTitularidade = {
        ...dadosTitular,
        nome_novo_titular: dadosFlow.nome,
        celular_novo_titular: String(dadosFlow.celular || celular),
        celular_destino: celular,
        cpf_novo_titular: String(dadosFlow.cpf || ""),
        rg_novo_titular: String(dadosFlow.rg || ""),
        email_novo_titular: dadosFlow.email || "",
        endereco_novo_titular: dadosFlow.rua || "",
        numero_novo_titular: String(dadosFlow.numero || ""),
        bairro_novo_titular: dadosFlow.bairro || "",
        celular2_novo_titular: String(dadosFlow.celularSecundario || ""),
        login_novo_titular: dadosFlow.login || "",
        termo: dadosTitular.termo || session.contrato_cliente || "",
      };
      const zapTitularidade =
        await ZapSign.createContractTrocaTitularidadeTitular(
          payloadZapTitularidade as any,
        );
      const urlTitularAssinatura = zapTitularidade.signers[0].sign_url;
      const urlNovoTitularTitularidade =
        zapTitularidade.second_signer?.sign_url || null;

      // Atualiza a SolicitacaoServico do titular com o token do documento criado
      const repo = AppDataSource.getRepository(SolicitacaoServico);
      if (session.solicitacao_id_titular) {
        const solicitacaoTitular = await repo.findOne({
          where: { id: session.solicitacao_id_titular },
        });
        if (solicitacaoTitular) {
          solicitacaoTitular.token_zapsign = zapTitularidade.token;
          solicitacaoTitular.dados = {
            ...solicitacaoTitular.dados,
            nome_novo_titular: dadosFlow.nome,
            sign_url_novo_titular: urlNovoTitularTitularidade,
          };
          await repo.save(solicitacaoTitular);
        }
      }

      // Cria o Termo de Cadastro (Adesão) para o novo titular
      const payloadZapCadastro = {
        nome: dadosFlow.nome,
        cpf: dadosFlow.cpf || "Não informado",
        email: dadosFlow.email || "financeiro@wiptelecom.com.br",
        telefone: dadosFlow.celular || celular,
        telefone_conversa: celular,
        endereco: dadosFlow.rua || "",
        numero: dadosFlow.numero || "",
        complemento: dadosFlow.complemento || "",
        bairro: dadosFlow.bairro || "",
        cidade: dadosFlow.cidade || "",
        estado: dadosFlow.estado || "",
        cep: dadosFlow.cep || "",
        plano: dadosFlow.plano_escolhido || dadosFlow.plano || "A definir",
        valor: "0.00",
        vencimento: dadosFlow.vencimento || "5",
        rg: dadosFlow.rg || "Não informado",
        termo: "",
      };
      const zapCadastro = await ZapSign.createContractInstalacao(
        payloadZapCadastro as any,
      );
      const urlCadastro = zapCadastro.signers[0].sign_url;

      // Salva SolicitacaoServico do novo titular (Adesão)
      const novaSolicitacao = new SolicitacaoServico();
      novaSolicitacao.servico = "Alteração de Titularidade Novo Titular";
      novaSolicitacao.login_cliente = dadosFlow.nome || "Novo Titular";
      novaSolicitacao.data_solicitacao = new Date();
      novaSolicitacao.assinado = false;
      novaSolicitacao.pago = false;
      novaSolicitacao.gratis = 1;
      novaSolicitacao.token_zapsign = zapCadastro.token;
      novaSolicitacao.dados = {
        ...dadosFlow,
        telefone_conversa: celular,
        solicitacao_id_titular: session.solicitacao_id_titular || null,
      };
      await repo.save(novaSolicitacao);

      // Atualiza a solicitação do titular com o ID da solicitação do novo titular para link bidirecional
      if (session.solicitacao_id_titular && novaSolicitacao.id) {
        const solTitularLink = await repo.findOne({
          where: { id: session.solicitacao_id_titular },
        });
        if (solTitularLink) {
          solTitularLink.dados = {
            ...solTitularLink.dados,
            solicitacao_id_novo_titular: novaSolicitacao.id,
          };
          await repo.save(solTitularLink);
        }
      }

      const contaOrigem =
        `\n\n*Conta a alterar:* ${session.dados_titular?.login || "?"}` +
        `\nEndereço: ${session.dados_titular?.endereco || "?"}`;
      const msgDados =
        `*🎭 Alteração de Titularidade - Novo Titular*\n\n` +
        `Novo Titular: ${dadosFlow.nome}\nCPF: ${dadosFlow.cpf}\nCelular: ${celular}` +
        contaOrigem;
      logAndEmailFinalize({ msgDadosFinais: msgDados });
      try {
        const chamadoOrigem = {
          login: session.dados_titular?.login || "",
          nome: session.dados_titular?.nome || "",
          email: session.dados_titular?.email || "",
        };
        await criarChamadoMkauth(
          "ALTERAÇÃO DE TITULARIDADE",
          chamadoOrigem,
          msgDados,
        );
      } catch (e) {
        console.error("[Chamado] Erro ao criar chamado:", e);
      }

      // Envia link para o TITULAR assinar
      if (celularTitular) {
        await MensagensComuns(
          celularTitular,
          "✅ O novo titular preencheu os dados! Aqui está o seu link para assinar o *Termo de Alteração de Titularidade*:",
        );
        await MensagensComuns(
          celularTitular,
          `📄 *Termo de Alteração de Titularidade:*\n${urlTitularAssinatura}`,
        );
      }

      // Envia links para o NOVO TITULAR assinar ambos
      await MensagensComuns(
        celular,
        "✅ Perfeito! Aqui estão os links para assinatura dos documentos:",
      );
      if (urlNovoTitularTitularidade) {
        await MensagensComuns(
          celular,
          `📄 *Termo de Alteração de Titularidade:*\n${urlNovoTitularTitularidade}`,
        );
      }
      await MensagensComuns(
        celular,
        `📄 *Termo de Cadastro (Adesão):*\n${urlCadastro}\n\nPor favor, assine *ambos* os documentos para formalizar a sua contratação! 🚀`,
      );
      // Novo titular que escolheu o plano combo assina também o Termo de
      // Adesão SVA, que sai junto do cadastro.
      await enviarLinkDocumentoExtra(celular, zapCadastro);
      session.stage = "awaiting_signature_link";
    } catch (zapError) {
      console.error(
        "[ZapSign] Erro ao criar contratos para novo titular:",
        zapError,
      );
      const contaOrigem =
        `\n\n*Conta a alterar:* ${session.dados_titular?.login || "?"}` +
        `\nEndereço: ${session.dados_titular?.endereco || "?"}`;
      const msgDados =
        `*🎭 Alteração de Titularidade - Novo Titular*\n\n` +
        `Dados: ${JSON.stringify(dadosFlow, null, 2)}` +
        contaOrigem;
      logAndEmailFinalize({ msgDadosFinais: msgDados });
      try {
        const chamadoOrigem = {
          login: session.dados_titular?.login || "",
          nome: session.dados_titular?.nome || "",
          email: session.dados_titular?.email || "",
        };
        await criarChamadoMkauth(
          "ALTERAÇÃO DE TITULARIDADE",
          chamadoOrigem,
          msgDados,
        );
      } catch (e) {
        console.error("[Chamado] Erro ao criar chamado:", e);
      }
      await MensagensComuns(
        celular,
        "✅ Seus dados foram recebidos! Nossa equipe enviará os links de assinatura em breve. Obrigado pela confiança!",
      );
      session.stage = "awaiting_manual_review";
    }
    return;
  } catch (error) {
    await MensagensComuns(
      celular,
      "📋 Por favor, preencha o formulário de *alteração de titularidade* para continuar.",
    );
  }
}

export async function handleChooseEst(celular: any, texto: any, session: any) {
  if (texto.toLowerCase() === "sim concordo") {
    await MensagensComuns(
      celular,
      "👍🏻 *Confirmação* para Instalação de *Wi-Fi Estendido*",
    );
    await MensagemBotao(
      celular,
      "Escolha a opção desejada:",
      "Wifi 100 Mbps",
      "Wifi 1000 Mbps",
    );
    session.stage = "choose_wifi_est";
  } else if (texto.toLowerCase() === "não" || texto.toLowerCase() === "nao") {
    await MensagensComuns(
      celular,
      "🤷🏽 *Infelizmente* não podemos dar continuidade ao seu *atendimento* por não Aceitar os *Termos!!*",
    );
    session._deleted = true;
  } else {
    await MensagensComuns(celular, "Aperte nos Botoes de Sim ou Não");
  }
}

export async function handleChooseWifiEst(
  celular: any,
  texto: any,
  session: any,
) {
  if (texto.toLowerCase() === "wifi 100 mbps") {
    await MensagensComuns(
      celular,
      "⚠️ *Atenção* \nCada plano possui *valor distinto*, previamente informado por telefone ao cliente, e devidamente descrito no *Termo de Adesão*, que deverá ser assinado digitalmente antes da realização da instalação.",
    );
    await MensagemBotao(celular, "Concluir Solicitação", "Concluir");
    session.stage = "choose_wifi_est_100";
  } else if (texto.toLowerCase() === "wifi 1000 mbps") {
    await MensagensComuns(
      celular,
      "⚠️ *Atenção* \nCada plano possui *valor distinto*, previamente informado por telefone ao cliente, e devidamente descrito no *Termo de Adesão*, que deverá ser assinado digitalmente antes da realização da instalação.",
    );
    await MensagemBotao(celular, "Concluir Solicitação", "Concluir");
    session.stage = "choose_wifi_est_1gbps";
  } else {
    await MensagensComuns(celular, "Aperte em uma das 2 opções");
  }
}

export async function handleWifiEstFinalize(
  celular: any,
  session: any,
  label: string,
) {
  await MensagensComuns(celular, "🫱🏻‍🫲🏼 Tudo certo!");
  await MensagensComuns(
    celular,
    "✅️ Receberá em breve o *Termo de Adesão* e *Contrato de Permanência*  para assinatura online. Após a *confirmação*, daremos continuidade com a instalação do *Wi-Fi Estendido*.",
  );
  let dadosCliente = session.dadosCompleto
    ? JSON.stringify(session.dadosCompleto, null, 2)
    : "Dados não encontrados";
  session.msgDadosFinais = `*🔌 ${label}* \nDados do Cliente: ${dadosCliente}`;
  session.servicoAviso = label;
  logAndEmailFinalize(session);
  try {
    await criarChamadoMkauth("WIFI ESTENDIDO", session, session.msgDadosFinais);
  } catch (e) {
    console.error("[Chamado] Erro ao criar chamado de wifi estendido:", e);
  }
  await MensagemBotao(celular, "Concluir Solicitação", "Finalizar");
  session.stage = "finalizar";
}

export async function handleChooseTypeTrocaPlano(
  celular: any,
  texto: any,
  session: any,
) {
  if (texto.toLowerCase() === "sim concordo") {
    const planosDoSistema = await getPlanosDoSistema();
    await MensagensComuns(
      celular,
      "🫱🏻‍🫲🏼 *Parabéns* estamos quase lá...\nAgora, escolha no formulário abaixo o novo plano desejado.",
    );
    await MensagemFlowTrocaPlano(
      celular,
      "alteracao_plano",
      "Escolher Plano",
      planosDoSistema,
    );
    session.stage = "awaiting_troca_plano_flow";
  } else if (texto.toLowerCase() === "nao" || texto.toLowerCase() === "não") {
    await MensagensComuns(
      celular,
      "🤷🏽 *Infelizmente* não podemos dar continuidade ao seu *atendimento* por não Aceitar os *Termos!!*",
    );
    session._deleted = true;
  } else {
    await MensagensComuns(celular, "Aperte nos Botoes de Sim ou Não");
  }
}

export async function handleAwaitingTrocaPlanoFlow(
  celular: any,
  texto: any,
  session: any,
) {
  try {
    const payload = JSON.parse(texto);
    const planoEscolhido = payload.plano || payload.plano_escolhido;

    if (!planoEscolhido) {
      await MensagensComuns(
        celular,
        "📋 Por favor, escolha um plano no formulário enviado acima para continuar.",
      );
      return;
    }

    // O combo já inclui a Watch TV: quem tem o streaming avulso pagaria duas
    // vezes. Devolve o formulário para escolher outro plano, em vez de
    // encerrar o atendimento.
    const recusa = await impedimentoPlanoComSva(session.login, planoEscolhido);
    if (recusa) {
      await MensagensComuns(celular, `📶 ${recusa}`);
      await MensagemFlowTrocaPlano(
        celular,
        "alteracao_plano",
        "Escolher Plano",
        await getPlanosDoSistema(),
      );
      return;
    }

    // Plano com SVA: o termo de adesão é aceito antes de o pedido ser
    // fechado. Depois do aceite este mesmo passo roda de novo.
    if (precisaAceitarTermoSva(session, planoEscolhido)) {
      session.planoEscolhido = planoEscolhido;
      session.observacaoTrocaPlano = payload.observacao || "";
      await pedirAceiteTermoSva(celular, session, "troca_plano", texto);
      return;
    }

    session.planoEscolhido = planoEscolhido;
    session.observacaoTrocaPlano = payload.observacao || "";
    session.trocaPlanoStep = null;

    const resumoAlteracaoPlano =
      `📶 *Nova Solicitação de Alteração de Plano*\n\n` +
      `👤 *Nome:* ${session.nome || "Não informado"}\n` +
      `📄 *CPF:* ${session.cpf || "Não informado"}\n` +
      `📱 *Celular:* ${session.celularCliente || celular}\n` +
      `📧 *Email:* ${session.email || "Não informado"}\n` +
      `🔑 *Login:* ${session.login || "Não informado"}\n` +
      `📍 *Endereço:* ${session.endereco_troca_plano || "Não informado"}\n` +
      `🪪 *RG:* ${session.rg || "Não informado"}\n` +
      `🛜 *Plano Solicitado:* ${session.planoEscolhido}\n` +
      `📝 *Observação:* ${session.observacaoTrocaPlano || "Sem observação"}`;

    const resumoEmailHtml =
      `<h3>Solicitação de Alteração de Plano</h3>` +
      `<p><b>Nome:</b> ${session.nome || "Não informado"}</p>` +
      `<p><b>CPF:</b> ${session.cpf || "Não informado"}</p>` +
      `<p><b>Celular:</b> ${session.celularCliente || celular}</p>` +
      `<p><b>Email:</b> ${session.email || "Não informado"}</p>` +
      `<p><b>Login:</b> ${session.login || "Não informado"}</p>` +
      `<p><b>Endereço:</b> ${session.endereco_troca_plano || "Não informado"}</p>` +
      `<p><b>RG:</b> ${session.rg || "Não informado"}</p>` +
      `<p><b>Plano Solicitado:</b> ${planoEscolhido}</p>` +
      `<p><b>Observação:</b> ${session.observacaoTrocaPlano || "Sem observação"}</p>`;

    try {
      sendServiceEmail(resumoEmailHtml);
    } catch (e) {
      console.error("Erro ao enviar email de alteração de plano:", e);
    }

    let solicitacaoSalva: SolicitacaoServico | null = null;
    try {
      solicitacaoSalva = await salvarSolicitacaoAlteracaoPlano(
        session,
        celular,
      );
    } catch (error) {
      console.error("Erro ao salvar solicitação de alteração de plano:", error);
    }

    try {
      await criarChamadoMkauth(
        "ALTERACAO DE PLANO",
        session,
        resumoAlteracaoPlano,
        solicitacaoSalva,
      );
    } catch (e) {
      console.error(
        "[Chamado] Erro ao criar chamado de alteração de plano:",
        e,
      );
    }

    await Finalizar(resumoAlteracaoPlano, celular, true, undefined, solicitacaoSalva, session.nome);

    try {
      const planoRecord = session.planoEscolhido
        ? await MkauthDataSource.getRepository(SisPlano).findOne({
            where: { nome: session.planoEscolhido },
          })
        : null;
      const valorPlano = planoRecord?.valor || "0.00";

      const payloadZap = {
        ...(solicitacaoSalva?.dados || {}),
        nome: session.nome || "Não informado",
        cpf: session.cpf || "Não informado",
        email: session.email || "financeiro@wiptelecom.com.br",
        telefone: session.celularCliente || celular,
        telefone_conversa: celular,
        login: session.login || "Não informado",
        endereco: session.endereco_troca_plano || "Não informado",
        numero: session.numero_troca_plano || "",
        bairro: session.bairro_troca_plano || "",
        cidade: session.cidade_troca_plano || "",
        estado: session.estado_troca_plano || "",
        cep: session.cep_troca_plano || "",
        vencimento: session.venc_troca_plano || "",
        termo: session.contrato_cliente || "",
        rg: session.rg || "Não informado",
        plano: session.planoEscolhido,
        valor: valorPlano,
        valor_plano: valorPlano,
      };

      const zapResponse = await ZapSign.createContractAlteracaoPlano(
        payloadZap as any,
      );
      const zapSignUrl = zapResponse.signers[0].sign_url;

      if (solicitacaoSalva) {
        solicitacaoSalva.token_zapsign = zapResponse.token;
        await AppDataSource.getRepository(SolicitacaoServico).save(
          solicitacaoSalva,
        );
      }

      await MensagensComuns(
        celular,
        "✅ Recebemos a sua solicitação!\nAqui está o link com Termo de Alteração de Plano para assinatura. Obrigado pela confiança!",
      );
      await MensagensComuns(
        celular,
        `📄 *Aqui está o seu Link de Assinatura:* ${zapSignUrl}\n\nPor favor, *Assine* para formalizarmos o serviço! 🚀`,
      );
      // Plano combo: o Termo de Adesão SVA sai junto e também é assinado.
      await enviarLinkDocumentoExtra(celular, zapResponse);
      session.stage = "awaiting_signature_link";
    } catch (error) {
      console.error(
        "Erro ao gerar link de assinatura da alteração de plano:",
        error,
      );
      await MensagensComuns(
        celular,
        "✅ Recebemos a sua solicitação!\nEntraremos em contato em breve para enviar o link com Termo de Alteração de Plano. Obrigado pela confiança!",
      );
      session.stage = "awaiting_signature_link";
    }
    return;
  } catch (error) {
    await MensagensComuns(
      celular,
      "📋 Por favor, preencha o formulário de alteração de plano clicando no botão enviado acima.",
    );
  }
}

export async function iniciarWifiExtendido(
  celular: any,
  texto: any,
  session: any,
  type: any,
) {
  if (type !== "text" && type !== "interactive" && type !== undefined) {
    await MensagensComuns(
      celular,
      "*Desculpe* eu sou um Robô e não entendo áudios ou imagens 😞\n🙏🏻Por gentileza, Digite",
    );
    return;
  }

  if (!session.wifiExtendidoStep) {
    session.wifiExtendidoStep = "ask_cpf";
    await MensagensComuns(
      celular,
      "Para iniciar a contratação de *Wifi Extendido*, por favor digite o seu *CPF/CNPJ*:",
    );
    session.stage = "wifi_extendido";
    return;
  }

  if (session.wifiExtendidoStep === "ask_cpf") {
    const cpf = texto.replace(/[^\d]+/g, "");
    const cpfValido = validarCPF(texto);

    if (!cpfValido && cpf.length !== 14 && cpf.length !== 11) {
      await MensagensComuns(
        celular,
        "❌ *CPF/CNPJ* inválido. Por favor, verifique e digite novamente.",
      );
      return;
    }

    session.cpf = cpf;
    const sis_cliente = await MkauthDataSource.getRepository(Sis_Cliente).find({
      select: {
        id: true,
        nome: true,
        endereco: true,
        login: true,
        numero: true,
        bairro: true,
        cidade: true,
        estado: true,
        cep: true,
        venc: true,
        termo: true,
        email: true,
        rg: true,
        cpf_cnpj: true,
        celular: true,
        plano: true,
      },
      where: { cpf_cnpj: cpf, cli_ativado: "s" },
    });

    if (sis_cliente.length > 1) {
      let currentIndex = 1;
      const structuredData = sis_cliente.map((client) => ({
        index: currentIndex++,
        id: Number(client.id),
        nome: client.nome,
        endereco: client.endereco,
        login: client.login,
        numero: client.numero,
        bairro: client.bairro,
        cidade: client.cidade,
        estado: client.estado,
        cep: client.cep,
        venc: client.venc,
        termo: client.termo,
        plano: client.plano,
        cpf,
        email: client.email,
        rg: client.rg,
        celular: client.celular,
      }));

      session.structuredDataWifiExtendido = structuredData;
      session.wifiExtendidoStep = "select_address";

      let messageText =
        "🔍 Encontramos mais de um *Cadastro!* Digite o *Número* para o qual deseja contratar o *Wifi Extendido* 👇🏻\n\n";
      structuredData.forEach((client) => {
        messageText += `*${client.index}* Nome: ${client.nome}, Endereço: ${client.endereco} N: ${client.numero}\n\n`;
      });
      messageText += "👉🏻 Caso queira cancelar digite *início*";

      await MensagensComuns(celular, messageText);
      return;
    }

    if (sis_cliente.length === 1) {
      session.login = sis_cliente[0].login;
      session.nome = sis_cliente[0].nome;
      session.email = sis_cliente[0].email;
      session.rg = sis_cliente[0].rg;
      session.endereco_wifi_extendido = sis_cliente[0].endereco || "";
      session.numero_wifi_extendido = sis_cliente[0].numero || "";
      session.bairro_wifi_extendido = sis_cliente[0].bairro || "";
      session.cidade_wifi_extendido = sis_cliente[0].cidade || "";
      session.estado_wifi_extendido = sis_cliente[0].estado || "";
      session.cep_wifi_extendido = sis_cliente[0].cep || "";
      session.venc_wifi_extendido = sis_cliente[0].venc || "";
      session.contrato_cliente = sis_cliente[0].termo || "";
      session.celularCliente = sis_cliente[0].celular;
      const _planoSingle = sis_cliente[0].plano
        ? await MkauthDataSource.getRepository(SisPlano).findOne({
            where: { nome: sis_cliente[0].plano },
          })
        : null;
      session.valor_plano_atual = _planoSingle?.valor || "0,00";
      session.dadosCompleto = {
        nome: sis_cliente[0].nome,
        cpf,
        email: sis_cliente[0].email,
        rg: sis_cliente[0].rg,
        celular: sis_cliente[0].celular,
        login: sis_cliente[0].login,
        endereco: `${sis_cliente[0].endereco}, ${sis_cliente[0].numero}`,
      };

      await MensagemTermos(
        celular,
        "Termos Wifi Extendido",
        "📄 Para dar *continuidade*, é preciso que *leia* o *Termo abaixo* e escolha a opção que deseja",
        "Ler Termos",
        "https://wipdiversos.wiptelecomunicacoes.com.br/doc/wifi_extendido",
      );
      await MensagemBotao(celular, "Escolha a Opção", "Sim Concordo", "Não");
      session.stage = "choose_type_wifi_extendido";
      return;
    }

    await MensagensComuns(
      celular,
      "🙁 Seu cadastro *não* foi *encontrado*, verifique se digitou corretamente o seu *CPF/CNPJ* ou digite *início* para voltar.",
    );
    return;
  }

  if (session.wifiExtendidoStep === "select_address") {
    if (texto.toLowerCase() === "inicio" || texto.toLowerCase() === "início") {
      session.wifiExtendidoStep = undefined;
      session.structuredDataWifiExtendido = undefined;
      session.login = undefined;
      await boasVindas(celular);
      await MensagemBotao(
        celular,
        "Escolha um Botão",
        "Boleto/Pix",
        "Serviços/Contratação",
        "Falar com Atendente",
      );
      session.stage = "options_start";
      return;
    }

    const selectedIndex = parseInt(texto, 10) - 1;

    if (
      !isNaN(selectedIndex) &&
      selectedIndex >= 0 &&
      selectedIndex < session.structuredDataWifiExtendido.length
    ) {
      const selectedClient = session.structuredDataWifiExtendido[selectedIndex];
      session.login = selectedClient.login;
      session.nome = selectedClient.nome;
      session.email = selectedClient.email;
      session.rg = selectedClient.rg;
      session.endereco_wifi_extendido = selectedClient.endereco || "";
      session.numero_wifi_extendido = selectedClient.numero || "";
      session.bairro_wifi_extendido = selectedClient.bairro || "";
      session.cidade_wifi_extendido = selectedClient.cidade || "";
      session.estado_wifi_extendido = selectedClient.estado || "";
      session.cep_wifi_extendido = selectedClient.cep || "";
      session.venc_wifi_extendido = selectedClient.venc || "";
      session.contrato_cliente = selectedClient.termo || "";
      session.celularCliente = selectedClient.celular;
      const _planoSelected = selectedClient.plano
        ? await MkauthDataSource.getRepository(SisPlano).findOne({
            where: { nome: selectedClient.plano },
          })
        : null;
      session.valor_plano_atual = _planoSelected?.valor || "0,00";
      session.dadosCompleto = {
        nome: selectedClient.nome,
        cpf: session.cpf,
        email: selectedClient.email,
        rg: selectedClient.rg,
        celular: selectedClient.celular,
        login: selectedClient.login,
        endereco: `${selectedClient.endereco}, ${selectedClient.numero}`,
      };

      await MensagemTermos(
        celular,
        "Termos Wifi Extendido",
        "📄 Para dar *continuidade*, é preciso que *leia* o *Termo abaixo* e escolha a opção que deseja",
        "Ler Termos",
        "https://wipdiversos.wiptelecomunicacoes.com.br/doc/wifi_extendido",
      );
      await MensagemBotao(celular, "Escolha a Opção", "Sim Concordo", "Não");
      session.stage = "choose_type_wifi_extendido";
      return;
    }

    await MensagensComuns(
      celular,
      "⚠️ Opção *inválida*, por favor digite o número correto da opção desejada.",
    );
  }
}

export async function handleChooseTypeWifiExtendido(
  celular: any,
  texto: any,
  session: any,
) {
  if (texto.toLowerCase() === "sim concordo") {
    const planosDoSistema = await getPlanosWifiExtendido();
    await MensagensComuns(
      celular,
      "🫱🏻‍🫲🏼 *Parabéns* estamos quase lá...\nAgora, escolha no formulário abaixo o plano de *Wifi Extendido* desejado.",
    );
    await MensagemFlowWifiExtendido(
      celular,
      "WIFI_EXTENDIDO",
      "Escolher Plano",
      planosDoSistema,
    );
    session.stage = "awaiting_wifi_extendido_flow";
  } else if (texto.toLowerCase() === "nao" || texto.toLowerCase() === "não") {
    await MensagensComuns(
      celular,
      "🤷🏽 *Infelizmente* não podemos dar continuidade ao seu *atendimento* por não Aceitar os *Termos!!*",
    );
    session._deleted = true;
  } else {
    await MensagensComuns(celular, "Aperte nos Botoes de Sim ou Não");
  }
}

export async function handleAwaitingWifiExtendidoFlow(
  celular: any,
  texto: any,
  session: any,
) {
  try {
    const payload = JSON.parse(texto);
    const planoEscolhido = payload.plano || payload.plano_escolhido;

    if (!planoEscolhido) {
      await MensagensComuns(
        celular,
        "📋 Por favor, escolha um plano no formulário enviado acima para continuar.",
      );
      return;
    }

    // Combo com streaming: aceite do Termo SVA e celular do link da Watch TV
    // antes de fechar, igual à troca para o combo. Depois volta aqui.
    if (precisaAceitarTermoSva(session, planoEscolhido)) {
      session.planoEscolhido = planoEscolhido;
      session.observacaoWifiExtendido = payload.observacao || "";
      await pedirAceiteTermoSva(celular, session, "wifi_extendido", texto);
      return;
    }

    session.planoEscolhido = planoEscolhido;
    session.observacaoWifiExtendido = payload.observacao || "";
    session.wifiExtendidoStep = null;

    const resumoWifiExtendido =
      `📶 *Nova Solicitação de Wifi Extendido*\n\n` +
      `👤 *Nome:* ${session.nome || "Não informado"}\n` +
      `📄 *CPF:* ${session.cpf || "Não informado"}\n` +
      `📱 *Celular:* ${session.celularCliente || celular}\n` +
      `📧 *Email:* ${session.email || "Não informado"}\n` +
      `🔑 *Login:* ${session.login || "Não informado"}\n` +
      `📍 *Endereço:* ${session.endereco_wifi_extendido || "Não informado"}\n` +
      `🪪 *RG:* ${session.rg || "Não informado"}\n` +
      `🛜 *Plano Solicitado:* ${session.planoEscolhido}\n` +
      `📝 *Observação:* ${session.observacaoWifiExtendido || "Sem observação"}`;

    const resumoEmailHtml =
      `<h3>Solicitação de Wifi Extendido</h3>` +
      `<p><b>Nome:</b> ${session.nome || "Não informado"}</p>` +
      `<p><b>CPF:</b> ${session.cpf || "Não informado"}</p>` +
      `<p><b>Celular:</b> ${session.celularCliente || celular}</p>` +
      `<p><b>Email:</b> ${session.email || "Não informado"}</p>` +
      `<p><b>Login:</b> ${session.login || "Não informado"}</p>` +
      `<p><b>Endereço:</b> ${session.endereco_wifi_extendido || "Não informado"}</p>` +
      `<p><b>RG:</b> ${session.rg || "Não informado"}</p>` +
      `<p><b>Plano Solicitado:</b> ${planoEscolhido}</p>` +
      `<p><b>Observação:</b> ${session.observacaoWifiExtendido || "Sem observação"}</p>`;

    try {
      sendServiceEmail(resumoEmailHtml);
    } catch (e) {
      console.error("Erro ao enviar email de wifi extendido:", e);
    }

    let solicitacaoSalva: SolicitacaoServico | null = null;
    try {
      solicitacaoSalva = await salvarSolicitacaoWifiExtendido(session, celular);
    } catch (error) {
      console.error("Erro ao salvar solicitação de wifi extendido:", error);
    }

    try {
      await criarChamadoMkauth(
        "WIFI EXTENDIDO",
        session,
        resumoWifiExtendido,
        solicitacaoSalva,
      );
    } catch (e) {
      console.error("[Chamado] Erro ao criar chamado de wifi extendido:", e);
    }

    await Finalizar(resumoWifiExtendido, celular, true, undefined, solicitacaoSalva, session.nome);

    try {
      const planoRecord = session.planoEscolhido
        ? await MkauthDataSource.getRepository(SisPlano).findOne({
            where: { nome: session.planoEscolhido },
          })
        : null;
      const valorPlano = planoRecord?.valor || "0.00";

      const payloadZap = {
        ...(solicitacaoSalva?.dados || {}),
        nome: session.nome || "Não informado",
        cpf: session.cpf || "Não informado",
        email: session.email || "financeiro@wiptelecom.com.br",
        telefone: session.celularCliente || celular,
        telefone_conversa: celular,
        login: session.login || "Não informado",
        endereco: session.endereco_wifi_extendido || "Não informado",
        numero: session.numero_wifi_extendido || "",
        bairro: session.bairro_wifi_extendido || "",
        cidade: session.cidade_wifi_extendido || "",
        estado: session.estado_wifi_extendido || "",
        cep: session.cep_wifi_extendido || "",
        vencimento: session.venc_wifi_extendido || "",
        termo: session.contrato_cliente || "",
        rg: session.rg || "Não informado",
        plano: session.planoEscolhido,
        valor: valorPlano,
        valor_plano: valorPlano,
      };

      const zapResponse = await ZapSign.createContractWifiExtendido(
        payloadZap as any,
      );
      const zapSignUrl = zapResponse.signers[0].sign_url;

      if (solicitacaoSalva) {
        solicitacaoSalva.token_zapsign = zapResponse.token;
        await AppDataSource.getRepository(SolicitacaoServico).save(
          solicitacaoSalva,
        );
      }

      await MensagensComuns(
        celular,
        "✅ Recebemos a sua solicitação!\nAqui está o link com Termo de Wifi Extendido para assinatura. Obrigado pela confiança!",
      );
      await MensagensComuns(
        celular,
        `📄 *Aqui está o seu Link de Assinatura:* ${zapSignUrl}\n\nPor favor, *Assine* para formalizarmos o serviço! 🚀`,
      );
      // Combo com streaming: o Termo de Adesão SVA vem junto.
      await enviarLinkDocumentoExtra(celular, zapResponse);
      session.stage = "awaiting_signature_link";
    } catch (error: any) {
      console.error(
        "Erro ao gerar link de assinatura do wifi extendido:",
        error?.response?.data || error?.message || error,
      );
      await MensagensComuns(
        celular,
        "✅ Recebemos a sua solicitação!\nEntraremos em contato em breve para enviar o link com Termo de Wifi Extendido. Obrigado pela confiança!",
      );
      session.stage = "awaiting_signature_link";
    }
    return;
  } catch (error) {
    await MensagensComuns(
      celular,
      "📋 Por favor, preencha o formulário de Wifi Extendido clicando no botão enviado acima.",
    );
  }
}

export async function handleSelectPlanTroca(
  celular: any,
  texto: any,
  session: any,
) {
  if (texto.toLowerCase() === "fibra") {
    await MensagemLista(celular, "Escolha seu Plano", {
      sections: [
        {
          title: "Fibra (Urbano)",
          rows: [
            { id: "option_1", title: "🟣 400 MEGA R$ 89,90" },
            { id: "option_2", title: "🟩 500 MEGA R$ 99,90" },
            { id: "option_3", title: "🔴 600 MEGA R$ 109,90" },
            { id: "option_4", title: "🟡 700 MEGA R$ 129,90" },
            { id: "option_5", title: "🟦 800 MEGA R$ 159,90" },
          ],
        },
        {
          title: "Fibra (Rural)",
          rows: [
            { id: "option_6", title: "🟤 340 MEGA R$ 159,90" },
            { id: "option_7", title: "🟠 500 MEGA R$ 199,90" },
          ],
        },
      ],
    });
    session.stage = "plan_troca_final";
  } else if (
    texto.toLowerCase() === "radio" ||
    texto.toLowerCase() === "rádio"
  ) {
    await MensagemLista(celular, "Escolha seu Plano", {
      sections: [
        {
          title: "Escolha seu Plano",
          rows: [
            { id: "option_8", title: "🟩 20 MEGA R$ 89,90" },
            { id: "option_9", title: "🟦 30 MEGA R$ 119,90" },
          ],
        },
      ],
    });
    session.stage = "plan_troca_final";
  } else {
    await MensagensComuns(celular, "Aperte nos Botoes de Fibra ou Rádio");
  }
}

const planosValidos = [
  "🟣 400 MEGA R$ 89,90",
  "🟩 500 MEGA R$ 99,90",
  "🔴 600 MEGA R$ 109,90",
  "🟡 700 MEGA R$ 129,90",
  "🟦 800 MEGA R$ 159,90",
  "🟤 340 MEGA R$ 159,90",
  "🟠 500 MEGA R$ 199,90",
  "🟩 20 MEGA R$ 89,90",
  "🟦 30 MEGA R$ 119,90",
];

export async function handlePlanTrocaFinal(
  celular: any,
  texto: any,
  session: any,
) {
  if (planosValidos.includes(texto)) {
    session.planoEscolhido = texto;
    session.stage = "finish_troca_plan";
    await MensagemBotao(
      celular,
      "Clique em *Concluir* para Terminar a *Alteração de Plano*",
      "Concluir",
    );
  } else {
    await MensagensComuns(celular, "Aperte nos Botoes da Lista");
  }
}

export async function handleFinishTrocaPlan(celular: any, session: any) {
  await MensagensComuns(
    celular,
    "🫱🏻‍🫲🏼 *Parabéns* estamos quase lá...\n🔍 Um de nossos *atendentes* entrará em contato para concluir a sua *Alteração de plano* enviando o *link* com os *Termos de Alteração de Plano, Termo de Adesão e Contrato de Permanência* a serem *assinados*\n\nClique no botão abaixo para finalizar",
  );
  let dadosCliente = session.dadosCompleto
    ? JSON.stringify(session.dadosCompleto, null, 2)
    : "Dados não encontrados";
  session.servicoAviso = "Alteração de Plano";
  session.msgDadosFinais = `*🔌 Alteração de Plano* \nPlano Escolhido: ${session.planoEscolhido}\nDados do Cliente: ${dadosCliente}`;
  logAndEmailFinalize(session);
  try {
    await criarChamadoMkauth(
      "ALTERACAO DE PLANO",
      session,
      session.msgDadosFinais,
    );
  } catch (e) {
    console.error("[Chamado] Erro ao criar chamado de alteração de plano:", e);
  }
  await MensagemBotao(celular, "Concluir Solicitação", "Finalizar");
  session.stage = "finalizar";
}

export async function handleChooseTypeRenovacao(
  celular: any,
  texto: any,
  session: any,
) {
  if (texto.toLowerCase() === "sim concordo") {
    await MensagensComuns(
      celular,
      "🫱🏻‍🫲🏼 *Parabéns* estamos quase lá...\n🔍 Um de nossos *atendentes* entrará em contato para concluir a sua *Renovação* enviando o *link* com os *Termos de Adesão e Contrato de Permanência* a serem *assinados*\n\n Clique em finalizar abaixo para terminar a conversa",
    );
    let dadosCliente = session.dadosCompleto
      ? JSON.stringify(session.dadosCompleto, null, 2)
      : "Dados não encontrados";
    session.servicoAviso = "Renovação Contratual";
    session.msgDadosFinais = `*🆕 Renovação Contratual* \nDados do Cliente: ${dadosCliente}`;
    logAndEmailFinalize(session);
    try {
      await criarChamadoMkauth(
        "RENOVACAO CONTRATUAL",
        session,
        session.msgDadosFinais,
      );
    } catch (e) {
      console.error(
        "[Chamado] Erro ao criar chamado de renovação contratual:",
        e,
      );
    }
    await MensagemBotao(celular, "Concluir Solicitação", "Finalizar");
    session.stage = "finalizar";
  } else if (texto.toLowerCase() === "nao" || texto.toLowerCase() === "não") {
    await MensagensComuns(
      celular,
      "🤷🏽 *Infelizmente* não podemos dar continuidade ao seu *atendimento* por não Aceitar os *Termos!!*",
    );
    session._deleted = true;
  } else {
    await MensagensComuns(celular, "Aperte nos Botoes de Sim ou Não");
  }
}
