"use client";

import React, { useRef, useState } from "react";
import type { TecnicoFila } from "./FilaChamadosClient";

type Tecnico = Pick<TecnicoFila, "id" | "nome">;

const LARGURA = 290;
const ALTURA = 400;

/** Lista de técnicos para ticar um ou vários. */
export function ListaTecnicos({
  tecnicos,
  marcados,
  onMudar,
  disabled,
  className = "",
}: {
  tecnicos: Tecnico[];
  marcados: number[];
  onMudar: (ids: number[]) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div role="group" aria-label="Técnicos" className={`overflow-y-auto ${className}`}>
      {tecnicos.map((t) => (
        <label
          key={t.id}
          className="flex items-center gap-2 px-3 py-1 text-[13px] text-gray-800 cursor-pointer hover:bg-gray-100"
        >
          <input
            type="checkbox"
            checked={marcados.includes(t.id)}
            disabled={disabled}
            onChange={(e) =>
              onMudar(e.target.checked ? [...marcados, t.id] : marcados.filter((id) => id !== t.id))
            }
            className="w-4 h-4 shrink-0 accent-blue-600"
          />
          {t.nome}
        </label>
      ))}
    </div>
  );
}

/**
 * Técnicos de um chamado na fila: o botão mostra quem está nele e abre a lista
 * para ticar. Só grava (e avisa quem entrou) no Salvar; clicar fora desiste.
 */
export function CampoTecnicos({
  chamado,
  atuais,
  tecnicos,
  disabled,
  onSalvar,
}: {
  /** Número do chamado. */
  chamado: string;
  atuais: Tecnico[];
  tecnicos: TecnicoFila[];
  disabled: boolean;
  /** false = deu erro (já mostrado); a lista continua aberta. */
  onSalvar: (ids: number[]) => Promise<boolean>;
}) {
  const botao = useRef<HTMLButtonElement>(null);
  // Onde a lista abre; null = fechada. Fixa na janela, para a tabela não cortar.
  const [lugar, setLugar] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const [marcados, setMarcados] = useState<number[]>([]);

  const abrir = () => {
    const r = botao.current!.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, window.innerWidth - LARGURA - 8));
    const cabeEmbaixo = window.innerHeight - r.bottom >= ALTURA + 8 || r.top < window.innerHeight / 2;
    setLugar(
      cabeEmbaixo
        ? { left, top: Math.max(8, Math.min(r.bottom + 2, window.innerHeight - ALTURA - 8)) }
        : { left, bottom: window.innerHeight - r.top + 2 },
    );
    setMarcados(atuais.map((t) => t.id));
  };
  const fechar = () => {
    setLugar(null);
    botao.current?.focus();
  };

  // Técnico que não está mais na lista do MK-Auth continua aparecendo.
  const opcoes = [...atuais.filter((a) => !tecnicos.some((t) => t.id === a.id)), ...tecnicos];
  const igual = marcados.length === atuais.length && atuais.every((t) => marcados.includes(t.id));

  return (
    <>
      <button
        ref={botao}
        type="button"
        aria-label={`Técnicos do chamado ${chamado}: ${atuais.map((t) => t.nome).join(", ") || "nenhum"}`}
        aria-haspopup="dialog"
        aria-expanded={!!lugar}
        title="Escolher um ou mais técnicos"
        disabled={disabled}
        onClick={abrir}
        className={`flex items-center gap-1 w-[180px] min-h-[24px] pl-2 pr-1.5 py-0.5 rounded-md border bg-white text-left text-[12px] disabled:opacity-50 ${
          atuais.length ? "border-gray-300 text-gray-800" : "border-red-500 text-red-700 font-semibold"
        }`}
      >
        <span className="flex-1 min-w-0">
          {atuais.length
            ? atuais.map((t) => (
                <span key={t.id} className="block truncate" title={t.nome}>
                  {t.nome}
                </span>
              ))
            : "Escolha o técnico *"}
        </span>
        <span aria-hidden className="text-[9px]">▼</span>
      </button>

      {lugar && (
        <div className="fixed inset-0 z-50" onClick={() => !disabled && fechar()}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Técnicos do chamado ${chamado}`}
            tabIndex={-1}
            ref={(el) => {
              if (el && !el.contains(document.activeElement)) el.focus();
            }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key === "Escape" && !disabled && fechar()}
            style={{ ...lugar, width: LARGURA, maxHeight: ALTURA }}
            className="fixed flex flex-col rounded-md border border-gray-300 bg-white shadow-xl outline-none"
          >
            <ListaTecnicos
              tecnicos={opcoes}
              marcados={marcados}
              onMudar={setMarcados}
              disabled={disabled}
              className="flex-1 min-h-0 py-1"
            />
            <div className="flex items-center gap-2 px-3 py-2 border-t border-gray-200">
              <span className="flex-1 text-[12px] text-gray-500">
                {marcados.length ? `${marcados.length} marcado${marcados.length > 1 ? "s" : ""}` : "Marque pelo menos um"}
              </span>
              <button
                type="button"
                disabled={disabled}
                onClick={fechar}
                className="h-[28px] px-2 text-[12px] text-gray-600 hover:underline disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={disabled || !marcados.length || igual}
                title="Quem entrar agora no chamado recebe a notificação no aplicativo"
                onClick={async () => {
                  if (await onSalvar(marcados)) setLugar(null);
                }}
                className="h-[28px] px-3 rounded-md bg-blue-600 text-white text-[12px] font-semibold hover:bg-blue-700 disabled:opacity-50 dark:bg-blue-600 dark:text-white"
              >
                {disabled ? "Salvando..." : "Salvar e avisar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
