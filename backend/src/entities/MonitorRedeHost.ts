import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from "typeorm";

/** Como o equipamento é testado. */
export type TipoSonda = "ping" | "tcp" | "http";

/**
 * Situação do equipamento no monitor de rede:
 * - desconhecido: ainda não foi testado
 * - ok: respondeu no último teste
 * - alerta: falhou, mas ainda não chegou ao limite de falhas seguidas
 * - caido: falhou `falhas_para_cair` vezes seguidas
 * - inalcancavel: falhou, mas o equipamento "pai" (por onde ele é alcançado)
 *   está caído, então não dá para saber se ele mesmo caiu
 * - pausado: monitoramento desligado
 */
export type SituacaoHost =
  | "desconhecido"
  | "ok"
  | "alerta"
  | "caido"
  | "inalcancavel"
  | "pausado";

// Equipamento (servidor, roteador, OLT, link...) testado de tempos em tempos
// pelo MonitorRedeService. As mudanças de situação ficam em MonitorRedeEvento.
@Entity("monitor_rede_hosts")
export class MonitorRedeHost {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: "varchar", length: 100 })
  nome!: string;

  // IP ou nome (ping/tcp) ou URL completa (http)
  @Column({ type: "varchar", length: 255 })
  endereco!: string;

  @Column({ type: "varchar", length: 10, default: "ping" })
  tipo!: TipoSonda;

  // Porta testada quando tipo = tcp
  @Column({ type: "int", nullable: true })
  porta!: number | null;

  // Segundos entre um teste e outro
  @Column({ type: "int", default: 30 })
  intervalo!: number;

  // Tempo máximo de resposta, em milissegundos
  @Column({ type: "int", default: 2000 })
  timeout_ms!: number;

  // Quantas falhas seguidas até considerar caído
  @Column({ type: "int", default: 2 })
  falhas_para_cair!: number;

  // Equipamento por onde este é alcançado (desenha a linha no mapa e evita
  // alarme falso: se o pai cai, o filho fica "inalcançável", não "caído")
  @Column({ type: "int", nullable: true })
  pai_id!: number | null;

  @Column({ type: "varchar", length: 60, nullable: true })
  grupo!: string | null;

  // Posição no mapa, em pixels
  @Column({ type: "int", default: 40 })
  pos_x!: number;

  @Column({ type: "int", default: 40 })
  pos_y!: number;

  @Column({ type: "boolean", default: true })
  ativo!: boolean;

  @Column({ type: "varchar", length: 20, default: "desconhecido" })
  situacao!: SituacaoHost;

  // Desde quando está na situação atual
  @Column({ type: "datetime", nullable: true })
  situacao_desde!: Date | null;

  @Column({ type: "int", nullable: true })
  latencia_ms!: number | null;

  @Column({ type: "int", default: 0 })
  falhas_seguidas!: number;

  @Column({ type: "varchar", length: 255, nullable: true })
  ultima_mensagem!: string | null;

  @Column({ type: "datetime", nullable: true })
  ultima_verificacao!: Date | null;

  // Gera aviso no WhatsApp quando cai (ver MonitorRedeConfig)
  @Column({ type: "boolean", default: true })
  avisar!: boolean;

  // Quando o aviso de queda saiu; limpo quando a volta é avisada. Fica no
  // banco para um restart do backend não reenviar.
  @Column({ type: "datetime", nullable: true })
  alerta_queda_em!: Date | null;

  // Último aviso de queda (intervalo mínimo entre avisos do mesmo equipamento)
  @Column({ type: "datetime", nullable: true })
  ultimo_alerta_em!: Date | null;

  @CreateDateColumn()
  created_at!: Date;

  @UpdateDateColumn()
  updated_at!: Date;
}
