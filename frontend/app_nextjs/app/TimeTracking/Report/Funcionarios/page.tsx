import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { apiFetch } from "@/lib/api";
import FuncionariosClient, { type Employee } from "./FuncionariosClient";

export const metadata = {
  title: "Lista de colaboradores — Wip Diversos",
};

export default async function FuncionariosPage() {
  const user = await requireUser(5);
  if (!user) redirect("/auth/login");

  // Nível 5: a API manda o CPF junto.
  const funcionarios = await apiFetch<Employee[]>("/time-tracking/employee")
    .then((lista) => [...lista].sort((a, b) => (a.name || "").trim().localeCompare((b.name || "").trim(), "pt-BR", { sensitivity: "base" })))
    .catch((e) => {
      console.error("Error fetching employees:", e);
      return null;
    });

  return <FuncionariosClient user={user} funcionarios={funcionarios ?? []} erro={funcionarios === null} />;
}
