import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Último técnico conhecido de cada chamado em aberto. É a comparação com o
 * MK-Auth que mostra quando o técnico foi trocado direto lá. A linha 0 marca
 * que os chamados já existentes foram anotados (sem avisar ninguém).
 */
export class CreateNotificacaoAppChamados1787600000000 implements MigrationInterface {
  name = "CreateNotificacaoAppChamados1787600000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`notificacao_app_chamados\` (
        \`chamado_id\` INT NOT NULL COMMENT 'sis_suporte.id do MK-Auth',
        \`tecnico_id\` INT NOT NULL COMMENT 'sis_func.id; 0 = sem técnico',
        PRIMARY KEY (\`chamado_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS `notificacao_app_chamados`");
  }
}
