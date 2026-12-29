import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Mais de um técnico no mesmo chamado. O MK-Auth só guarda um (o principal,
 * em sis_suporte.tecnico); os outros ficam em `chamados_tecnicos`.
 *
 * `notificacao_app_chamados` passa a guardar todos os técnicos já avisados de
 * cada chamado, uma linha para cada, em vez de só um.
 */
export class CreateChamadosTecnicos1787700000000 implements MigrationInterface {
  name = "CreateChamadosTecnicos1787700000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`chamados_tecnicos\` (
        \`chamado_id\` INT NOT NULL COMMENT 'sis_suporte.id do MK-Auth',
        \`tecnico_id\` INT NOT NULL COMMENT 'sis_func.id, além do principal',
        PRIMARY KEY (\`chamado_id\`, \`tecnico_id\`),
        KEY \`idx_chamados_tecnicos_tecnico\` (\`tecnico_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await queryRunner.query(
      "ALTER TABLE `notificacao_app_chamados` DROP PRIMARY KEY, ADD PRIMARY KEY (`chamado_id`, `tecnico_id`)",
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // A chave antiga só aceita um técnico por chamado.
    await queryRunner.query(`
      DELETE a FROM \`notificacao_app_chamados\` a
        JOIN \`notificacao_app_chamados\` b
          ON b.chamado_id = a.chamado_id AND b.tecnico_id < a.tecnico_id
    `);
    await queryRunner.query(
      "ALTER TABLE `notificacao_app_chamados` DROP PRIMARY KEY, ADD PRIMARY KEY (`chamado_id`)",
    );
    await queryRunner.query("DROP TABLE IF EXISTS `chamados_tecnicos`");
  }
}
