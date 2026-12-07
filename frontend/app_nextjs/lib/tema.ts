/**
 * Constantes do tema, fora do components/Tema.tsx de propósito: aquele é
 * "use client", e o layout (servidor) que importasse uma constante de lá
 * receberia uma referência de componente em vez do texto.
 */
export type Tema = "claro" | "escuro";

/** Cookie com a escolha do tema ("claro" | "escuro"). */
export const COOKIE_TEMA = "tema";
