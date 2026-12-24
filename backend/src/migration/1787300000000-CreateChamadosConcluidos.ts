import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Chamados marcados como concluídos na fila, aguardando ser fechados. O
 * MK-Auth só tem aberto/fechado, então a marca fica aqui.
 */
export class CreateChamadosConcluidos1787300000000 implements MigrationInterface {
  name = "CreateChamadosConcluidos1787300000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`chamados_concluidos\` (
        \`chamado_id\` INT NOT NULL COMMENT 'sis_suporte.id do MK-Auth',
        \`em\` DATETIME NOT NULL,
        \`por\` VARCHAR(255) NOT NULL,
        PRIMARY KEY (\`chamado_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS `chamados_concluidos`");
  }
}
