import { Request, Response } from "express";
import API_MK from "../database/API_MK";
import Mensagens from "../entities/APIMK/Mensagens";
import Conversations from "../entities/APIMK/Conversations";
import Conversation_Users from "../entities/APIMK/Conversation_Users";
import PeopleConversations from "../entities/APIMK/People_Conversations";
import { In, Like } from "typeorm";
import axios from "axios";
import { ClientesEntities } from "../entities/ClientesEntities";
import MkauthSource from "../database/MkauthSource";
import { MODELOS_WHATSAPP, modeloPorNome, montarTexto } from "../services/whatsappModelos";
import {
  assuntosEmAberto,
  chamadosAbertosDe,
  ChamadoDoAviso,
  enviarComRegistro,
  loginsComChamado,
  ultimosAvisos,
} from "../services/chamadoAvisos";
import { usuarioDe } from "../services/mkauthTitulos";

const isSandbox = process.env.SERVIDOR_HOMOLOGACAO === "true";

const url = isSandbox
  ? `https://graph.facebook.com/v22.0/${process.env.WA_PHONE_NUMBER_ID_TEST}/messages`
  : `https://graph.facebook.com/v22.0/${process.env.WA_PHONE_NUMBER_ID}/messages`;

const urlMedia = isSandbox
  ? `https://graph.facebook.com/v22.0/${process.env.WA_PHONE_NUMBER_ID_TEST}/media`
  : `https://graph.facebook.com/v22.0/${process.env.WA_PHONE_NUMBER_ID}/media`;

const token = isSandbox
  ? process.env.CLOUD_API_ACCESS_TOKEN_TEST
  : process.env.CLOUD_API_ACCESS_TOKEN;

class WhatsappController {
  getConversations = async () => {
    try {
      const selectConversations = API_MK.getRepository(Conversations);
      const conversations = await selectConversations.find({
        select: ["id", "nome"],
        order: { id: "ASC" },
      });

      const selectConversationUsers = API_MK.getRepository(Conversation_Users);
      const conversationUsers = await selectConversationUsers.find({
        select: ["conv_id", "user_id"],
        order: { conv_id: "ASC", user_id: "ASC" },
      });

      const selectPeopleConversations =
        API_MK.getRepository(PeopleConversations);
      const peopleConversations = await selectPeopleConversations.find({
        select: ["id", "nome", "telefone"],
        order: { id: "ASC" },
      });

      const selectMensagens = API_MK.getRepository(Mensagens);
      const mensagens = await selectMensagens.find({
        select: ["id", "conv_id", "sender_id", "content"],
        order: { timestamp: "ASC", id: "ASC" },
      });

      const userByConvId = new Map();
      conversationUsers.forEach((user) => {
        const users = peopleConversations.find(
          (people) => people.id === user.user_id,
        );
        if (users)
          userByConvId.set(user.conv_id, {
            nome: users.nome,
            telefone: users.telefone,
          });
      });

      const messagesByConvId = new Map();
      mensagens.forEach((message) => {
        if (!messagesByConvId.has(message.conv_id)) {
          messagesByConvId.set(message.conv_id, []);
        }
        messagesByConvId.get(message.conv_id).push({
          conv_id: message.conv_id,
          sender_id: message.sender_id,
          content: message.content,
          timestamp: message.timestamp,
        });
      });

      let conversationObjects = conversations.map((conv) => ({
        id: conv.id,
        user: userByConvId.get(conv.id) || {
          nome: "Desconhecido",
          telefone: "",
        },
        messages: messagesByConvId.get(conv.id) || [],
      }));

      conversationObjects = conversationObjects.filter((conv) => conv.id !== 1);

      return conversationObjects;
    } catch (error) {
      console.error("Error getting conversations:", error);
    }
  };

  getLastMessages = async (req: Request, res: Response) => {
    try {
      const lastMessagesSelect = API_MK.getRepository(Mensagens);
      const lastMessages = await lastMessagesSelect.find({
        order: { id: "DESC" },
        take: 500,
      });

      const conversationsSelect = API_MK.getRepository(Conversations);
      const conversations = await Promise.all(
        lastMessages
          .filter((msg) => msg.sender_id !== 1)
          .map((msg) =>
            conversationsSelect.findOne({ where: { id: msg.sender_id } }),
          ),
      );

      let conversationsNotSame = conversations.filter(
        (msg, index, self) =>
          index === self.findIndex((m) => m?.id === msg?.id),
      );

      const IdNamePhone = API_MK.getRepository(PeopleConversations);

      const peopleConversations = await Promise.all(
        conversationsNotSame.map((p) =>
          IdNamePhone.findOne({ where: { id: p?.id } }),
        ),
      );

      const formatted = peopleConversations
        .filter((pc) => pc !== null)
        .map((pc) => ({
          id: pc?.id,
          user: {
            nome: pc?.nome,
            telefone: pc?.telefone,
          },
        }));

      res.status(200).json(formatted);
    } catch (error) {
      res.status(500).json(error);
    }
  };

  getConversation = async (userId: number) => {
    try {
      const selectConversations = API_MK.getRepository(Conversations);
      const selectConversationUsers = API_MK.getRepository(Conversation_Users);
      const selectPeopleConversations =
        API_MK.getRepository(PeopleConversations);
      const selectMensagens = API_MK.getRepository(Mensagens);

      // busca todos os relacionamento do usuário com conversas
      const conversationUsers = await selectConversationUsers.find({
        where: { user_id: userId },
        select: ["conv_id", "user_id"],
      });

      // pega os IDs de conversas associadas a esse user_id
      const convIds = conversationUsers.map((conv) => conv.conv_id);

      // busca as conversas desse usuário
      const conversations = await selectConversations.find({
        where: { id: In(convIds) },
        select: ["id", "nome"],
        order: { id: "ASC" },
      });

      // busca os dados do usuário
      const user = await selectPeopleConversations.findOneBy({ id: userId });

      // busca todas as mensagens associadas às conversas dele
      const mensagens = await selectMensagens.find({
        where: convIds.length ? { conv_id: In(convIds) } : undefined,
        select: ["id", "conv_id", "sender_id", "content", "timestamp"],
        order: { timestamp: "ASC", id: "ASC" },
      });

      const messagesByConvId = new Map();
      mensagens.forEach((message) => {
        if (!messagesByConvId.has(message.conv_id)) {
          messagesByConvId.set(message.conv_id, []);
        }
        messagesByConvId.get(message.conv_id).push({
          conv_id: message.conv_id,
          sender_id: message.sender_id,
          content: message.content,
          timestamp: message.timestamp,
        });
      });

      const conversationObjects = conversations.map((conv) => ({
        id: conv.id,
        user: user
          ? { nome: user.nome, telefone: user.telefone }
          : { nome: "Desconhecido", telefone: "" },
        messages: messagesByConvId.get(conv.id) || [],
      }));

      return conversationObjects;
    } catch (error) {
      console.error("Error getting conversations by user ID:", error);
    }
  };

  receiveUsers = async (req: Request, res: Response) => {
    try {
      const conversationObjects = await this.getConversations();
      res.status(200).json({ conversations: conversationObjects });
    } catch (error) {
      console.error("Error receiving users:", error);
      res.status(500).json({ error: "Failed to receive users" });
    }
  };

  receiveUser = async (req: Request, res: Response) => {
    try {
      const conversationObjects = await this.getConversation(req.body.id);
      res.status(200).json({ conversations: conversationObjects });
    } catch (error) {
      console.error("Error receiving users:", error);
      res.status(500).json({ error: "Failed to receive users" });
    }
  };

  changeName = async (req: Request, res: Response) => {
    const { id, nome } = req.body;

    try {
      const selectConversations = API_MK.getRepository(Conversations);
      const conversation = await selectConversations.findOneBy({ id });

      const selectPeopleConversations =
        API_MK.getRepository(PeopleConversations);
      const peopleConversation = await selectPeopleConversations.findOneBy({
        id,
      });

      if (!peopleConversation) {
        res.status(404).json({ error: "People conversation not found" });
        return;
      }

      if (!conversation) {
        res.status(404).json({ error: "Conversation not found" });
        return;
      }

      peopleConversation.nome = nome;
      await selectPeopleConversations.save(peopleConversation);

      conversation.nome = nome;
      await selectConversations.save(conversation);

      const conversations = await this.getConversations();

      res.status(200).json({ conversation: conversations });
    } catch (error) {
      console.error("Error changing conversation name:", error);
      res.status(500).json({ error: "Failed to change conversation name" });
    }
  };

  sendMessage = async (req: Request, res: Response) => {
    const { user, message } = req.body;

    if (!user || !message || !message.content) {
      res
        .status(400)
        .json({ message: "User and message content are required" });
      return;
    }

    const selectConversations = API_MK.getRepository(Conversations);
    const conversation = await selectConversations.findOneBy({
      id: message.conv_id,
    });

    if (!conversation) {
      res.status(404).json({ message: "Conversation not found" });
      return;
    }

    const selectMensagens = API_MK.getRepository(Mensagens);
    const newMessage = new Mensagens();
    newMessage.conv_id = message.conv_id;
    newMessage.sender_id = message.sender_id;
    newMessage.content = message.content;
    newMessage.timestamp = message.timestamp
      ? new Date(message.timestamp)
      : new Date(Date.now() - 3 * 60 * 60 * 1000);

    await selectMensagens.save(newMessage);

    const selectConversationUsers = API_MK.getRepository(Conversation_Users);
    const conversationUsers = await selectConversationUsers.find({
      where: { conv_id: message.conv_id },
      select: ["user_id"],
    });

    const userIds = conversationUsers.map((cu) => cu.user_id);
    const selectPeopleConversations = API_MK.getRepository(PeopleConversations);
    const peopleConversations = await selectPeopleConversations.find({
      where: { id: In(userIds) },
      select: ["id", "nome", "telefone"],
    });

    const recipient = peopleConversations.find(
      (pc) => pc.id !== message.sender_id,
    );

    if (!recipient) {
      res.status(404).json({ message: "Recipient not found" });
      return;
    }

    const recipient_number = recipient.telefone.replace(/\D/g, ""); // Remove non-numeric characters
    if (!recipient_number) {
      res.status(400).json({ message: "Invalid recipient phone number" });
      return;
    }

    await this.MensagensComuns(recipient_number, message.content);

    res.status(200).json({ message: "Message sent successfully" });
  };

  MensagensComuns = async (recipient_number: string, msg: string) => {
    try {
      const response = await axios.post(
        url,
        {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: recipient_number,
          type: "text",
          text: {
            preview_url: false,
            body: msg,
          },
        },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        },
      );
      return response.data;
    } catch (error: any) {
      console.error(
        "Error sending message:",
        error.response ? error.response.data : error.message,
      );
      throw error;
    }
  };

  MensagemTemplate = async (
    recipient_number: string,
    templateName: string,
    languageCode: string = "pt_BR",
    bodyParams: string[] = [],
    headerParams: string[] = [],
    // Botão de URL dinâmica: este trecho é concatenado à URL base do template.
    buttonUrlParam?: string,
  ) => {
    try {
      // Variáveis de cabeçalho e corpo ({{1}}, {{2}}, ...) na ordem informada
      const buildComponent = (type: "header" | "body", params: string[]) => ({
        type,
        parameters: params.map((text) => ({
          type: "text",
          text: String(text ?? ""),
        })),
      });

      const componentList: any[] = [
        ...(headerParams.length > 0
          ? [buildComponent("header", headerParams)]
          : []),
        ...(bodyParams.length > 0 ? [buildComponent("body", bodyParams)] : []),
        ...(buttonUrlParam
          ? [
              {
                type: "button",
                sub_type: "url",
                index: "0",
                parameters: [{ type: "text", text: String(buttonUrlParam) }],
              },
            ]
          : []),
      ];

      const components = componentList.length > 0 ? componentList : undefined;

      const response = await axios.post(
        url,
        {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: recipient_number,
          type: "template",
          template: {
            name: templateName,
            language: {
              code: languageCode,
            },
            ...(components ? { components } : {}),
          },
        },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        },
      );
      return response.data;
    } catch (error: any) {
      console.error(
        "Error sending template message:",
        error.response ? error.response.data : error.message,
      );
      throw error;
    }
  };

  // Substitui tokens do tipo {nome} pelos dados do cliente dentro das variáveis do template
  private resolveTemplateParams = (
    client: any,
    params: string[],
    // Só quando o template usa o chamado em aberto do cliente
    chamado?: ChamadoDoAviso,
  ) => {
    const portaOlt = client?.porta_olt ?? "";
    const tokens: Record<string, string> = {
      nome: (client?.nome ?? "").trim(),
      login: client?.login ?? "",
      slot: portaOlt.substring(0, 2),
      pon: portaOlt.substring(2, 4),
      slotpon: portaOlt.substring(0, 4),
      ...(chamado ? { chamado: chamado.chamado, abertura: chamado.abertura } : {}),
    };

    return params.map((param) => {
      const resolved = String(param ?? "").replace(
        /\{(\w+)\}/g,
        (match, key) => tokens[String(key).toLowerCase()] ?? match,
      );
      // A API rejeita parâmetro vazio; usa espaço para não quebrar o envio
      return resolved.trim() === "" ? " " : resolved;
    });
  };

  // Monta o prefixo de porta_olt a partir de slot/pon (2 dígitos cada, ex: 13 + 14 => "1314")
  private buildPortaOltPrefix = (slot?: any, pon?: any) => {
    const norm = (v: any) => {
      if (v === undefined || v === null || String(v).trim() === "") return null;
      const digits = String(v).replace(/\D/g, "");
      if (!digits) return null;
      return digits.padStart(2, "0").slice(-2);
    };

    const s = norm(slot);
    const p = norm(pon);

    if (!s) return null;
    return p ? `${s}${p}` : s;
  };

  /** Modelos de template prontos, para a tela de disparo. */
  listarModelos = (_req: Request, res: Response) => {
    res.status(200).json({ modelos: MODELOS_WHATSAPP });
  };

  /** Assuntos com chamado em aberto, para o filtro da tela de disparo. */
  listarAssuntos = async (_req: Request, res: Response) => {
    try {
      res.status(200).json({ assuntos: await assuntosEmAberto() });
    } catch (error) {
      console.error("Erro ao buscar os assuntos dos chamados:", error);
      res.status(500).json({ message: "Erro ao buscar os assuntos dos chamados." });
    }
  };

  sendBroadcast = async (req: Request, res: Response) => {
    if ((req.user?.permission ?? 0) < 5) {
      res.status(403).json({ message: "Permissão insuficiente" });
      return;
    }

    const {
      clientIds,
      message,
      templateName,
      slot,
      pon,
      templateParams,
      templateHeaderParams,
      templateLanguage,
    } = req.body;

    // Variáveis do template ({{1}}, {{2}}, ...) — podem conter tokens como {nome}
    const toParams = (value: any): string[] =>
      Array.isArray(value) ? value.map((p: any) => String(p ?? "")) : [];

    const bodyParams = toParams(templateParams);
    const headerParams = toParams(templateHeaderParams);

    const portaOltPrefix = this.buildPortaOltPrefix(slot, pon);
    const hasClientIds =
      clientIds && Array.isArray(clientIds) && clientIds.length > 0;

    if (!hasClientIds && !portaOltPrefix) {
      res.status(400).json({ message: "No clients selected." });
      return;
    }

    if (!message && !templateName) {
      res
        .status(400)
        .json({ message: "Message content or template name is required." });
      return;
    }

    const clientRepository = MkauthSource.getRepository(ClientesEntities);
    let successCount = 0;
    let failureCount = 0;
    const errors: any[] = [];

    try {
      // Envio por seleção manual OU por PON inteira (slot + pon => porta_olt)
      const where: any = hasClientIds
        ? { id: In(clientIds) }
        : { porta_olt: Like(`${portaOltPrefix}%`) };

      // No envio por PON, restringe a ativos por padrão (evita disparo em massa para inativos)
      if (!hasClientIds) {
        where.cli_ativado = req.body.status === "all" ? undefined : req.body.status || "s";
        if (where.cli_ativado === undefined) delete where.cli_ativado;
      }

      const clients = await clientRepository.find({
        where,
        // Campos usados nos tokens das variáveis do template ({nome}, {login}, {slot}, {pon})
        select: ["id", "nome", "celular", "fone", "login", "porta_olt"],
      });

      if (clients.length === 0) {
        res.status(404).json({
          message: hasClientIds
            ? "Nenhum cliente encontrado."
            : `Nenhum cliente encontrado na PON ${portaOltPrefix}.`,
        });
        return;
      }

      // Modelo ligado a um assunto de chamado (ou variável com {chamado} ou
      // {abertura}): só vai para quem tem o chamado em aberto.
      const modelo = modeloPorNome(templateName);
      const usaChamado =
        !!templateName &&
        (!!modelo?.assunto ||
          [...bodyParams, ...headerParams].some((p) => /\{(chamado|abertura)\}/i.test(p)));
      const chamados = usaChamado
        ? await chamadosAbertosDe(
            clients.map((c) => c.login).filter((l): l is string => !!l),
            modelo?.assunto,
          )
        : new Map<string, ChamadoDoAviso>();
      const avisados = modelo?.assunto
        ? await ultimosAvisos([...chamados.values()].map((c) => Number(c.id)))
        : new Map();

      for (const client of clients) {
        const chamado = chamados.get(String(client.login ?? "").trim().toLowerCase());
        if (usaChamado && !chamado) {
          failureCount++;
          errors.push({
            clientId: client.id,
            error: `${client.login}: sem chamado em aberto${modelo?.assunto ? ` com o assunto ${modelo.assunto}` : ""}`,
          });
          continue;
        }
        const avisado = chamado && avisados.get(Number(chamado.id));
        if (avisado && avisado.situacao !== "falhou") {
          failureCount++;
          errors.push({
            clientId: client.id,
            error: `${client.login}: já avisado do chamado ${chamado.chamado}. Para mandar de novo, use a fila de chamados`,
          });
          continue;
        }

        // Prioritize cellphone, then landline, clean up non-digits
        let phone = client.celular || client.fone;
        if (!phone) {
          failureCount++;
          errors.push({ clientId: client.id, error: "No phone number" });
          continue;
        }

        let cleanPhone = phone.replace(/\D/g, "");

        // Basic validation - check if it looks like a phone number
        if (cleanPhone.length < 10) {
          failureCount++;
          errors.push({
            clientId: client.id,
            error: "Invalid phone number length",
          });
          continue;
        }

        // Add Country Code if missing (Assuming BR +55)
        if (!cleanPhone.startsWith("55")) {
          cleanPhone = "55" + cleanPhone;
        }

        try {
          if (templateName) {
            const valores = this.resolveTemplateParams(client, bodyParams, chamado);
            const enviar = () =>
              this.MensagemTemplate(
                cleanPhone,
                templateName,
                templateLanguage || "pt_BR",
                valores,
                this.resolveTemplateParams(client, headerParams, chamado),
              );
            if (chamado && modelo?.assunto) {
              await enviarComRegistro(
                {
                  chamado_id: Number(chamado.id),
                  modelo: modelo.nome,
                  numero: cleanPhone,
                  texto: montarTexto(modelo.corpo ?? "", valores),
                  por: usuarioDe(req),
                },
                enviar,
              );
            } else {
              await enviar();
            }
          } else {
            await this.MensagensComuns(cleanPhone, message);
          }
          successCount++;
        } catch (error: any) {
          failureCount++;
          errors.push({
            clientId: client.id,
            error: error.response?.data?.error?.message || error.message,
          });
        }
      }

      res.status(200).json({
        message: "Broadcast completed",
        successCount,
        failureCount,
        errors,
      });
    } catch (error) {
      console.error("Error in broadcast:", error);
      res
        .status(500)
        .json({ message: "Internal server error during broadcast" });
    }
  };

  // Example method to receive messages
  async receiveMessage() {
    // Logic to handle incoming messages
    console.log("Receiving messages...");
    // Here you would typically listen for incoming messages from an API or webhook
  }

  searchClients = async (req: Request, res: Response) => {
    try {
      if ((req.user?.permission ?? 0) < 5) {
        res.status(403).json({ message: "Permissão insuficiente" });
        return;
      }

      const { cpf, nome, cidade, bairro, plano, grupo, status, caixa_herm, slot, pon, assunto } =
        req.body;
      const ClientRepository = MkauthSource.getRepository(ClientesEntities);

      const where: any = {};

      // Filtro por PON: porta_olt = slot (2 dígitos) + pon (2 dígitos) + resto
      const portaOltPrefix = this.buildPortaOltPrefix(slot, pon);
      if (portaOltPrefix) where.porta_olt = Like(`${portaOltPrefix}%`);

      // Basic filters
      if (cpf) where.cpf_cnpj = Like(`%${cpf}%`);
      if (nome) where.nome = Like(`%${nome}%`);

      // Additional filters
      if (cidade) where.cidade = Like(`%${cidade}%`);
      if (bairro) where.bairro = Like(`%${bairro}%`);
      if (plano) where.plano = Like(`%${plano}%`); // Partial match for plan usually better, or exact if dropdown
      if (caixa_herm) where.caixa_herm = Like(`%${caixa_herm}%`);
      // Grupo do cadastro no MK-Auth (sis_cliente.grupo)
      if (grupo) where.grupo = Like(`%${grupo}%`);

      // Só quem tem chamado em aberto com este assunto
      if (typeof assunto === "string" && assunto.trim()) {
        const logins = await loginsComChamado(assunto);
        if (!logins.length) {
          res.status(200).json([]);
          return;
        }
        where.login = In(logins);
      }

      // Status filter (cli_ativado)
      if (status) {
        // status 'ativo' -> cli_ativado = 's', 'inativo' -> 'n'
        // Assuming frontend sends 's' or 'n' or similar.
        // Let's assume standard 's' or 'n' from database enum.
        where.cli_ativado = status;
      } else {
        // Default to active only if not specified? Or all?
        // User didn't specify default, but typically "Active" is preferred.
        // Let's leave it open if not provided, or maybe default to 's' if that was previous behavior.
        // actively deciding to NOT default here to allow full search if wanted,
        // but frontend might default it.
      }

      const clients = await ClientRepository.find({
        where,
        select: {
          id: true,
          nome: true,
          login: true,
          cpf_cnpj: true,
          celular: true,
          fone: true,
          cli_ativado: true,
          cidade: true,
          bairro: true,
          plano: true,
          grupo: true,
          caixa_herm: true,
          porta_olt: true,
        },
        order: { nome: "ASC" },
        take: 5000, // Increased limit for broadcast search
      });

      res.status(200).json(clients);
    } catch (error: any) {
      console.error("Error searching clients:", error);
      res
        .status(500)
        .json({ message: "Error searching clients", error: error.message });
    }
  };
}

export default new WhatsappController();
