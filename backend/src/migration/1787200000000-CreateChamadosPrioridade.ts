import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Desde quando o chamado está com prioridade alta ou crítica, para a fila
 * mostrar há quanto tempo o cliente espera. O MK-Auth não guarda essa data.
 */
export class CreateChamadosPrioridade1787200000000 implements MigrationInterface {
  name = "CreateChamadosPrioridade1787200000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`chamados_prioridade\` (
        \`chamado_id\` INT NOT NULL COMMENT 'sis_suporte.id do MK-Auth',
        \`desde\` DATETIME NOT NULL,
        PRIMARY KEY (\`chamado_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    // Mudanças feitas pela fila antes desta tabela: a auditoria tem a hora.
    const logs: { rota: string; dados: string; quando: string }[] = await queryRunner.query(`
      SELECT rota, dados, DATE_FORMAT(criado_em, '%Y-%m-%d %H:%i:%s') AS quando
        FROM audit_logs
       WHERE modulo = 'chamados' AND metodo = 'PUT' AND status_code = 200
         AND rota LIKE '/api/chamados/fila/%' AND dados LIKE '%"prioridade"%'
       ORDER BY id`);
    const desde = new Map<number, string>();
    for (const l of logs) {
      const id = Number(l.rota.match(/^\/api\/chamados\/fila\/(\d+)\/?$/)?.[1]);
      const prioridade = l.dados.match(/"prioridade":"([^"]*)"/)?.[1]?.toLowerCase();
      if (!id || !prioridade) continue;
      if (!["alta", "critica"].includes(prioridade)) desde.delete(id);
      else if (!desde.has(id)) desde.set(id, l.quando);
    }
    for (const [id, quando] of desde) {
      await queryRunner.query(
        "INSERT IGNORE INTO `chamados_prioridade` (`chamado_id`, `desde`) VALUES (?, ?)",
        [id, quando],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS `chamados_prioridade`");
  }
}
