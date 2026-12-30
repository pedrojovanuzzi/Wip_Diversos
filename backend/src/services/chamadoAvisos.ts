import AppDataSource from "../database/DataSource";
import MkauthSource from "../database/MkauthSource";
import { agoraMk } from "./mkauthTitulos";

/** Os "abertos" de antes disso no MK-Auth são sobra: não contam na fila nem nos envios. */
export const CHAMADOS_DESDE = "2026-01-01";

export type SituacaoAviso = "enviando" | "enviado" | "entregue" | "lido" | "falhou";

export interface AvisoChamado {
  chamado_id: number;
  modelo: string;
  numero: string;
  situacao: SituacaoAviso;
  erro: string | null;
  em: string;
  por: string;
}

export interface ChamadoDoAviso {
  id: number;
  chamado: string;
  login: string;
  /** dd/mm/aaaa */
  abertura: string;
}

/** Último aviso de cada chamado. */
export async function ultimosAvisos(chamados: number[]): Promise<Map<number, AvisoChamado>> {
  if (!chamados.length) return new Map();
  const linhas: AvisoChamado[] = await AppDataSource.query(
    `SELECT chamado_id, modelo, numero, situacao, erro,
            DATE_FORMAT(em, '%Y-%m-%d %H:%i') AS em, por
       FROM chamados_avisos
      WHERE id IN (SELECT MAX(id) FROM chamados_avisos WHERE chamado_id IN (?) GROUP BY chamado_id)`,
    [chamados],
  );
  return new Map(linhas.map((l) => [Number(l.chamado_id), l]));
}

/**
 * Chamado em aberto mais novo de cada login (só com o assunto, se vier). A
 * chave é o login em minúsculas.
 */
export async function chamadosAbertosDe(
  logins: string[],
  assunto?: string,
): Promise<Map<string, ChamadoDoAviso>> {
  if (!logins.length) return new Map();
  const linhas: ChamadoDoAviso[] = await MkauthSource.query(
    `SELECT id, chamado, login, DATE_FORMAT(abertura, '%d/%m/%Y') AS abertura
       FROM sis_suporte
      WHERE status = 'aberto' AND abertura >= '${CHAMADOS_DESDE}' AND login IN (?)${assunto ? " AND UPPER(TRIM(assunto)) = ?" : ""}
      ORDER BY id ASC`,
    assunto ? [logins, assunto] : [logins],
  );
  return new Map(linhas.map((l) => [String(l.login).trim().toLowerCase(), l]));
}

/** Assuntos que têm chamado em aberto, em ordem alfabética. */
export async function assuntosEmAberto(): Promise<string[]> {
  const linhas: { assunto: string }[] = await MkauthSource.query(
    `SELECT DISTINCT UPPER(TRIM(assunto)) AS assunto FROM sis_suporte
      WHERE status = 'aberto' AND abertura >= '${CHAMADOS_DESDE}' AND TRIM(assunto) <> ''`,
  );
  return linhas.map((l) => String(l.assunto)).sort((a, b) => a.localeCompare(b, "pt-BR"));
}

/** Logins com chamado em aberto deste assunto. */
export async function loginsComChamado(assunto: string): Promise<string[]> {
  const linhas: { login: string }[] = await MkauthSource.query(
    `SELECT DISTINCT login FROM sis_suporte
      WHERE status = 'aberto' AND abertura >= '${CHAMADOS_DESDE}'
        AND UPPER(TRIM(assunto)) = ? AND TRIM(login) <> ''`,
    [assunto.trim().toUpperCase()],
  );
  return linhas.map((l) => String(l.login));
}

/**
 * Grava o aviso, manda e anota o resultado. Grava antes de mandar: se o banco
 * falhar, nada sai sem registro. Se o envio falhar, fica "falhou" e o erro sobe.
 */
export async function enviarComRegistro(
  aviso: { chamado_id: number; modelo: string; numero: string; texto: string; por: string },
  enviar: () => Promise<any>,
): Promise<void> {
  const agora = agoraMk();
  const { insertId } = await AppDataSource.query(
    `INSERT INTO chamados_avisos (chamado_id, modelo, numero, texto, situacao, situacao_em, em, por)
     VALUES (?, ?, ?, ?, 'enviando', ?, ?, ?)`,
    [aviso.chamado_id, aviso.modelo, aviso.numero, aviso.texto, agora, agora, aviso.por],
  );
  let resposta: any;
  try {
    resposta = await enviar();
  } catch (e: any) {
    await AppDataSource.query(
      `UPDATE chamados_avisos SET situacao = 'falhou', situacao_em = ?, erro = ? WHERE id = ?`,
      [agoraMk(), erroDaMeta(e).slice(0, 500), insertId],
    ).catch((erro) => console.error("[ChamadoAvisos] Falha ao gravar o erro do envio:", erro));
    throw e;
  }
  // Já saiu: falha aqui não pode virar erro de envio, senão mandam de novo.
  await AppDataSource.query(
    `UPDATE chamados_avisos SET situacao = 'enviado', situacao_em = ?, mensagem_id = ? WHERE id = ?`,
    [agoraMk(), resposta?.messages?.[0]?.id ?? null, insertId],
  ).catch((erro) => console.error("[ChamadoAvisos] Falha ao gravar o envio:", erro));
}

export function erroDaMeta(e: any): string {
  const meta = e?.response?.data?.error;
  return meta
    ? `${meta.message}${meta.error_data?.details ? ` (${meta.error_data.details})` : ""}`
    : String(e?.message || "erro desconhecido");
}

const SITUACAO_META: Record<string, SituacaoAviso> = {
  sent: "enviado",
  delivered: "entregue",
  read: "lido",
  failed: "falhou",
};

/**
 * Situações de entrega que chegam no webhook da Meta. Vêm de todas as
 * mensagens do número: só as dos avisos acham linha. Fora de ordem não volta
 * atrás ("lido" não vira "entregue"). Nunca lança.
 */
export async function atualizarSituacoes(statuses: any[]): Promise<void> {
  for (const s of Array.isArray(statuses) ? statuses : []) {
    const situacao = SITUACAO_META[s?.status];
    if (!situacao || !s?.id) continue;
    try {
      if (situacao === "falhou") {
        const erro = s.errors?.[0];
        await AppDataSource.query(
          `UPDATE chamados_avisos SET situacao = 'falhou', situacao_em = ?, erro = ?
            WHERE mensagem_id = ? AND situacao IN ('enviando', 'enviado')`,
          [
            agoraMk(),
            String(erro?.error_data?.details || erro?.title || "Não entregue").slice(0, 500),
            s.id,
          ],
        );
      } else {
        await AppDataSource.query(
          `UPDATE chamados_avisos SET situacao = ?, situacao_em = ?
            WHERE mensagem_id = ? AND situacao <> 'falhou'
              AND FIELD(situacao, 'enviando', 'enviado', 'entregue', 'lido')
                < FIELD(?, 'enviando', 'enviado', 'entregue', 'lido')`,
          [situacao, agoraMk(), s.id, situacao],
        );
      }
    } catch (error) {
      console.error("[ChamadoAvisos] Falha ao gravar a situação da entrega:", error);
    }
  }
}
