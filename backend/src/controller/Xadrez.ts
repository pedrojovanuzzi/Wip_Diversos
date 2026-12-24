import { Request, Response } from "express";
import AppDataSource from "../database/DataSource";
import { Xadrez } from "../entities/Xadrez";

const LANCES = /^([a-h][1-8][a-h][1-8][qrbn]?( (?!$)|$)){0,2000}$/;

/** Tabuleiro único da tela /xadrez. As regras do jogo ficam no navegador (motor.ts). */
class XadrezController {
  private repo = () => AppDataSource.getRepository(Xadrez);

  buscar = async (req: Request, res: Response) => {
    try {
      const x = await this.repo().findOneByOrFail({ id: 1 });
      if (Number(req.query.versao) === x.versao) {
        res.status(204).end();
        return;
      }
      res.json(x);
    } catch (e) {
      console.error("[xadrez]", e);
      res.status(500).json({ message: "Erro ao abrir o xadrez." });
    }
  };

  salvar = async (req: Request, res: Response) => {
    try {
      const { modo, cor, nivel, lances, versao } = req.body ?? {};
      if (
        !["humano", "computador"].includes(modo) ||
        !["w", "b"].includes(cor) ||
        ![1, 2, 3].includes(nivel) ||
        !Number.isInteger(versao) ||
        typeof lances !== "string" ||
        !LANCES.test(lances)
      ) {
        res.status(400).json({ message: "Dados do xadrez inválidos." });
        return;
      }
      // Só grava se ninguém mexeu desde a versão que a tela conhecia.
      const r = await this.repo().update(
        { id: 1, versao },
        { modo, cor, nivel, lances, versao: versao + 1 },
      );
      if (!r.affected) {
        res.status(409).json({ message: "O tabuleiro mudou em outro computador." });
        return;
      }
      res.status(204).end();
    } catch (e) {
      console.error("[xadrez]", e);
      res.status(500).json({ message: "Erro ao salvar o xadrez." });
    }
  };
}

export default new XadrezController();
