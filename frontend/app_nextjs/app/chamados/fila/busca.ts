import type { ChamadoFila } from "./FilaChamadosClient";

/** Minúsculas e sem acento, para "jose" achar "José". */
const simples = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * Chamados que têm todas as palavras digitadas, em qualquer ordem, no nome,
 * PPPoE, endereço, assunto ou número do chamado. Sem texto, devolve todos.
 */
export function buscarNaFila(chamados: ChamadoFila[], texto: string): ChamadoFila[] {
  const palavras = simples(texto).split(/\s+/).filter(Boolean);
  if (!palavras.length) return chamados;
  return chamados.filter((c) => {
    const onde = simples(
      [c.nome, c.login, c.chamado, c.assunto, ...(c.enderecos ?? []).map((e) => e.texto)]
        .filter(Boolean)
        .join(" "),
    );
    return palavras.every((p) => onde.includes(p));
  });
}
