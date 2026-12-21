"use client";

import React, { useEffect, useState } from "react";
import axios from "axios";
import { useNotification } from "@/lib/NotificationContext";
import type { TecnicoFila } from "./FilaChamadosClient";

interface ClienteBusca {
  login: string;
  nome: string;
  ativo: boolean;
}

const PRIORIDADES = [
  { valor: "baixa", rotulo: "Baixa" },
  { valor: "normal", rotulo: "Normal" },
  { valor: "alta", rotulo: "Alta" },
  { valor: "Critica", rotulo: "Crítica" },
];

const campo =
  "w-full h-[38px] px-3 rounded-md border border-gray-300 bg-white text-gray-800 text-[14px]";
const rotulo = "block text-[13px] font-semibold mb-1";

/** Janela para abrir um chamado novo no MK-Auth. */
export function NovoChamado({
  token,
  tecnicos,
  assuntos,
  onFechar,
  onCriado,
}: {
  token: string;
  tecnicos: TecnicoFila[];
  assuntos: string[];
  onFechar: () => void;
  onCriado: (numero: string) => void;
}) {
  const { showError } = useNotification();
  const headers = { Authorization: `Bearer ${token}` };

  const [busca, setBusca] = useState("");
  const [resultados, setResultados] = useState<ClienteBusca[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [cliente, setCliente] = useState<ClienteBusca | null>(null);
  const [assunto, setAssunto] = useState("");
  const [mensagem, setMensagem] = useState("");
  const [prioridade, setPrioridade] = useState("normal");
  const [tecnico, setTecnico] = useState(0);
  const [visita, setVisita] = useState("");
  const [enviando, setEnviando] = useState(false);

  // Busca o cliente enquanto digita (espera 300 ms parar de digitar).
  useEffect(() => {
    if (cliente || busca.trim().length < 2) {
      setResultados([]);
      setBuscando(false);
      return;
    }
    let cancelado = false;
    // Já mostra "Buscando..." durante a espera, não "Nenhum cliente".
    setBuscando(true);
    const t = setTimeout(async () => {
      try {
        const { data } = await axios.get(`${process.env.REACT_APP_URL}/chamados/fila/clientes`, {
          params: { busca: busca.trim() },
          headers,
        });
        if (!cancelado) setResultados(data.clientes ?? []);
      } catch (e: any) {
        if (!cancelado) showError(e?.response?.data?.message || "Erro ao buscar clientes.");
      } finally {
        if (!cancelado) setBuscando(false);
      }
    }, 300);
    return () => {
      cancelado = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busca, cliente]);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cliente) {
      showError("Escolha o cliente.");
      return;
    }
    setEnviando(true);
    try {
      const { data } = await axios.post(
        `${process.env.REACT_APP_URL}/chamados/fila`,
        {
          login: cliente.login,
          assunto: assunto.trim(),
          mensagem: mensagem.trim(),
          prioridade,
          tecnico,
          ...(visita ? { visita } : {}),
        },
        { headers },
      );
      onCriado(data.chamado);
    } catch (e: any) {
      showError(e?.response?.data?.message || "Erro ao abrir o chamado.");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"
      onClick={() => !enviando && onFechar()}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="titulo-novo"
        onClick={(e) => e.stopPropagation()}
        onSubmit={enviar}
        onKeyDown={(e) => e.key === "Escape" && !enviando && onFechar()}
        className="w-full max-w-[560px] max-h-[95vh] overflow-y-auto bg-white rounded-lg border border-gray-200 shadow-xl p-4 text-[14px] text-gray-800"
      >
        <h2 id="titulo-novo" className="text-[17px] font-bold mb-3">
          Novo chamado
        </h2>

        {/* Cliente */}
        <div className="mb-3">
          <label className={rotulo} htmlFor="novo-cliente">
            Cliente (PPPoE ou nome)
          </label>
          {cliente ? (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-md border border-blue-200 bg-blue-50">
              <span className="min-w-0">
                <span className="block font-semibold truncate">{cliente.nome}</span>
                <span className="block font-mono text-[12px] text-gray-600">{cliente.login}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setCliente(null);
                  setBusca("");
                }}
                className="text-[13px] text-blue-700 hover:underline shrink-0"
              >
                trocar
              </button>
            </div>
          ) : (
            <>
              <input
                id="novo-cliente"
                autoFocus
                autoComplete="off"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="digite pelo menos 2 letras"
                className={campo}
              />
              {(buscando || resultados.length > 0 || busca.trim().length >= 2) && (
                <ul className="mt-1 max-h-[220px] overflow-y-auto rounded-md border border-gray-200 divide-y divide-gray-100">
                  {buscando && <li className="px-3 py-2 text-[13px] text-gray-500">Buscando...</li>}
                  {!buscando && resultados.length === 0 && (
                    <li className="px-3 py-2 text-[13px] text-gray-500">Nenhum cliente encontrado.</li>
                  )}
                  {!buscando &&
                    resultados.map((c) => (
                      <li key={c.login}>
                        <button
                          type="button"
                          onClick={() => setCliente(c)}
                          className="w-full text-left px-3 py-2 hover:bg-gray-50"
                        >
                          <span className="block font-semibold">
                            {c.nome}
                            {!c.ativo && (
                              <span className="ml-2 text-[11px] font-normal text-gray-500">desativado</span>
                            )}
                          </span>
                          <span className="block font-mono text-[12px] text-gray-600">{c.login}</span>
                        </button>
                      </li>
                    ))}
                </ul>
              )}
            </>
          )}
        </div>

        <div className="mb-3">
          <label className={rotulo} htmlFor="novo-assunto">
            Assunto
          </label>
          <input
            id="novo-assunto"
            required
            maxLength={255}
            list="novo-assuntos"
            value={assunto}
            onChange={(e) => setAssunto(e.target.value)}
            placeholder="ex.: SEM CONEXAO"
            className={`${campo} uppercase`}
          />
          <datalist id="novo-assuntos">
            {assuntos.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
        </div>

        <div className="mb-3">
          <label className={rotulo} htmlFor="novo-mensagem">
            Descrição
          </label>
          <textarea
            id="novo-mensagem"
            required
            rows={4}
            maxLength={10000}
            value={mensagem}
            onChange={(e) => setMensagem(e.target.value)}
            placeholder="O que o cliente relatou / o que precisa ser feito"
            className="w-full px-3 py-2 rounded-md border border-gray-300 bg-white text-gray-800 text-[14px]"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
          <div>
            <label className={rotulo} htmlFor="novo-prioridade">
              Prioridade
            </label>
            <select
              id="novo-prioridade"
              value={prioridade}
              onChange={(e) => setPrioridade(e.target.value)}
              className={campo}
            >
              {PRIORIDADES.map((p) => (
                <option key={p.valor} value={p.valor}>
                  {p.rotulo}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={rotulo} htmlFor="novo-tecnico">
              Técnico
            </label>
            <select
              id="novo-tecnico"
              value={tecnico}
              onChange={(e) => setTecnico(Number(e.target.value))}
              className={campo}
            >
              <option value={0}>sem técnico</option>
              {tecnicos.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nome}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className={rotulo} htmlFor="novo-visita">
              Data de visita <span className="font-normal text-gray-500">(vazio = agora)</span>
            </label>
            <input
              id="novo-visita"
              type="datetime-local"
              value={visita}
              onChange={(e) => setVisita(e.target.value)}
              className={campo}
            />
          </div>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 mt-4">
          <button
            type="button"
            disabled={enviando}
            onClick={onFechar}
            className="h-[38px] px-4 rounded-md border border-gray-300 bg-white text-gray-700 font-semibold hover:bg-gray-50 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={enviando || !cliente || !assunto.trim() || !mensagem.trim()}
            className="h-[38px] px-4 rounded-md bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 dark:bg-blue-600 dark:text-white"
          >
            {enviando ? "Abrindo..." : "Abrir chamado"}
          </button>
        </div>
      </form>
    </div>
  );
}
