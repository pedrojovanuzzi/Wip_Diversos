import AppDataSource from "../database/DataSource";
import MkauthSource from "../database/MkauthSource";
import notificacaoApp from "./NotificacaoAppService";
import { agoraMk, Autor, ErroDeUso, registrarAtividade } from "./mkauthTitulos";

/**
 * Marca um chamado em aberto como concluído (à espera de ser fechado) ou desfaz
 * a marca. Usado pela fila do painel e pelo app dos técnicos. No MK-Auth ele
 * continua aberto; só o log de atividades de lá registra. No app dos técnicos o
 * concluído some da lista, e volta se a marca for desfeita.
 */
export async function marcarConcluido(id: number, concluido: boolean, quem: Autor, origem = "") {
  const numero: string = await MkauthSource.transaction(async (m) => {
    const [c] = await m.query(
      `SELECT id, chamado, tecnico FROM sis_suporte
        WHERE id = ? AND status = 'aberto' LIMIT 1 FOR UPDATE`,
      [id],
    );
    if (!c) throw new ErroDeUso("Chamado não encontrado ou já fechado.");
    if (concluido && !(Number(c.tecnico) > 0)) {
      throw new ErroDeUso("Escolha o técnico antes de concluir o chamado.");
    }
    // Já marcado por outra pessoa: fica a primeira marca.
    const r = concluido
      ? await AppDataSource.query(
          `INSERT IGNORE INTO chamados_concluidos (chamado_id, em, por) VALUES (?, ?, ?)`,
          [id, agoraMk(), quem.usuario],
        )
      : await AppDataSource.query(`DELETE FROM chamados_concluidos WHERE chamado_id = ?`, [id]);
    if (!r.affectedRows) return c.chamado;
    await registrarAtividade(
      m,
      quem,
      (concluido
        ? `marcou o chamado ${c.chamado} como concluído`
        : `desfez a conclusão do chamado ${c.chamado}`) + origem,
    );
    return c.chamado;
  });
  await notificacaoApp.chamadosMudaram([String(numero)]);
}
