import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Classificação indicativa de cada canal da TV WIP, definida no painel e
 * enviada ao aplicativo junto com a grade.
 *
 * Tabela própria no banco do sistema (wip_diversos) em vez de coluna nova em
 * `wip_canais.tb_canais`: aquele banco é do sistema antigo em PHP. A ligação
 * é por `idcanal`, sem chave estrangeira, como nos pacotes.
 */
export class CreateTvWipCanalClassificacoes1786400000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`tv_wip_canal_classificacoes\` (
        \`idcanal\` INT NOT NULL,
        \`classificacao\` VARCHAR(2) NOT NULL,
        \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`idcanal\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS `tv_wip_canal_classificacoes`");
  }
}
