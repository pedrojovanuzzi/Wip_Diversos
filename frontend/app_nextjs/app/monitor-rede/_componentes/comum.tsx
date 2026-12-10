import { formatDistanceToNowStrict } from "date-fns";
import { ptBR } from "date-fns/locale";

export type TipoSonda = "ping" | "tcp" | "http";

export type Situacao = "desconhecido" | "ok" | "alerta" | "caido" | "inalcancavel" | "pausado";

export type Ponto = { t: number; ms: number | null };

export type Host = {
  id: number;
  nome: string;
  endereco: string;
  tipo: TipoSonda;
  porta: number | null;
  intervalo: number;
  timeout_ms: number;
  falhas_para_cair: number;
  pai_id: number | null;
  grupo: string | null;
  pos_x: number;
  pos_y: number;
  ativo: boolean;
  situacao: Situacao;
  situacao_desde: string | null;
  latencia_ms: number | null;
  falhas_seguidas: number;
  ultima_mensagem: string | null;
  ultima_verificacao: string | null;
  avisar: boolean;
  alerta_queda_em: string | null;
  ultimo_alerta_em: string | null;
  disponibilidade_24h?: number | null;
  historico?: Ponto[];
};

export type Evento = {
  id: number;
  host_id: number;
  de: Situacao;
  para: Situacao;
  latencia_ms: number | null;
  mensagem: string | null;
  created_at: string;
};

/** Ordem de gravidade: o mais grave primeiro na lista. */
export const ORDEM: Situacao[] = ["caido", "inalcancavel", "alerta", "desconhecido", "ok", "pausado"];

/**
 * Cores de cada situação.
 * - `no`: o quadrado do mapa (fundo forte, letra branca, igual nos dois temas;
 *   o amarelo usa `cor-fixa` para o plugin do tema não clarear a letra)
 * - `selo`: selo claro da lista (o plugin escurece no tema escuro)
 * - `ponto`: bolinha
 * - `linha`: classe `stroke-*` da ligação no mapa
 */
export const SITUACOES: Record<
  Situacao,
  { rotulo: string; no: string; selo: string; ponto: string; linha: string }
> = {
  ok: {
    rotulo: "No ar",
    no: "bg-emerald-600 text-white border-emerald-700",
    selo: "bg-emerald-100 text-emerald-800 ring-emerald-200",
    ponto: "bg-emerald-500",
    linha: "stroke-emerald-500",
  },
  alerta: {
    rotulo: "Falhando",
    no: "cor-fixa bg-amber-400 text-amber-950 border-amber-500",
    selo: "bg-amber-100 text-amber-800 ring-amber-200",
    ponto: "bg-amber-400",
    linha: "stroke-amber-400",
  },
  caido: {
    rotulo: "Caído",
    no: "bg-rose-600 text-white border-rose-700 shadow-lg shadow-rose-500/40",
    selo: "bg-rose-100 text-rose-800 ring-rose-200",
    ponto: "bg-rose-600",
    linha: "stroke-rose-500",
  },
  inalcancavel: {
    rotulo: "Inalcançável",
    no: "bg-violet-600 text-white border-violet-700",
    selo: "bg-violet-100 text-violet-800 ring-violet-200",
    ponto: "bg-violet-500",
    linha: "stroke-violet-400",
  },
  desconhecido: {
    rotulo: "Aguardando",
    no: "bg-slate-500 text-white border-slate-600",
    selo: "bg-slate-100 text-slate-700 ring-slate-200",
    ponto: "bg-slate-400",
    linha: "stroke-slate-400",
  },
  pausado: {
    rotulo: "Pausado",
    no: "bg-slate-400 text-white border-slate-500 opacity-70",
    selo: "bg-slate-100 text-slate-500 ring-slate-200",
    ponto: "bg-slate-300",
    linha: "stroke-slate-300",
  },
};

export function descreverAlvo(h: Pick<Host, "tipo" | "endereco" | "porta">): string {
  if (h.tipo === "tcp") return `${h.endereco}:${h.porta ?? ""}`;
  return h.endereco;
}

export function desde(data: string | null): string {
  if (!data) return "—";
  try {
    return formatDistanceToNowStrict(new Date(data), { locale: ptBR, addSuffix: true });
  } catch {
    return "—";
  }
}

export function SeloSituacao({ situacao }: { situacao: Situacao }) {
  const s = SITUACOES[situacao] ?? SITUACOES.desconhecido;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${s.selo}`}
    >
      <span className={`size-1.5 rounded-full ${s.ponto}`} />
      {s.rotulo}
    </span>
  );
}

/** Gráfico pequeno das últimas latências; ponto vermelho onde não respondeu. */
export function Grafico({
  pontos,
  largura = 120,
  altura = 28,
}: {
  pontos: Ponto[];
  largura?: number;
  altura?: number;
}) {
  if (!pontos.length) {
    return <span className="text-xs text-slate-400">sem dados</span>;
  }
  const valores = pontos.map((p) => p.ms).filter((v): v is number => v !== null);
  const max = Math.max(5, ...valores);
  const passo = pontos.length > 1 ? largura / (pontos.length - 1) : 0;
  const y = (ms: number) => altura - 2 - (ms / max) * (altura - 4);

  const trechos: string[] = [];
  let atual: string[] = [];
  pontos.forEach((p, i) => {
    if (p.ms === null) {
      if (atual.length) trechos.push(atual.join(" "));
      atual = [];
    } else {
      atual.push(`${(i * passo).toFixed(1)},${y(p.ms).toFixed(1)}`);
    }
  });
  if (atual.length) trechos.push(atual.join(" "));

  return (
    <svg width={largura} height={altura} className="overflow-visible" aria-hidden>
      {trechos.map((t, i) => (
        <polyline key={i} points={t} fill="none" strokeWidth={1.5} className="stroke-sky-500" />
      ))}
      {pontos.map((p, i) =>
        p.ms === null ? (
          <circle key={i} cx={i * passo} cy={altura - 3} r={2} className="fill-rose-500" />
        ) : null,
      )}
    </svg>
  );
}
