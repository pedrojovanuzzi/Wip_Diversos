/** As do MK-Auth, na ordem da fila; `valor` é como ele grava. */
export const PRIORIDADES: { valor: string; rotulo: string; classe: string }[] = [
  { valor: "Critica", rotulo: "Crítica", classe: "bg-red-100 text-red-800 border-red-200" },
  { valor: "alta", rotulo: "Alta", classe: "bg-orange-100 text-orange-800 border-orange-200" },
  { valor: "normal", rotulo: "Normal", classe: "bg-blue-50 text-blue-700 border-blue-200" },
  { valor: "baixa", rotulo: "Baixa", classe: "bg-gray-100 text-gray-600 border-gray-200" },
];
export const prioridadeDe = (p: string | null) =>
  PRIORIDADES.find((x) => x.valor.toLowerCase() === (p || "normal").toLowerCase());
