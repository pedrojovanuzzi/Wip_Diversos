import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Chamados marcados na fila como "precisa visualizar" (como marcar uma
 * mensagem como não lida). A marca sai quando alguém abre o chamado.
 */
export class CreateChamadosVisualizar1787800000000 implements MigrationInterface {
  name = "CreateChamadosVisualizar1787800000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`chamados_visualizar\` (
        \`chamado_id\` INT NOT NULL COMMENT 'sis_suporte.id do MK-Auth',
        \`em\` DATETIME NOT NULL,
        \`por\` VARCHAR(255) NOT NULL,
        PRIMARY KEY (\`chamado_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS `chamados_visualizar`");
  }
}
