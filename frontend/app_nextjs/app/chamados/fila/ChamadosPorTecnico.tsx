"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ChamadoFila, TecnicoFila } from "./FilaChamadosClient";
import { BARRA_CRITICO, criticoPendente, prioridadeDe } from "./prioridades";

/** Chamado sendo arrastado e o técnico do cartão de onde saiu (0 = sem técnico). */
export interface Arrastado {
  chamado: ChamadoFila;
  de: number;
}

const SEM_TECNICO = "Sem técnico";

/** "aaaa-mm-dd hh:mm" -> "dd/mm hh:mm". */
const visitaBr = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)} ${s.slice(11, 16)}`;

const situacaoDe = (c: ChamadoFila) =>
  c.concluido_em
    ? { rotulo: "Concluído", classe: "text-green-700" }
    : c.atendimento_em
      ? { rotulo: "Em atendimento", classe: "text-blue-700" }
      : { rotulo: "Em espera", classe: "text-gray-600" };

/**
 * Quantos chamados em aberto estão com cada técnico, e quais são. Usa os mesmos
 * chamados da lista (segue os filtros do topo). `escolhidos` vazio = todos os
 * técnicos com chamado; 0 = sem técnico.
 *
 * Chamado com mais de um técnico aparece no cartão de cada um. Arrastar um
 * chamado e soltar noutro técnico troca só o do cartão de onde saiu. Durante o
 * arraste, uma barra na janela mostra todos os técnicos, para alcançar
 * também quem está sem chamado ou fora da vista. "Sem técnico" não recebe: o
 * técnico é obrigatório no servidor.
 */
export function ChamadosPorTecnico({
  lista,
  tecnicos,
  escolhidos,
  filtrado,
  hoje,
  carregando,
  chip,
  aoEscolher,
  aoAbrir,
  salvando,
  arrastando,
  setArrastando,
  aoAtribuir,
}: {
  lista: ChamadoFila[];
  tecnicos: TecnicoFila[];
  escolhidos: Set<number>;
  /** Algum filtro do topo está ligado. */
  filtrado: boolean;
  hoje: string;
  carregando: boolean;
  /** Classe dos botões de filtro da tela. */
  chip: (ativo: boolean) => string;
  aoEscolher: (ids: number[]) => void;
  /** Abre as mensagens do chamado. */
  aoAbrir: (c: ChamadoFila) => void;
  /** id do chamado sendo gravado. */
  salvando: number | null;
  arrastando: Arrastado | null;
  setArrastando: (a: Arrastado | null) => void;
  /** Grava os técnicos novos; false = deu erro (já mostrado). */
  aoAtribuir: (c: ChamadoFila, tecnicos: number[]) => Promise<boolean>;
}) {
  // Onde o chamado cairia se fosse solto agora ("cartao-3", "barra-3").
  const [sobre, setSobre] = useState("");
  // Última troca feita aqui, mostrada no quadro.
  const [aviso, setAviso] = useState("");
  // A barra fica na metade oposta à do chamado, para não cobrir os cartões.
  const [barraEmCima, setBarraEmCima] = useState(false);
  const parado = salvando !== null || carregando;

  // O navegador não avisa o fim do arraste se o chamado saiu da tela no meio;
  // o mouse mexendo com o botão solto mostra que acabou. (Com o botão apertado
  // ainda é o começo do arraste.)
  useEffect(() => {
    if (!arrastando) return;
    const acabou = (e: MouseEvent) => {
      if (e.buttons) return;
      setArrastando(null);
      setSobre("");
    };
    window.addEventListener("mousemove", acabou);
    return () => window.removeEventListener("mousemove", acabou);
  }, [arrastando, setArrastando]);

  /** Eventos de quem pode receber o chamado arrastado. */
  const alvo = (local: string, tecnico: number) => {
    if (!arrastando || !tecnico) return {};
    const { chamado, de } = arrastando;
    const ids = chamado.tecnicos.map((t) => t.id);
    if (ids.includes(tecnico)) return {};
    const chave = `${local}-${tecnico}`;
    return {
      onDragOver: (e: React.DragEvent) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (sobre !== chave) setSobre(chave);
      },
      onDragLeave: (e: React.DragEvent) => {
        // Passar por cima de um filho também dispara o "saiu".
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSobre("");
      },
      onDrop: async (e: React.DragEvent) => {
        e.preventDefault();
        setArrastando(null);
        setSobre("");
        setAviso("");
        const nome = tecnicos.find((t) => t.id === tecnico)?.nome ?? "outro técnico";
        const novos = ids.length ? ids.map((id) => (id === de ? tecnico : id)) : [tecnico];
        if (await aoAtribuir(chamado, novos)) {
          setAviso(`Chamado ${chamado.chamado} agora está com ${nome}.`);
        }
      },
    };
  };

  const grupos = useMemo(() => {
    const m = new Map<number, ChamadoFila[]>();
    // Escolhido sem chamado continua aparecendo, com zero.
    escolhidos.forEach((id) => m.set(id, []));
    lista.forEach((c) =>
      (c.tecnicos.length ? c.tecnicos : [{ id: 0 }]).forEach(({ id }) => m.set(id, [...(m.get(id) ?? []), c])),
    );
    return Array.from(m, ([id, chamados]) => ({
      id,
      nome: id
        ? tecnicos.find((t) => t.id === id)?.nome || chamados[0]?.tecnicos.find((t) => t.id === id)?.nome || `#${id}`
        : SEM_TECNICO,
      chamados,
    })).sort(
      (a, b) =>
        Number(!a.id) - Number(!b.id) ||
        b.chamados.length - a.chamados.length ||
        a.nome.localeCompare(b.nome, "pt-BR"),
    );
  }, [lista, tecnicos, escolhidos]);

  const visiveis = escolhidos.size ? grupos.filter((g) => escolhidos.has(g.id)) : grupos;
  const total = new Set(visiveis.flatMap((g) => g.chamados.map((c) => c.id))).size;

  const alternar = (id: number) => {
    const n = new Set(escolhidos);
    if (!n.delete(id)) n.add(id);
    aoEscolher(Array.from(n).sort((a, b) => a - b));
  };

  return (
    <section
      aria-labelledby="titulo-por-tecnico"
      className="bg-white rounded-lg border border-gray-200 shadow-sm p-3 sm:p-4 mb-4"
    >
      <h2
        id="titulo-por-tecnico"
        className="text-[13px] font-bold uppercase tracking-wide text-gray-500 mb-3"
      >
        Em aberto por técnico
        <span className="ml-2 font-semibold normal-case tracking-normal">({total})</span>
        {filtrado && (
          <span className="ml-2 text-[12px] font-normal normal-case tracking-normal">
            só os chamados dos filtros do topo da página
          </span>
        )}
        <span className="block mt-0.5 text-[12px] font-normal normal-case tracking-normal">
          Arraste um chamado para outro técnico para trocar o técnico dele. Chamado com mais de um técnico aparece em cada um.
          <span role="status" className="ml-2 font-semibold text-green-700">
            {salvando !== null ? "Salvando..." : aviso}
          </span>
        </span>
      </h2>

      <div role="group" aria-label="Escolher técnicos" className="flex flex-wrap items-center gap-1.5 mb-3">
        <button
          type="button"
          aria-pressed={!escolhidos.size}
          onClick={() => aoEscolher([])}
          className={chip(!escolhidos.size)}
        >
          Todos
        </button>
        {grupos.map((g) => (
          <button
            key={g.id}
            type="button"
            aria-pressed={escolhidos.has(g.id)}
            onClick={() => alternar(g.id)}
            className={chip(escolhidos.has(g.id))}
          >
            {g.nome}
            <span className="text-[11px] opacity-80">{g.chamados.length}</span>
          </button>
        ))}
      </div>

      {!visiveis.length ? (
        <p className="text-[13px] text-gray-500 py-6 text-center">Nenhum chamado em aberto neste filtro.</p>
      ) : (
        <div
          className={`grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 items-start gap-3 transition-opacity ${
            carregando ? "opacity-50" : ""
          }`}
        >
          {visiveis.map((g) => (
            <article
              key={g.id}
              aria-label={`Chamados: ${g.nome}`}
              {...alvo("cartao", g.id)}
              className={`min-w-0 rounded-md border overflow-hidden ${
                sobre === `cartao-${g.id}` ? "border-blue-500 ring-2 ring-blue-500" : "border-gray-200"
              }`}
            >
              <header className="flex items-center gap-2 px-3 py-2 bg-gray-50 border-b border-gray-200">
                <h3
                  className={`flex-1 min-w-0 truncate text-[14px] font-bold ${g.id ? "text-gray-800" : "text-red-700"}`}
                  title={g.nome}
                >
                  {g.nome}
                </h3>
                <span className="text-[13px] text-gray-600 whitespace-nowrap">
                  <strong className="text-[16px] text-gray-800 tabular-nums">{g.chamados.length}</strong>{" "}
                  {g.chamados.length === 1 ? "chamado" : "chamados"}
                </span>
              </header>
              {!g.chamados.length ? (
                <p className="px-3 py-4 text-[13px] text-gray-500">Nenhum chamado neste filtro.</p>
              ) : (
                <ul className="max-h-[300px] overflow-y-auto divide-y divide-gray-100">
                  {g.chamados.map((c) => {
                    const p = prioridadeDe(c.prioridade);
                    const s = situacaoDe(c);
                    const atrasado = !c.concluido_em && !!c.visita && c.visita.slice(0, 10) < hoje;
                    return (
                      <li
                        key={c.id}
                        draggable={!parado}
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", c.chamado);
                          setBarraEmCima(e.clientY > window.innerHeight / 2);
                          // Mudar a tela dentro do dragstart cancela o arraste no Chrome.
                          setTimeout(() => setArrastando({ chamado: c, de: g.id }), 0);
                        }}
                        onDragEnd={() => {
                          setArrastando(null);
                          setSobre("");
                        }}
                        className={`transition-opacity ${
                          arrastando?.chamado.id === c.id || salvando === c.id ? "opacity-40" : ""
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => aoAbrir(c)}
                          title="Clique para ver as mensagens; arraste para trocar o técnico"
                          className={`w-full px-3 py-1.5 text-left text-[12px] ${parado ? "" : "cursor-grab"} ${
                            criticoPendente(c)
                              ? `pl-4 bg-red-200 dark:bg-red-900/60 ${BARRA_CRITICO}`
                              : "hover:bg-gray-50"
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <span className="flex-1 min-w-0 truncate font-semibold text-gray-800">
                              {c.assunto?.trim() || "SEM ASSUNTO"}
                            </span>
                            <span
                              className={`px-2 rounded-full border text-[10.5px] font-bold ${
                                p?.classe ?? "bg-white text-gray-700 border-gray-300"
                              }`}
                            >
                              {p?.rotulo ?? c.prioridade}
                            </span>
                          </span>
                          <span className="block truncate text-gray-700">{c.nome || c.login || "—"}</span>
                          <span className="flex flex-wrap gap-x-2 text-[11px] text-gray-500">
                            <span className="font-mono">nº {c.chamado}</span>
                            <span className={`font-semibold ${s.classe}`}>{s.rotulo}</span>
                            {c.visita && (
                              <span className={atrasado ? "font-semibold text-red-700" : ""}>
                                {atrasado ? "atrasado, era até" : "até"} {visitaBr(c.visita)}
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </article>
          ))}
        </div>
      )}

      {arrastando && (
        <div
          role="group"
          aria-label="Soltar em um técnico"
          className={`fixed inset-x-0 z-50 max-h-[40vh] overflow-y-auto border-blue-500 bg-white shadow-xl px-4 py-3 ${
            barraEmCima ? "top-0 border-b-2" : "bottom-0 border-t-2"
          }`}
        >
          <p className="mb-2 text-[13px] font-semibold text-gray-800">
            Solte o chamado nº {arrastando.chamado.chamado} no técnico:
          </p>
          <div className="flex flex-wrap gap-2">
            {tecnicos
              .filter((t) => !arrastando.chamado.tecnicos.some((x) => x.id === t.id))
              .map((t) => (
                <div
                  key={t.id}
                  {...alvo("barra", t.id)}
                  className={`px-3 py-2 rounded-md border text-[13px] font-semibold ${
                    sobre === `barra-${t.id}`
                      ? "border-blue-600 bg-blue-600 text-white dark:bg-blue-600 dark:text-white"
                      : "border-gray-300 bg-gray-50 text-gray-800"
                  }`}
                >
                  {t.nome} <span className="text-[11px] opacity-80">{t.abertos}</span>
                </div>
              ))}
          </div>
        </div>
      )}
    </section>
  );
}
