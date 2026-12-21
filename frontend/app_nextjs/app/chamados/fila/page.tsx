import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { apiFetch } from "@/lib/api";
import FilaChamadosClient, { type DadosFila } from "./FilaChamadosClient";

export const metadata = {
  title: "Fila de chamados — Wip Diversos",
};

type Sp = Record<string, string | string[] | undefined>;

/** Chamados em aberto do MK-Auth. Técnicos marcados e dia vêm da URL. */
export default async function FilaChamadosPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const user = await requireUser(2);
  if (!user) redirect("/auth/login");

  const sp = await searchParams;
  const tecnicos = typeof sp.tecnicos === "string" ? sp.tecnicos.replace(/[^\d,]/g, "") : "";

  const dados: DadosFila = await apiFetch<Omit<DadosFila, "erro">>(
    `/chamados/fila${tecnicos ? `?tecnicos=${tecnicos}` : ""}`,
  )
    .then((d) => ({
      chamados: d.chamados ?? [],
      tecnicos: d.tecnicos ?? [],
      assuntos: d.assuntos ?? [],
      erro: "",
    }))
    .catch((e) => ({
      chamados: [],
      tecnicos: [],
      assuntos: [],
      erro:
        (e as { detail?: { message?: string } }).detail?.message ||
        "Erro ao carregar os chamados.",
    }));

  // "Hoje" calculado no servidor (fuso de Brasília), para a tela não mudar
  // na hidratação.
  const d = new Date();
  const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  return <FilaChamadosClient user={user} dados={dados} hoje={hoje} />;
}
