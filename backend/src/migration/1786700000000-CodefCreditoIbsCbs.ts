import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Crédito de CBS/IBS por plano de contas no CODEF.
 *
 * - `credito_ibs_cbs`: credito_cheio, credito_reduzido_aluguel,
 *   credito_regime_especifico ou sem_credito. Nulo = vale o palpite padrão.
 * - `categoria` passa a aceitar nulo: dá para gravar só o crédito de um plano
 *   sem fixar a coluna do CODEF, que continua vindo do palpite padrão.
 */
export class CodefCreditoIbsCbs1786700000000 implements MigrationInterface {
  name = "CodefCreditoIbsCbs1786700000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    const tabela = await queryRunner.getTable("codef_plano_contas");

    if (!tabela?.findColumnByName("credito_ibs_cbs")) {
      await queryRunner.query(
        "ALTER TABLE `codef_plano_contas` ADD COLUMN `credito_ibs_cbs` VARCHAR(32) NULL AFTER `categoria`",
      );
    }

    await queryRunner.query(
      "ALTER TABLE `codef_plano_contas` MODIFY `categoria` VARCHAR(32) NULL",
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Linha que só tinha o crédito perde o sentido sem a coluna.
    await queryRunner.query(
      "DELETE FROM `codef_plano_contas` WHERE `categoria` IS NULL",
    );
    await queryRunner.query(
      "ALTER TABLE `codef_plano_contas` MODIFY `categoria` VARCHAR(32) NOT NULL",
    );
    await queryRunner.query(
      "ALTER TABLE `codef_plano_contas` DROP COLUMN `credito_ibs_cbs`",
    );
  }
}
