"use client";

import React, { useState } from "react";
import axios from "axios";
import { BsPencil, BsPlusLg, BsTrash } from "react-icons/bs";

/**
 * Fornecedores do crédito de CBS/IBS.
 *
 * O contas a pagar do MKAuth não tem cadastro de fornecedor: ele é
 * reconhecido pelo trecho do nome no histórico ou no plano de contas. O
 * crédito do fornecedor vence o do plano; o regime diz se ele passa crédito
 * cheio ou só a CBS de dentro do DAS.
 */

export interface FornecedorApurado {
  id: number;
  nome: string;
  contem: string;
  credito: string | null;
  regime: string | null;
  creditoIcms: boolean | null;
  observacao: string | null;
  valor: number;
  lancamentos: number;
  planos: string[];
}

export const REGIMES: { id: string; rotulo: string; dica: string }[] = [
  {
    id: "regime_normal",
    rotulo: "Regime normal",
    dica: "Lucro Presumido/Real: destaca CBS/IBS cheio na nota.",
  },
  {
    id: "simples_hibrido",
    rotulo: "Simples híbrido",
    dica: "Do Simples, mas recolhe CBS/IBS por fora: passa crédito cheio.",
  },
  {
    id: "simples",
    rotulo: "Simples",
    dica: "Só passa a CBS que está dentro do DAS dele: crédito pequeno.",
  },
  {
    id: "sem_nota",
    rotulo: "Sem nota / pessoa física",
    dica: "Não passa crédito nenhum.",
  },
];

type Rascunho = {
  id?: number;
  nome: string;
  contem: string;
  credito: string;
  regime: string;
  creditoIcms: string;
  observacao: string;
};

const vazio: Rascunho = {
  nome: "",
  contem: "",
  credito: "",
  regime: "",
  creditoIcms: "",
  observacao: "",
};

const campo =
  "mt-1 w-full rounded border border-gray-300 bg-white p-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500";

export default function Fornecedores({
  fornecedores,
  creditos,
  base,
  headers,
  brl,
  aoSalvar,
  avisar,
}: {
  fornecedores: FornecedorApurado[];
  creditos: { id: string; rotulo: string }[];
  base: string | undefined;
  headers: Record<string, string>;
  brl: (v: number) => string;
  aoSalvar: () => void;
  avisar: (texto: string, tipo: "ok" | "erro") => void;
}) {
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);
  const [salvando, setSalvando] = useState(false);

  const rotuloCredito = (id: string | null) =>
    creditos.find((c) => c.id === id)?.rotulo ?? "Depende / a definir";
  const rotuloRegime = (id: string | null) =>
    REGIMES.find((r) => r.id === id)?.rotulo ?? "Não informado";

  const editar = (f: FornecedorApurado) =>
    setRascunho({
      id: f.id,
      nome: f.nome,
      contem: f.contem,
      credito: f.credito ?? "",
      regime: f.regime ?? "",
      creditoIcms: f.creditoIcms === null ? "" : String(f.creditoIcms),
      observacao: f.observacao ?? "",
    });

  async function salvar() {
    if (!rascunho) return;
    setSalvando(true);
    try {
      await axios.post(
        `${base}/codef/fornecedores`,
        {
          ...rascunho,
          credito: rascunho.credito || null,
          regime: rascunho.regime || null,
          creditoIcms: rascunho.creditoIcms || null,
        },
        { headers },
      );
      setRascunho(null);
      avisar("Fornecedor salvo.", "ok");
      aoSalvar();
    } catch (e: any) {
      avisar(e?.response?.data?.message || "Erro ao salvar o fornecedor.", "erro");
    } finally {
      setSalvando(false);
    }
  }

  async function remover(f: FornecedorApurado) {
    if (!window.confirm(`Apagar o fornecedor "${f.nome}"?`)) return;
    try {
      await axios.delete(`${base}/codef/fornecedores/${f.id}`, { headers });
      avisar("Fornecedor apagado.", "ok");
      aoSalvar();
    } catch (e: any) {
      avisar(e?.response?.data?.message || "Erro ao apagar o fornecedor.", "erro");
    }
  }

  const mudar = (chave: keyof Rascunho) => (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => setRascunho((r) => (r ? { ...r, [chave]: e.target.value } : r));

  return (
    <div className="border-t border-gray-200">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <p className="max-w-3xl text-xs text-gray-500">
          O fornecedor é reconhecido pelo trecho do nome no histórico ou no
          plano de contas (vários trechos separados por vírgula). O crédito
          dele vence o do plano. Fornecedor do Simples sem o híbrido passa só a
          CBS de dentro do DAS: o crédito real é bem menor que a categoria
          sugere.
        </p>
        <button
          onClick={() => setRascunho({ ...vazio })}
          className="flex items-center gap-2 rounded bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          <BsPlusLg />
          Novo fornecedor
        </button>
      </div>

      {rascunho && (
        <div className="mx-4 mb-4 rounded-lg border border-indigo-200 bg-indigo-50 p-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-sm">
              <span className="text-gray-600">Fornecedor</span>
              <input
                value={rascunho.nome}
                onChange={mudar("nome")}
                maxLength={120}
                placeholder="MPT Cable (fibra óptica)"
                className={campo}
              />
            </label>
            <label className="text-sm">
              <span className="text-gray-600">Reconhecido por</span>
              <input
                value={rascunho.contem}
                onChange={mudar("contem")}
                maxLength={255}
                placeholder="MPT CABLE, MPTCABLE"
                className={campo}
              />
            </label>
            <label className="text-sm">
              <span className="text-gray-600">Crédito CBS/IBS</span>
              <select
                value={rascunho.credito}
                onChange={mudar("credito")}
                className={campo}
              >
                <option value="">Depende / a definir (vale o do plano)</option>
                {creditos.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.rotulo}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-600">Regime do fornecedor</span>
              <select
                value={rascunho.regime}
                onChange={mudar("regime")}
                title={REGIMES.find((r) => r.id === rascunho.regime)?.dica}
                className={campo}
              >
                <option value="">Não informado</option>
                {REGIMES.map((r) => (
                  <option key={r.id} value={r.id} title={r.dica}>
                    {r.rotulo}
                  </option>
                ))}
              </select>
            </label>
            <label
              className="text-sm"
              title="Se a WIP sair do Simples: bem da rede (1/48 por mês) e telecom dão crédito de ICMS."
            >
              <span className="text-gray-600">Crédito de ICMS</span>
              <select
                value={rascunho.creditoIcms}
                onChange={mudar("creditoIcms")}
                className={campo}
              >
                <option value="">Não avaliado</option>
                <option value="true">Sim</option>
                <option value="false">Não</option>
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-600">Observação</span>
              <input
                value={rascunho.observacao}
                onChange={mudar("observacao")}
                maxLength={500}
                className={campo}
              />
            </label>
          </div>
          <div className="mt-3 flex gap-2">
            <button
              onClick={salvar}
              disabled={salvando}
              className="rounded bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:bg-gray-400"
            >
              {salvando ? "Salvando…" : "Salvar fornecedor"}
            </button>
            <button
              onClick={() => setRascunho(null)}
              className="rounded border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="min-w-[72rem] text-sm">
          <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-3 py-2 text-left">Fornecedor</th>
              <th className="px-3 py-2 text-left">Crédito CBS/IBS</th>
              <th className="px-3 py-2 text-left">Regime</th>
              <th className="px-3 py-2 text-left">ICMS</th>
              <th className="px-3 py-2 text-right">Valor no ano</th>
              <th className="px-3 py-2 text-left">Observação</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {fornecedores.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-gray-500">
                  Nenhum fornecedor cadastrado.
                </td>
              </tr>
            )}
            {fornecedores.map((f) => (
              <tr key={f.id} className="border-t border-gray-100 align-top">
                <td className="px-3 py-2">
                  <p className="font-medium text-gray-800">{f.nome}</p>
                  <p className="text-xs text-gray-400">
                    reconhece: {f.contem}
                    {f.planos.length > 0 && ` · planos: ${f.planos.join(", ")}`}
                  </p>
                </td>
                <td className="px-3 py-2 text-gray-700">
                  {rotuloCredito(f.credito)}
                </td>
                <td className="px-3 py-2">
                  <span
                    title={REGIMES.find((r) => r.id === f.regime)?.dica}
                    className={
                      f.regime === "simples" || f.regime === "sem_nota"
                        ? "rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800"
                        : "text-gray-700"
                    }
                  >
                    {rotuloRegime(f.regime)}
                  </span>
                </td>
                <td className="px-3 py-2 text-gray-700">
                  {f.creditoIcms === null ? "—" : f.creditoIcms ? "Sim" : "Não"}
                </td>
                <td className="px-3 py-2 text-right text-gray-700">
                  {f.lancamentos ? (
                    brl(f.valor)
                  ) : (
                    <span
                      className="text-xs text-amber-700"
                      title="Nenhum lançamento do ano tem esse trecho no histórico ou no plano. Confira como o nome está escrito no MKAuth."
                    >
                      não encontrado
                    </span>
                  )}
                </td>
                <td className="max-w-md px-3 py-2 text-xs text-gray-500">
                  {f.observacao || "—"}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  <button
                    onClick={() => editar(f)}
                    title="Editar"
                    className="rounded p-1.5 text-gray-500 hover:bg-gray-100 hover:text-indigo-600"
                  >
                    <BsPencil />
                  </button>
                  <button
                    onClick={() => remover(f)}
                    title="Apagar"
                    className="rounded p-1.5 text-gray-500 hover:bg-gray-100 hover:text-red-600"
                  >
                    <BsTrash />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
