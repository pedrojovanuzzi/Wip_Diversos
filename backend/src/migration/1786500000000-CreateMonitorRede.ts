import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Monitor de rede (tela /monitor-rede): equipamentos testados por ping, porta
 * TCP ou HTTP de tempos em tempos, e o histórico de quando cada um caiu ou
 * voltou. Quem testa é o MonitorRedeService, iniciado no server.ts.
 */
export class CreateMonitorRede1786500000000 implements MigrationInterface {
  name = "CreateMonitorRede1786500000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`monitor_rede_hosts\` (
        \`id\` INT NOT NULL AUTO_INCREMENT,
        \`nome\` VARCHAR(100) NOT NULL,
        \`endereco\` VARCHAR(255) NOT NULL,
        \`tipo\` VARCHAR(10) NOT NULL DEFAULT 'ping',
        \`porta\` INT NULL,
        \`intervalo\` INT NOT NULL DEFAULT 30,
        \`timeout_ms\` INT NOT NULL DEFAULT 2000,
        \`falhas_para_cair\` INT NOT NULL DEFAULT 2,
        \`pai_id\` INT NULL,
        \`grupo\` VARCHAR(60) NULL,
        \`pos_x\` INT NOT NULL DEFAULT 40,
        \`pos_y\` INT NOT NULL DEFAULT 40,
        \`ativo\` TINYINT NOT NULL DEFAULT 1,
        \`situacao\` VARCHAR(20) NOT NULL DEFAULT 'desconhecido',
        \`situacao_desde\` DATETIME NULL,
        \`latencia_ms\` INT NULL,
        \`falhas_seguidas\` INT NOT NULL DEFAULT 0,
        \`ultima_mensagem\` VARCHAR(255) NULL,
        \`ultima_verificacao\` DATETIME NULL,
        \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`monitor_rede_eventos\` (
        \`id\` INT NOT NULL AUTO_INCREMENT,
        \`host_id\` INT NOT NULL,
        \`de\` VARCHAR(20) NOT NULL,
        \`para\` VARCHAR(20) NOT NULL,
        \`latencia_ms\` INT NULL,
        \`mensagem\` VARCHAR(255) NULL,
        \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        INDEX \`IDX_monitor_rede_eventos_host\` (\`host_id\`, \`id\`),
        INDEX \`IDX_monitor_rede_eventos_data\` (\`created_at\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS `monitor_rede_eventos`");
    await queryRunner.query("DROP TABLE IF EXISTS `monitor_rede_hosts`");
  }
}
