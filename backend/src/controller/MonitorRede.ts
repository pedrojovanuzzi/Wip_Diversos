import { Request, Response } from "express";
import AppDataSource from "../database/DataSource";
import { MonitorRedeHost, TipoSonda } from "../entities/MonitorRedeHost";
import { MonitorRedeEvento } from "../entities/MonitorRedeEvento";
import MonitorRedeService from "../services/MonitorRedeService";
import { hostValido, urlValida } from "../services/monitorRedeSondas";
import { MAX_NUMEROS, normalizarNumeros } from "../services/monitorRedeAvisos";
import { descreverAcao } from "../utils/auditoria";

const TIPOS: TipoSonda[] = ["ping", "tcp", "http"];

type DadosHost = Pick<
  MonitorRedeHost,
  | "nome"
  | "endereco"
  | "tipo"
  | "porta"
  | "intervalo"
  | "timeout_ms"
  | "falhas_para_cair"
  | "pai_id"
  | "grupo"
  | "pos_x"
  | "pos_y"
  | "avisar"
>;

function inteiro(valor: unknown, padrao: number, min: number, max: number): number {
  const n = Math.round(Number(valor));
  if (!Number.isFinite(n)) return padrao;
  return Math.min(Math.max(n, min), max);
}

class MonitorRedeController {
  private hostRepo = () => AppDataSource.getRepository(MonitorRedeHost);
  private eventoRepo = () => AppDataSource.getRepository(MonitorRedeEvento);

  /** Valida o corpo de criar/editar. Devolve null e já responde 400 se inválido. */
  private validar = async (
    req: Request,
    res: Response,
    atual?: MonitorRedeHost,
  ): Promise<DadosHost | null> => {
    const b = req.body ?? {};
    const erro = (message: string) => {
      res.status(400).json({ message });
      return null;
    };

    const nome = String(b.nome ?? atual?.nome ?? "").trim();
    if (!nome) return erro("Informe o nome.");
    if (nome.length > 100) return erro("Nome muito longo (máximo 100).");

    const tipo = String(b.tipo ?? atual?.tipo ?? "ping") as TipoSonda;
    if (!TIPOS.includes(tipo)) return erro("Tipo inválido (ping, tcp ou http).");

    const endereco = String(b.endereco ?? atual?.endereco ?? "").trim();
    if (!endereco) return erro("Informe o endereço.");
    if (endereco.length > 255) return erro("Endereço muito longo.");
    if (tipo === "http" ? !urlValida(endereco) : !hostValido(endereco)) {
      return erro(
        tipo === "http"
          ? "Para HTTP, informe a URL completa (http:// ou https://)."
          : "Endereço inválido: use um IP ou nome, sem http:// nem porta.",
      );
    }

    let porta: number | null = null;
    if (tipo === "tcp") {
      porta = Math.round(Number(b.porta ?? atual?.porta));
      if (!Number.isInteger(porta) || porta < 1 || porta > 65535) {
        return erro("Informe a porta TCP (1 a 65535).");
      }
    }

    let pai_id: number | null =
      b.pai_id === undefined ? (atual?.pai_id ?? null) : b.pai_id ? Number(b.pai_id) : null;
    if (pai_id !== null) {
      if (!Number.isInteger(pai_id)) return erro("Equipamento pai inválido.");
      if (atual && pai_id === atual.id) return erro("O equipamento não pode ser pai dele mesmo.");
      const todos = await this.hostRepo().find({ select: { id: true, pai_id: true } });
      const porId = new Map(todos.map((h) => [h.id, h]));
      if (!porId.has(pai_id)) return erro("Equipamento pai não encontrado.");
      // Sobe a cadeia de pais: não pode voltar no próprio equipamento.
      let cursor: number | null = pai_id;
      for (let passos = 0; cursor !== null && passos < 500; passos++) {
        if (atual && cursor === atual.id) {
          return erro("Essa ligação criaria um ciclo entre equipamentos.");
        }
        cursor = porId.get(cursor)?.pai_id ?? null;
      }
    }

    const grupo = String(b.grupo ?? atual?.grupo ?? "").trim().slice(0, 60) || null;

    return {
      nome,
      endereco,
      tipo,
      porta,
      intervalo: inteiro(b.intervalo ?? atual?.intervalo, 30, 5, 3600),
      timeout_ms: inteiro(b.timeout_ms ?? atual?.timeout_ms, 2000, 200, 15000),
      falhas_para_cair: inteiro(b.falhas_para_cair ?? atual?.falhas_para_cair, 2, 1, 10),
      pai_id,
      grupo,
      pos_x: inteiro(b.pos_x ?? atual?.pos_x, 40, 0, 5000),
      pos_y: inteiro(b.pos_y ?? atual?.pos_y, 40, 0, 5000),
      avisar: typeof b.avisar === "boolean" ? b.avisar : (atual?.avisar ?? true),
    };
  };

  private buscar = async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const host = Number.isInteger(id) ? await this.hostRepo().findOne({ where: { id } }) : null;
    if (!host) res.status(404).json({ message: "Equipamento não encontrado." });
    return host;
  };

  public listar = async (_req: Request, res: Response) => {
    try {
      const hosts = await this.hostRepo().find({ order: { grupo: "ASC", nome: "ASC" } });
      const disponibilidade = await MonitorRedeService.disponibilidade(hosts, 24);
      res.status(200).json({
        agora: new Date().toISOString(),
        hosts: hosts.map((h) => ({
          ...h,
          disponibilidade_24h: disponibilidade[h.id] ?? null,
          historico: MonitorRedeService.pontos(h.id),
        })),
      });
    } catch (error) {
      console.error("[MonitorRede.listar]", error);
      res.status(500).json({ message: "Erro ao listar os equipamentos." });
    }
  };

  public eventos = async (req: Request, res: Response) => {
    try {
      const host = await this.buscar(req, res);
      if (!host) return;
      const limite = inteiro(req.query.limite, 100, 1, 500);
      const eventos = await this.eventoRepo().find({
        where: { host_id: host.id },
        order: { id: "DESC" },
        take: limite,
      });
      res.status(200).json({ host, eventos });
    } catch (error) {
      console.error("[MonitorRede.eventos]", error);
      res.status(500).json({ message: "Erro ao buscar o histórico." });
    }
  };

  public criar = async (req: Request, res: Response) => {
    try {
      const dados = await this.validar(req, res);
      if (!dados) return;
      const host = await this.hostRepo().save(
        this.hostRepo().create({ ...dados, ativo: true, situacao: "desconhecido" }),
      );
      descreverAcao(req, `Adicionou ${host.nome} (${host.endereco}) ao monitor de rede`);
      await MonitorRedeService.recarregar();
      res.status(201).json(host);
    } catch (error) {
      console.error("[MonitorRede.criar]", error);
      res.status(500).json({ message: "Erro ao adicionar o equipamento." });
    }
  };

  public atualizar = async (req: Request, res: Response) => {
    try {
      const host = await this.buscar(req, res);
      if (!host) return;
      const dados = await this.validar(req, res, host);
      if (!dados) return;

      // Mudou o que é testado: começa do zero.
      const mudouAlvo =
        dados.endereco !== host.endereco || dados.tipo !== host.tipo || dados.porta !== host.porta;
      await this.hostRepo().update(host.id, {
        ...dados,
        ...(mudouAlvo
          ? { falhas_seguidas: 0, ultima_verificacao: null, latencia_ms: null }
          : {}),
      });

      if (typeof req.body?.ativo === "boolean") {
        await MonitorRedeService.mudarAtivo(host, req.body.ativo);
      }

      // O mapa manda só o pai (ligar/desligar) ou só o ativo (pausar): auditoria mais clara.
      const campos = Object.keys(req.body ?? {});
      if (campos.length === 1 && campos[0] === "pai_id") {
        const pai = dados.pai_id
          ? await this.hostRepo().findOne({ where: { id: dados.pai_id }, select: { nome: true } })
          : null;
        descreverAcao(
          req,
          pai
            ? `Ligou ${dados.nome} a ${pai.nome} no mapa do monitor de rede`
            : `Desligou ${dados.nome} do equipamento pai no monitor de rede`,
        );
      } else if (campos.length === 1 && campos[0] === "ativo") {
        descreverAcao(
          req,
          `${req.body.ativo ? "Voltou a testar" : "Pausou"} ${dados.nome} no monitor de rede`,
        );
      } else {
        descreverAcao(req, `Editou ${dados.nome} no monitor de rede`);
      }
      await MonitorRedeService.recarregar();
      res.status(200).json(await this.hostRepo().findOne({ where: { id: host.id } }));
    } catch (error) {
      console.error("[MonitorRede.atualizar]", error);
      res.status(500).json({ message: "Erro ao salvar o equipamento." });
    }
  };

  public posicao = async (req: Request, res: Response) => {
    try {
      const host = await this.buscar(req, res);
      if (!host) return;
      const pos_x = inteiro(req.body?.x, host.pos_x, 0, 5000);
      const pos_y = inteiro(req.body?.y, host.pos_y, 0, 5000);
      await this.hostRepo().update(host.id, { pos_x, pos_y });
      await MonitorRedeService.recarregar();
      res.status(200).json({ id: host.id, pos_x, pos_y });
    } catch (error) {
      console.error("[MonitorRede.posicao]", error);
      res.status(500).json({ message: "Erro ao salvar a posição." });
    }
  };

  public remover = async (req: Request, res: Response) => {
    try {
      const host = await this.buscar(req, res);
      if (!host) return;
      await this.hostRepo().update({ pai_id: host.id }, { pai_id: null });
      await this.eventoRepo().delete({ host_id: host.id });
      await this.hostRepo().delete(host.id);
      descreverAcao(req, `Removeu ${host.nome} (${host.endereco}) do monitor de rede`);
      await MonitorRedeService.recarregar();
      res.status(200).json({ ok: true });
    } catch (error) {
      console.error("[MonitorRede.remover]", error);
      res.status(500).json({ message: "Erro ao remover o equipamento." });
    }
  };

  public testar = async (req: Request, res: Response) => {
    try {
      const host = await this.buscar(req, res);
      if (!host) return;
      if (!host.ativo) {
        res.status(400).json({ message: "Equipamento pausado: religue para testar." });
        return;
      }
      const atualizado = await MonitorRedeService.testarAgora(host.id);
      res.status(200).json(atualizado);
    } catch (error) {
      console.error("[MonitorRede.testar]", error);
      res.status(500).json({ message: "Erro ao testar o equipamento." });
    }
  };

  /** Configuração dos avisos por WhatsApp (engrenagem, nível 5). */
  public config = async (_req: Request, res: Response) => {
    try {
      const cfg = await MonitorRedeService.lerConfig();
      res.status(200).json({
        whatsapp_ativo: cfg.whatsapp_ativo,
        numeros: normalizarNumeros(cfg.numeros),
        espera_minutos: cfg.espera_minutos,
        repetir_minutos: cfg.repetir_minutos,
        avisar_volta: cfg.avisar_volta,
      });
    } catch (error) {
      console.error("[MonitorRede.config]", error);
      res.status(500).json({ message: "Erro ao ler a configuração dos avisos." });
    }
  };

  public salvarConfig = async (req: Request, res: Response) => {
    try {
      const b = req.body ?? {};
      const brutos = Array.isArray(b.numeros) ? b.numeros.join(",") : String(b.numeros ?? "");
      const numeros = normalizarNumeros(brutos);
      const ativo = b.whatsapp_ativo === true;
      if (ativo && !numeros.length) {
        res.status(400).json({
          message: "Informe ao menos um número com DDD (ex.: 5511999998888) para ligar os avisos.",
        });
        return;
      }
      if (brutos.split(/[,;\n\r]+/).filter((n: string) => n.replace(/\D/g, "")).length > MAX_NUMEROS) {
        res.status(400).json({ message: `No máximo ${MAX_NUMEROS} números.` });
        return;
      }
      const cfg = await MonitorRedeService.salvarConfig({
        whatsapp_ativo: ativo,
        numeros: numeros.join(","),
        espera_minutos: inteiro(b.espera_minutos, 3, 0, 120),
        repetir_minutos: inteiro(b.repetir_minutos, 30, 0, 1440),
        avisar_volta: b.avisar_volta !== false,
      });
      descreverAcao(
        req,
        `${cfg.whatsapp_ativo ? "Ligou" : "Desligou"} os avisos de WhatsApp do monitor de rede (${numeros.length} número(s))`,
      );
      res.status(200).json({ ...cfg, numeros });
    } catch (error) {
      console.error("[MonitorRede.salvarConfig]", error);
      res.status(500).json({ message: "Erro ao salvar a configuração dos avisos." });
    }
  };

  public testarAviso = async (req: Request, res: Response) => {
    try {
      const numeros = req.body?.numeros;
      const r = await MonitorRedeService.enviarTeste(
        Array.isArray(numeros) ? numeros.join(",") : typeof numeros === "string" ? numeros : undefined,
      );
      res.status(200).json({
        enviados: r.enviados,
        erros: r.erros.map((e) => ({ numero: e.numero, erro: e.erro })),
      });
    } catch (error) {
      console.error("[MonitorRede.testarAviso]", error);
      res.status(500).json({ message: "Erro ao enviar o teste." });
    }
  };
}

export default new MonitorRedeController();
