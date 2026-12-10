import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  Index,
  CreateDateColumn,
} from "typeorm";

// Mudança de situação de um equipamento do monitor de rede (caiu, voltou,
// ficou inalcançável, foi pausado). Só grava quando a situação muda, então a
// tabela cresce pouco; o serviço apaga o que passa de 90 dias.
@Entity("monitor_rede_eventos")
@Index("IDX_monitor_rede_eventos_host", ["host_id", "id"])
export class MonitorRedeEvento {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: "int" })
  host_id!: number;

  // Situação anterior e nova (ver SituacaoHost)
  @Column({ type: "varchar", length: 20 })
  de!: string;

  @Column({ type: "varchar", length: 20 })
  para!: string;

  @Column({ type: "int", nullable: true })
  latencia_ms!: number | null;

  @Column({ type: "varchar", length: 255, nullable: true })
  mensagem!: string | null;

  @Index("IDX_monitor_rede_eventos_data")
  @CreateDateColumn()
  created_at!: Date;
}
