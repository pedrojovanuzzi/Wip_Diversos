"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FiClock,
  FiEdit2,
  FiGitBranch,
  FiLink,
  FiMaximize,
  FiMinus,
  FiPause,
  FiPlay,
  FiPlus,
  FiRefreshCw,
  FiScissors,
  FiX,
} from "react-icons/fi";
import { SITUACOES, descreverAlvo, type Host } from "./comum";

export const LARGURA_NO = 160;
export const ALTURA_NO = 58;
const GRADE = 10;
const ZOOM_MIN = 0.3;
const ZOOM_MAX = 1.6;
const CHAVE_ZOOM = "monitor-rede:zoom";

type Ponto = { x: number; y: number };

type Gesto =
  | { tipo: "mover"; id: number; inicio: Ponto; origem: Ponto; moveu: boolean }
  | { tipo: "ligar"; id: number }
  | { tipo: "rolar"; inicio: Ponto; scroll: Ponto };

type Menu = { host: Host; x: number; y: number };

/** Todos que dependem (direta ou indiretamente) de `id`: não podem virar pai dele. */
function descendentes(hosts: Host[], id: number) {
  const filhos = new Map<number, number[]>();
  hosts.forEach((h) => {
    if (h.pai_id) filhos.set(h.pai_id, [...(filhos.get(h.pai_id) ?? []), h.id]);
  });
  const achados = new Set<number>();
  const pilha = [id];
  while (pilha.length) {
    for (const f of filhos.get(pilha.pop()!) ?? []) {
      if (!achados.has(f)) {
        achados.add(f);
        pilha.push(f);
      }
    }
  }
  return achados;
}

/**
 * Organiza em árvore de cima para baixo: os sem pai na primeira linha (por grupo
 * e nome) e cada filho embaixo de quem ele depende. Devolve só a nova posição.
 */
export function organizarEmArvore(hosts: Host[]): Record<number, Ponto> {
  const ids = new Set(hosts.map((h) => h.id));
  const ordenar = (a: Host, b: Host) =>
    (a.grupo ?? "").localeCompare(b.grupo ?? "", "pt-BR") || a.nome.localeCompare(b.nome, "pt-BR");
  const filhos = new Map<number, Host[]>();
  const raizes: Host[] = [];
  hosts.forEach((h) => {
    if (h.pai_id && ids.has(h.pai_id)) filhos.set(h.pai_id, [...(filhos.get(h.pai_id) ?? []), h]);
    else raizes.push(h);
  });

  const PASSO_X = LARGURA_NO + 30;
  const PASSO_Y = ALTURA_NO + 60;
  const pos: Record<number, Ponto> = {};
  let coluna = 0;
  const colocar = (h: Host, nivel: number): number => {
    const lista = (filhos.get(h.id) ?? []).sort(ordenar);
    let x: number;
    if (!lista.length) {
      x = coluna++ * PASSO_X;
    } else {
      const xs = lista.map((f) => colocar(f, nivel + 1));
      x = Math.round((xs[0] + xs[xs.length - 1]) / 2 / GRADE) * GRADE;
    }
    pos[h.id] = { x: 40 + x, y: 40 + nivel * PASSO_Y };
    return x;
  };
  raizes.sort(ordenar).forEach((r) => colocar(r, 0));
  return pos;
}

/**
 * Mapa dos equipamentos: cada um é um quadrado com a cor da situação, e a linha
 * liga o equipamento ao "pai" (por onde ele é alcançado).
 *
 * Quem pode editar: arrasta o quadrado para mover; arrasta a bolinha da direita
 * até outro equipamento para ligar (o solto vira o pai); clica na linha para
 * desligar; duplo clique no vazio adiciona ali; botão direito abre o menu.
 * Todos: rodinha com Ctrl dá zoom, arrastar o fundo rola o mapa.
 */
export function Mapa({
  hosts,
  visiveis,
  podeEditar,
  testando,
  aoClicar,
  aoMover,
  aoLigar,
  aoTestar,
  aoEditar,
  aoPausar,
  aoNovo,
  aoOrganizar,
}: {
  hosts: Host[];
  visiveis: Set<number>;
  podeEditar: boolean;
  testando: number | null;
  aoClicar: (host: Host) => void;
  aoMover: (id: number, x: number, y: number) => void;
  aoLigar: (filhoId: number, paiId: number | null) => void;
  aoTestar: (host: Host) => void;
  aoEditar: (host: Host) => void;
  aoPausar: (host: Host) => void;
  aoNovo: (pos: { pos_x: number; pos_y: number }, pai?: Host) => void;
  aoOrganizar: () => void;
}) {
  const [posLocal, setPosLocal] = useState<Record<number, Ponto>>({});
  const [zoom, setZoom] = useState(1);
  const [ligando, setLigando] = useState<{ id: number; ponta: Ponto; alvo: number | null } | null>(
    null,
  );
  const [linhaSel, setLinhaSel] = useState<number | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [rolando, setRolando] = useState(false);
  const gesto = useRef<Gesto | null>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const conteudo = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const pos = useCallback((h: Host) => posLocal[h.id] ?? { x: h.pos_x, y: h.pos_y }, [posLocal]);
  const porId = useMemo(() => new Map(hosts.map((h) => [h.id, h])), [hosts]);
  const filtrando = visiveis.size < hosts.length;

  const largura = Math.max(1200, ...hosts.map((h) => pos(h).x + LARGURA_NO + 200));
  const altura = Math.max(600, ...hosts.map((h) => pos(h).y + ALTURA_NO + 200));

  // Quem não pode receber a ligação (o próprio e quem já depende dele).
  const proibidos = useMemo(() => {
    if (!ligando) return new Set<number>();
    const s = descendentes(hosts, ligando.id);
    s.add(ligando.id);
    return s;
  }, [ligando?.id, hosts]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const z = Number(localStorage.getItem(CHAVE_ZOOM));
    if (z >= ZOOM_MIN && z <= ZOOM_MAX) setZoom(z);
  }, []);

  /** Troca o zoom mantendo parado o ponto que está sob `foco` (coordenada da tela). */
  const aplicarZoom = useCallback((novo: number, foco?: Ponto) => {
    const el = caixa.current;
    const atual = zoomRef.current;
    const z = Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, novo)) * 100) / 100;
    if (!el || z === atual) return;
    const r = el.getBoundingClientRect();
    const fx = foco ? foco.x - r.left : el.clientWidth / 2;
    const fy = foco ? foco.y - r.top : el.clientHeight / 2;
    const mx = (el.scrollLeft + fx) / atual;
    const my = (el.scrollTop + fy) / atual;
    setZoom(z);
    localStorage.setItem(CHAVE_ZOOM, String(z));
    requestAnimationFrame(() => {
      el.scrollLeft = mx * z - fx;
      el.scrollTop = my * z - fy;
    });
  }, []);

  // Ctrl + rodinha = zoom (precisa de listener não passivo para segurar o zoom da página).
  useEffect(() => {
    const el = caixa.current;
    if (!el) return;
    const roda = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      aplicarZoom(zoomRef.current * (e.deltaY < 0 ? 1.1 : 1 / 1.1), { x: e.clientX, y: e.clientY });
    };
    el.addEventListener("wheel", roda, { passive: false });
    return () => el.removeEventListener("wheel", roda);
  }, [aplicarZoom]);

  // Esc cancela o que estiver aberto; fechar o menu ao clicar fora.
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      gesto.current = null;
      setLigando(null);
      setLinhaSel(null);
      setMenu(null);
    };
    const fora = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest?.("[data-menu-mapa]")) setMenu(null);
    };
    window.addEventListener("keydown", tecla);
    // Captura: o clique num quadrado para a propagação, mas o menu tem que fechar igual.
    window.addEventListener("pointerdown", fora, true);
    return () => {
      window.removeEventListener("keydown", tecla);
      window.removeEventListener("pointerdown", fora, true);
    };
  }, []);

  /** Coordenada da tela -> coordenada do mapa (sem zoom). */
  const noMapa = (cx: number, cy: number): Ponto => {
    const r = conteudo.current!.getBoundingClientRect();
    return { x: (cx - r.left) / zoomRef.current, y: (cy - r.top) / zoomRef.current };
  };

  const ajustar = () => {
    const el = caixa.current;
    const lista = hosts.filter((h) => visiveis.has(h.id));
    if (!el || !lista.length) return;
    const minX = Math.min(...lista.map((h) => pos(h).x));
    const minY = Math.min(...lista.map((h) => pos(h).y));
    const maxX = Math.max(...lista.map((h) => pos(h).x + LARGURA_NO));
    const maxY = Math.max(...lista.map((h) => pos(h).y + ALTURA_NO));
    // Encaixar nunca amplia além de 100%: com poucos equipamentos ficaria gigante.
    const z = Math.min(
      1,
      Math.max(
        ZOOM_MIN,
        Math.min(el.clientWidth / (maxX - minX + 80), el.clientHeight / (maxY - minY + 80)),
      ),
    );
    const zz = Math.round(z * 100) / 100;
    setZoom(zz);
    localStorage.setItem(CHAVE_ZOOM, String(zz));
    requestAnimationFrame(() => {
      el.scrollLeft = (minX - 40) * zz;
      el.scrollTop = (minY - 40) * zz;
    });
  };

  // ---- quadrado: mover / clicar ----
  const iniciarNo = (e: React.PointerEvent, h: Host) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setLinhaSel(null);
    gesto.current = {
      tipo: "mover",
      id: h.id,
      inicio: { x: e.clientX, y: e.clientY },
      origem: pos(h),
      moveu: false,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  // ---- bolinha: ligar a um pai ----
  const iniciarLigacao = (e: React.PointerEvent, h: Host) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setLinhaSel(null);
    gesto.current = { tipo: "ligar", id: h.id };
    setLigando({ id: h.id, ponta: noMapa(e.clientX, e.clientY), alvo: null });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  // ---- fundo: rolar arrastando ----
  const iniciarFundo = (e: React.PointerEvent) => {
    if (e.button !== 0 || !caixa.current) return;
    setLinhaSel(null);
    gesto.current = {
      tipo: "rolar",
      inicio: { x: e.clientX, y: e.clientY },
      scroll: { x: caixa.current.scrollLeft, y: caixa.current.scrollTop },
    };
    setRolando(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const mover = (e: React.PointerEvent) => {
    const g = gesto.current;
    if (!g) return;
    if (g.tipo === "rolar") {
      caixa.current!.scrollLeft = g.scroll.x - (e.clientX - g.inicio.x);
      caixa.current!.scrollTop = g.scroll.y - (e.clientY - g.inicio.y);
      return;
    }
    if (g.tipo === "ligar") {
      const sob = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>("[data-host]");
      const alvo = sob ? Number(sob.dataset.host) : null;
      setLigando({ id: g.id, ponta: noMapa(e.clientX, e.clientY), alvo });
      return;
    }
    if (!podeEditar) return;
    const dx = (e.clientX - g.inicio.x) / zoomRef.current;
    const dy = (e.clientY - g.inicio.y) / zoomRef.current;
    if (!g.moveu && Math.abs(dx) + Math.abs(dy) < 4) return;
    g.moveu = true;
    const x = Math.max(0, Math.round((g.origem.x + dx) / GRADE) * GRADE);
    const y = Math.max(0, Math.round((g.origem.y + dy) / GRADE) * GRADE);
    setPosLocal((atual) => ({ ...atual, [g.id]: { x, y } }));
  };

  const soltar = () => {
    const g = gesto.current;
    gesto.current = null;
    setRolando(false);
    if (!g) return;
    if (g.tipo === "ligar") {
      const alvo = ligando?.alvo ?? null;
      setLigando(null);
      if (alvo !== null && !proibidos.has(alvo) && porId.get(g.id)?.pai_id !== alvo) {
        aoLigar(g.id, alvo);
      }
      return;
    }
    if (g.tipo !== "mover") return;
    const h = porId.get(g.id);
    if (!g.moveu) {
      if (h) aoClicar(h);
      return;
    }
    const p = posLocal[g.id];
    if (p) aoMover(g.id, p.x, p.y);
    setPosLocal((atual) => {
      const { [g.id]: _, ...resto } = atual;
      return resto;
    });
  };

  const cancelar = () => {
    gesto.current = null;
    setLigando(null);
    setRolando(false);
  };

  const duploCliqueFundo = (e: React.MouseEvent) => {
    if (!podeEditar || (e.target as HTMLElement).closest("[data-host], button")) return;
    const p = noMapa(e.clientX, e.clientY);
    aoNovo({
      pos_x: Math.max(0, Math.round((p.x - LARGURA_NO / 2) / GRADE) * GRADE),
      pos_y: Math.max(0, Math.round((p.y - ALTURA_NO / 2) / GRADE) * GRADE),
    });
  };

  const ligacoes = hosts.filter((h) => h.pai_id && porId.has(h.pai_id));
  const centro = (h: Host) => ({ x: pos(h).x + LARGURA_NO / 2, y: pos(h).y + ALTURA_NO / 2 });
  const selecionada = linhaSel !== null ? porId.get(linhaSel) : undefined;
  const paiSel = selecionada?.pai_id ? porId.get(selecionada.pai_id) : undefined;
  const origemLigacao = ligando ? porId.get(ligando.id) : undefined;
  const alvoLigacao = ligando?.alvo != null ? porId.get(ligando.alvo) : undefined;

  const botaoBarra =
    "inline-flex size-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-40";

  let dica: string;
  if (ligando) {
    dica = alvoLigacao
      ? proibidos.has(alvoLigacao.id)
        ? `${alvoLigacao.nome} depende de ${origemLigacao?.nome}: não pode ser o pai dele.`
        : `Soltar: ${origemLigacao?.nome} passa a ser alcançado por ${alvoLigacao.nome}.`
      : `Solte sobre o equipamento por onde ${origemLigacao?.nome} é alcançado. Esc cancela.`;
  } else if (podeEditar) {
    dica =
      "Arraste o quadrado para mover · arraste a bolinha da direita até outro equipamento para ligar · clique na linha para desligar · duplo clique no vazio adiciona · botão direito abre o menu";
  } else {
    dica = "Clique num equipamento para ver o histórico · botão direito abre o menu";
  }

  return (
    <div className="relative">
      {/* Barra do mapa */}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-0.5 rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
          <button
            type="button"
            onClick={() => aplicarZoom(zoom / 1.2)}
            disabled={zoom <= ZOOM_MIN}
            className={botaoBarra}
            title="Afastar (Ctrl + rodinha)"
            aria-label="Afastar"
          >
            <FiMinus />
          </button>
          <button
            type="button"
            onClick={() => aplicarZoom(1)}
            className="min-w-14 rounded-lg px-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            title="Voltar para 100%"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => aplicarZoom(zoom * 1.2)}
            disabled={zoom >= ZOOM_MAX}
            className={botaoBarra}
            title="Aproximar (Ctrl + rodinha)"
            aria-label="Aproximar"
          >
            <FiPlus />
          </button>
          <button
            type="button"
            onClick={ajustar}
            className={botaoBarra}
            title="Encaixar todos na tela"
            aria-label="Encaixar todos na tela"
          >
            <FiMaximize />
          </button>
        </div>
        {podeEditar && hosts.length > 1 && (
          <button
            type="button"
            onClick={aoOrganizar}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50"
            title="Coloca cada equipamento embaixo do pai, em árvore"
          >
            <FiGitBranch /> Organizar em árvore
          </button>
        )}
        <p
          className={`min-w-0 flex-1 text-xs ${
            !ligando
              ? "text-slate-500"
              : alvoLigacao && proibidos.has(alvoLigacao.id)
                ? "font-semibold text-rose-700"
                : "font-semibold text-sky-700"
          }`}
        >
          {dica}
        </p>
      </div>

      <div
        ref={caixa}
        className="relative h-[70vh] overflow-auto rounded-2xl border border-slate-200 bg-slate-50 shadow-sm"
      >
        <div style={{ width: largura * zoom, height: altura * zoom }}>
          <div
            ref={conteudo}
            onPointerDown={iniciarFundo}
            onPointerMove={mover}
            onPointerUp={soltar}
            onPointerCancel={cancelar}
            onDoubleClick={duploCliqueFundo}
            className={`relative origin-top-left [background-image:radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:20px_20px] dark:[background-image:radial-gradient(#334155_1px,transparent_1px)] ${
              rolando ? "cursor-grabbing" : ligando ? "cursor-crosshair" : "cursor-grab"
            }`}
            style={{ width: largura, height: altura, transform: `scale(${zoom})` }}
          >
            <svg className="pointer-events-none absolute inset-0" width={largura} height={altura}>
              {ligacoes.map((h) => {
                const pai = porId.get(h.pai_id!)!;
                const a = centro(pai);
                const b = centro(h);
                const cor = SITUACOES[h.situacao]?.linha ?? "stroke-slate-400";
                const apagada = filtrando && !(visiveis.has(h.id) && visiveis.has(pai.id));
                const sel = linhaSel === h.id;
                return (
                  <g key={h.id} className={apagada ? "opacity-20" : undefined}>
                    {sel && (
                      <line
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                        strokeWidth={9}
                        strokeLinecap="round"
                        className="stroke-sky-300 dark:stroke-sky-700"
                      />
                    )}
                    <line
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      strokeWidth={h.situacao === "caido" ? 3 : 2}
                      strokeDasharray={h.situacao === "inalcancavel" || !h.ativo ? "6 4" : undefined}
                      className={cor}
                    />
                    {podeEditar && !ligando && (
                      <line
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                        strokeWidth={14}
                        stroke="transparent"
                        className="pointer-events-auto cursor-pointer"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setLinhaSel((s) => (s === h.id ? null : h.id));
                        }}
                      >
                        <title>{`${pai.nome} → ${h.nome} (clique para desligar)`}</title>
                      </line>
                    )}
                  </g>
                );
              })}

              {/* Linha provisória enquanto liga */}
              {ligando && origemLigacao && (
                <line
                  x1={centro(origemLigacao).x}
                  y1={centro(origemLigacao).y}
                  x2={alvoLigacao && !proibidos.has(alvoLigacao.id) ? centro(alvoLigacao).x : ligando.ponta.x}
                  y2={alvoLigacao && !proibidos.has(alvoLigacao.id) ? centro(alvoLigacao).y : ligando.ponta.y}
                  strokeWidth={3}
                  strokeDasharray="8 5"
                  strokeLinecap="round"
                  className={
                    alvoLigacao && proibidos.has(alvoLigacao.id) ? "stroke-rose-500" : "stroke-sky-500"
                  }
                />
              )}
            </svg>

            {/* Botão de desligar no meio da linha escolhida */}
            {selecionada && paiSel && (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setLinhaSel(null);
                  aoLigar(selecionada.id, null);
                }}
                className="absolute z-20 inline-flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-rose-200 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 shadow-md hover:bg-rose-50"
                style={{
                  left: (centro(paiSel).x + centro(selecionada).x) / 2,
                  top: (centro(paiSel).y + centro(selecionada).y) / 2,
                }}
              >
                <FiScissors /> Desligar de {paiSel.nome}
              </button>
            )}

            {hosts.map((h) => {
              const p = pos(h);
              const s = SITUACOES[h.situacao] ?? SITUACOES.desconhecido;
              const apagado = filtrando && !visiveis.has(h.id);
              const ehAlvo = ligando?.alvo === h.id && ligando.id !== h.id;
              const proibido = !!ligando && proibidos.has(h.id) && ligando.id !== h.id;
              return (
                <div
                  key={h.id}
                  data-host={h.id}
                  className={`group absolute ${apagado && !ligando ? "opacity-25" : ""} ${
                    proibido ? "opacity-40" : ""
                  }`}
                  style={{ left: p.x, top: p.y, width: LARGURA_NO, height: ALTURA_NO }}
                >
                  <button
                    type="button"
                    onPointerDown={(e) => iniciarNo(e, h)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setMenu({ host: h, x: e.clientX, y: e.clientY });
                    }}
                    title={`${h.nome} — ${descreverAlvo(h)}${
                      h.ultima_mensagem ? `\n${h.ultima_mensagem}` : ""
                    }`}
                    className={`flex size-full flex-col items-start justify-center rounded-xl border-2 px-3 text-left shadow-md select-none touch-none transition-shadow hover:shadow-lg ${s.no} ${
                      podeEditar ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
                    } ${ehAlvo ? (proibido ? "ring-4 ring-rose-400" : "ring-4 ring-sky-400") : ""} ${
                      linhaSel === h.id ? "ring-2 ring-sky-300" : ""
                    }`}
                  >
                    {h.situacao === "caido" && (
                      <span className="absolute -right-1.5 -top-1.5 flex size-3.5">
                        <span className="absolute inline-flex size-full animate-ping rounded-full bg-rose-400 opacity-75" />
                        <span className="relative inline-flex size-3.5 rounded-full border-2 border-white bg-rose-500" />
                      </span>
                    )}
                    <span className="w-full truncate text-sm font-bold leading-tight">{h.nome}</span>
                    <span className="w-full truncate font-mono text-[11px] opacity-90">
                      {descreverAlvo(h)}
                    </span>
                    <span className="text-[11px] font-semibold opacity-90">
                      {testando === h.id
                        ? "testando…"
                        : h.situacao === "ok" && h.latencia_ms !== null
                          ? `${h.latencia_ms} ms`
                          : s.rotulo}
                    </span>
                  </button>

                  {/* Bolinha de ligar */}
                  {podeEditar && !ligando && (
                    <span
                      role="button"
                      aria-label={`Ligar ${h.nome} a um equipamento pai`}
                      title="Arraste até o equipamento por onde este é alcançado (o pai)"
                      onPointerDown={(e) => iniciarLigacao(e, h)}
                      className="absolute -right-2.5 top-1/2 z-10 flex size-5 -translate-y-1/2 cursor-crosshair touch-none items-center justify-center rounded-full border-2 border-sky-500 bg-white text-[10px] text-sky-600 opacity-60 dark:border-sky-400 dark:bg-slate-900 dark:text-sky-300 shadow transition group-hover:scale-110 group-hover:opacity-100"
                    >
                      <FiLink />
                    </span>
                  )}
                </div>
              );
            })}

            {hosts.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-500">
                {podeEditar
                  ? "Nenhum equipamento ainda. Dê dois cliques aqui ou use Adicionar."
                  : "Nenhum equipamento no mapa ainda."}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Menu do botão direito */}
      {menu && (
        <MenuEquipamento
          menu={menu}
          pai={menu.host.pai_id ? porId.get(menu.host.pai_id) : undefined}
          podeEditar={podeEditar}
          fechar={() => setMenu(null)}
          acoes={{
            historico: () => aoClicar(menu.host),
            testar: () => aoTestar(menu.host),
            editar: () => aoEditar(menu.host),
            pausar: () => aoPausar(menu.host),
            desligar: () => aoLigar(menu.host.id, null),
            novoFilho: () =>
              aoNovo(
                {
                  pos_x: pos(menu.host).x,
                  pos_y: pos(menu.host).y + ALTURA_NO + 60,
                },
                menu.host,
              ),
          }}
        />
      )}
    </div>
  );
}

function MenuEquipamento({
  menu,
  pai,
  podeEditar,
  fechar,
  acoes,
}: {
  menu: Menu;
  pai?: Host;
  podeEditar: boolean;
  fechar: () => void;
  acoes: Record<"historico" | "testar" | "editar" | "pausar" | "desligar" | "novoFilho", () => void>;
}) {
  const h = menu.host;
  const item =
    "flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-100";
  const fazer = (f: () => void) => () => {
    fechar();
    f();
  };
  // Não deixa o menu sair da tela.
  const x = Math.min(menu.x, (typeof window !== "undefined" ? window.innerWidth : 9999) - 240);
  const y = Math.min(menu.y, (typeof window !== "undefined" ? window.innerHeight : 9999) - 280);

  return (
    <div
      data-menu-mapa
      className="fixed z-50 w-56 rounded-xl border border-slate-200 bg-white p-1 shadow-xl"
      style={{ left: x, top: y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-1.5">
        <span className="truncate text-xs font-semibold text-slate-500">{h.nome}</span>
        <button
          type="button"
          onClick={fechar}
          className="rounded p-0.5 text-slate-400 hover:bg-slate-100"
          aria-label="Fechar menu"
        >
          <FiX />
        </button>
      </div>
      <button type="button" className={item} onClick={fazer(acoes.historico)}>
        <FiClock /> Ver histórico
      </button>
      <button
        type="button"
        className={`${item} disabled:opacity-40`}
        onClick={fazer(acoes.testar)}
        disabled={!h.ativo}
      >
        <FiRefreshCw /> Testar agora
      </button>
      {podeEditar && (
        <>
          <div className="my-1 border-t border-slate-100" />
          <button type="button" className={item} onClick={fazer(acoes.editar)}>
            <FiEdit2 /> Editar
          </button>
          <button type="button" className={item} onClick={fazer(acoes.novoFilho)}>
            <FiPlus /> Adicionar ligado a este
          </button>
          {pai && (
            <button type="button" className={item} onClick={fazer(acoes.desligar)}>
              <FiScissors /> Desligar de {pai.nome}
            </button>
          )}
          <button type="button" className={item} onClick={fazer(acoes.pausar)}>
            {h.ativo ? (
              <>
                <FiPause /> Pausar testes
              </>
            ) : (
              <>
                <FiPlay /> Voltar a testar
              </>
            )}
          </button>
        </>
      )}
    </div>
  );
}
