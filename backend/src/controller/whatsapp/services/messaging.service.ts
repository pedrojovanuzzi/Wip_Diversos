import { Queue } from "bullmq";
import { url, token, redisOptions } from "../config";
import ApiMkDataSource from "../../../database/API_MK";
import Mensagens from "../../../entities/APIMK/Mensagens";
import { conversation, deleteSession } from "./session.service";

export const whatsappOutgoingQueue = new Queue("whatsapp-outgoing", {
  connection: redisOptions,
});

export const whatsappIncomingQueue = new Queue("whatsapp-incoming", {
  connection: redisOptions,
});

// attempts: 1 — evita reenvio duplicado quando a API processa mas retorna timeout de rede.
// Mensagens de WhatsApp não são idempotentes: retry bem-sucedido = duplicata para o usuário.
const defaultJobOptions = {
  removeOnComplete: true,
  removeOnFail: false,
  attempts: 1,
};

async function saveOutgoingMessage(content: string) {
  if (
    conversation?.conv_id === null ||
    conversation?.conv_id === undefined ||
    typeof conversation.conv_id !== "number"
  ) {
    return;
  }

  try {
    await ApiMkDataSource.getRepository(Mensagens).save({
      conv_id: conversation.conv_id,
      sender_id: conversation.receiver_id,
      content,
      timestamp: new Date(Date.now() + 3 * 60 * 60 * 1000),
    });
  } catch (error) {
    console.error("Erro ao salvar mensagem de saída no histórico:", error);
  }
}

function authHeaders() {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

export async function MensagensComuns(recipient_number: any, msg: any) {
  try {
    const payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: recipient_number,
      type: "text",
      text: {
        preview_url: false,
        body: String(msg),
      },
    };

    await whatsappOutgoingQueue.add(
      "send-message",
      { url, payload, headers: authHeaders() },
      defaultJobOptions,
    );

    await saveOutgoingMessage(msg);
  } catch (error) {
    console.error("Error queueing message:", error);
  }
}

/**
 * Cabeçalho do template notificacao_pagamento ("Pagamento do {{1}}
 * Concluido com Sucesso"): {{1}} = nome do cliente.
 * A Meta recusa variável vazia, por isso o "Cliente" de reserva. O
 * cabeçalho tem limite de 60 caracteres no total, então o nome é cortado.
 */
export function componentesNomeCliente(nome?: string | null) {
  const texto = String(nome ?? "").replace(/\s+/g, " ").trim() || "Cliente";
  return [
    { type: "header", parameters: [{ type: "text", text: texto.slice(0, 30) }] },
  ];
}

/** O que os avisos de solicitação mostram para a equipe. */
export interface AvisoSolicitacao {
  id?: number | string | null;
  servico?: string | null;
  data_solicitacao?: Date | string | null;
  login_cliente?: string | null;
  dados?: { nome?: string | null } | null;
}

/** 07/12/2026 14:30, no fuso de Brasília. */
export function dataHoraAviso(data?: Date | string | null) {
  const d = data ? new Date(data) : new Date();
  const valida = isNaN(d.getTime()) ? new Date() : d;
  return valida
    .toLocaleString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
    .replace(",", "");
}

/**
 * Corpo dos templates de aviso à equipe (4 variáveis):
 *   aviso_solicitacao_servico → "A solicitação nº {{1}} foi registrada para
 *     o cliente {{2}}. Serviço: {{3}}. Data: {{4}}. ..."
 *   aviso_assinatura_contrato → "O contrato da solicitação nº {{1}} foi
 *     assinado pelo cliente {{2}}. Serviço: {{3}}. Data da assinatura: {{4}}. ..."
 * A Meta recusa variável vazia (e quebra de linha ou tab dentro dela), por
 * isso cada campo tem reserva e os espaços são juntados.
 */
export function componentesAvisoSolicitacao(
  sol?: AvisoSolicitacao | null,
  extra: { nome?: string | null; servico?: string | null; data?: Date | string | null } = {},
) {
  const limpo = (v: unknown, reserva: string, max = 100) =>
    (String(v ?? "").replace(/\s+/g, " ").trim() || reserva).slice(0, max);
  const valores = [
    limpo(sol?.id, "-", 20),
    limpo(sol?.dados?.nome || extra.nome || sol?.login_cliente, "Cliente"),
    limpo(sol?.servico || extra.servico, "Não informado"),
    dataHoraAviso(extra.data ?? sol?.data_solicitacao),
  ];
  return [
    {
      type: "body",
      parameters: valores.map((text) => ({ type: "text", text })),
    },
  ];
}

/**
 * Template aviso_solicitacao_servico para a equipe. Passe a solicitação
 * salva; `extra` cobre os fluxos do bot que ainda não gravaram uma.
 */
export async function enviarNotificacaoServico(
  recipient_number: any,
  solicitacao?: AvisoSolicitacao | null,
  extra: { nome?: string | null; servico?: string | null } = {},
) {
  try {
    await whatsappOutgoingQueue.add(
      "send-template",
      {
        url,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: recipient_number,
          type: "template",
          template: {
            name: "aviso_solicitacao_servico",
            language: { code: "pt_BR" },
            components: componentesAvisoSolicitacao(solicitacao, extra),
          },
        },
        headers: authHeaders(),
      },
      defaultJobOptions,
    );
  } catch (error: any) {
    console.error(
      "Error queueing aviso_solicitacao_servico template:",
      error.message,
    );
  }
}

export async function PodeMePassarOCpf(recipient_number: any) {
  try {
    let msg =
      "Sim, De acordo com a *Lei Geral de Proteção de Dados* 🔒 é preciso do seu consentimento para troca de dados, pode me fornecer seu *CPF/CNPJ*? 🖋️\n\n";
    msg += "Caso queira voltar ao Menu Inicial digite *início*";

    await whatsappOutgoingQueue.add(
      "send-message",
      {
        url,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: recipient_number,
          type: "text",
          text: { preview_url: false, body: String(msg) },
        },
        headers: authHeaders(),
      },
      defaultJobOptions,
    );

    await saveOutgoingMessage("Pode me passar o CPF?");
  } catch (error) {
    console.error("Error sending message:", error);
  }
}

export async function boasVindas(receivenumber: any) {
  try {
    await whatsappOutgoingQueue.add(
      "send-template",
      {
        url,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: receivenumber,
          type: "template",
          template: {
            name: "bem_vindo",
            language: { code: "pt_BR" },
            components: [{ type: "body" }],
          },
        },
        headers: authHeaders(),
      },
      defaultJobOptions,
    );

    await saveOutgoingMessage("Bem-vindo ao nosso serviço de WhatsApp!");
  } catch (error) {
    console.error("Error sending template message:", error);
  }
}

export async function MensagemTermos(
  receivenumber: any,
  header: any,
  body: any,
  right_text_url: any,
  url_site: any,
) {
  try {
    await whatsappOutgoingQueue.add(
      "send-terms",
      {
        url,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: receivenumber,
          type: "interactive",
          interactive: {
            type: "cta_url",
            header: { type: "text", text: header },
            body: { text: body },
            action: {
              name: "cta_url",
              parameters: { display_text: right_text_url, url: url_site },
            },
          },
        },
        headers: authHeaders(),
      },
      defaultJobOptions,
    );

    await saveOutgoingMessage("Termos Enviados");
    console.log("Termos na fila para enviar");
  } catch (error: any) {
    console.error("Erro ao enviar mensagem com botão de link:", error.message);
  }
}

export async function MensagemBotao(
  receivenumber: any,
  texto: any,
  title1: any,
  title2: any = 0,
  title3: any = 0,
) {
  try {
    const buttons: any[] = [
      { type: "reply", reply: { id: "1", title: title1 } },
    ];

    if (title2 != 0) {
      buttons.push({ type: "reply", reply: { id: "2", title: title2 } });
    }
    if (title3 != 0) {
      buttons.push({ type: "reply", reply: { id: "3", title: title3 } });
    }

    await whatsappOutgoingQueue.add(
      "send-button",
      {
        url,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: receivenumber,
          type: "interactive",
          interactive: {
            type: "button",
            body: { text: texto },
            action: { buttons },
          },
        },
        headers: authHeaders(),
      },
      defaultJobOptions,
    );

    await saveOutgoingMessage("Mensagem de Botão Enviada");
  } catch (error: any) {
    console.error("Error queueing button message:", error.message);
  }
}

export async function MensagemLista(
  receivenumber: any,
  titulo: any,
  campos: any,
) {
  try {
    await whatsappOutgoingQueue.add(
      "send-list",
      {
        url,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: receivenumber,
          type: "interactive",
          interactive: {
            type: "list",
            body: { text: titulo },
            action: {
              button: "Ver opções",
              sections: campos.sections.map(
                (section: { title: any; rows: any[] }) => ({
                  title: section.title,
                  rows: section.rows.map(
                    (row: { id: any; title: any; description?: any }) => ({
                      id: row.id,
                      title: row.title,
                      // O WhatsApp corta a descrição em 72 caracteres e recusa a
                      // mensagem inteira se vier maior.
                      ...(row.description
                        ? { description: String(row.description).slice(0, 72) }
                        : {}),
                    }),
                  ),
                }),
              ),
            },
          },
        },
        headers: authHeaders(),
      },
      defaultJobOptions,
    );

    await saveOutgoingMessage("Lista de Opções Enviada");
    console.log("Lista de opções enviada a fila.");
  } catch (error: any) {
    console.error("Erro ao enviar mensagem de lista:", error.message);
  }
}

const AVISO_FLOW =
  "⚠️ Esta contratação estará sujeito à análise de viabilidade técnica ou consulta cadastral (CPF/CNPJ), podendo influenciar na disponibilidade, valores (pagos ou gratuitos da instalação), valores do plano e condições do serviço. A contratação será confirmada após análise. Caso esteja de acordo, prossiga com o preenchimento do formulário abaixo👇🏻";

export async function MensagemFlow(
  receivenumber: any,
  flowName: string,
  ctaText: string,
  planosDoSistema: any[] = [],
) {
  try {
    await MensagensComuns(receivenumber, AVISO_FLOW);
    await whatsappOutgoingQueue.add(
      "send-flow",
      {
        url,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: receivenumber,
          type: "interactive",
          interactive: {
            type: "flow",
            body: {
              text: "Preencha o formulário abaixo para prosseguir com o seu cadastro.",
            },
            action: {
              name: "flow",
              parameters: {
                flow_message_version: "3",
                flow_name: flowName,
                flow_cta: ctaText,
                flow_token: `sessao_${receivenumber}_${Date.now()}`,
                flow_action: "navigate",
                flow_action_payload: {
                  screen: "CADASTRO_COMPLETO",
                  data: { planos_do_sistema: planosDoSistema },
                },
                mode: "published",
              },
            },
          },
        },
        headers: authHeaders(),
      },
      {
        removeOnComplete: true,
        removeOnFail: false,
        attempts: 1,
      },
    );

    console.log(`Flow '${flowName}' enviado para ${receivenumber}`);
  } catch (error: any) {
    console.error("Erro ao enviar Flow:", error.message);
  }
}

export async function MensagemFlowEndereco(
  receivenumber: any,
  flowName: string,
  ctaText: string,
) {
  try {
    await MensagensComuns(receivenumber, AVISO_FLOW);
    await whatsappOutgoingQueue.add(
      "send-flow",
      {
        url,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: receivenumber,
          type: "interactive",
          interactive: {
            type: "flow",
            body: {
              text: "Preencha o formulário abaixo para prosseguir com a mudança de endereço.",
            },
            action: {
              name: "flow",
              parameters: {
                flow_message_version: "3",
                flow_name: flowName,
                flow_cta: ctaText,
                flow_token: `sessao_${receivenumber}_${Date.now()}`,
                flow_action: "navigate",
                flow_action_payload: { screen: "MUDANCA_ENDERECO" },
                mode: "published",
              },
            },
          },
        },
        headers: authHeaders(),
      },
      defaultJobOptions,
    );

    console.log(`Flow '${flowName}' enviado para ${receivenumber}`);
  } catch (error: any) {
    console.error(
      "Erro ao enviar Flow de Mudança de Endereço:",
      error.message,
    );
  }
}

export async function MensagemFlowTrocaPlano(
  receivenumber: any,
  flowName: string,
  ctaText: string,
  planosDoSistema: any[] = [],
) {
  try {
    await MensagensComuns(receivenumber, AVISO_FLOW);
    await whatsappOutgoingQueue.add(
      "send-flow",
      {
        url,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: receivenumber,
          type: "interactive",
          interactive: {
            type: "flow",
            body: {
              text: "Escolha o novo plano desejado no formulario abaixo.",
            },
            action: {
              name: "flow",
              parameters: {
                flow_message_version: "3",
                flow_name: flowName,
                flow_cta: ctaText,
                flow_token: `sessao_${receivenumber}_${Date.now()}`,
                flow_action: "navigate",
                flow_action_payload: {
                  screen: "ALTERACAO_PLANO",
                  data: { planos_do_sistema: planosDoSistema },
                },
                mode: "published",
              },
            },
          },
        },
        headers: authHeaders(),
      },
      {
        removeOnComplete: true,
        removeOnFail: false,
        attempts: 1,
      },
    );

    console.log(`Flow '${flowName}' de troca de plano enviado para ${receivenumber}`);
  } catch (error: any) {
    console.error("Erro ao enviar Flow de Troca de Plano:", error.message);
  }
}

export async function MensagemFlowWifiExtendido(
  receivenumber: any,
  flowName: string,
  ctaText: string,
  planosDoSistema: any[] = [],
) {
  try {
    await MensagensComuns(receivenumber, AVISO_FLOW);
    await whatsappOutgoingQueue.add(
      "send-flow",
      {
        url,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: receivenumber,
          type: "interactive",
          interactive: {
            type: "flow",
            body: {
              text: "Escolha o plano de Wifi Extendido desejado no formulario abaixo.",
            },
            action: {
              name: "flow",
              parameters: {
                flow_message_version: "3",
                flow_name: flowName,
                flow_cta: ctaText,
                flow_token: `sessao_${receivenumber}_${Date.now()}`,
                flow_action: "navigate",
                flow_action_payload: {
                  screen: "WIFI_EXTENDIDO",
                  data: { planos_do_sistema: planosDoSistema },
                },
                mode: "published",
              },
            },
          },
        },
        headers: authHeaders(),
      },
      {
        removeOnComplete: true,
        removeOnFail: false,
        attempts: 1,
      },
    );

    console.log(`Flow '${flowName}' de wifi extendido enviado para ${receivenumber}`);
  } catch (error: any) {
    console.error("Erro ao enviar Flow de Wifi Extendido:", error.message);
  }
}

export async function MensagemFlowTrocaTitularidadeContato(
  receivenumber: any,
  flowName: string,
  ctaText: string,
) {
  const flowRef = String(flowName || "").trim();
  const flowIdentifier = /^\d+$/.test(flowRef)
    ? { flow_id: flowRef }
    : { flow_name: flowRef };

  try {
    await MensagensComuns(receivenumber, AVISO_FLOW);
    await whatsappOutgoingQueue.add(
      "send-flow",
      {
        url,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: receivenumber,
          type: "interactive",
          interactive: {
            type: "flow",
            body: {
              text: "Preencha o nome completo e o celular da pessoa com quem devemos entrar em contato sobre a alteração de titularidade.",
            },
            action: {
              name: "flow",
              parameters: {
                flow_message_version: "3",
                ...flowIdentifier,
                flow_cta: ctaText,
                flow_token: `sessao_${receivenumber}_${Date.now()}`,
                flow_action: "navigate",
                flow_action_payload: {
                  screen: "TROCA_TITULARIDADE_CONTATO",
                },
                mode: "published",
              },
            },
          },
        },
        headers: authHeaders(),
      },
      {
        removeOnComplete: true,
        removeOnFail: false,
        attempts: 1,
      },
    );

    console.log(`Flow '${flowName}' de contato enviado para ${receivenumber}`);
  } catch (error: any) {
    console.error(
      "Erro ao enviar Flow de Contato da Alteração de Titularidade:",
      error.message,
    );
  }
}

export async function MensagemFlowTrocaTitularidadeContratacao(
  receivenumber: any,
  flowName: string,
  ctaText: string,
  planosDoSistema: any[] = [],
) {
  const flowRef = String(flowName || "").trim();
  const flowIdentifier = /^\d+$/.test(flowRef)
    ? { flow_id: flowRef }
    : { flow_name: flowRef };

  try {
    await MensagensComuns(receivenumber, AVISO_FLOW);
    await whatsappOutgoingQueue.add(
      "send-flow",
      {
        url,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: receivenumber,
          type: "interactive",
          interactive: {
            type: "flow",
            body: {
              text: "Preencha os dados para contratação da alteração de titularidade.",
            },
            action: {
              name: "flow",
              parameters: {
                flow_message_version: "3",
                ...flowIdentifier,
                flow_cta: ctaText,
                flow_token: `sessao_${receivenumber}_${Date.now()}`,
                flow_action: "navigate",
                flow_action_payload: {
                  screen: "TROCA_TITULARIDADE_CONTRATACAO",
                  data: { planos_do_sistema: planosDoSistema },
                },
                mode: "published",
              },
            },
          },
        },
        headers: authHeaders(),
      },
      {
        removeOnComplete: true,
        removeOnFail: false,
        attempts: 1,
      },
    );

    console.log(
      `Flow '${flowName}' de contratação enviado para ${receivenumber}`,
    );
  } catch (error: any) {
    console.error(
      "Erro ao enviar Flow de Contratação da Alteração de Titularidade:",
      error.message,
    );
  }
}

 export async function MensagemFlowMudancaComodo(
    receivenumber: any,
    flowName: string,
    ctaText: string,
  ) {
    try {
      await MensagensComuns(receivenumber, AVISO_FLOW);
      await whatsappOutgoingQueue.add(
        "send-flow",
        {
          url,
          payload: {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: receivenumber,
            type: "interactive",
            interactive: {
              type: "flow",
              body: {
                text: "Preencha o formulário abaixo para prosseguir com a mudança de cômodo.",
              },
              action: {
                name: "flow",
                parameters: {
                  flow_message_version: "3",
                  flow_name: flowName,
                  flow_cta: ctaText,
                  flow_token: `sessao_${receivenumber}_${Date.now()}`,
                  flow_action: "navigate",
                  flow_action_payload: {
                    screen: "MUDANCA_COMODO",
                  },
                  mode: "published",
                },
              },
            },
          },
          headers: {
            Authorization: `Bearer ${token}`,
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

      console.log(`Flow '${flowName}' enviado para ${receivenumber}`);
    } catch (error: any) {
      console.error("Erro ao enviar Flow de Mudança de Cômodo:", error.message);
    }
  }

export async function MensagensDeMidia(
  receivenumber: any,
  type: any,
  mediaID: any,
  filename: any,
) {
  try {
    await whatsappOutgoingQueue.add(
      "send-media",
      {
        url,
        payload: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: receivenumber,
          type: type,
          document: { id: mediaID, filename: filename },
        },
        headers: authHeaders(),
      },
      { removeOnComplete: true, removeOnFail: false },
    );

    await saveOutgoingMessage("Arquivo Enviado");
  } catch (error: any) {
    console.error("Error queueing media message:", error.message);
  }
}

/**
 * Fecha uma solicitação feita pelo WhatsApp: manda o resumo e o template
 * aviso_solicitacao_servico para a equipe (TEST_PHONE).
 *
 * O resumo é texto livre e a Meta só o entrega se a equipe falou com o
 * número da empresa nas últimas 24h (erro 131047). O template chega sempre,
 * por isso sai junto daqui, em todo fluxo que chama Finalizar.
 */
export async function Finalizar(
  msg: any,
  celular: any,
  keepSession = false,
  session?: any,
  solicitacao?: AvisoSolicitacao | null,
  nomeCliente?: string | null,
) {
  try {
    await MensagensComuns(process.env.TEST_PHONE, msg);
    if (process.env.TEST_PHONE) {
      await enviarNotificacaoServico(process.env.TEST_PHONE, solicitacao, {
        nome: nomeCliente || session?.dadosCompleto?.nome || session?.nome,
        servico: session?.servicoAviso,
      });
    }
    if (!keepSession) {
      if (session) session._deleted = true;
      deleteSession(celular);
    }

    await saveOutgoingMessage(msg);
  } catch (error) {
    console.log("Error sending message:", error);
  }
}
