import { Entity, PrimaryGeneratedColumn, Column } from "typeorm";

export type ModoXadrez = "computador" | "local" | "online";
export type CorXadrez = "w" | "b";

@Entity("xadrez_partidas")
export class XadrezPartida {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: "varchar", length: 12 })
  modo!: ModoXadrez;

  // "modo:usuario": garante uma só partida salva por modo. NULL no online.
  @Column({ type: "varchar", length: 40, nullable: true, unique: true })
  chave!: string | null;

  // Lugar vazio: o computador, ou o adversário que ainda não entrou (online)
  @Column({ type: "int", nullable: true })
  brancas_id!: number | null;

  @Column({ type: "varchar", length: 255, nullable: true })
  brancas_login!: string | null;

  @Column({ type: "int", nullable: true })
  pretas_id!: number | null;

  @Column({ type: "varchar", length: 255, nullable: true })
  pretas_login!: string | null;

  @Column({ type: "tinyint", default: 2 })
  nivel!: number;

  // Lances em ordem, "e2e4 e7e5 e7e8q"; a posição sai de refazer todos
  @Column({ type: "text" })
  lances!: string;

  // Sobe a cada mudança: as telas abertas comparam para saber se há novidade
  @Column({ type: "int", default: 1 })
  versao!: number;

  // Quem venceu ("w"/"b") ou "empate"; NULL = em andamento
  @Column({ type: "varchar", length: 6, nullable: true })
  resultado!: CorXadrez | "empate" | null;

  @Column({ type: "datetime", precision: 3, default: () => "CURRENT_TIMESTAMP(3)" })
  atualizada_em!: Date;
}
