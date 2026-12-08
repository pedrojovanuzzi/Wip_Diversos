import { Entity, PrimaryColumn, Column, UpdateDateColumn } from "typeorm";

/**
 * Classificação indicativa de um canal da TV WIP (ClassInd: L, 10, 12, 14, 16,
 * 18). O aplicativo mostra o selo e o controle dos pais bloqueia por ela —
 * exigência da loja da Samsung (Lei 15.211/2025, o ECA Digital).
 *
 * Fica no banco do sistema, e não como coluna de `tb_canais`, para não mexer
 * no esquema do sistema antigo em PHP. `idcanal` aponta para tb_canais (outro
 * banco), sem chave estrangeira, igual aos pacotes. Canal sem linha aqui é
 * "não classificado".
 */
@Entity("tv_wip_canal_classificacoes")
export class TvWipCanalClassificacao {
  @PrimaryColumn({ type: "int" })
  idcanal!: number;

  @Column({ type: "varchar", length: 2 })
  classificacao!: string;

  @UpdateDateColumn({ type: "datetime" })
  updated_at!: Date;
}
