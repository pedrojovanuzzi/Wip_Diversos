import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { apiFetch } from "@/lib/api";
import CriarFichaTecnicaClient, { type TecnicoFicha } from "./CriarFichaTecnicaClient";

export const metadata = {
  title: "Nova ficha técnica — Wip Diversos",
};

export default async function CriarFichaTecnicaPage() {
  // no app antigo: só logado, qualquer nível
  const user = await requireUser(0);
  if (!user) redirect("/auth/login");

  // Técnicos = colaboradores ativos do ponto. Sem token: para nível 5 a API
  // manda o CPF junto, e ele não pode ir para o HTML.
  const tecnicos = await apiFetch<{ name?: string; active?: boolean }[]>(
    "/time-tracking/employee",
    { noAuth: true },
  )
    .then(montarTecnicos)
    .catch(() => null);

  return (
    <CriarFichaTecnicaClient
      user={user}
      abertoEm={new Date().toISOString()}
      tecnicos={tecnicos}
    />
  );
}

/**
 * A ficha grava o técnico pelo primeiro nome em caixa alta ("ARNALDO"), como
 * sempre gravou: a pesquisa de avaliação e os relatórios casam por ele. Se
 * dois colaboradores têm o mesmo primeiro nome, os dois vão com o nome todo.
 */
function montarTecnicos(lista: { name?: string; active?: boolean }[]): TecnicoFicha[] {
  const nomes = lista
    .filter((e) => e.active !== false)
    .map((e) => String(e.name || "").trim().replace(/\s+/g, " ").toUpperCase())
    .filter(Boolean);
  const primeiro = (n: string) => n.split(" ")[0];
  const repetidos = new Set(
    nomes.map(primeiro).filter((p, i, todos) => todos.indexOf(p) !== i),
  );
  return [...new Set(nomes)]
    .map((nome) => ({ nome, valor: repetidos.has(primeiro(nome)) ? nome : primeiro(nome) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}
