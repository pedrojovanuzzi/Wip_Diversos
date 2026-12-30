"use client";

import React, { useEffect, useState } from "react";
import axios from "axios";
import { useNotification } from "@/lib/NotificationContext";
import type { ChamadoFila } from "./FilaChamadosClient";

/** Último aviso mandado ao cliente pelo WhatsApp. */
export interface AvisoChamado {
  numero: string;
  situacao: string;
  erro: string | null;
  /** "aaaa-mm-dd hh:mm" */
  em: string;
  por: string;
}

export const SITUACAO_AVISO: Record<string, string> = {
  enviando: "Enviando",
  enviado: "Enviado",
  entregue: "Entregue",
  lido: "Lido",
  falhou: "Falhou",
};

const dataBr = (s: string) =>
  `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}`;

/** 5514999998888 -> (14) 99999-8888 */
const numeroBr = (n: string) =>
  n.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");

/** Janela com a prévia do aviso por WhatsApp e o botão de enviar. */
export function AvisarCliente({
  token,
  chamado,
  onFechar,
  onEnviado,
}: {
  token: string;
  chamado: ChamadoFila;
  onFechar: () => void;
  onEnviado: () => void;
}) {
  const { showError } = useNotification();
  const url = `${process.env.REACT_APP_URL}/chamados/fila/${chamado.id}/aviso`;
  const [previa, setPrevia] = useState<{
    texto: string;
    numero: string;
    ultimo: AvisoChamado | null;
  } | null>(null);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    let vale = true;
    axios
      .get(url, { headers: { Authorization: `Bearer ${token}` } })
      .then(({ data }) => vale && setPrevia(data))
      .catch((e) => vale && setErro(e?.response?.data?.message || "Erro ao montar o aviso."));
    return () => {
      vale = false;
    };
  }, [url, token]);

  const ultimo = previa?.ultimo ?? null;
  const jaAvisado = !!ultimo && ultimo.situacao !== "falhou";

  const enviar = async () => {
    setEnviando(true);
    try {
      await axios.post(
        url,
        { reenviar: jaAvisado },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      onEnviado();
    } catch (e: any) {
      showError(e?.response?.data?.message || "Erro ao avisar o cliente.");
      setEnviando(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"
      onClick={() => !enviando && onFechar()}
      onKeyDown={(e) => e.key === "Escape" && !enviando && onFechar()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="titulo-aviso"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[520px] max-h-[92vh] overflow-y-auto bg-white rounded-lg border border-gray-200 shadow-xl p-4 text-[14px] text-gray-800"
      >
        <h2 id="titulo-aviso" className="text-[17px] font-bold">
          Avisar cliente pelo WhatsApp
        </h2>
        <p className="text-[13px] text-gray-500 mb-3">
          Chamado nº {chamado.chamado} · {chamado.nome || chamado.login || "—"}
        </p>

        {erro ? (
          <p className="text-red-700">{erro}</p>
        ) : !previa ? (
          <p className="text-gray-500">Carregando...</p>
        ) : (
          <>
            {ultimo && (
              <p
                className={`mb-3 rounded-md border px-3 py-2 text-[13px] ${
                  jaAvisado
                    ? "border-amber-200 bg-amber-50 text-amber-800"
                    : "border-red-200 bg-red-50 text-red-800"
                }`}
              >
                {jaAvisado
                  ? `Já avisado em ${dataBr(ultimo.em)}, por ${ultimo.por}. Situação: ${SITUACAO_AVISO[ultimo.situacao] ?? ultimo.situacao}.`
                  : `O envio de ${dataBr(ultimo.em)} falhou${ultimo.erro ? `: ${ultimo.erro}` : "."}`}
              </p>
            )}
            <p className="text-[13px] mb-1">
              Para: <strong>{numeroBr(previa.numero)}</strong>
            </p>
            <p className="whitespace-pre-wrap break-words rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-gray-800">
              {previa.texto}
            </p>
            <p className="mt-3 text-[13px] text-gray-600">
              Confira antes de enviar: em falta de pagamento, a Anatel prevê 60 dias de suspensão
              antes do cancelamento, com aviso prévio.
            </p>
          </>
        )}

        <div className="flex justify-end gap-2 mt-3">
          <button
            type="button"
            autoFocus
            disabled={enviando}
            onClick={onFechar}
            className="h-[36px] px-4 rounded-md border border-gray-300 bg-white text-gray-700 font-semibold hover:bg-gray-50 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={enviando || !previa}
            onClick={enviar}
            className="h-[36px] px-4 rounded-md bg-green-600 text-white font-semibold hover:bg-green-700 disabled:opacity-50 dark:bg-green-700 dark:text-white"
          >
            {enviando ? "Enviando..." : jaAvisado ? "Enviar de novo" : "Enviar aviso"}
          </button>
        </div>
      </div>
    </div>
  );
}
