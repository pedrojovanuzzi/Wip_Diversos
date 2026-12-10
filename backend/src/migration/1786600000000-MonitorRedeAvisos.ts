import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Aviso por WhatsApp do monitor de rede (template monitor_rede_alerta).
 * - monitor_rede_config: uma linha só (id = 1) com quem recebe e as regras
 *   contra falso positivo, editada na engrenagem da tela /monitor-rede.
 * - monitor_rede_hosts.avisar: se o equipamento gera aviso.
 * - alerta_queda_em: quando o aviso de queda saiu (limpa quando avisa a
 *   volta); fica no banco para um restart não reenviar.
 * - ultimo_alerta_em: último aviso de queda, para o intervalo entre avisos.
 */
export class MonitorRedeAvisos1786600000000 implements MigrationInterface {
  name = "MonitorRedeAvisos1786600000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`monitor_rede_config\` (
        \`id\` INT NOT NULL,
        \`whatsapp_ativo\` TINYINT NOT NULL DEFAULT 0,
        \`numeros\` VARCHAR(1000) NOT NULL DEFAULT '',
        \`espera_minutos\` INT NOT NULL DEFAULT 3,
        \`repetir_minutos\` INT NOT NULL DEFAULT 30,
        \`avisar_volta\` TINYINT NOT NULL DEFAULT 1,
        \`updated_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    const tabela = await queryRunner.getTable("monitor_rede_hosts");
    const tem = (c: string) => !!tabela?.findColumnByName(c);
    if (!tem("avisar")) {
      await queryRunner.query(
        "ALTER TABLE `monitor_rede_hosts` ADD COLUMN `avisar` TINYINT NOT NULL DEFAULT 1",
      );
    }
    if (!tem("alerta_queda_em")) {
      await queryRunner.query(
        "ALTER TABLE `monitor_rede_hosts` ADD COLUMN `alerta_queda_em` DATETIME NULL",
      );
    }
    if (!tem("ultimo_alerta_em")) {
      await queryRunner.query(
        "ALTER TABLE `monitor_rede_hosts` ADD COLUMN `ultimo_alerta_em` DATETIME NULL",
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE `monitor_rede_hosts` DROP COLUMN `ultimo_alerta_em`");
    await queryRunner.query("ALTER TABLE `monitor_rede_hosts` DROP COLUMN `alerta_queda_em`");
    await queryRunner.query("ALTER TABLE `monitor_rede_hosts` DROP COLUMN `avisar`");
    await queryRunner.query("DROP TABLE IF EXISTS `monitor_rede_config`");
  }
}
