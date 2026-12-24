import { Entity, PrimaryColumn, Column } from "typeorm";

// O tabuleiro da tela /xadrez, um só para todos (id = 1).
@Entity("xadrez")
export class Xadrez {
  @PrimaryColumn({ type: "int" })
  id!: number;

  @Column({ type: "varchar", length: 12 })
  modo!: "humano" | "computador";

  // Lado das pessoas no modo computador
  @Column({ type: "char", length: 1 })
  cor!: "w" | "b";

  @Column({ type: "tinyint" })
  nivel!: number;

  // Lances em ordem, "e2e4 e7e5 e7e8q"; a posição sai de refazer todos
  @Column({ type: "text" })
  lances!: string;

  // Sobe a cada mudança: as telas abertas comparam para saber se há novidade
  @Column({ type: "int" })
  versao!: number;
}
