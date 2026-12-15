import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Fornecedores do CODEF: crédito de CBS/IBS, regime (Simples ou não) e
 * crédito de ICMS, reconhecidos pelo texto do histórico/plano de contas.
 *
 * Já sai preenchida com a análise fornecedor por fornecedor feita para o
 * Simples híbrido (dez/2026). Os trechos de `contem` são palpite do nome como
 * ele costuma ser escrito no histórico; confira na tela se cada fornecedor
 * pegou os lançamentos certos.
 */
const FORNECEDORES: [
  nome: string,
  contem: string,
  credito: string | null,
  regime: string | null,
  icms: 0 | 1 | null,
  observacao: string,
][] = [
  ["MPT Cable (fibra óptica)", "MPT CABLE, MPTCABLE", "credito_cheio", null, 1,
    "Fora do Simples também dá crédito de ICMS como bem da rede (1/48 por mês). O melhor crédito que a WIP tem."],
  ["Mercado Livre (equipamentos)", "MERCADO LIVRE", null, null, null,
    "Depende de cada vendedor: só gera crédito com NF-e de empresa destacando CBS/IBS. Vendedor do Simples passa crédito pequeno; pessoa física sem nota, nada. Prefira vendedor com CNPJ que emite NF-e e guarde o XML."],
  ["Alemão Material de Construção", "ALEMAO", "credito_cheio", null, 0,
    "Tubos, fios, ferramentas. Se a loja for do Simples, o crédito é pequeno. Ferramenta não dá crédito de ICMS."],
  ["Denilson Casa de Campo", "DENILSON", "credito_cheio", null, 0,
    "Ferramentas e materiais. Mesma situação da Alemão."],
  ["Nortel Telecom (telefonia)", "NORTEL", "credito_cheio", null, 1,
    "Fora do Simples provavelmente também dá crédito de ICMS, porque a WIP também presta serviço de telecom."],
  ["NIC.br (IPs e PTT)", "NIC.BR, NIC BR", null, null, null,
    "Incerto: associação sem fins lucrativos, ainda não se sabe se vai destacar CBS/IBS. Conferir a primeira fatura de 2027."],
  ["Watch TV (conteúdo de TV)", "WATCH", "credito_cheio", null, null,
    "Insumo direto do SVA."],
  ["Solintel (assessoria regulatória)", "SOLINTEL", "credito_cheio", null, null,
    "No PIS/Cofins do Lucro Real seria discutível; com CBS não há essa dúvida."],
  ["UOL (e-mail)", "UOL", "credito_cheio", null, null, ""],
  ["Consult Center (SPC/Serasa)", "CONSULT CENTER", "credito_cheio", null, null, ""],
  ["Facilita Móvel (SMS)", "FACILITA", "credito_cheio", null, null, ""],
  ["PayGo Pagamentos", "PAYGO, PAY GO", "credito_regime_especifico", null, null,
    "Parece taxa de maquininha/recebimento. Serviço financeiro: crédito só sobre o tributo que o fornecedor pagou. Confirmar o que é."],
  ["Preventiva Bauru (exames obrigatórios)", "PREVENTIVA", "credito_regime_especifico", null, null,
    "Exigência legal da atividade, não benefício. Serviço de saúde tem alíquota reduzida, então o crédito é menor."],
  ["Fiat Milazzo (manutenção de veículos)", "MILAZZO", "credito_cheio", null, 0,
    "Só veículos de trabalho. Peças e oficina não dão crédito de ICMS."],
  ["Posto Arealva (combustível)", "POSTO AREALVA", "credito_regime_especifico", null, 0,
    "Veículos de trabalho. Crédito é valor fixo por litro (cobrança única). Sem crédito de ICMS."],
  ["Posto Vacaride (combustível)", "VACARIDE", "credito_regime_especifico", null, 0,
    "Veículos de trabalho. Crédito é valor fixo por litro (cobrança única). Sem crédito de ICMS."],
  ["Padaria Dona Catarina (café da manhã)", "CATARINA", "credito_cheio", "simples", 0,
    "Alimentação no local durante o expediente mantém o crédito. Deve ser do Simples: crédito pequeno."],
  ["Estado de São Paulo (impostos)", "ESTADO DE SAO PAULO, SEFAZ", "sem_credito", null, 0,
    "Imposto e taxa não são compra de bem ou serviço."],
];

export class CreateCodefFornecedores1786800000000 implements MigrationInterface {
  name = "CreateCodefFornecedores1786800000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`codef_fornecedores\` (
        \`id\` INT NOT NULL AUTO_INCREMENT,
        \`nome\` VARCHAR(120) NOT NULL,
        \`contem\` VARCHAR(255) NOT NULL,
        \`credito_ibs_cbs\` VARCHAR(32) NULL,
        \`regime\` VARCHAR(32) NULL,
        \`credito_icms\` TINYINT NULL,
        \`observacao\` VARCHAR(500) NULL,
        \`definido_por\` VARCHAR(100) NULL,
        \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    const [{ total }] = await queryRunner.query(
      "SELECT COUNT(*) AS total FROM `codef_fornecedores`",
    );
    if (Number(total) > 0) return;

    for (const [nome, contem, credito, regime, icms, observacao] of FORNECEDORES)
      await queryRunner.query(
        "INSERT INTO `codef_fornecedores` (`nome`, `contem`, `credito_ibs_cbs`, `regime`, `credito_icms`, `observacao`, `definido_por`) VALUES (?, ?, ?, ?, ?, ?, 'migração')",
        [nome, contem, credito, regime, icms, observacao || null],
      );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS `codef_fornecedores`");
  }
}
