import { Request, Response } from "express";
import { IsNull, Not } from "typeorm";
import AppDataSource from "../database/DataSource";
import { CorXadrez, ModoXadrez, XadrezPartida } from "../entities/XadrezPartida";

const MODOS: ModoXadrez[] = ["computador", "local", "online"];
const LANCE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const MAX_LANCES = 2000;

const listaDeLances = (p: XadrezPartida) => (p.lances ? p.lances.split(" ") : []);

const ehJogador = (p: XadrezPartida, id: number) =>
  p.brancas_id === id || p.pretas_id === id;

/** O que vai para a tela: sem os ids, com o lado de quem perguntou. */
function paraTela(p: XadrezPartida, userId: number) {
  return {
    id: p.id,
    modo: p.modo,
    // No modo local a mesma conta joga dos dois lados; o "w" só orienta o tabuleiro.
    minha_cor: p.brancas_id === userId ? "w" : p.pretas_id === userId ? "b" : null,
    brancas: p.brancas_login,
    pretas: p.pretas_login,
    nivel: p.nivel,
    lances: p.lances,
    versao: p.versao,
    resultado: p.resultado,
  };
}

/**
 * Partidas da tela /xadrez. As regras do jogo ficam no navegador (motor.ts);
 * aqui se confere quem joga, de quem é a vez e se a tela estava atualizada.
 */
class XadrezController {
  private repo = () => AppDataSource.getRepository(XadrezPartida);

  /** Busca a partida do usuário; já responde 404 se não existir ou não for dele. */
  private minha = async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const p = Number.isInteger(id) ? await this.repo().findOneBy({ id }) : null;
    if (!p || !ehJogador(p, req.user!.id!)) {
      res.status(404).json({ message: "Partida não encontrada." });
      return null;
    }
    return p;
  };

  /**
   * Grava só se ninguém mudou a partida desde a versão que a tela conhecia.
   * Com dois computadores jogando ao mesmo tempo, o segundo recebe 409.
   */
  private gravar = async (
    req: Request,
    res: Response,
    p: XadrezPartida,
    mudanca: Partial<Pick<XadrezPartida, "lances" | "resultado" | "nivel">>,
  ) => {
    const versao = Number(req.body?.versao);
    const r =
      versao === p.versao
        ? await this.repo().update(
            { id: p.id, versao },
            { ...mudanca, versao: versao + 1 },
          )
        : null;
    if (!r?.affected) {
      res.status(409).json({ message: "A partida mudou em outro computador." });
      return;
    }
    res.json(paraTela({ ...p, ...mudanca, versao: versao + 1 }, req.user!.id!));
  };

  private falha = (res: Response, erro: unknown) => {
    console.error("[xadrez]", erro);
    if (!res.headersSent) res.status(500).json({ message: "Erro no xadrez." });
  };

  listar = async (req: Request, res: Response) => {
    try {
      const id = req.user!.id!;
      const [minhas, abertas] = await Promise.all([
        this.repo().find({
          where: [{ brancas_id: id }, { pretas_id: id }],
          order: { atualizada_em: "DESC" },
          take: 30,
        }),
        this.repo().find({
          where: [
            { modo: "online", resultado: IsNull(), brancas_id: IsNull(), pretas_id: Not(id) },
            { modo: "online", resultado: IsNull(), pretas_id: IsNull(), brancas_id: Not(id) },
          ],
          order: { id: "DESC" },
          take: 30,
        }),
      ]);
      res.json({
        minhas: minhas.map((p) => paraTela(p, id)),
        abertas: abertas.map((p) => paraTela(p, id)),
      });
    } catch (e) {
      this.falha(res, e);
    }
  };

  buscar = async (req: Request, res: Response) => {
    try {
      const p = await this.minha(req, res);
      if (!p) return;
      if (Number(req.query.versao) === p.versao) {
        res.status(204).end();
        return;
      }
      res.json(paraTela(p, req.user!.id!));
    } catch (e) {
      this.falha(res, e);
    }
  };

  criar = async (req: Request, res: Response) => {
    try {
      const { id, login } = req.user as { id: number; login: string };
      const modo = req.body?.modo as ModoXadrez;
      const cor: CorXadrez = req.body?.cor === "b" ? "b" : "w";
      const nivel = [1, 2, 3].includes(req.body?.nivel) ? req.body.nivel : 2;
      if (!MODOS.includes(modo)) {
        res.status(400).json({ message: "Modo inválido." });
        return;
      }
      const brancas = modo === "local" || cor === "w";
      const pretas = modo === "local" || cor === "b";
      const dados = {
        modo,
        chave: modo === "online" ? null : `${modo}:${id}`,
        brancas_id: brancas ? id : null,
        brancas_login: brancas ? login : null,
        pretas_id: pretas ? id : null,
        pretas_login: pretas ? login : null,
        nivel,
        lances: "",
        resultado: null,
      };
      // Partida nova no mesmo modo reaproveita a linha: a tela aberta em outro
      // computador está olhando esse id e vê o tabuleiro recomeçar.
      const recomecar = async () => {
        if (!dados.chave) return false;
        const r = await this.repo().update(
          { chave: dados.chave },
          { ...dados, versao: () => "versao + 1" },
        );
        return !!r.affected;
      };
      let novoId: number | null = null;
      if (!(await recomecar())) {
        try {
          novoId = (await this.repo().insert(dados)).identifiers[0].id;
        } catch (e: any) {
          // Outra aba criou no mesmo instante.
          if (e?.code !== "ER_DUP_ENTRY" || !(await recomecar())) throw e;
        }
      }
      const p = await this.repo().findOneByOrFail(
        novoId ? { id: novoId } : { chave: dados.chave! },
      );
      res.status(201).json(paraTela(p, id));
    } catch (e) {
      this.falha(res, e);
    }
  };

  entrar = async (req: Request, res: Response) => {
    try {
      const { id: userId, login } = req.user as { id: number; login: string };
      const id = Number(req.params.id);
      const p = Number.isInteger(id)
        ? await this.repo().findOneBy({ id, modo: "online", resultado: IsNull() })
        : null;
      if (!p) {
        res.status(404).json({ message: "Partida não encontrada." });
        return;
      }
      if (ehJogador(p, userId)) {
        res.status(400).json({ message: "Você já está nessa partida." });
        return;
      }
      const livre = p.brancas_id === null ? "brancas" : "pretas";
      // O lugar vai na condição: se dois entrarem juntos, só um consegue.
      const r = await this.repo().update(
        { id, resultado: IsNull(), [`${livre}_id`]: IsNull() },
        {
          [`${livre}_id`]: userId,
          [`${livre}_login`]: login,
          versao: () => "versao + 1",
        },
      );
      if (!r.affected) {
        res.status(409).json({ message: "Outra pessoa já entrou nessa partida." });
        return;
      }
      res.json(paraTela(await this.repo().findOneByOrFail({ id }), userId));
    } catch (e) {
      this.falha(res, e);
    }
  };

  lance = async (req: Request, res: Response) => {
    try {
      const p = await this.minha(req, res);
      if (!p) return;
      const { lance, resultado = null } = req.body ?? {};
      if (
        typeof lance !== "string" ||
        !LANCE.test(lance) ||
        ![null, "w", "b", "empate"].includes(resultado)
      ) {
        res.status(400).json({ message: "Lance inválido." });
        return;
      }
      // Tela desatualizada vem antes do resto: ela só precisa recarregar.
      if (Number(req.body.versao) !== p.versao) {
        res.status(409).json({ message: "A partida mudou em outro computador." });
        return;
      }
      const lances = listaDeLances(p);
      if (p.resultado || lances.length >= MAX_LANCES) {
        res.status(400).json({ message: "A partida já terminou." });
        return;
      }
      if (p.modo === "online") {
        if (!p.brancas_id || !p.pretas_id) {
          res.status(400).json({ message: "Aguardando o adversário entrar." });
          return;
        }
        const daVez = lances.length % 2 === 0 ? p.brancas_id : p.pretas_id;
        if (daVez !== req.user!.id!) {
          res.status(403).json({ message: "Não é a sua vez." });
          return;
        }
      }
      await this.gravar(req, res, p, {
        lances: [...lances, lance].join(" "),
        resultado,
      });
    } catch (e) {
      this.falha(res, e);
    }
  };

  voltar = async (req: Request, res: Response) => {
    try {
      const p = await this.minha(req, res);
      if (!p) return;
      if (p.modo === "online") {
        res.status(400).json({ message: "Não dá para voltar lance contra outra pessoa." });
        return;
      }
      const quantos = req.body?.quantos === 2 ? 2 : 1;
      await this.gravar(req, res, p, {
        lances: listaDeLances(p).slice(0, -quantos).join(" "),
        resultado: null,
      });
    } catch (e) {
      this.falha(res, e);
    }
  };

  nivel = async (req: Request, res: Response) => {
    try {
      const p = await this.minha(req, res);
      if (!p) return;
      const nivel = req.body?.nivel;
      if (![1, 2, 3].includes(nivel)) {
        res.status(400).json({ message: "Dificuldade inválida." });
        return;
      }
      await this.gravar(req, res, p, { nivel });
    } catch (e) {
      this.falha(res, e);
    }
  };

  desistir = async (req: Request, res: Response) => {
    try {
      const p = await this.minha(req, res);
      if (!p) return;
      if (p.modo !== "online" || p.resultado) {
        res.status(400).json({ message: "Não há o que desistir nessa partida." });
        return;
      }
      // Ninguém entrou ainda: some da lista. A condição evita apagar a partida
      // de quem entrou neste instante.
      if (!p.brancas_id || !p.pretas_id) {
        const r = await this.repo().delete({ id: p.id, versao: p.versao });
        if (!r.affected) {
          res.status(409).json({ message: "Alguém acabou de entrar na partida." });
          return;
        }
        res.status(204).end();
        return;
      }
      const resultado: CorXadrez = p.brancas_id === req.user!.id! ? "b" : "w";
      await this.repo().update(
        { id: p.id, resultado: IsNull() },
        { resultado, versao: () => "versao + 1" },
      );
      res.json(paraTela(await this.repo().findOneByOrFail({ id: p.id }), req.user!.id!));
    } catch (e) {
      this.falha(res, e);
    }
  };
}

export default new XadrezController();
