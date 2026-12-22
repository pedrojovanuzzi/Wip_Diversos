"use client";

import React, { useMemo, useState } from "react";
import type { ChamadoFila } from "./FilaChamadosClient";

/**
 * Cores das fatias: paleta categórica validada (claro e escuro, na superfície
 * dos cartões, #fff / #1f2630), sempre na mesma ordem. Classes literais para o
 * Tailwind achar; o dark: ganha do plugin do tema escuro.
 */
const CORES = [
  { fatia: "fill-[#257de0] dark:fill-[#338ced]", marca: "bg-[#257de0] dark:bg-[#338ced]" },
  { fatia: "fill-[#f47230] dark:fill-[#e76624]", marca: "bg-[#f47230] dark:bg-[#e76624]" },
  { fatia: "fill-[#00b894] dark:fill-[#00a888]", marca: "bg-[#00b894] dark:bg-[#00a888]" },
  { fatia: "fill-[#f2a600] dark:fill-[#d28e05]", marca: "bg-[#f2a600] dark:bg-[#d28e05]" },
  { fatia: "fill-[#ee7fac] dark:fill-[#e24d8b]", marca: "bg-[#ee7fac] dark:bg-[#e24d8b]" },
  { fatia: "fill-[#008a17] dark:fill-[#0aac23]", marca: "bg-[#008a17] dark:bg-[#0aac23]" },
];
// "Outros" é cinza: não disputa com os assuntos nomeados.
const COR_OUTROS = {
  fatia: "fill-[#9c9c9c] dark:fill-[#6b7280]",
  marca: "bg-[#9c9c9c] dark:bg-[#6b7280]",
};
const MAX_FATIAS = CORES.length;
const OUTROS = "Outros";

const R = 90; // raio, num viewBox de 200 x 200
const pct = (n: number, total: number) =>
  `${((n / total) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

/** Caminho SVG da fatia entre dois ângulos (radianos, 0 = topo, sentido horário). */
function fatia(a0: number, a1: number) {
  const p = (a: number) => [100 + R * Math.sin(a), 100 - R * Math.cos(a)].map((v) => v.toFixed(2));
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  return `M100 100 L${x0} ${y0} A${R} ${R} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1} ${y1} Z`;
}

type Fatia = { nome: string; total: number; cor: (typeof CORES)[number] };

const nomeDe = (a: string | null | undefined) => (a || "").trim() || "SEM ASSUNTO";

/** Junta as contagens fora dos assuntos nomeados em "Outros", maior primeiro. */
function montarFatias(contagem: Map<string, number>, nomeados: string[]): Fatia[] {
  const m = new Map<string, number>();
  contagem.forEach((n, a) => {
    const chave = nomeados.includes(a) ? a : OUTROS;
    m.set(chave, (m.get(chave) || 0) + n);
  });
  return Array.from(m.entries())
    .sort((x, y) =>
      x[0] === OUTROS ? 1 : y[0] === OUTROS ? -1 : y[1] - x[1] || x[0].localeCompare(y[0]),
    )
    .map(([nome, total]) => ({
      nome,
      total,
      cor: nome === OUTROS ? COR_OUTROS : CORES[nomeados.indexOf(nome)],
    }));
}

/**
 * Duas pizzas lado a lado: assuntos dos chamados em aberto mostrados na lista
 * e assuntos dos fechados nos últimos 30 dias. As duas usam as mesmas cores:
 * os 6 assuntos mais comuns somando a fila inteira (`base`, só o filtro de
 * técnicos) e os fechados. Assim a cor não troca ao olhar um dia só, e o
 * mesmo assunto tem a mesma cor nos dois gráficos. Passar o mouse num assunto
 * destaca ele nos dois.
 */
export function GraficoAssuntos({
  base,
  lista,
  fechados30,
}: {
  base: ChamadoFila[];
  lista: ChamadoFila[];
  fechados30: { assunto: string; total: number }[];
}) {
  const [destaque, setDestaque] = useState<string | null>(null);

  const nomeados = useMemo(() => {
    const m = new Map<string, number>();
    base.forEach((c) => m.set(nomeDe(c.assunto), (m.get(nomeDe(c.assunto)) || 0) + 1));
    fechados30.forEach((f) => m.set(nomeDe(f.assunto), (m.get(nomeDe(f.assunto)) || 0) + f.total));
    return Array.from(m.entries())
      .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
      .slice(0, MAX_FATIAS)
      .map(([a]) => a);
  }, [base, fechados30]);

  const abertas = useMemo(() => {
    const m = new Map<string, number>();
    lista.forEach((c) => m.set(nomeDe(c.assunto), (m.get(nomeDe(c.assunto)) || 0) + 1));
    return montarFatias(m, nomeados);
  }, [lista, nomeados]);

  const fechadas = useMemo(() => {
    const m = new Map<string, number>();
    fechados30.forEach((f) => m.set(nomeDe(f.assunto), (m.get(nomeDe(f.assunto)) || 0) + f.total));
    return montarFatias(m, nomeados);
  }, [fechados30, nomeados]);

  if (!abertas.length && !fechadas.length) return null;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 mb-4">
      <Pizza
        titulo="Em aberto por assunto"
        vazio="Nenhum chamado em aberto neste filtro."
        fatias={abertas}
        destaque={destaque}
        setDestaque={setDestaque}
      />
      <Pizza
        titulo="Fechados nos últimos 30 dias, por assunto"
        vazio="Nenhum chamado fechado nos últimos 30 dias."
        fatias={fechadas}
        destaque={destaque}
        setDestaque={setDestaque}
      />
    </div>
  );
}

function Pizza({
  titulo,
  vazio,
  fatias,
  destaque,
  setDestaque,
}: {
  titulo: string;
  vazio: string;
  fatias: Fatia[];
  destaque: string | null;
  setDestaque: (a: string | null) => void;
}) {
  const total = fatias.reduce((s, f) => s + f.total, 0);

  let angulo = 0;
  const desenho = fatias.map((f) => {
    const a0 = angulo;
    angulo += (f.total / total) * Math.PI * 2;
    return { ...f, a0, a1: angulo };
  });
  const atual = desenho.find((f) => f.nome === destaque);
  // Só apaga as outras fatias se o assunto destacado existe neste gráfico.
  const apagar = (nome: string) => !!atual && atual.nome !== nome;

  return (
    <section className="bg-white rounded-lg border border-gray-200 shadow-sm p-3 sm:p-4 min-w-0">
      <h2 className="text-[13px] font-bold uppercase tracking-wide text-gray-500 mb-3">
        {titulo}
        {total > 0 && <span className="ml-2 font-semibold normal-case tracking-normal">({total})</span>}
      </h2>
      {!total ? (
        <p className="text-[13px] text-gray-500 py-6 text-center">{vazio}</p>
      ) : (
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6">
        <div className="relative w-[200px] h-[200px] shrink-0 self-center">
          <svg
            viewBox="0 0 200 200"
            className="w-full h-full"
            role="img"
            aria-label={`${titulo}: ${fatias.map((f) => `${f.nome} ${f.total}`).join(", ")}`}
          >
            {desenho.length === 1 ? (
              <circle
                cx="100"
                cy="100"
                r={R}
                className={desenho[0].cor.fatia}
                onMouseEnter={() => setDestaque(desenho[0].nome)}
                onMouseLeave={() => setDestaque(null)}
              />
            ) : (
              desenho.map((f) => (
                <path
                  key={f.nome}
                  d={fatia(f.a0, f.a1)}
                  // 2px da cor do cartão entre as fatias
                  className={`${f.cor.fatia} stroke-white dark:stroke-[#1f2630] transition-opacity ${
                    apagar(f.nome) ? "opacity-35" : ""
                  }`}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  onMouseEnter={() => setDestaque(f.nome)}
                  onMouseLeave={() => setDestaque(null)}
                />
              ))
            )}
          </svg>
          {/* Dica do mouse */}
          {atual && (
            <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 px-2.5 py-1.5 rounded-md bg-white border border-gray-200 shadow-md text-center whitespace-nowrap">
              <span className="block text-[12px] font-semibold text-gray-800">{atual.nome}</span>
              <span className="block text-[12px] text-gray-600">
                {atual.total} · {pct(atual.total, total)}
              </span>
            </div>
          )}
        </div>

        {/* Legenda, que também é a tabela: nome, quantidade e % */}
        <ul className="flex-1 min-w-0 text-[13px] divide-y divide-gray-100">
          {desenho.map((f) => (
            <li
              key={f.nome}
              onMouseEnter={() => setDestaque(f.nome)}
              onMouseLeave={() => setDestaque(null)}
              className={`flex items-center gap-2 py-1.5 transition-opacity ${
                apagar(f.nome) ? "opacity-50" : ""
              }`}
            >
              <span aria-hidden className={`w-3 h-3 rounded-sm shrink-0 ${f.cor.marca}`} />
              <span className="flex-1 min-w-0 truncate text-gray-800" title={f.nome}>
                {f.nome}
              </span>
              <span className="tabular-nums font-semibold text-gray-800">{f.total}</span>
              <span className="tabular-nums w-[52px] text-right text-gray-500">{pct(f.total, total)}</span>
            </li>
          ))}
        </ul>
      </div>
      )}
    </section>
  );
}
