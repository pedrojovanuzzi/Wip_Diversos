import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { apiFetch } from "@/lib/api";
import { AssistenteIA, type Situacao } from "./_componentes/AssistenteIA";

export const metadata = {
  title: "Assistente de IA — Wip Diversos",
};

export default async function AssistenteIAPage() {
  // Igual ao backend (/api/assistente-ia, protegido(2)).
  const user = await requireUser(2);
  if (!user) redirect("/auth/login");

  const situacao = await apiFetch<Situacao>("/assistente-ia/situacao").catch(() => null);

  return <AssistenteIA user={user} situacaoInicial={situacao} />;
}
