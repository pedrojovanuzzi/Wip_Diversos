import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * App de notificação dos técnicos (Notificacao_app): logins do app, técnicos
 * do MK-Auth atrelados a cada login, aparelhos conectados e avisos enviados.
 */
export class CreateNotificacaoApp1787500000000 implements MigrationInterface {
  name = "CreateNotificacaoApp1787500000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`notificacao_app_logins\` (
        \`id\` INT NOT NULL AUTO_INCREMENT,
        \`login\` VARCHAR(50) NOT NULL,
        \`senha\` VARCHAR(100) NOT NULL COMMENT 'hash bcrypt',
        \`ativo\` TINYINT(1) NOT NULL DEFAULT 1,
        \`criado_em\` DATETIME NOT NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uq_notificacao_app_login\` (\`login\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`notificacao_app_tecnicos\` (
        \`login_id\` INT NOT NULL,
        \`tecnico_id\` INT NOT NULL COMMENT 'sis_func.id do MK-Auth',
        PRIMARY KEY (\`login_id\`, \`tecnico_id\`),
        KEY \`ix_notificacao_app_tecnico\` (\`tecnico_id\`),
        CONSTRAINT \`fk_notificacao_app_tecnicos\` FOREIGN KEY (\`login_id\`)
          REFERENCES \`notificacao_app_logins\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`notificacao_app_sessoes\` (
        \`id\` INT NOT NULL AUTO_INCREMENT,
        \`login_id\` INT NOT NULL,
        \`token_hash\` CHAR(64) NOT NULL COMMENT 'sha256 do token do aparelho',
        \`aparelho\` VARCHAR(100) NOT NULL,
        \`criado_em\` DATETIME NOT NULL,
        \`visto_em\` DATETIME NOT NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uq_notificacao_app_token\` (\`token_hash\`),
        CONSTRAINT \`fk_notificacao_app_sessoes\` FOREIGN KEY (\`login_id\`)
          REFERENCES \`notificacao_app_logins\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`notificacao_app_avisos\` (
        \`id\` INT NOT NULL AUTO_INCREMENT,
        \`login_id\` INT NOT NULL,
        \`chamado\` VARCHAR(50) NULL COMMENT 'número do chamado; vazio = aviso de teste',
        \`titulo\` VARCHAR(300) NOT NULL,
        \`texto\` TEXT NOT NULL,
        \`criado_em\` DATETIME NOT NULL,
        PRIMARY KEY (\`id\`),
        KEY \`ix_notificacao_app_avisos\` (\`login_id\`, \`id\`),
        CONSTRAINT \`fk_notificacao_app_avisos\` FOREIGN KEY (\`login_id\`)
          REFERENCES \`notificacao_app_logins\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS `notificacao_app_avisos`");
    await queryRunner.query("DROP TABLE IF EXISTS `notificacao_app_sessoes`");
    await queryRunner.query("DROP TABLE IF EXISTS `notificacao_app_tecnicos`");
    await queryRunner.query("DROP TABLE IF EXISTS `notificacao_app_logins`");
  }
}
