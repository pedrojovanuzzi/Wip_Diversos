/** As do MK-Auth, na ordem da fila; `valor` é como ele grava. */
export const PRIORIDADES: { valor: string; rotulo: string; classe: string }[] = [
  { valor: "Critica", rotulo: "Crítica", classe: "bg-red-600 text-white border-red-600 uppercase dark:bg-red-600 dark:text-white dark:border-red-500" },
  { valor: "alta", rotulo: "Alta", classe: "bg-orange-100 text-orange-800 border-orange-200" },
  { valor: "normal", rotulo: "Normal", classe: "bg-blue-50 text-blue-700 border-blue-200" },
  { valor: "baixa", rotulo: "Baixa", classe: "bg-gray-100 text-gray-600 border-gray-200" },
];
export const prioridadeDe = (p: string | null) =>
  PRIORIDADES.find((x) => x.valor.toLowerCase() === (p || "normal").toLowerCase());

/** Crítico que ainda não foi concluído: a tela destaca para ser visto de longe. */
export const criticoPendente = (c: { prioridade: string | null; concluido_em?: string | null }) =>
  !c.concluido_em && prioridadeDe(c.prioridade)?.valor === "Critica";
/** Barra vermelha na lateral esquerda do chamado crítico. */
export const BARRA_CRITICO = "shadow-[inset_6px_0_0_#dc2626] dark:shadow-[inset_6px_0_0_#ef4444]";
