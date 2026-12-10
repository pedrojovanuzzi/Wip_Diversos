import { Entity, PrimaryColumn, Column, UpdateDateColumn } from "typeorm";

// Configuração dos avisos do monitor de rede por WhatsApp. Uma linha só
// (id = 1), editada na engrenagem da tela /monitor-rede (nível 5).
@Entity("monitor_rede_config")
export class MonitorRedeConfig {
  @PrimaryColumn({ type: "int" })
  id!: number;

  @Column({ type: "boolean", default: false })
  whatsapp_ativo!: boolean;

  // Números que recebem, só dígitos com DDI, separados por vírgula
  @Column({ type: "varchar", length: 1000, default: "" })
  numeros!: string;

  // Minutos seguidos caído antes de avisar (e no ar antes de avisar a volta)
  @Column({ type: "int", default: 3 })
  espera_minutos!: number;

  // Minutos até o mesmo equipamento poder gerar outro aviso de queda
  @Column({ type: "int", default: 30 })
  repetir_minutos!: number;

  @Column({ type: "boolean", default: true })
  avisar_volta!: boolean;

  @UpdateDateColumn()
  updated_at!: Date;
}
