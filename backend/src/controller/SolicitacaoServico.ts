import { Request, Response } from "express";
import axios from "axios";
import AppDataSource from "../database/DataSource";
import MkauthSource from "../database/MkauthSource";
import { SolicitacaoServico } from "../entities/SolicitacaoServico";
import { ChamadosEntities } from "../entities/ChamadosEntities";
import { In, IsNull, Not } from "typeorm";
import moment from "moment-timezone";
import { ConsultCenterService } from "../services/ConsultCenterService";
import { MensagensComuns, enviarNotificacaoServico, gerarLancamentoServico } from "./whatsapp/index";
import { Faturas } from "../entities/Faturas";
import { buscarCadastroMaisNovoPorCpf } from "../services/cadastroCliente";
import { v4 as uuidv4 } from "uuid";
import Pix from "./Pix";
import ZapSign from "./ZapSign";
import { criarChamadoMkauth } from "./whatsapp/services/chamado.service";
import ApiMkDataSource from "../database/API_MK";
import Mensagens from "../entities/APIMK/Mensagens";
import PeopleConversations from "../entities/APIMK/People_Conversations";
import ConversationsUsers from "../entities/APIMK/Conversation_Users";
import { ServiceLink } from "../entities/ServiceLink";
import { listarServicos } from "./servicoWeb/catalogo";
import { etapaAtual } from "./servicoWeb/ServiceLink";
import { contarConsultasCpf, registrarConsultaCpf } from "../services/consultasCpf";

/**
 * Solicitação vinda do site não tem conversa aberta no WhatsApp: o bot não
 * deve falar com o cliente. Os links voltam na resposta para o atendente
 * enviar pelo canal que quiser.
 */
function veioDaWeb(solicitacao: SolicitacaoServico): boolean {
  return (solicitacao.dados as any)?.origem === "web";
}

class SolicitacaoServicoController {
  private isConsultaCpfConcluida(solicitacao: SolicitacaoServico): boolean {
    return Boolean(
      solicitacao.consulta_cpf_realizada &&
        (solicitacao.gratis === 1 ||
          solicitacao.pago === true ||
          solicitacao.id_fatura ||
          solicitacao.token_zapsign),
    );
  }

  public list = async (req: Request, res: Response) => {
    try {
      const {
        startDate,
        endDate,
        page = 1,
        limit = 10,
        finalizado,
        search,
      } = req.query;

      const repository = AppDataSource.getRepository(SolicitacaoServico);

      // Sincroniza: marca como finalizado qualquer solicitação pendente cujo
      // chamado já esteja fechado no MKAuth, para não poluir a aba "Pendentes".
      const pendentesComChamado = await repository.find({
        where: { finalizado: false, cancelado: false },
        select: ["id", "id_chamado"],
      });
      const pendentesChamadoIds = pendentesComChamado
        .map((p) => p.id_chamado)
        .filter((c): c is string => Boolean(c));
      if (pendentesChamadoIds.length > 0) {
        const fechados = await MkauthSource.getRepository(ChamadosEntities).find({
          select: { chamado: true },
          where: { chamado: In(pendentesChamadoIds), status: "fechado" },
        });
        const fechadosSet = new Set(
          fechados.map((f) => f.chamado).filter(Boolean) as string[],
        );
        const idsParaFinalizar = pendentesComChamado
          .filter((p) => p.id_chamado && fechadosSet.has(p.id_chamado))
          .map((p) => p.id);
        if (idsParaFinalizar.length > 0) {
          await repository.update(
            { id: In(idsParaFinalizar) },
            { finalizado: true },
          );
        }
      }

      // Pagination
      const pageNum = Number(page);
      const limitNum = Number(limit);
      const skip = (pageNum - 1) * limitNum;

      const qb = repository.createQueryBuilder("s");

      // Filtro de datas
      if (startDate && endDate) {
        qb.andWhere("s.data_solicitacao BETWEEN :start AND :end", {
          start: moment(startDate as string).startOf("day").toDate(),
          end: moment(endDate as string).endOf("day").toDate(),
        });
      } else if (startDate) {
        qb.andWhere("s.data_solicitacao >= :start", {
          start: moment(startDate as string).startOf("day").toDate(),
        });
      } else if (endDate) {
        qb.andWhere("s.data_solicitacao <= :end", {
          end: moment(endDate as string).endOf("day").toDate(),
        });
      }

      // Filtro de Finalizado / Cancelado
      if (finalizado === "cancelado") {
        qb.andWhere("s.cancelado = :cancelado", { cancelado: true });
      } else if (finalizado === "true" || finalizado === "1") {
        qb.andWhere("s.finalizado = :finalizado", { finalizado: true });
        qb.andWhere("s.cancelado = :cancelado", { cancelado: false });
      } else if (finalizado === "false" || finalizado === "0") {
        qb.andWhere("s.finalizado = :finalizado", { finalizado: false });
        qb.andWhere("s.cancelado = :cancelado", { cancelado: false });
      } else if (finalizado === undefined || finalizado === null) {
        qb.andWhere("s.finalizado = :finalizado", { finalizado: false });
        qb.andWhere("s.cancelado = :cancelado", { cancelado: false });
      }
      // Se finalizado for "all" ou qualquer outro valor não mapeado, não aplicamos filtro

      // Busca por nome ou CPF
      if (search && typeof search === "string" && search.trim()) {
        const termo = `%${search.trim()}%`;
        qb.andWhere(
          "(s.login_cliente LIKE :termo OR JSON_UNQUOTE(JSON_EXTRACT(s.dados, '$.cpf')) LIKE :termo OR JSON_UNQUOTE(JSON_EXTRACT(s.dados, '$.nome')) LIKE :termo)",
          { termo },
        );
      }

      qb.orderBy("s.data_solicitacao", "DESC");
      qb.skip(skip).take(limitNum);

      const [list, count] = await qb.getManyAndCount();

      // Enrich with chamado status from MKAuth
      const chamadoIds = list.map((s) => s.id_chamado).filter(Boolean) as string[];
      let chamadoStatusMap: Record<string, string> = {};
      if (chamadoIds.length > 0) {
        const chamados = await MkauthSource.getRepository(ChamadosEntities).find({
          select: { chamado: true, status: true },
          where: { chamado: In(chamadoIds) },
        });
        chamadoStatusMap = Object.fromEntries(chamados.map((c) => [c.chamado!, c.status || "aberto"]));
      }

      // Vincula o link web que originou cada solicitação, para a listagem
      // oferecer copiar/cancelar sem precisar de uma segunda tela.
      const linkRepo = AppDataSource.getRepository(ServiceLink);
      const links = list.length
        ? await linkRepo.find({
            where: { solicitacao_id: In(list.map((s) => s.id!)) },
          })
        : [];
      const linkPorSolicitacao = new Map(
        links.map((l) => [l.solicitacao_id, l]),
      );

      const enrichedList = list.map((s) => {
        const link = linkPorSolicitacao.get(s.id);
        return {
          ...s,
          status_chamado: s.id_chamado
            ? (chamadoStatusMap[s.id_chamado] ?? null)
            : null,
          origem: s.dados?.origem === "web" ? "web" : "bot",
          // Solicitação do site não recebe WhatsApp: o atendente copia os
          // links direto da linha e envia como preferir.
          links_envio:
            s.dados?.origem === "web"
              ? {
                  assinatura: s.dados?.sign_url ?? null,
                  pix: s.dados?.pix_link ?? null,
                  valor: s.dados?.pix_valor ?? null,
                }
              : null,
          link: link
            ? {
                id: link.id,
                token: link.token,
                status: link.status,
                expira_em: link.expira_em,
              }
            : null,
        };
      });

      // Links já enviados ao cliente que ainda não viraram solicitação. Ficam
      // no topo da primeira página das abas que mostram pendentes.
      const mostrarAbertos =
        pageNum === 1 &&
        (finalizado === undefined ||
          finalizado === null ||
          finalizado === "false" ||
          finalizado === "0" ||
          finalizado === "all");

      let linksAbertos: any[] = [];
      if (mostrarAbertos) {
        const qbLinks = linkRepo
          .createQueryBuilder("l")
          .where("l.status IN (:...status)", {
            status: ["pendente", "em_andamento"],
          })
          .orderBy("l.criado_em", "DESC")
          .take(50);

        if (startDate) {
          qbLinks.andWhere("l.criado_em >= :start", {
            start: moment(startDate as string).startOf("day").toDate(),
          });
        }
        if (endDate) {
          qbLinks.andWhere("l.criado_em <= :end", {
            end: moment(endDate as string).endOf("day").toDate(),
          });
        }
        if (search && typeof search === "string" && search.trim()) {
          const termo = `%${search.trim()}%`;
          qbLinks.andWhere(
            "(l.nome_cliente LIKE :termo OR l.login_cliente LIKE :termo OR l.cpf LIKE :termo)",
            { termo },
          );
        }

        const abertos = await qbLinks.getMany();
        const servicosWeb = await listarServicos();
        const porId = new Map(servicosWeb.map((s) => [s.id, s]));

        linksAbertos = abertos.map((l) => {
          const servicoWeb = porId.get(l.servico);
          return {
            link_id: l.id,
            token: l.token,
            servico: servicoWeb?.nome ?? l.servico,
            // Serviços com par de links: a tela mostra de quem é cada link.
            papel: l.papel ?? null,
            // Em que ponto o cliente parou: cada serviço tem etapas diferentes.
            etapa: servicoWeb ? etapaAtual(l, servicoWeb) : null,
            cliente: l.nome_cliente || l.login_cliente || null,
            criado_em: l.criado_em,
            criado_por: l.criado_por,
            expira_em: l.expira_em,
            expirado:
              !!l.expira_em && new Date(l.expira_em).getTime() < Date.now(),
            status: l.status,
            origem: "web",
          };
        });
      }

      res.status(200).json({
        data: enrichedList,
        links_abertos: linksAbertos,
        total: count,
        page: pageNum,
        totalPages: Math.ceil(count / limitNum),
      });
    } catch (error) {
      console.error("Erro ao listar solicitações de serviço:", error);
      res.status(500).send("Erro interno do servidor.");
    }
  };

  /**
   * GET /:id/links
   * Links guardados da solicitação para o atendente enviar ao cliente. Se o
   * contrato existe no ZapSign mas o link não foi salvo (solicitações
   * anteriores a este recurso), busca lá e guarda.
   */
  public linksEnvio = async (req: Request, res: Response) => {
    try {
      const repository = AppDataSource.getRepository(SolicitacaoServico);
      const solicitacao = await repository.findOne({
        where: { id: Number(req.params.id) },
      });
      if (!solicitacao) {
        res.status(404).json({ message: "Solicitação não encontrada" });
        return;
      }

      const dados = (solicitacao.dados || {}) as any;
      const links: {
        assinatura?: string;
        pix?: string;
        valor?: string;
        documento_extra?: string;
        documento_extra_nome?: string;
        cobranca?: string;
      } = {};

      if (dados.pix_link) {
        links.pix = dados.pix_link;
        links.valor = dados.pix_valor;
      }

      // Serviço que entra na mensalidade: no lugar do Pix, o atendente vê o
      // proporcional que precisa lançar na próxima fatura.
      if (dados.cobranca_proporcional) {
        links.cobranca = dados.cobranca_proporcional;
      }

      if (dados.sign_url_documento_extra) {
        links.documento_extra = dados.sign_url_documento_extra;
        links.documento_extra_nome = dados.nome_documento_extra || "Documento adicional";
      }

      if (dados.sign_url) {
        links.assinatura = dados.sign_url;
      } else if (solicitacao.token_zapsign) {
        const baseUrl =
          process.env.SERVIDOR_HOMOLOGACAO === "true"
            ? "https://sandbox.api.zapsign.com.br"
            : "https://api.zapsign.com.br";
        try {
          const doc = await axios.get(
            `${baseUrl}/api/v1/docs/${solicitacao.token_zapsign}/`,
            {
              headers: { Authorization: `Bearer ${process.env.ZAPSIGN_TOKEN}` },
            },
          );
          const url = doc.data?.signers?.[0]?.sign_url;
          if (url) {
            links.assinatura = url;
            solicitacao.dados = { ...dados, sign_url: url };
            await repository.save(solicitacao);
          }
        } catch (e: any) {
          console.error(
            "[LinksEnvio] Falha ao buscar o contrato no ZapSign:",
            e?.response?.data || e?.message,
          );
        }
      }

      res.status(200).json({
        links,
        assinado: !!solicitacao.assinado,
        pago: !!solicitacao.pago,
      });
    } catch (error) {
      console.error("Erro ao buscar links da solicitação:", error);
      res.status(500).json({ message: "Erro ao buscar os links." });
    }
  };

  /**
   * Quantas consultas de CPF (Consult Center) houve no mês: `?mes=AAAA-MM`,
   * padrão o mês atual. Separa por origem (bot/web), manuais e falhas.
   */
  public totalConsultasCpf = async (req: Request, res: Response): Promise<void> => {
    const pedido = String(req.query.mes || "");
    const mes = /^\d{4}-(0[1-9]|1[0-2])$/.test(pedido)
      ? pedido
      : moment().tz("America/Sao_Paulo").format("YYYY-MM");
    try {
      res.status(200).json(await contarConsultasCpf(mes));
    } catch (error) {
      console.error("Erro ao contar consultas de CPF:", error);
      res.status(500).json({
        message: "Não foi possível contar as consultas de CPF (a migração da tabela já rodou?).",
      });
    }
  };

  public consultarCpf = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params;
    try {
      const repository = AppDataSource.getRepository(SolicitacaoServico);
      const solicitacao = await repository.findOne({
        where: { id: Number(id) },
      });

      if (!solicitacao) {
        res.status(404).json({ message: "Solicitação não encontrada" });
        return;
      }

      if (this.isConsultaCpfConcluida(solicitacao)) {
        res.status(409).json({
          message: "A consulta de CPF já foi realizada para esta solicitação.",
        });
        return;
      }

      if (solicitacao.consulta_cpf_tentada) {
        res.status(409).json({
          message:
            "A consulta normal já foi tentada para esta solicitação. Use a consulta manual se precisar tentar novamente.",
        });
        return;
      }

      const dados = solicitacao.dados as any;
      const cpf = dados.cpf;
      const celular = dados.telefone_conversa;

      console.log(
        `[ManualConsult] Iniciando consulta para ID: ${id}, CPF: ${cpf}`,
      );

      solicitacao.consulta_cpf_tentada = true;
      await repository.save(solicitacao);

      const consultCenter = new ConsultCenterService();
      const consulta = await consultCenter.consultarDebitos(cpf);
      // Conta toda chamada ao Consult Center, mesmo a que falhou (é cobrada).
      await registrarConsultaCpf({
        origem: veioDaWeb(solicitacao) ? "web" : "bot",
        manual: false,
        sucesso: !consulta.erroConsulta,
        solicitacaoId: solicitacao.id ?? null,
      });

      if (consulta.erroConsulta) {
        res.status(502).json({
          message:
            "A consulta normal falhou. A consulta manual foi liberada para esta solicitação.",
        });
        return;
      }

      // Salva resultado da consulta nos dados da solicitação
      solicitacao.dados = {
        ...dados,
        consultaConsultCenter: {
          nome: consulta.nome || null,
          totalDivida: consulta.totalDivida,
          devePagar: consulta.devePagar,
          dataConsulta: new Date().toISOString(),
        },
      };

      // Web: nada de WhatsApp; os links voltam para o atendente enviar.
      const origemWeb = veioDaWeb(solicitacao);
      const links: { pix?: string; assinatura?: string; valor?: string } = {};

      if (consulta.devePagar) {
        // Fluxo Pago
        solicitacao.pago = false;
        solicitacao.gratis = 0;
        solicitacao.consulta_cpf_realizada = true;

        if (!solicitacao.login_cliente) {
          try {
            const loginCriado = await ZapSign.registerClientInMkAuth(dados);
            solicitacao.login_cliente = loginCriado;
          } catch (err) {
            console.error(
              "[ConsultarCpf] Falha ao criar cadastro no MKAuth:",
              err,
            );
          }
        }
        await repository.save(solicitacao);

        if (!origemWeb) {
          await MensagensComuns(
            celular,
            `🔍 *Após análise*, informamos que no momento não foi liberada a instalação na modalidade *grátis*.\n💰 Caso tenha interesse em dar continuidade, a instalação pode ser realizada na forma *paga*.\n*Taxa de Instalação:* R$ 350,00`,
          );
        }

        // Gerar lançamento no MKAuth
        const lancamento = await gerarLancamentoServico(
          { cpf: cpf, login: solicitacao.login_cliente },
          "instalacao",
        );
        if (lancamento) {
          solicitacao.id_fatura = lancamento.id;
          await repository.save(solicitacao);

          const pixController = new Pix();
          const pixData = await pixController.gerarPixServico({
            idLancamento: lancamento.id,
            valor: lancamento.valor,
            pppoe: lancamento.login,
            cpf: cpf,
          });

          links.pix = pixData.link;
          links.valor = String(lancamento.valor);
          solicitacao.dados = {
            ...solicitacao.dados,
            pix_link: pixData.link,
            pix_valor: String(lancamento.valor),
          };
          await repository.save(solicitacao);

          if (!origemWeb) {
            await MensagensComuns(
              celular,
              `✨ *Aqui está seu PIX para pagamento da Taxa de Instalação:*\n\n💰 *Valor:* R$ ${lancamento.valor}\n\n🔗 *Link para QR Code:* ${pixData.link}`,
            );
          }
        }
      } else {
        // Fluxo Grátis
        solicitacao.pago = true;
        solicitacao.gratis = 1;
        solicitacao.consulta_cpf_realizada = true;

        // Criar contrato ZapSign — grátis: força valor "0,00" para selecionar template correto
        const zapResponse = await ZapSign.createContractInstalacao({ ...dados, valor: "0,00" });
        const zapSignUrl = zapResponse.signers[0].sign_url;
        solicitacao.token_zapsign = zapResponse.token;
        await repository.save(solicitacao);

        links.assinatura = zapSignUrl;
        // Fica salvo para a listagem oferecer o link depois.
        solicitacao.dados = { ...solicitacao.dados, sign_url: zapSignUrl };
        await repository.save(solicitacao);

        if (!origemWeb) {
          await MensagensComuns(
            celular,
            `✅ *Parabéns!* Sua instalação será *Isenta* de taxa de adesão! 🚀`,
          );
        }

        if (process.env.TEST_PHONE) await enviarNotificacaoServico(process.env.TEST_PHONE, solicitacao);

        if (!origemWeb) {
          await MensagensComuns(
            celular,
            `📄 *Aqui está o seu Link de Assinatura:* ${zapSignUrl}\n\nPor favor, *Assine* para formalizarmos sua contratação! 🚀`,
          );
        }
      }

      res.status(200).json({
        success: true,
        devePagar: consulta.devePagar,
        origemWeb,
        links,
      });
    } catch (error) {
      console.error("Erro ao consultar CPF manualmente:", error);
      res.status(500).json({ message: "Erro interno ao processar consulta" });
    }
  };

  public consultarCpfManual = async (
    req: Request,
    res: Response,
  ): Promise<void> => {
    const { id } = req.params;
    const { cpf, nome } = req.body;

    if (!cpf || !nome) {
      res.status(400).json({
        message: "CPF e nome completo são obrigatórios para a consulta manual.",
      });
      return;
    }

    try {
      const repository = AppDataSource.getRepository(SolicitacaoServico);
      const solicitacao = await repository.findOne({
        where: { id: Number(id) },
      });

      if (!solicitacao) {
        res.status(404).json({ message: "Solicitação não encontrada" });
        return;
      }

      if (this.isConsultaCpfConcluida(solicitacao)) {
        res.status(409).json({
          message: "A consulta de CPF já foi realizada para esta solicitação.",
        });
        return;
      }

      if (!solicitacao.consulta_cpf_tentada) {
        res.status(409).json({
          message:
            "A consulta manual só pode ser usada depois que a consulta normal for tentada.",
        });
        return;
      }

      const dados = (solicitacao.dados || {}) as any;
      const celular = dados.telefone_conversa;
      // Solicitação do site: os links vão para a tela, não para o WhatsApp.
      const origemWeb = veioDaWeb(solicitacao);
      const links: { pix?: string; assinatura?: string; valor?: string } = {};

      const consultCenter = new ConsultCenterService();
      const consulta = await consultCenter.consultarDebitos(cpf);
      await registrarConsultaCpf({
        origem: origemWeb ? "web" : "bot",
        manual: true,
        sucesso: !consulta.erroConsulta,
        solicitacaoId: solicitacao.id ?? null,
      });

      if (consulta.erroConsulta) {
        res.status(502).json({
          message:
            "A consulta manual não pôde ser concluída no Consult Center. Tente novamente apenas se for realmente necessário.",
        });
        return;
      }

      // Salva resultado da consulta manual nos dados da solicitação
      solicitacao.dados = {
        ...dados,
        consultaConsultCenter: {
          nome: consulta.nome || nome || null,
          totalDivida: consulta.totalDivida,
          devePagar: consulta.devePagar,
          dataConsulta: new Date().toISOString(),
          manual: true,
        },
      };

      if (consulta.devePagar) {
        solicitacao.pago = false;
        solicitacao.gratis = 0;
        solicitacao.consulta_cpf_realizada = true;

        if (!solicitacao.login_cliente) {
          try {
            const dadosCadastro = { ...dados, cpf, nome };
            const loginCriado = await ZapSign.registerClientInMkAuth(
              dadosCadastro,
            );
            solicitacao.login_cliente = loginCriado;
          } catch (err) {
            console.error(
              "[ConsultarCpfManual] Falha ao criar cadastro no MKAuth:",
              err,
            );
          }
        }
        await repository.save(solicitacao);

        if (!origemWeb) {
          await MensagensComuns(
            celular,
            `🔍 *Após análise*, informamos que no momento não foi liberada a instalação na modalidade *grátis*.\n💰 Caso tenha interesse em dar continuidade, a instalação pode ser realizada na forma *paga*.\n*Taxa de Instalação:* R$ 350,00`,
          );
        }

        const lancamento = await gerarLancamentoServico(
          { cpf: cpf, login: solicitacao.login_cliente },
          "instalacao",
        );
        if (lancamento) {
          solicitacao.id_fatura = lancamento.id;
          await repository.save(solicitacao);

          const pixController = new Pix();
          const pixData = await pixController.gerarPixServico({
            idLancamento: lancamento.id,
            valor: lancamento.valor,
            pppoe: lancamento.login,
            cpf: cpf,
          });

          if (!origemWeb) {
            await MensagensComuns(
              celular,
              `✨ *Aqui está seu PIX para pagamento da Taxa de Instalação:*\n\n💰 *Valor:* R$ ${lancamento.valor}\n\n🔗 *Link para QR Code:* ${pixData.link}`,
            );
          }
        }
      } else {
        solicitacao.pago = true;
        solicitacao.gratis = 1;
        solicitacao.consulta_cpf_realizada = true;

        const payloadZap = {
          ...dados,
          cpf,
          nome,
          valor: "0,00", // grátis: força template correto
        };

        const zapResponse = await ZapSign.createContractInstalacao(payloadZap);
        const zapSignUrl = zapResponse.signers[0].sign_url;
        solicitacao.token_zapsign = zapResponse.token;
        await repository.save(solicitacao);

        if (!origemWeb) {
          await MensagensComuns(
            celular,
            `✅ *Ótima notícia!* Sua instalação foi aprovada com *Isenção* de taxa! 🚀`,
          );
        }

        if (process.env.TEST_PHONE) await enviarNotificacaoServico(process.env.TEST_PHONE, solicitacao);

        if (!origemWeb) {
          await MensagensComuns(
            celular,
            `📄 *Aqui está o seu Link de Assinatura:* ${zapSignUrl}\n\nPor favor, *Assine* para formalizarmos sua contratação! 🚀`,
          );
        }
      }

      res.status(200).json({
        success: true,
        devePagar: consulta.devePagar,
        origemWeb,
        links,
      });
    } catch (error) {
      console.error("Erro ao consultar CPF manualmente com nome:", error);
      res.status(500).json({ message: "Erro interno ao processar consulta" });
    }
  };

  public ignorarConsulta = async (
    req: Request,
    res: Response,
  ): Promise<void> => {
    const { id } = req.params;
    try {
      const repository = AppDataSource.getRepository(SolicitacaoServico);
      const solicitacao = await repository.findOne({
        where: { id: Number(id) },
      });

      if (!solicitacao) {
        res.status(404).json({ message: "Solicitação não encontrada" });
        return;
      }

      const dados = solicitacao.dados as any;
      const celular = dados.telefone_conversa;
      // Solicitação do site: os links vão para a tela, não para o WhatsApp.
      const origemWeb = veioDaWeb(solicitacao);
      const links: { pix?: string; assinatura?: string; valor?: string } = {};

      // Marcar como grátis
      solicitacao.pago = true;
      solicitacao.gratis = 1;

      // Criar contrato ZapSign — grátis: força valor "0,00" para selecionar template correto
      const zapResponse = await ZapSign.createContractInstalacao({ ...dados, valor: "0,00" });
      const zapSignUrl = zapResponse.signers[0].sign_url;
      solicitacao.token_zapsign = zapResponse.token;
      await repository.save(solicitacao);

      links.assinatura = zapSignUrl;
      // Fica salvo para a listagem oferecer o link depois.
      solicitacao.dados = { ...solicitacao.dados, sign_url: zapSignUrl };
      await repository.save(solicitacao);

      if (!origemWeb) {
        await MensagensComuns(
          celular,
          `✅ *Ótima notícia!* Sua instalação foi aprovada com *Isenção* de taxa! 🚀`,
        );
      }

      if (process.env.TEST_PHONE) await enviarNotificacaoServico(process.env.TEST_PHONE, solicitacao);

      if (!origemWeb) {
        await MensagensComuns(
          celular,
          `📄 *Aqui está o seu Link de Assinatura:* ${zapSignUrl}\n\nPor favor, *Assine* para formalizarmos sua contratação! 🚀`,
        );
      }

      res.status(200).json({ success: true, origemWeb, links });
    } catch (error) {
      console.error("Erro ao ignorar consulta:", error);
      res.status(500).json({ message: "Erro interno ao processar" });
    }
  };

  public instalacaoPaga = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params;
    const { valor } = req.body;

    if (!valor) {
      res.status(400).json({ message: "O valor da instalação é obrigatório." });
      return;
    }

    try {
      const repository = AppDataSource.getRepository(SolicitacaoServico);
      const solicitacao = await repository.findOne({ where: { id: Number(id) } });

      if (!solicitacao) {
        res.status(404).json({ message: "Solicitação não encontrada." });
        return;
      }

      const dados = (solicitacao.dados || {}) as any;
      const celular = dados.telefone_conversa;
      // Solicitação do site: os links vão para a tela, não para o WhatsApp.
      const origemWeb = veioDaWeb(solicitacao);
      const links: { pix?: string; assinatura?: string; valor?: string } = {};
      const cpf = (dados.cpf || "").replace(/\D/g, "");
      const loginCliente = solicitacao.login_cliente || dados.login || "novo_cliente";
      const nomeCliente = dados.nome || loginCliente;
      const valorFormatado = parseFloat(String(valor).replace(",", ".")).toFixed(2);

      // Criar lançamento diretamente com o login do cliente
      // Não busca por CPF para evitar encontrar outro cliente com o mesmo CPF.
      // O cliente pode ainda não existir no MKAuth (novo cadastro pendente).
      const faturasRepo = MkauthSource.getRepository(Faturas);
      const novoLancamento = await faturasRepo.save({
        login: loginCliente,
        nome: nomeCliente.slice(0, 16),
        tipo: "servicos",
        valor: valorFormatado,
        datavenc: new Date(),
        processamento: new Date(),
        status: "aberto",
        recibo: `SRV-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
        obs: `Serviço: Instalação Paga (taxa regional) - R$ ${valorFormatado} - Gerado via painel`,
        valorger: "completo",
        aviso: "nao",
        imp: "nao",
        tipocob: "fat",
        cfop_lanc: "5307",
        referencia: moment().format("MM/YYYY"),
        uuid_lanc: uuidv4().slice(0, 16),
      });

      // Atualizar solicitação com id_fatura e valor nos dados (para o PIX criar o contrato correto)
      solicitacao.id_fatura = novoLancamento.id;
      solicitacao.pago = false;
      solicitacao.gratis = 0;
      solicitacao.dados = { ...dados, valor: valorFormatado, dificuldade_acesso: true };
      await repository.save(solicitacao);

      // Gerar PIX usando o login do cliente e CPF informado no cadastro
      const pixController = new Pix();
      const pixData = await pixController.gerarPixServico({
        idLancamento: novoLancamento.id,
        valor: valorFormatado,
        pppoe: loginCliente,
        cpf: cpf,
      });

      links.pix = pixData.link;
      links.valor = valorFormatado;
      solicitacao.dados = {
        ...solicitacao.dados,
        pix_link: pixData.link,
        pix_valor: valorFormatado,
      };
      await repository.save(solicitacao);

      // Enviar mensagens ao cliente
      if (!origemWeb) {
        await MensagensComuns(
          celular,
          `📋 *Olá ${dados.nome || ""}!* Após análise da sua solicitação de instalação, identificamos que a sua região possui *dificuldade de acesso*, o que gera uma taxa adicional.\n\n💰 *Taxa de Instalação:* R$ ${valorFormatado}\n\nCaso tenha interesse em prosseguir, realize o pagamento via PIX abaixo e o contrato será enviado automaticamente após a confirmação.`,
        );
      }

      if (!origemWeb) {
        await MensagensComuns(
          celular,
          `✨ *Aqui está seu PIX para pagamento da Taxa de Instalação:*\n\n💰 *Valor:* R$ ${valorFormatado}\n\n🔗 *Link para QR Code:* ${pixData.link}`,
        );
      }

      if (process.env.TEST_PHONE) await enviarNotificacaoServico(process.env.TEST_PHONE, solicitacao);

      res.status(200).json({ success: true, origemWeb, links });
    } catch (error) {
      console.error("Erro ao processar instalação paga:", error);
      res.status(500).json({ message: "Erro interno ao processar instalação paga." });
    }
  };

  public cancelar = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params;
    const { motivo } = req.body || {};

    try {
      const repository = AppDataSource.getRepository(SolicitacaoServico);
      const solicitacao = await repository.findOne({
        where: { id: Number(id) },
      });

      if (!solicitacao) {
        res.status(404).json({ message: "Solicitação não encontrada." });
        return;
      }

      if (solicitacao.cancelado) {
        res.status(409).json({ message: "Solicitação já está cancelada." });
        return;
      }

      const dadosAtuais = (solicitacao.dados || {}) as any;
      solicitacao.cancelado = true;
      solicitacao.finalizado = true;
      solicitacao.dados = {
        ...dadosAtuais,
        cancelamento: {
          data: new Date().toISOString(),
          usuario: req.user?.login || null,
          motivo: motivo || null,
        },
      };
      await repository.save(solicitacao);

      // A fatura do pedido ficava aberta no MK-Auth: entrava na tela de NFS-e
      // e podia ser cobrada. Aberta, sai como o MK-Auth exclui (deltitulo +
      // datadel); paga, fica, porque o dinheiro entrou e o estorno é à mão.
      const avisos: string[] = [];
      if (solicitacao.id_fatura) {
        try {
          const faturasRepo = MkauthSource.getRepository(Faturas);
          const fatura = await faturasRepo.findOne({
            where: { id: solicitacao.id_fatura },
          });
          if (fatura && !fatura.datadel) {
            if (fatura.status === "pago") {
              avisos.push(`A fatura ${fatura.id} já foi paga e continua no MK-Auth.`);
            } else {
              // Primeiro o Pix, para o QR já enviado parar de aceitar pagamento.
              try {
                await new Pix().removerPixServico(
                  fatura.id,
                  (solicitacao.dados as any)?.cpf,
                );
              } catch (err: any) {
                console.error(
                  `Erro ao remover o Pix da fatura ${fatura.id} na Efí:`,
                  err?.mensagem || err?.message || err,
                );
                avisos.push(
                  `Não foi possível desativar o Pix da fatura ${fatura.id} na Efí; ` +
                    "se o cliente pagar, o sino avisa para estornar.",
                );
              }
              // Só exclui se ainda não foi paga: o webhook pode ter baixado a
              // fatura entre a leitura acima e esta linha.
              const r = await faturasRepo.update(
                { id: fatura.id, status: Not("pago"), datadel: IsNull() },
                { deltitulo: 1, datadel: new Date() },
              );
              if (!r.affected) {
                avisos.push(`A fatura ${fatura.id} acabou de ser paga e continua no MK-Auth.`);
              }
            }
          }
        } catch (err: any) {
          console.error(
            `Erro ao excluir a fatura ${solicitacao.id_fatura} da solicitação ${solicitacao.id}:`,
            err?.message || err,
          );
          avisos.push(`Não foi possível excluir a fatura ${solicitacao.id_fatura} no MK-Auth.`);
        }
      }

      res.status(200).json({
        success: true,
        message: avisos.length
          ? `Solicitação cancelada. ${avisos.join(" ")}`
          : "Solicitação cancelada com sucesso.",
      });
    } catch (error) {
      console.error("Erro ao cancelar solicitação:", error);
      res.status(500).json({ message: "Erro interno ao cancelar solicitação." });
    }
  };

  public marcarPago = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params;

    try {
      const repository = AppDataSource.getRepository(SolicitacaoServico);
      const solicitacao = await repository.findOne({
        where: { id: Number(id) },
      });

      if (!solicitacao) {
        res.status(404).json({ message: "Solicitação não encontrada." });
        return;
      }

      if (solicitacao.cancelado) {
        res.status(409).json({ message: "Solicitação cancelada não pode ser marcada como paga." });
        return;
      }

      if (solicitacao.pago === true) {
        res.status(409).json({ message: "Solicitação já está marcada como paga." });
        return;
      }

      const dadosAtuais = (solicitacao.dados || {}) as any;
      solicitacao.pago = true;
      solicitacao.dados = {
        ...dadosAtuais,
        pagamentoManual: {
          data: new Date().toISOString(),
          usuario: req.user?.login || null,
        },
      };
      await repository.save(solicitacao);

      res.status(200).json({
        success: true,
        message: "Solicitação marcada como paga.",
      });
    } catch (error) {
      console.error("Erro ao marcar solicitação como paga:", error);
      res.status(500).json({ message: "Erro interno ao marcar como paga." });
    }
  };

  public criarSemAssinatura = async (
    req: Request,
    res: Response,
  ): Promise<void> => {
    const { id } = req.params;

    try {
      const repository = AppDataSource.getRepository(SolicitacaoServico);
      const solicitacao = await repository.findOne({
        where: { id: Number(id) },
      });

      if (!solicitacao) {
        res.status(404).json({ message: "Solicitação não encontrada." });
        return;
      }

      if (solicitacao.cancelado) {
        res.status(409).json({ message: "Solicitação cancelada não pode ser processada." });
        return;
      }

      const jaTemChamado = Boolean(solicitacao.id_chamado);
      const dados = (solicitacao.dados || {}) as any;
      const servicoNorm = (solicitacao.servico || "").toLowerCase();

      let loginCliente = solicitacao.login_cliente || dados.login || "";
      const ehInstalacao =
        servicoNorm === "instalação" || servicoNorm === "instalacao";
      // Para troca/alteração de titularidade, apenas a solicitação do "novo titular"
      // gera um cadastro novo. A do titular original apenas abre chamado no cadastro existente.
      const ehTitularidade = servicoNorm.includes("titularidade");
      const ehNovoTitular = ehTitularidade && servicoNorm.includes("novo titular");
      const ehTitularAntigo = ehTitularidade && !ehNovoTitular;
      const deveCriarCadastro = ehInstalacao || ehNovoTitular;

      if (deveCriarCadastro) {
        loginCliente = await ZapSign.registerClientInMkAuth(dados);
        solicitacao.login_cliente = loginCliente;
      } else if (ehTitularAntigo) {
        // Titular antigo: não criamos cadastro. Se o login_cliente estiver
        // indefinido/Desconhecido, buscamos no MKAuth pelo CPF para abrir
        // o chamado diretamente no cadastro existente.
        const loginInvalido =
          !loginCliente ||
          loginCliente === "Desconhecido" ||
          loginCliente === "Não informado";
        if (loginInvalido) {
          const cpfLimpo = (dados.cpf || "").toString().replace(/\D/g, "");
          if (cpfLimpo) {
            // O mesmo CPF costuma ter cadastros antigos: vale o mais novo,
            // senão o chamado abre no cadastro errado.
            const clienteExistente = await buscarCadastroMaisNovoPorCpf(cpfLimpo);
            if (clienteExistente?.login) {
              loginCliente = clienteExistente.login;
              solicitacao.login_cliente = loginCliente;
            }
          }
        }

        if (!loginCliente || loginCliente === "Desconhecido") {
          res.status(400).json({
            message:
              "Não foi possível identificar o cadastro do titular original no MKAuth. Verifique o CPF nos dados da solicitação.",
          });
          return;
        }
      }

      const assunto = (solicitacao.servico || "SERVIÇO")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toUpperCase();

      const mensagemChamado =
        `Chamado criado manualmente pelo painel (sem assinatura de contrato).\n\n` +
        `Serviço: ${solicitacao.servico || "-"}\n` +
        `👤 Nome: ${dados.nome || "-"}\n` +
        `📄 CPF: ${dados.cpf || "-"}\n` +
        `🪪 RG/IE: ${dados.rg || "-"}\n` +
        `📱 Celular: ${dados.celular || dados.telefone_conversa || "-"}\n` +
        `📧 E-mail: ${dados.email || "-"}\n` +
        `📍 Endereço: ${dados.rua || dados.endereco || "-"}, ${dados.numero || "-"} - ${dados.bairro || "-"}\n` +
        `🏙️ Cidade: ${dados.cidade || "-"}/${dados.estado || "-"}\n` +
        `📮 CEP: ${dados.cep || "-"}\n` +
        `📶 Plano: ${dados.plano || "-"}\n` +
        `📅 Vencimento: Dia ${dados.vencimento || "-"}`;

      let chamadoId: string | null = solicitacao.id_chamado || null;
      if (!jaTemChamado) {
        chamadoId = await criarChamadoMkauth(
          assunto,
          {
            nome: dados.nome || "",
            login: loginCliente || "",
            email: dados.email || "",
          },
          mensagemChamado,
          solicitacao,
        );

        if (!chamadoId) {
          res.status(500).json({
            message: "Não foi possível criar o chamado no MKAuth.",
          });
          return;
        }
      }

      solicitacao.dados = {
        ...dados,
        criadoSemAssinatura: {
          data: new Date().toISOString(),
          usuario: req.user?.login || null,
          login_gerado: deveCriarCadastro ? loginCliente : undefined,
          chamado_existente: jaTemChamado || undefined,
        },
      };
      await repository.save(solicitacao);

      // Cadastro novo no plano combo: a Watch TV entra junto, igual a quando
      // o contrato é assinado. Depois do save acima, que senão apagaria o
      // registro que esta chamada grava na solicitação.
      if (deveCriarCadastro && loginCliente) {
        try {
          await ZapSign.ativarWatchTvDoPlano(solicitacao, loginCliente, dados);
        } catch (eSva: any) {
          console.error(
            `[CriarSemAssinatura] Erro ao ativar a Watch TV do plano (${loginCliente}):`,
            eSva?.message || eSva,
          );
        }
      }

      const partes: string[] = [];
      if (deveCriarCadastro) partes.push("Cadastro criado");
      if (!jaTemChamado) partes.push("chamado criado");
      if (jaTemChamado && !deveCriarCadastro)
        partes.push("nenhuma ação necessária: solicitação marcada como dispensada de assinatura");
      const mensagemFinal =
        partes.length > 0
          ? `${partes.join(" e ")} com sucesso (sem assinatura).`
          : "Solicitação marcada como dispensada de assinatura.";

      res.status(200).json({
        success: true,
        id_chamado: chamadoId,
        login_cliente: loginCliente || null,
        message: mensagemFinal,
      });
    } catch (error: any) {
      console.error("Erro ao criar sem assinatura:", error);
      res.status(500).json({
        message: error?.message || "Erro interno ao criar chamado/cadastro sem assinatura.",
      });
    }
  };

  public enviarAssinatura = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params;
    const { criarCadastro } = req.body || {};

    try {
      const repository = AppDataSource.getRepository(SolicitacaoServico);
      const solicitacao = await repository.findOne({ where: { id: Number(id) } });

      if (!solicitacao) {
        res.status(404).json({ message: "Solicitação não encontrada." });
        return;
      }

      if (solicitacao.cancelado) {
        res.status(409).json({ message: "Solicitação cancelada não pode ser processada." });
        return;
      }

      if (solicitacao.assinado) {
        res.status(409).json({ message: "O contrato já foi assinado para esta solicitação." });
        return;
      }

      const dados = (solicitacao.dados || {}) as any;
      const celularRaw = dados.telefone_conversa || dados.telefone || dados.celular || "";
      const celularLimpo = celularRaw.replace(/\D/g, "");
      const celular = celularLimpo.startsWith("55") ? celularLimpo : `55${celularLimpo}`;
      const servicoNorm = (solicitacao.servico || "").toLowerCase();

      if (!celularLimpo) {
        res.status(400).json({ message: "Telefone do cliente não encontrado nos dados da solicitação." });
        return;
      }

      console.log(`[EnviarAssinatura] ID: ${id}, Serviço: ${solicitacao.servico}, Celular: ${celular}, Token existente: ${!!solicitacao.token_zapsign}, CriarCadastro: ${!!criarCadastro}`);

      let zapSignUrl: string;
      // Documento que acompanha o contrato (Termo de Adesão SVA nos planos
      // combo). Fica guardado nos dados para a tela oferecer os dois links.
      let urlDocumentoExtra: string | null = dados.sign_url_documento_extra ?? null;
      let nomeDocumentoExtra: string | null = dados.nome_documento_extra ?? null;
      let loginCriado: string | null = null;
      let contratoJaExistia = false;

      if (solicitacao.token_zapsign) {
        // Contrato já existe, buscar link existente na ZapSign
        contratoJaExistia = true;
        const isSandbox = process.env.SERVIDOR_HOMOLOGACAO === "true";
        const baseUrl = isSandbox
          ? "https://sandbox.api.zapsign.com.br"
          : "https://api.zapsign.com.br";
        const docResponse = await axios.get(
          `${baseUrl}/api/v1/docs/${solicitacao.token_zapsign}/`,
          { headers: { Authorization: `Bearer ${process.env.ZAPSIGN_TOKEN}` } },
        );
        zapSignUrl = docResponse.data.signers[0].sign_url;
      } else {
        // Contrato não existe, criar novo
        let zapResponse: any;

        if (servicoNorm === "instalação" || servicoNorm === "instalacao") {
          const valor = dados.valor || "0,00";
          const temDificuldadeAcesso = dados.dificuldade_acesso === true;
          if (temDificuldadeAcesso && valor !== "0,00" && valor !== "0" && valor !== "0.00") {
            zapResponse = await ZapSign.createContractInstalacaoDificuldadeAcesso(dados);
          } else {
            zapResponse = await ZapSign.createContractInstalacao(dados);
          }
        } else if (servicoNorm === "mudança de endereço" || servicoNorm === "mudanca_endereco") {
          zapResponse = await ZapSign.createContractMudancaEndereco(dados);
        } else if (servicoNorm === "mudança de cômodo" || servicoNorm === "mudanca_comodo") {
          zapResponse = await ZapSign.createContractMudancaComodo(dados);
        } else if (servicoNorm === "alteração de plano" || servicoNorm === "alteracao de plano") {
          zapResponse = await ZapSign.createContractAlteracaoPlano(dados);
        } else if (servicoNorm === "wifi extendido") {
          zapResponse = await ZapSign.createContractWifiExtendido(dados);
        } else if (servicoNorm.includes("titularidade") && !servicoNorm.includes("novo titular")) {
          zapResponse = await ZapSign.createContractTrocaTitularidadeTitular(dados);
        } else if (servicoNorm.includes("titularidade") && servicoNorm.includes("novo titular")) {
          zapResponse = await ZapSign.createContractTrocaTitularidadeNovoTitular(dados);
        } else if (servicoNorm === "watch tv" || servicoNorm.includes("sva")) {
          // Watch TV avulsa: só o Contrato de SVA. O Termo de Adesão vem com
          // o plano combo, junto do contrato do plano.
          zapResponse = await ZapSign.createContratoSva(dados);
        } else {
          res.status(400).json({ message: `Tipo de serviço "${solicitacao.servico}" não possui modelo de contrato configurado.` });
          return;
        }

        zapSignUrl = zapResponse.signers[0].sign_url;
        solicitacao.token_zapsign = zapResponse.token;
        urlDocumentoExtra = zapResponse?.documento_extra?.sign_url ?? null;
        nomeDocumentoExtra = zapResponse?.documento_extra?.nome ?? null;
      }

      // Cria cadastro no MKAuth se solicitado pelo usuário
      if (criarCadastro) {
        loginCriado = await ZapSign.registerClientInMkAuth(dados);
        solicitacao.login_cliente = loginCriado;

        const assunto = (solicitacao.servico || "SERVIÇO")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toUpperCase();

        const mensagemChamado =
          `Contrato enviado manualmente pelo painel.\n\n` +
          `Serviço: ${solicitacao.servico || "-"}\n` +
          `👤 Nome: ${dados.nome || "-"}\n` +
          `📄 CPF: ${dados.cpf || "-"}\n` +
          `🪪 RG/IE: ${dados.rg || "-"}\n` +
          `📱 Celular: ${dados.celular || dados.telefone_conversa || "-"}\n` +
          `📧 E-mail: ${dados.email || "-"}\n` +
          `📍 Endereço: ${dados.rua || dados.endereco || "-"}, ${dados.numero || "-"} - ${dados.bairro || "-"}\n` +
          `🏙️ Cidade: ${dados.cidade || "-"}/${dados.estado || "-"}\n` +
          `📮 CEP: ${dados.cep || "-"}\n` +
          `📶 Plano: ${dados.plano || "-"}\n` +
          `📅 Vencimento: Dia ${dados.vencimento || "-"}`;

        await criarChamadoMkauth(
          assunto,
          { nome: dados.nome || "", login: loginCriado, email: dados.email || "" },
          mensagemChamado,
          solicitacao,
        );
      }

      solicitacao.dados = {
        ...dados,
        // Guardado para a listagem oferecer o link ao atendente.
        sign_url: zapSignUrl,
        ...(urlDocumentoExtra
          ? {
              sign_url_documento_extra: urlDocumentoExtra,
              nome_documento_extra: nomeDocumentoExtra,
            }
          : {}),
        enviadoManualmente: {
          data: new Date().toISOString(),
          usuario: req.user?.login || null,
          login_gerado: loginCriado || undefined,
          contrato_reenvio: contratoJaExistia || undefined,
        },
      };
      await repository.save(solicitacao);

      // Envia o link de assinatura ao cliente via WhatsApp
      // Solicitação do site não tem conversa no WhatsApp: o link volta na resposta.
      const origemWebAssinatura = veioDaWeb(solicitacao);
      const enviarPeloBot = !origemWebAssinatura;
      const msgAssinatura = urlDocumentoExtra
        ? `📄 *Aqui estão os seus links de assinatura:*\n\n` +
          `1) Contrato: ${zapSignUrl}\n` +
          `2) ${nomeDocumentoExtra || "Documento adicional"}: ${urlDocumentoExtra}\n\n` +
          `Por favor, *assine os dois* para formalizarmos sua contratação! 🚀`
        : `📄 *Aqui está o seu Link de Assinatura:* ${zapSignUrl}\n\nPor favor, *Assine* para formalizarmos sua contratação! 🚀`;
      if (enviarPeloBot) await MensagensComuns(celular, msgAssinatura);

      // Salva a mensagem no histórico de conversas — só do que saiu de fato,
      // senão o atendente veria no chat um link que o cliente não recebeu.
      try {
        if (!enviarPeloBot) throw new Error("SEM_ENVIO");
        const people = await ApiMkDataSource.getRepository(PeopleConversations)
          .createQueryBuilder("p")
          .where("REPLACE(p.telefone, '+', '') = :cel OR p.telefone = :celPlus", {
            cel: celular,
            celPlus: `+${celular}`,
          })
          .getOne();

        console.log(`[EnviarAssinatura] People encontrado: ${people ? `ID ${people.id}, tel: ${people.telefone}` : "NAO ENCONTRADO para " + celular}`);

        if (people) {
          const convUser = await ApiMkDataSource.getRepository(ConversationsUsers)
            .findOne({ where: { user_id: people.id } });

          console.log(`[EnviarAssinatura] ConvUser: ${convUser ? `conv_id: ${convUser.conv_id}` : "NAO ENCONTRADO para user_id " + people.id}`);

          if (convUser) {
            await ApiMkDataSource.getRepository(Mensagens).save({
              conv_id: convUser.conv_id,
              sender_id: 1,
              content: msgAssinatura,
              timestamp: new Date(Date.now() + 3 * 60 * 60 * 1000),
            });
            console.log(`[EnviarAssinatura] Mensagem salva no histórico (conv_id: ${convUser.conv_id})`);
          }
        }
      } catch (errMsg: any) {
        if (errMsg?.message !== "SEM_ENVIO") {
          console.error("[EnviarAssinatura] Erro ao salvar mensagem no histórico:", errMsg);
        }
      }

      if (process.env.TEST_PHONE) await enviarNotificacaoServico(process.env.TEST_PHONE, solicitacao);

      const partes: string[] = [];
      partes.push(
        contratoJaExistia
          ? "Link de assinatura recuperado"
          : enviarPeloBot
            ? "Contrato gerado e enviado"
            : "Contrato gerado",
      );
      if (loginCriado) partes.push(`cadastro criado (login: ${loginCriado})`);

      res.status(200).json({
        success: true,
        message: enviarPeloBot
          ? `${partes.join(" e ")} com sucesso.`
          : `${partes.join(" e ")}. Envie o link ao cliente.`,
        login_cliente: solicitacao.login_cliente,
        origemWeb: origemWebAssinatura,
        // A tela avisa que o cliente ainda não recebeu nada.
        envio_manual: !enviarPeloBot,
        links: {
          assinatura: zapSignUrl,
          ...(urlDocumentoExtra
            ? {
                documento_extra: urlDocumentoExtra,
                documento_extra_nome: nomeDocumentoExtra,
              }
            : {}),
        },
      });
    } catch (error: any) {
      console.error("Erro ao enviar assinatura:", error);
      res.status(500).json({
        message: error?.message || "Erro interno ao enviar assinatura.",
      });
    }
  };

  public gerarContratoManual = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params;
    const { valor, regenerar } = req.body || {};

    try {
      const repository = AppDataSource.getRepository(SolicitacaoServico);
      const solicitacao = await repository.findOne({ where: { id: Number(id) } });

      if (!solicitacao) {
        res.status(404).json({ message: "Solicitação não encontrada." });
        return;
      }

      if (solicitacao.cancelado) {
        res.status(409).json({ message: "Solicitação cancelada não pode ser processada." });
        return;
      }

      if (solicitacao.assinado) {
        res.status(409).json({ message: "O contrato já foi assinado para esta solicitação." });
        return;
      }

      const dados = (solicitacao.dados || {}) as any;
      const servicoNorm = (solicitacao.servico || "").toLowerCase();
      const ehInstalacao = servicoNorm === "instalação" || servicoNorm === "instalacao";
      const ehMudancaEndereco = servicoNorm === "mudança de endereço" || servicoNorm === "mudanca_endereco" || servicoNorm === "mudanca de endereco";

      if (!ehInstalacao && !ehMudancaEndereco) {
        res.status(400).json({
          message: "Contrato manual disponível apenas para Instalação e Mudança de Endereço.",
        });
        return;
      }

      let zapSignUrl: string;
      let contratoJaExistia = false;
      const forcarNovo = regenerar === true || regenerar === "true";

      if (solicitacao.token_zapsign && !forcarNovo) {
        // Reutiliza o link do contrato já gerado
        contratoJaExistia = true;
        const isSandbox = process.env.SERVIDOR_HOMOLOGACAO === "true";
        const baseUrl = isSandbox
          ? "https://sandbox.api.zapsign.com.br"
          : "https://api.zapsign.com.br";
        const docResponse = await axios.get(
          `${baseUrl}/api/v1/docs/${solicitacao.token_zapsign}/`,
          { headers: { Authorization: `Bearer ${process.env.ZAPSIGN_TOKEN}` } },
        );
        zapSignUrl = docResponse.data.signers[0].sign_url;
      } else {
        let valorNormalizado: string | undefined;
        if (valor !== undefined && valor !== null && String(valor).trim() !== "") {
          const parsed = parseFloat(String(valor).replace(",", "."));
          if (isNaN(parsed) || parsed < 0) {
            res.status(400).json({ message: "Valor informado é inválido." });
            return;
          }
          valorNormalizado = parsed.toFixed(2);
        }

        // Sobrescreve o valor do payload explicitamente (inclusive para 0/vazio)
        // para não herdar um valor antigo salvo em dados.valor.
        const payload: any = {
          ...dados,
          valor: valorNormalizado !== undefined ? valorNormalizado : "0,00",
        };

        // Regra do contrato manual:
        //  - valor 0 ou vazio  -> contrato grátis
        //  - valor > 0         -> Instalação: dificuldade de acesso (multa + taxa)
        //                        Mudança de Endereço: contrato pago padrão
        const valorNumFinal = valorNormalizado !== undefined ? parseFloat(valorNormalizado) : 0;
        const ehPago = valorNumFinal > 0;

        let zapResponse: any;
        if (ehInstalacao) {
          if (ehPago) {
            zapResponse = await ZapSign.createContractInstalacaoDificuldadeAcesso(payload);
          } else {
            zapResponse = await ZapSign.createContractInstalacao({ ...payload, valor: "0,00" });
          }
        } else {
          if (ehPago) {
            zapResponse = await ZapSign.createContractMudancaEndereco(payload);
          } else {
            zapResponse = await ZapSign.createContractMudancaEndereco({ ...payload, valor: "0,00" });
          }
        }

        zapSignUrl = zapResponse.signers[0].sign_url;
        solicitacao.token_zapsign = zapResponse.token;

        solicitacao.dados = { ...dados, valor: payload.valor };
      }

      solicitacao.dados = {
        ...(solicitacao.dados || {}),
        // Guardado para a listagem oferecer o link ao atendente.
        sign_url: zapSignUrl,
        geradoManualmente: {
          data: new Date().toISOString(),
          usuario: req.user?.login || null,
          reenvio: contratoJaExistia || undefined,
          regerado: forcarNovo || undefined,
        },
      };
      await repository.save(solicitacao);

      res.status(200).json({
        success: true,
        sign_url: zapSignUrl,
        reenvio: contratoJaExistia,
        regerado: forcarNovo && !contratoJaExistia,
        message: contratoJaExistia
          ? "Link do contrato existente recuperado. Envie manualmente ao cliente."
          : forcarNovo
            ? "Novo contrato gerado. Envie o link manualmente ao cliente."
            : "Contrato gerado. Envie o link manualmente ao cliente.",
      });
    } catch (error: any) {
      console.error("Erro ao gerar contrato manual:", error);
      res.status(500).json({
        message: error?.message || "Erro interno ao gerar contrato manual.",
      });
    }
  };

  public finalizar = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params;
    const { id_chamado } = req.body;

    if (!id_chamado) {
      res.status(400).json({ message: "ID do chamado é obrigatório." });
      return;
    }

    try {
      // 1. Verificar se o chamado existe no MKAuth
      const mkRepository = MkauthSource.getRepository(ChamadosEntities);
      const chamadoExistente = await mkRepository.findOne({
        where: { chamado: id_chamado },
      });

      if (!chamadoExistente) {
        res.status(404).json({
          message:
            "Chamado não encontrado no MKAuth. Verifique o ID informado.",
        });
        return;
      }

      // 2. Atualizar a solicitação
      const repository = AppDataSource.getRepository(SolicitacaoServico);
      const solicitacao = await repository.findOne({
        where: { id: Number(id) },
      });

      if (!solicitacao) {
        res.status(404).json({ message: "Solicitação não encontrada." });
        return;
      }

      if (solicitacao.id_chamado && solicitacao.id_chamado !== id_chamado) {
        res.status(403).json({
          message: `Chamado inválido. Esta solicitação só pode ser finalizada com o chamado ${solicitacao.id_chamado}.`,
        });
        return;
      }

      solicitacao.finalizado = true;
      solicitacao.id_chamado = id_chamado;

      await repository.save(solicitacao);

      // Fecha o chamado no MKAuth
      chamadoExistente.status = "fechado";
      await mkRepository.save(chamadoExistente);

      res.status(200).json({
        success: true,
        message: "Serviço finalizado com sucesso.",
      });
    } catch (error) {
      console.error("Erro ao finalizar serviço:", error);
      res.status(500).json({ message: "Erro interno ao finalizar serviço." });
    }
  };
}

export default new SolicitacaoServicoController();
