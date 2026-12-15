import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from "typeorm";
import { CreditoIbsCbs } from "./CodefPlanoConta";

/**
 * Regime tributário do fornecedor, que decide quanto do crédito chega na WIP.
 *
 * - `regime_normal`: Lucro Presumido/Real; destaca CBS/IBS cheio na nota.
 * - `simples_hibrido`: do Simples, mas optou por recolher CBS/IBS por fora;
 *   passa crédito como o regime normal.
 * - `simples`: do Simples sem o híbrido; só passa a CBS que está dentro do
 *   DAS dele — crédito pequeno.
 * - `sem_nota`: pessoa física ou venda sem NF-e; não passa crédito nenhum.
 */
export type RegimeFornecedor =
  | "regime_normal"
  | "simples_hibrido"
  | "simples"
  | "sem_nota";

export const REGIMES_FORNECEDOR: RegimeFornecedor[] = [
  "regime_normal",
  "simples_hibrido",
  "simples",
  "sem_nota",
];

/**
 * Fornecedor da WIP, para o crédito de CBS/IBS do CODEF.
 *
 * O contas a pagar do MKAuth não tem cadastro de fornecedor confiável: o
 * nome aparece no histórico ou no plano de contas. Por isso o fornecedor é
 * reconhecido por texto — `contem` traz um ou mais trechos separados por
 * vírgula ("POSTO AREALVA, VACARIDE"), e o lançamento cujo plano ou histórico
 * contém qualquer um deles é desse fornecedor.
 *
 * O crédito do fornecedor vence o do plano de contas (é mais específico); só
 * a regra gravada com filtro de histórico vence o fornecedor. Crédito nulo
 * aqui ("depende do vendedor", "incerto") deixa valer o do plano.
 */
@Entity("codef_fornecedores")
export class CodefFornecedor {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: "varchar", length: 120 })
  nome!: string;

  /** Trechos do histórico/plano que identificam o fornecedor, por vírgula. */
  @Column({ type: "varchar", length: 255 })
  contem!: string;

  /** Crédito de CBS/IBS do que se compra dele; nulo = vale o do plano. */
  @Column({ type: "varchar", length: 32, nullable: true })
  credito_ibs_cbs!: CreditoIbsCbs | null;

  /** Regime do fornecedor; nulo = ainda não se sabe. */
  @Column({ type: "varchar", length: 32, nullable: true })
  regime!: RegimeFornecedor | null;

  /**
   * Se a compra também daria crédito de ICMS caso a WIP saia do Simples
   * (bem da rede em 1/48 por mês, telecom). Nulo = não avaliado.
   */
  @Column({ type: "boolean", nullable: true })
  credito_icms!: boolean | null;

  @Column({ type: "varchar", length: 500, nullable: true })
  observacao!: string | null;

  @Column({ type: "varchar", length: 100, nullable: true })
  definido_por!: string | null;

  @CreateDateColumn({ type: "datetime" })
  created_at!: Date;

  @UpdateDateColumn({ type: "datetime" })
  updated_at!: Date;
}
