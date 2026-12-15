import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from "typeorm";

/**
 * Categorias da coleta mensal CODEF (Anatel).
 *
 * As sete primeiras são as colunas de despesa da planilha. As demais existem
 * para tirar do EBITDA o que não é despesa operacional: tributo entra em
 * "Carga Tributária", investimento (`capex`) vira depreciação e não passa pelo
 * resultado do mês, e juros (`financeiro`) ficam abaixo do EBITDA por
 * definição.
 */
export type CategoriaCodef =
  | "pessoal"
  | "link"
  | "manutencao"
  | "aluguel"
  | "energia"
  | "marketing"
  | "outras"
  | "tributo_das"
  | "tributo_outros"
  | "capex"
  | "financeiro"
  | "ignorar";

export const CATEGORIAS_CODEF: CategoriaCodef[] = [
  "pessoal",
  "link",
  "manutencao",
  "aluguel",
  "energia",
  "marketing",
  "outras",
  "tributo_das",
  "tributo_outros",
  "capex",
  "financeiro",
  "ignorar",
];

/**
 * Crédito de CBS/IBS que a despesa gera para a WIP (reforma tributária).
 *
 * Só vale a partir de 2027 e só se a WIP optar pelo Simples híbrido; e só gera
 * crédito quando o fornecedor destaca CBS/IBS na nota. Fornecedor do Simples
 * que não optar pelo híbrido passa um crédito bem menor (a CBS dentro do DAS).
 *
 * - `credito_cheio`: bens e serviços usados na atividade — postes, link,
 *   energia, equipamentos, veículos de trabalho, manutenção, software,
 *   serviços. Crédito integral e imediato.
 * - `credito_reduzido_aluguel`: aluguel de imóvel pago a empresa. A locação
 *   tem redução de 70% na alíquota, e o crédito acompanha.
 * - `credito_regime_especifico`: combustível (valor fixo por litro), seguro de
 *   veículo, plano de saúde de convenção coletiva e vale-alimentação. Dão
 *   crédito, mas calculado por regra própria e menor que o valor pago.
 * - `sem_credito`: folha, benefícios pessoais, taxas e impostos, doações,
 *   brindes, uso de sócios.
 */
export type CreditoIbsCbs =
  | "credito_cheio"
  | "credito_reduzido_aluguel"
  | "credito_regime_especifico"
  | "sem_credito";

export const CREDITOS_IBS_CBS: CreditoIbsCbs[] = [
  "credito_cheio",
  "credito_reduzido_aluguel",
  "credito_regime_especifico",
  "sem_credito",
];

/**
 * De-para entre o plano de contas do MKAuth (`sis_contaspagar.planodecontas`)
 * e as colunas do CODEF.
 *
 * Só guarda o que foi decidido na tela. O palpite inicial de cada plano vem da
 * tabela `PLANOS_PADRAO` do serviço; uma linha aqui sempre vence esse palpite.
 *
 * O plano de contas do MKAuth é texto livre — hoje são 152 valores distintos,
 * com maiúsculas, acentos quebrados e nomes de uso único ("COMPRA DE BONES 100
 * UNIDADES"). Por isso a chave é a string crua, normalizada só no caso e nos
 * espaços: qualquer tentativa de agrupar mais que isso juntaria coisas
 * diferentes.
 *
 * `historico_contem`, quando preenchido, restringe a regra aos lançamentos cujo
 * histórico contém aquele texto, e é avaliada antes das regras sem filtro.
 * Existe porque o plano de contas do MKAuth não é confiável: em agosto/2026 o
 * DAS de R$ 44.347 está lançado com `planodecontas = 'icms'`, e só o histórico
 * ("IMPOSTOS SIMPLES NACIONAL") diz o que ele é.
 *
 * A mesma linha guarda as duas decisões sobre o plano: a coluna do CODEF
 * (`categoria`) e o crédito de CBS/IBS (`credito_ibs_cbs`). Cada uma pode estar
 * nula — nula quer dizer "vale o palpite padrão" —, porque dá para decidir o
 * crédito de um plano sem mexer na coluna do CODEF, e vice-versa.
 */
@Entity("codef_plano_contas")
@Index("idx_codef_plano_contas_plano", ["plano_contas"])
export class CodefPlanoConta {
  @PrimaryGeneratedColumn()
  id!: number;

  /** Valor de `sis_contaspagar.planodecontas`, sem espaços nas pontas. */
  @Column({ type: "varchar", length: 255 })
  plano_contas!: string;

  /** Trecho do histórico que a regra exige; nulo = vale para todos. */
  @Column({ type: "varchar", length: 255, nullable: true })
  historico_contem!: string | null;

  /** Coluna do CODEF; nula = vale o palpite padrão. */
  @Column({ type: "varchar", length: 32, nullable: true })
  categoria!: CategoriaCodef | null;

  /** Crédito de CBS/IBS; nulo = vale o palpite padrão. */
  @Column({ type: "varchar", length: 32, nullable: true })
  credito_ibs_cbs!: CreditoIbsCbs | null;

  /** Quem classificou, para dar rastro a um número que vai para a Anatel. */
  @Column({ type: "varchar", length: 100, nullable: true })
  definido_por!: string | null;

  @CreateDateColumn({ type: "datetime" })
  created_at!: Date;

  @UpdateDateColumn({ type: "datetime" })
  updated_at!: Date;
}
