import { MigrationInterface, QueryRunner } from "typeorm";

/** Partidas da tela /xadrez, para continuar de onde parou em qualquer computador. */
export class CreateXadrezPartidas1787000000000 implements MigrationInterface {
  name = "CreateXadrezPartidas1787000000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`xadrez_partidas\` (
        \`id\` INT NOT NULL AUTO_INCREMENT,
        \`modo\` VARCHAR(12) NOT NULL COMMENT 'computador, local ou online',
        \`chave\` VARCHAR(40) NULL COMMENT 'modo:usuario; uma partida salva por modo (NULL no online)',
        \`brancas_id\` INT NULL,
        \`brancas_login\` VARCHAR(255) NULL,
        \`pretas_id\` INT NULL,
        \`pretas_login\` VARCHAR(255) NULL,
        \`nivel\` TINYINT NOT NULL DEFAULT 2,
        \`lances\` TEXT NOT NULL COMMENT 'e2e4 e7e5 ... separados por espaco',
        \`versao\` INT NOT NULL DEFAULT 1,
        \`resultado\` VARCHAR(6) NULL COMMENT 'w, b ou empate',
        \`atualizada_em\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        UNIQUE INDEX \`uq_xadrez_chave\` (\`chave\`),
        INDEX \`idx_xadrez_brancas\` (\`brancas_id\`),
        INDEX \`idx_xadrez_pretas\` (\`pretas_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS `xadrez_partidas`");
  }
}
