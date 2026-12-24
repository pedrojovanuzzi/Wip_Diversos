"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { useNotification } from "@/lib/NotificationContext";
import type { ChamadoFila } from "./FilaChamadosClient";

interface Mensagem {
  id: number;
  msg: string | null;
  /** "provedor" ou "cliente". */
  tipo: string;
  atendente: string | null;
  /** "aaaa-mm-dd hh:mm" */
  data: string | null;
}

/** As escritas no MK-Auth podem vir em HTML: mostra só o texto. */
const textoDe = (msg: string | null) => {
  const s = msg || "";
  if (!/<\/?[a-z][^>]*>|&[a-z#0-9]+;/i.test(s)) return s.trim();
  const comQuebras = s.replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n");
  return (new DOMParser().parseFromString(comQuebras, "text/html").body.textContent || "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

const dataBr = (s: string | null) =>
  s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}` : "sem data";

/** Janela com as mensagens do chamado e o campo para responder. */
export function MensagensChamado({
  token,
  chamado,
  onFechar,
}: {
  token: string;
  chamado: ChamadoFila;
  onFechar: () => void;
}) {
  const { showError } = useNotification();
  const url = `${process.env.REACT_APP_URL}/chamados/fila/${chamado.id}/mensagens`;
  const [mensagens, setMensagens] = useState<Mensagem[] | null>(null);
  const [erro, setErro] = useState("");
  const [resposta, setResposta] = useState("");
  const [enviando, setEnviando] = useState(false);
  const fim = useRef<HTMLDivElement>(null);

  const carregar = useCallback(async () => {
    try {
      const { data } = await axios.get(url, { headers: { Authorization: `Bearer ${token}` } });
      setMensagens(data.mensagens ?? []);
      setErro("");
    } catch (e: any) {
      setErro(e?.response?.data?.message || "Erro ao buscar as mensagens.");
    }
  }, [url, token]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  // Abre (e fica) na mensagem mais nova, que é a última.
  useEffect(() => {
    fim.current?.scrollIntoView({ block: "end" });
  }, [mensagens]);

  const responder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resposta.trim()) return;
    setEnviando(true);
    try {
      await axios.post(
        url,
        { mensagem: resposta.trim() },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      setResposta("");
      await carregar();
    } catch (e: any) {
      showError(e?.response?.data?.message || "Erro ao responder o chamado.");
    } finally {
      setEnviando(false);
    }
  };

  // Clicar fora não joga fora uma resposta já começada.
  const podeFechar = !enviando && !resposta.trim();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"
      onClick={() => podeFechar && onFechar()}
      onKeyDown={(e) => e.key === "Escape" && podeFechar && onFechar()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="titulo-mensagens"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[640px] max-h-[92vh] flex flex-col bg-white rounded-lg border border-gray-200 shadow-xl p-4 text-[14px] text-gray-800"
      >
        <h2 id="titulo-mensagens" className="text-[17px] font-bold">
          Chamado nº {chamado.chamado}
        </h2>
        <p className="text-[13px] text-gray-500 mb-3">
          {chamado.assunto || "—"} · {chamado.nome || chamado.login || "—"}
        </p>

        <div className="flex-1 min-h-[120px] overflow-y-auto flex flex-col gap-2 pr-1">
          {erro ? (
            <p className="text-red-700">{erro}</p>
          ) : !mensagens ? (
            <p className="text-gray-500">Carregando...</p>
          ) : mensagens.length === 0 ? (
            <p className="text-gray-500">Nenhuma mensagem neste chamado.</p>
          ) : (
            mensagens.map((m) => {
              const cliente = m.tipo !== "provedor";
              return (
                <div
                  key={m.id}
                  className={`max-w-[88%] rounded-lg border px-3 py-2 ${
                    cliente
                      ? "self-start bg-gray-100 border-gray-200"
                      : "self-end bg-blue-50 border-blue-200"
                  }`}
                >
                  <p className="text-[12px] text-gray-500 mb-0.5">
                    <span className="font-bold text-gray-700">
                      {cliente ? "Cliente" : m.atendente || "Provedor"}
                    </span>{" "}
                    · {dataBr(m.data)}
                  </p>
                  <p className="whitespace-pre-wrap break-words text-gray-800">
                    {textoDe(m.msg) || "(sem texto)"}
                  </p>
                </div>
              );
            })
          )}
          <div ref={fim} />
        </div>

        <form onSubmit={responder} className="mt-3 pt-3 border-t border-gray-200">
          <label className="block text-[13px] font-semibold mb-1" htmlFor="resposta-chamado">
            Responder
          </label>
          <textarea
            id="resposta-chamado"
            autoFocus
            required
            rows={3}
            maxLength={10000}
            value={resposta}
            onChange={(e) => setResposta(e.target.value)}
            disabled={enviando}
            placeholder="A resposta fica gravada no chamado, no MK-Auth (emojis são retirados)"
            className="w-full px-3 py-2 rounded-md border border-gray-300 bg-white text-gray-800 text-[14px]"
          />
          <div className="flex justify-end gap-2 mt-2">
            <button
              type="button"
              disabled={enviando}
              onClick={onFechar}
              className="h-[36px] px-4 rounded-md border border-gray-300 bg-white text-gray-700 font-semibold hover:bg-gray-50 disabled:opacity-50"
            >
              Sair
            </button>
            <button
              type="submit"
              disabled={enviando || !resposta.trim()}
              className="h-[36px] px-4 rounded-md bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 dark:bg-blue-600 dark:text-white"
            >
              {enviando ? "Enviando..." : "Responder"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
