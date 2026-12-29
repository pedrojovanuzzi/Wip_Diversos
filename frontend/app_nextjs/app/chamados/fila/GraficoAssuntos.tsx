"use client";

import React, { useMemo, useState } from "react";
import type { ChamadoFila } from "./FilaChamadosClient";

/** Dias "aaaa-mm-dd", os dois inclusos. `padrao` = últimos 30 dias, sem escolha na URL. */
export type PeriodoFechados = { de: string; ate: string; padrao: boolean };

/**
 * Cores das fatias, uma por assunto nomeado (claro e escuro, na superfície dos
 * cartões, #fff / #1f2630), sempre na mesma ordem: as mais fáceis de distinguir
 * primeiro, para os assuntos mais comuns. Classes literais para o
 * Tailwind achar; o dark: ganha do plugin do tema escuro.
 * Claridade abaixo de 85%, senão o plugin toma a cor por fundo e a escurece.
 */
const CORES = [
  { fatia: "fill-[#257de0] dark:fill-[#338ced]", marca: "bg-[#257de0] dark:bg-[#338ced]" },
  { fatia: "fill-[#f47230] dark:fill-[#e76624]", marca: "bg-[#f47230] dark:bg-[#e76624]" },
  { fatia: "fill-[#00b894] dark:fill-[#00a888]", marca: "bg-[#00b894] dark:bg-[#00a888]" },
  { fatia: "fill-[#f2a600] dark:fill-[#d28e05]", marca: "bg-[#f2a600] dark:bg-[#d28e05]" },
  { fatia: "fill-[#ee7fac] dark:fill-[#e24d8b]", marca: "bg-[#ee7fac] dark:bg-[#e24d8b]" },
  { fatia: "fill-[#008a17] dark:fill-[#0aac23]", marca: "bg-[#008a17] dark:bg-[#0aac23]" },
  { fatia: "fill-[#8b5cf6] dark:fill-[#9b7bf7]", marca: "bg-[#8b5cf6] dark:bg-[#9b7bf7]" },
  { fatia: "fill-[#0e7490] dark:fill-[#22b8d4]", marca: "bg-[#0e7490] dark:bg-[#22b8d4]" },
  { fatia: "fill-[#d92d20] dark:fill-[#ef5350]", marca: "bg-[#d92d20] dark:bg-[#ef5350]" },
  { fatia: "fill-[#84b816] dark:fill-[#a3d130]", marca: "bg-[#84b816] dark:bg-[#a3d130]" },
  { fatia: "fill-[#1e3a8a] dark:fill-[#93b4ff]", marca: "bg-[#1e3a8a] dark:bg-[#93b4ff]" },
  { fatia: "fill-[#8a4b20] dark:fill-[#b07a4f]", marca: "bg-[#8a4b20] dark:bg-[#b07a4f]" },
  { fatia: "fill-[#c026d3] dark:fill-[#d65be6]", marca: "bg-[#c026d3] dark:bg-[#d65be6]" },
  { fatia: "fill-[#7cc4f5] dark:fill-[#a5dcff]", marca: "bg-[#7cc4f5] dark:bg-[#a5dcff]" },
  { fatia: "fill-[#6b6b00] dark:fill-[#a8a83a]", marca: "bg-[#6b6b00] dark:bg-[#a8a83a]" },
  { fatia: "fill-[#7f1d3f] dark:fill-[#b3476f]", marca: "bg-[#7f1d3f] dark:bg-[#b3476f]" },
  { fatia: "fill-[#facc15] dark:fill-[#f7dc5a]", marca: "bg-[#facc15] dark:bg-[#f7dc5a]" },
  { fatia: "fill-[#7ddfb5] dark:fill-[#8ff0c8]", marca: "bg-[#7ddfb5] dark:bg-[#8ff0c8]" },
  { fatia: "fill-[#f7b28c] dark:fill-[#ffc7a6]", marca: "bg-[#f7b28c] dark:bg-[#ffc7a6]" },
  { fatia: "fill-[#b9a5f0] dark:fill-[#c2aeff]", marca: "bg-[#b9a5f0] dark:bg-[#c2aeff]" },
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

type Fatia = {
  nome: string;
  total: number;
  cor: (typeof CORES)[number];
  /** Só em "Outros": os assuntos que ele junta, maior primeiro. */
  itens?: { nome: string; total: number }[];
};

const nomeDe = (a: string | null | undefined) => (a || "").trim() || "SEM ASSUNTO";

type Cor = (typeof CORES)[number];

/** Soma `n` no assunto (já com o nome limpo). */
const somar = (m: Map<string, number>, assunto: string | null, n: number) =>
  m.set(nomeDe(assunto), (m.get(nomeDe(assunto)) || 0) + n);

/** Os assuntos mais comuns da contagem, até o limite de fatias. */
const maisComuns = (m: Map<string, number>) =>
  Array.from(m.entries())
    .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
    .slice(0, MAX_FATIAS)
    .map(([a]) => a);

/**
 * Cor de cada assunto nomeado. Os que estão nos dois gráficos escolhem primeiro
 * e têm a mesma cor em ambos; os outros usam as que sobraram no seu gráfico.
 */
function distribuirCores(abertos: string[], fechados: string[]) {
  const comuns = abertos.filter((a) => fechados.includes(a));
  const colorir = (nomes: string[]) =>
    new Map<string, Cor>(
      [...comuns, ...nomes.filter((a) => !comuns.includes(a))].map((a, i) => [a, CORES[i]]),
    );
  return { abertos: colorir(abertos), fechados: colorir(fechados) };
}

/** Junta as contagens fora dos assuntos nomeados em "Outros", maior primeiro. */
function montarFatias(contagem: Map<string, number>, cores: Map<string, Cor>): Fatia[] {
  const m = new Map<string, number>();
  const outros: { nome: string; total: number }[] = [];
  contagem.forEach((n, a) => {
    const chave = cores.has(a) ? a : OUTROS;
    m.set(chave, (m.get(chave) || 0) + n);
    if (chave === OUTROS) outros.push({ nome: a, total: n });
  });
  outros.sort((x, y) => y.total - x.total || x.nome.localeCompare(y.nome));
  return Array.from(m.entries())
    .sort((x, y) =>
      x[0] === OUTROS ? 1 : y[0] === OUTROS ? -1 : y[1] - x[1] || x[0].localeCompare(y[0]),
    )
    .map(([nome, total]) => ({
      nome,
      total,
      cor: cores.get(nome) ?? COR_OUTROS,
      ...(nome === OUTROS ? { itens: outros } : {}),
    }));
}

/**
 * Duas pizzas lado a lado: assuntos dos chamados em aberto mostrados na lista
 * e assuntos dos fechados no período escolhido (padrão: 30 dias). Cada uma
 * mostra os seus 20 assuntos mais comuns e junta o resto em "Outros". Os de em
 * aberto saem da fila inteira (`base`, só o filtro de técnicos), para a cor não
 * trocar ao olhar um dia só. Assunto que está nas duas tem a mesma cor. Passar o mouse num assunto
 * destaca ele nos dois.
 */
export function GraficoAssuntos({
  base,
  lista,
  fechados30,
  periodo,
  hoje,
  carregando,
  aoMudarPeriodo,
}: {
  base: ChamadoFila[];
  lista: ChamadoFila[];
  fechados30: { assunto: string; total: number }[];
  periodo: PeriodoFechados;
  hoje: string;
  carregando: boolean;
  /** Vazio nos dois volta para os últimos 30 dias. */
  aoMudarPeriodo: (de: string, ate: string) => void;
}) {
  const [destaque, setDestaque] = useState<string | null>(null);

  const cores = useMemo(() => {
    const abertos = new Map<string, number>();
    base.forEach((c) => somar(abertos, c.assunto, 1));
    const fechados = new Map<string, number>();
    fechados30.forEach((f) => somar(fechados, f.assunto, f.total));
    return distribuirCores(maisComuns(abertos), maisComuns(fechados));
  }, [base, fechados30]);

  const abertas = useMemo(() => {
    const m = new Map<string, number>();
    lista.forEach((c) => somar(m, c.assunto, 1));
    return montarFatias(m, cores.abertos);
  }, [lista, cores]);

  const fechadas = useMemo(() => {
    const m = new Map<string, number>();
    fechados30.forEach((f) => somar(m, f.assunto, f.total));
    return montarFatias(m, cores.fechados);
  }, [fechados30, cores]);

  // Com período escolhido fica na tela mesmo vazio, senão o filtro sumiria junto.
  if (!abertas.length && !fechadas.length && periodo.padrao) return null;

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
        titulo={periodo.padrao ? "Fechados nos últimos 30 dias, por assunto" : "Fechados no período, por assunto"}
        vazio={periodo.padrao ? "Nenhum chamado fechado nos últimos 30 dias." : "Nenhum chamado fechado neste período."}
        filtro={<FiltroPeriodo periodo={periodo} hoje={hoje} aoMudar={aoMudarPeriodo} />}
        carregando={carregando}
        fatias={fechadas}
        destaque={destaque}
        setDestaque={setDestaque}
      />
    </div>
  );
}

/** Data de início e de fim dos fechados. Aplica sozinho quando as duas formam um período válido. */
function FiltroPeriodo({
  periodo,
  hoje,
  aoMudar,
}: {
  periodo: PeriodoFechados;
  hoje: string;
  aoMudar: (de: string, ate: string) => void;
}) {
  // O que está nos campos, que pode ainda não valer (data pela metade, início depois do fim).
  const [campos, setCampos] = useState({ de: periodo.de, ate: periodo.ate });
  // O período mudou por fora dos campos (Voltar do navegador, virada do dia).
  const [aplicado, setAplicado] = useState(periodo);
  if (aplicado.de !== periodo.de || aplicado.ate !== periodo.ate) {
    setAplicado(periodo);
    setCampos({ de: periodo.de, ate: periodo.ate });
  }

  const invertido = !!campos.de && !!campos.ate && campos.de > campos.ate;
  const mudar = (novo: { de: string; ate: string }) => {
    setCampos(novo);
    // Digitando o ano, o campo passa por 0002, 0020... antes de 2026.
    if (novo.de >= "2000" && novo.ate >= "2000" && novo.de <= novo.ate && novo.ate <= hoje) {
      aoMudar(novo.de, novo.ate);
    }
  };
  const classe =
    "border border-gray-300 rounded-md px-2 py-1 bg-white text-gray-800 dark:[color-scheme:dark]";

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3 text-[13px] text-gray-600">
      <label className="flex items-center gap-2">
        De
        <input
          type="date"
          value={campos.de}
          max={hoje}
          onChange={(e) => mudar({ ...campos, de: e.target.value })}
          className={classe}
        />
      </label>
      <label className="flex items-center gap-2">
        Até
        <input
          type="date"
          value={campos.ate}
          max={hoje}
          onChange={(e) => mudar({ ...campos, ate: e.target.value })}
          className={classe}
        />
      </label>
      {!periodo.padrao && (
        <button type="button" onClick={() => aoMudar("", "")} className="text-blue-700 hover:underline">
          Últimos 30 dias
        </button>
      )}
      {invertido && (
        <span role="alert" className="text-red-700">
          O início está depois do fim.
        </span>
      )}
    </div>
  );
}

function Pizza({
  titulo,
  vazio,
  filtro,
  carregando = false,
  fatias,
  destaque,
  setDestaque,
}: {
  titulo: string;
  vazio: string;
  /** Campos entre o título e o gráfico. */
  filtro?: React.ReactNode;
  carregando?: boolean;
  fatias: Fatia[];
  destaque: string | null;
  setDestaque: (a: string | null) => void;
}) {
  // Lista aberta dos assuntos que o "Outros" junta.
  const [verOutros, setVerOutros] = useState(false);
  const total = fatias.reduce((s, f) => s + f.total, 0);

  let angulo = 0;
  const desenho = fatias.map((f) => {
    const a0 = angulo;
    angulo += (f.total / total) * Math.PI * 2;
    return { ...f, a0, a1: angulo };
  });
  // Muitos assuntos: legenda mais apertada, para o cartão não ficar comprido demais.
  const muitos = desenho.length > 8;
  const atual = desenho.find((f) => f.nome === destaque);
  // Só apaga as outras fatias se o assunto destacado existe neste gráfico.
  const apagar = (nome: string) => !!atual && atual.nome !== nome;

  return (
    <section className="bg-white rounded-lg border border-gray-200 shadow-sm p-3 sm:p-4 min-w-0">
      <h2 className="text-[13px] font-bold uppercase tracking-wide text-gray-500 mb-3">
        {titulo}
        {total > 0 && <span className="ml-2 font-semibold normal-case tracking-normal">({total})</span>}
      </h2>
      {filtro}
      <div className={`transition-opacity ${carregando ? "opacity-50" : ""}`}>
      {!total ? (
        <p className="text-[13px] text-gray-500 py-6 text-center">{vazio}</p>
      ) : (
      <div className={`flex flex-col sm:flex-row gap-4 sm:gap-6 ${muitos ? "sm:items-start" : "sm:items-center"}`}>
        <div className={`relative w-[200px] h-[200px] shrink-0 self-center ${muitos ? "sm:self-start" : ""}`}>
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
                  className={`${f.cor.fatia} stroke-white dark:stroke-[#1f2630] transition-opacity ${f.itens ? "cursor-pointer" : ""} ${
                    apagar(f.nome) ? "opacity-35" : ""
                  }`}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  onMouseEnter={() => setDestaque(f.nome)}
                  onMouseLeave={() => setDestaque(null)}
                  onClick={f.itens ? () => setVerOutros((v) => !v) : undefined}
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
              {atual.itens && (
                <span className="block text-[11px] text-gray-500">
                  {atual.itens.length} {atual.itens.length === 1 ? "assunto" : "assuntos"} · clique para ver
                </span>
              )}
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
              className={`transition-opacity ${apagar(f.nome) ? "opacity-50" : ""}`}
            >
              <div className={`flex items-center gap-2 ${muitos ? "py-0.5" : "py-1.5"}`}>
                <span aria-hidden className={`w-3 h-3 rounded-sm shrink-0 ${f.cor.marca}`} />
                {f.itens ? (
                  <button
                    type="button"
                    onClick={() => setVerOutros((v) => !v)}
                    aria-expanded={verOutros}
                    className="flex-1 min-w-0 flex items-center gap-1 text-left text-gray-800 hover:underline"
                  >
                    <span aria-hidden className={`text-[10px] transition-transform ${verOutros ? "rotate-90" : ""}`}>
                      ▶
                    </span>
                    <span className="truncate">
                      {f.nome}{" "}
                      <span className="text-gray-500">
                        ({f.itens.length} {f.itens.length === 1 ? "assunto" : "assuntos"})
                      </span>
                    </span>
                  </button>
                ) : (
                  <span className="flex-1 min-w-0 truncate text-gray-800" title={f.nome}>
                    {f.nome}
                  </span>
                )}
                <span className="tabular-nums font-semibold text-gray-800">{f.total}</span>
                <span className="tabular-nums w-[52px] text-right text-gray-500">{pct(f.total, total)}</span>
              </div>
              {/* Assuntos que o "Outros" junta, com a quantidade de cada um */}
              {f.itens && verOutros && (
                <ul className="ml-5 mb-1.5 max-h-56 overflow-y-auto border-l-2 border-gray-200 pl-2">
                  {f.itens.map((i) => (
                    <li key={i.nome} className="flex items-center gap-2 py-0.5 text-[12px]">
                      <span className="flex-1 min-w-0 truncate text-gray-700" title={i.nome}>
                        {i.nome}
                      </span>
                      <span className="tabular-nums text-gray-700">{i.total}</span>
                      <span className="tabular-nums w-[52px] text-right text-gray-500">{pct(i.total, total)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </div>
      )}
      </div>
    </section>
  );
}
