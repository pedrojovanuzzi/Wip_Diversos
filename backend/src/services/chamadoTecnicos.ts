import AppDataSource from "../database/DataSource";
import { ErroDeUso } from "./mkauthTitulos";

/**
 * Técnicos de um chamado. O MK-Auth guarda só um, o principal
 * (sis_suporte.tecnico); os outros marcados na fila ficam em chamados_tecnicos.
 */

/** Técnicos além do principal, por id do chamado. Sem `ids`, de todos os chamados. */
export async function outrosTecnicos(ids?: number[]): Promise<Map<number, number[]>> {
  const mapa = new Map<number, number[]>();
  if (ids && !ids.length) return mapa;
  const linhas: { chamado_id: number; tecnico_id: number }[] = await AppDataSource.query(
    `SELECT chamado_id, tecnico_id FROM chamados_tecnicos
      ${ids ? "WHERE chamado_id IN (?)" : ""} ORDER BY chamado_id, tecnico_id`,
    ids ? [ids] : [],
  );
  for (const l of linhas) {
    const id = Number(l.chamado_id);
    mapa.set(id, [...(mapa.get(id) ?? []), Number(l.tecnico_id)]);
  }
  return mapa;
}

/** O principal primeiro e depois os outros, sem repetir. Vazio = sem técnico. */
export const juntarTecnicos = (principal: unknown, outros: number[] = []): number[] => [
  ...new Set([Number(principal) || 0, ...outros].filter((t) => t > 0)),
];

/** Chamados em que algum destes técnicos está sem ser o principal. */
export async function chamadosComOutro(tecnicos: number[]): Promise<number[]> {
  if (!tecnicos.length) return [];
  const linhas: { chamado_id: number }[] = await AppDataSource.query(
    `SELECT DISTINCT chamado_id FROM chamados_tecnicos WHERE tecnico_id IN (?)`,
    [tecnicos],
  );
  return linhas.map((l) => Number(l.chamado_id));
}

/** Troca os técnicos além do principal. */
export async function gravarOutrosTecnicos(chamadoId: number, outros: number[]) {
  await AppDataSource.transaction(async (m) => {
    await m.query(`DELETE FROM chamados_tecnicos WHERE chamado_id = ?`, [chamadoId]);
    if (outros.length) {
      await m.query(`INSERT INTO chamados_tecnicos (chamado_id, tecnico_id) VALUES ?`, [
        outros.map((t) => [chamadoId, t]),
      ]);
    }
  });
}

/**
 * Técnicos do corpo do pedido: `tecnicos` (lista) ou `tecnico` (um só), sem
 * repetição. null = não veio nenhum dos dois.
 */
export function tecnicosDoCorpo(b: { tecnicos?: unknown; tecnico?: unknown }): number[] | null {
  const v = b.tecnicos ?? (b.tecnico === undefined ? undefined : [b.tecnico]);
  if (v === undefined) return null;
  const ids = Array.isArray(v) ? [...new Set(v.map(Number))] : [];
  if (!ids.length) throw new ErroDeUso("Escolha o técnico.");
  if (ids.length > 30 || ids.some((t) => !Number.isInteger(t) || t <= 0)) {
    throw new ErroDeUso("Técnico inválido.");
  }
  return ids;
}
