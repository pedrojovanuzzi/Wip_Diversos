import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Tabuleiro único da tela /xadrez, compartilhado por todos (uma linha, id = 1).
 * Substitui a xadrez_partidas, que fica no banco sem uso.
 */
export class CreateXadrez1787100000000 implements MigrationInterface {
  name = "CreateXadrez1787100000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`xadrez\` (
        \`id\` INT NOT NULL,
        \`modo\` VARCHAR(12) NOT NULL DEFAULT 'humano' COMMENT 'humano (2 jogadores) ou computador',
        \`cor\` CHAR(1) NOT NULL DEFAULT 'w' COMMENT 'lado das pessoas no modo computador',
        \`nivel\` TINYINT NOT NULL DEFAULT 2,
        \`lances\` TEXT NOT NULL COMMENT 'e2e4 e7e5 ... separados por espaco',
        \`versao\` INT NOT NULL DEFAULT 1,
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await queryRunner.query("INSERT IGNORE INTO `xadrez` (`id`, `lances`) VALUES (1, '')");
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS `xadrez`");
  }
}
