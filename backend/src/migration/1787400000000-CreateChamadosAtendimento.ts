import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Chamados marcados como em atendimento na fila: a linha fica azul e o tempo
 * de espera recomeça a contar de `em`. O MK-Auth não tem esse estado.
 */
export class CreateChamadosAtendimento1787400000000 implements MigrationInterface {
  name = "CreateChamadosAtendimento1787400000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`chamados_atendimento\` (
        \`chamado_id\` INT NOT NULL COMMENT 'sis_suporte.id do MK-Auth',
        \`em\` DATETIME NOT NULL,
        \`por\` VARCHAR(255) NOT NULL,
        PRIMARY KEY (\`chamado_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS `chamados_atendimento`");
  }
}
