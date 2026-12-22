import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Uma linha por consulta de CPF feita no Consult Center (cada uma é cobrada),
 * com data e hora, para contar quantas houve no mês/ano. Não guarda o CPF:
 * a solicitação de origem fica em `solicitacao_id`.
 */
export class CreateConsultasCpf1786900000000 implements MigrationInterface {
  name = "CreateConsultasCpf1786900000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`consultas_cpf\` (
        \`id\` INT NOT NULL AUTO_INCREMENT,
        \`consultado_em\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`origem\` VARCHAR(10) NOT NULL COMMENT 'bot (WhatsApp) ou web (link do site)',
        \`manual\` TINYINT NOT NULL DEFAULT 0,
        \`sucesso\` TINYINT NOT NULL DEFAULT 1,
        \`solicitacao_id\` INT NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`idx_consultas_cpf_consultado_em\` (\`consultado_em\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS `consultas_cpf`");
  }
}
