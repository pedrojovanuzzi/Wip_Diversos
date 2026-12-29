"use client";

import React from "react";
import type { ChamadoFila } from "./FilaChamadosClient";

/** Janela com o endereço completo do cliente do chamado. */
export function EnderecoChamado({ chamado, onFechar }: { chamado: ChamadoFila; onFechar: () => void }) {
  const enderecos = chamado.enderecos ?? [];
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"
      onClick={onFechar}
      onKeyDown={(e) => e.key === "Escape" && onFechar()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="titulo-endereco"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] max-h-[92vh] overflow-y-auto bg-white rounded-lg border border-gray-200 shadow-xl p-4 text-[14px] text-gray-800"
      >
        <h2 id="titulo-endereco" className="text-[17px] font-bold">
          Endereço do cliente
        </h2>
        <p className="text-[13px] text-gray-500 mb-3">
          {[chamado.nome, chamado.login].filter(Boolean).join(" · ") || "—"}
        </p>

        {enderecos.length === 0 && <p className="text-gray-500">Sem endereço no cadastro.</p>}
        {enderecos.map((e) => (
          <div key={e.rotulo} className="mb-3">
            <h3 className="text-[12px] font-semibold text-gray-500">{e.rotulo}</h3>
            <p className="whitespace-pre-line break-words select-text">{e.texto}</p>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.busca)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[13px] text-blue-700 hover:underline"
            >
              Abrir no mapa
            </a>
          </div>
        ))}

        <div className="flex justify-end mt-3">
          <button
            type="button"
            autoFocus
            onClick={onFechar}
            className="h-[36px] px-4 rounded-md border border-gray-300 bg-white text-gray-700 font-semibold hover:bg-gray-50"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
