import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Avisos mandados ao cliente pelo WhatsApp por causa de um chamado (ex.:
 * cancelamento pela empresa): o texto, para quem foi, quem mandou e a situação
 * da entrega, que a Meta informa pelo webhook. Fica guardado como prova.
 */
export class CreateChamadosAvisos1787900000000 implements MigrationInterface {
  name = "CreateChamadosAvisos1787900000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`chamados_avisos\` (
        \`id\` INT NOT NULL AUTO_INCREMENT,
        \`chamado_id\` INT NOT NULL COMMENT 'sis_suporte.id do MK-Auth',
        \`modelo\` VARCHAR(100) NOT NULL COMMENT 'nome do template na Meta',
        \`numero\` VARCHAR(20) NOT NULL,
        \`texto\` TEXT NOT NULL,
        \`mensagem_id\` VARCHAR(191) NULL COMMENT 'id da mensagem na Meta (wamid)',
        \`situacao\` VARCHAR(20) NOT NULL COMMENT 'enviando, enviado, entregue, lido ou falhou',
        \`situacao_em\` DATETIME NOT NULL,
        \`erro\` VARCHAR(500) NULL,
        \`em\` DATETIME NOT NULL,
        \`por\` VARCHAR(255) NOT NULL,
        PRIMARY KEY (\`id\`),
        KEY \`idx_chamados_avisos_chamado\` (\`chamado_id\`),
        KEY \`idx_chamados_avisos_mensagem\` (\`mensagem_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS `chamados_avisos`");
  }
}
