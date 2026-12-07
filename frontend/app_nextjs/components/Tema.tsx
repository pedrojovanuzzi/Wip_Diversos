"use client";

import React, { createContext, useContext, useMemo, useState } from "react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import { FaMoon, FaSun } from "react-icons/fa";
import { COOKIE_TEMA, type Tema } from "@/lib/tema";

/**
 * Tema claro/escuro do app.
 *
 * A escolha fica no cookie `tema` (e não só no localStorage) porque o layout
 * lê o cookie no servidor e já manda o <html class="dark">: a página não
 * pisca branca antes de escurecer. As cores do escuro saem do plugin
 * tailwind.tema-escuro.ts; as telas com MUI trocam pelo ThemeProvider daqui.
 */
interface TemaContexto {
  tema: Tema;
  alternar: () => void;
}

const Contexto = createContext<TemaContexto>({
  tema: "claro",
  alternar: () => {},
});

export const useTema = () => useContext(Contexto);

export function TemaProvider({
  temaInicial,
  children,
}: {
  temaInicial: Tema;
  children: React.ReactNode;
}) {
  const [tema, setTema] = useState<Tema>(temaInicial);

  const alternar = () => {
    const novo: Tema = tema === "escuro" ? "claro" : "escuro";
    setTema(novo);
    document.documentElement.classList.toggle("dark", novo === "escuro");
    // Um ano; vale para o site inteiro.
    document.cookie = `${COOKIE_TEMA}=${novo}; path=/; max-age=31536000; samesite=lax`;
  };

  const temaMui = useMemo(
    () =>
      createTheme({
        palette:
          tema === "escuro"
            ? {
                mode: "dark",
                background: { default: "#12161c", paper: "#1f2630" },
              }
            : { mode: "light" },
      }),
    [tema],
  );

  return (
    <Contexto.Provider value={{ tema, alternar }}>
      <ThemeProvider theme={temaMui}>{children}</ThemeProvider>
    </Contexto.Provider>
  );
}

/**
 * Atalho redondo ao lado do sino de notificações (canto superior direito),
 * no mesmo estilo dele: troca o tema sem abrir o menu.
 */
export function IconeTema() {
  const { tema, alternar } = useTema();
  const escuro = tema === "escuro";
  const texto = escuro ? "Mudar para o tema claro" : "Mudar para o tema escuro";
  return (
    <button
      type="button"
      onClick={alternar}
      title={texto}
      aria-label={texto}
      className="fixed right-[4.25rem] top-4 z-50 flex size-11 items-center justify-center rounded-full bg-stone-800 text-white shadow-lg transition hover:bg-stone-700"
    >
      {escuro ? (
        <FaSun className="size-5 text-amber-300" />
      ) : (
        <FaMoon className="size-5 text-sky-300" />
      )}
    </button>
  );
}

/** Botão do menu que troca entre o tema claro e o escuro. */
export function BotaoTema({ className = "" }: { className?: string }) {
  const { tema, alternar } = useTema();
  const escuro = tema === "escuro";
  return (
    <button
      type="button"
      onClick={alternar}
      className={className}
      title={escuro ? "Mudar para o tema claro" : "Mudar para o tema escuro"}
      aria-label={
        escuro ? "Mudar para o tema claro" : "Mudar para o tema escuro"
      }
    >
      {escuro ? (
        <FaSun className="size-4 text-amber-300" />
      ) : (
        <FaMoon className="size-4 text-sky-300" />
      )}
      <span>{escuro ? "Tema claro" : "Tema escuro"}</span>
    </button>
  );
}
