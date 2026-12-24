"use client";

import React, { useState } from "react";

const OUTRO = "__outro__";

/**
 * Select com os assuntos já usados no MK-Auth. "Outro (digitar)" troca pelo
 * campo de texto, para um assunto que ainda não existe.
 */
export function CampoAssunto({
  assuntos,
  valor,
  onMudar,
  className,
  ...resto
}: {
  assuntos: string[];
  valor: string;
  onMudar: (valor: string) => void;
  className: string;
  id?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  "aria-label"?: string;
}) {
  const [digitando, setDigitando] = useState(false);
  // O assunto que o chamado já tinha entra na lista mesmo se for raro.
  const [inicial] = useState(valor);
  const opcoes =
    inicial && !assuntos.includes(inicial) ? [inicial, ...assuntos] : assuntos;

  if (digitando) {
    return (
      <>
        <input
          {...resto}
          type="text"
          required
          autoFocus
          maxLength={255}
          value={valor}
          onChange={(e) => onMudar(e.target.value)}
          placeholder="Digite o assunto"
          className={`${className} uppercase`}
        />
        <button
          type="button"
          onClick={() => {
            setDigitando(false);
            onMudar(inicial);
          }}
          className="self-start text-[12px] text-blue-700 hover:underline"
        >
          voltar para a lista
        </button>
      </>
    );
  }
  return (
    <select
      {...resto}
      required
      value={valor}
      onChange={(e) => {
        if (e.target.value === OUTRO) {
          setDigitando(true);
          onMudar("");
        } else onMudar(e.target.value);
      }}
      className={`${className} cursor-pointer`}
    >
      <option value="">Escolha o assunto</option>
      {opcoes.map((a) => (
        <option key={a} value={a}>
          {a}
        </option>
      ))}
      <option value={OUTRO}>Outro (digitar)...</option>
    </select>
  );
}
