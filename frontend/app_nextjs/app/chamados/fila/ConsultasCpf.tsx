"use client";

import React from "react";

export interface TotalConsultasCpf {
  /** AAAA-MM */
  mes: string;
  total: number;
  bot: number;
  web: number;
  manuais: number;
  falhas: number;
}

const MESES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

const nomeDoMes = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return `${MESES[m - 1]} de ${a}`;
};

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/**
 * Linha com quantas consultas de CPF (Consult Center) foram feitas no mês
 * escolhido. O mês fica na URL (`?consultas=AAAA-MM`); sem ele, o mês atual.
 */
export function ConsultasCpf({
  dados,
  erro,
  mes,
  mesAtual,
  aoMudarMes,
}: {
  dados: TotalConsultasCpf | null;
  erro: string;
  mes: string;
  mesAtual: string;
  aoMudarMes: (mes: string) => void;
}) {
  const detalhes: string[] = [];
  if (dados?.total) {
    detalhes.push(`${dados.bot} pelo bot`, `${dados.web} pela web`);
    if (dados.manuais) detalhes.push(plural(dados.manuais, "manual", "manuais"));
    if (dados.falhas) detalhes.push(plural(dados.falhas, "falhou", "falharam"));
  }

  return (
    <section className="bg-white rounded-lg border border-gray-200 shadow-sm px-3 sm:px-4 py-3 mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[14px]">
      <p className="flex-1 min-w-[240px] text-gray-800">
        {erro ? (
          <span className="text-red-600">{erro}</span>
        ) : (
          <>
            Consultas de CPF em <strong>{nomeDoMes(mes)}</strong>:{" "}
            <strong className="tabular-nums">{dados?.total ?? 0}</strong>
            {detalhes.length > 0 && (
              <span className="text-gray-500"> ({detalhes.join(", ")})</span>
            )}
          </>
        )}
      </p>
      <label className="flex items-center gap-2 text-[13px] text-gray-600">
        Mês
        <input
          type="month"
          value={mes}
          max={mesAtual}
          onChange={(e) => e.target.value && aoMudarMes(e.target.value)}
          className="border border-gray-300 rounded-md px-2 py-1 bg-white text-gray-800 dark:[color-scheme:dark]"
        />
      </label>
      {mes !== mesAtual && (
        <button
          type="button"
          onClick={() => aoMudarMes("")}
          className="text-[13px] font-semibold text-blue-700 hover:underline"
        >
          Mês atual
        </button>
      )}
    </section>
  );
}
