import crypto from "crypto";
import { Request, Response, NextFunction } from "express";
import AppDataSource from "../database/DataSource";
import { tokenDoCabecalho } from "../utils/jwt";

declare global {
  namespace Express {
    interface Request {
      sessaoApp?: { id: number; loginId: number };
    }
  }
}

export const hashDoToken = (token: string) =>
  crypto.createHash("sha256").update(token).digest("hex");

/**
 * Exige o token de um aparelho do app de notificação (Notificacao_app). É
 * aleatório, guardado só como hash e não serve para o painel.
 */
export async function sessaoNotificacaoApp(req: Request, res: Response, next: NextFunction) {
  const token = tokenDoCabecalho(req);
  if (!token) {
    res.status(401).json({ message: "Entre de novo no app." });
    return;
  }
  try {
    const [s] = await AppDataSource.query(
      `SELECT s.id, s.login_id FROM notificacao_app_sessoes s
         JOIN notificacao_app_logins l ON l.id = s.login_id AND l.ativo = 1
        WHERE s.token_hash = ? LIMIT 1`,
      [hashDoToken(token)],
    );
    if (!s) {
      res.status(401).json({ message: "Entre de novo no app." });
      return;
    }
    req.sessaoApp = { id: Number(s.id), loginId: Number(s.login_id) };
  } catch (error) {
    console.error("[NotificacaoApp] Falha ao conferir a sessão:", error);
    res.status(500).json({ message: "Erro ao validar o acesso." });
    return;
  }
  next();
}
