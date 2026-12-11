import { Request, Response } from "express";
import {
  ErroAssistente,
  MensagemHistorico,
  perguntar,
  situacao,
} from "../services/assistenteIA/AssistenteIAService";
import { descreverAcao } from "../utils/auditoria";

const MAX_PERGUNTA = 1000;

function historicoValido(valor: unknown): MensagemHistorico[] {
  if (!Array.isArray(valor)) return [];
  return valor
    .filter(
      (m): m is MensagemHistorico =>
        !!m &&
        (m.papel === "usuario" || m.papel === "assistente") &&
        typeof m.texto === "string",
    )
    .slice(-6);
}

class AssistenteIAController {
  /** Situação do Ollama e do modelo (a tela mostra o aviso se estiver fora). */
  situacao = async (_req: Request, res: Response) => {
    res.json(await situacao());
  };

  /** Responde uma pergunta lendo os bancos (só leitura). */
  perguntar = async (req: Request, res: Response) => {
    const pergunta = String(req.body?.pergunta ?? "").trim();
    if (!pergunta) {
      res.status(400).json({ message: "Escreva a pergunta." });
      return;
    }
    if (pergunta.length > MAX_PERGUNTA) {
      res.status(400).json({ message: `Pergunta muito longa (máximo ${MAX_PERGUNTA} caracteres).` });
      return;
    }

    descreverAcao(req, `Perguntou ao assistente de IA: ${pergunta.slice(0, 200)}`);
    try {
      const nivel = Number(req.user?.permission ?? 0);
      const r = await perguntar(pergunta, historicoValido(req.body?.historico), nivel);
      res.json(r);
    } catch (e) {
      if (e instanceof ErroAssistente) {
        res.status(e.status).json({ message: e.message });
        return;
      }
      console.error("[assistente-ia]", e);
      res.status(500).json({ message: "Erro ao consultar o assistente de IA." });
    }
  };
}

export default new AssistenteIAController();
