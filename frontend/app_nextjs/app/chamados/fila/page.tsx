import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { apiFetch } from "@/lib/api";
import { agoraLocal } from "@/lib/hora";
import FilaChamadosClient, { type DadosFila } from "./FilaChamadosClient";
import type { TotalConsultasCpf } from "./ConsultasCpf";

export const metadata = {
  title: "Fila de chamados — Wip Diversos",
};

type Sp = Record<string, string | string[] | undefined>;

/** Chamados em aberto do MK-Auth. Técnicos, prioridades e dia vêm da URL. */
export default async function FilaChamadosPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const user = await requireUser(2);
  if (!user) redirect("/auth/login");

  const sp = await searchParams;
  const tecnicos = typeof sp.tecnicos === "string" ? sp.tecnicos.replace(/[^\d,]/g, "") : "";

  // "Hoje" e o mês atual calculados no servidor (fuso de Brasília), para a
  // tela não mudar na hidratação.
  const d = new Date();
  const mesAtual = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const hoje = `${mesAtual}-${String(d.getDate()).padStart(2, "0")}`;
  // Mês das consultas de CPF (?consultas=AAAA-MM); sem ele, o atual.
  const mesConsultas =
    typeof sp.consultas === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.consultas)
      ? sp.consultas
      : mesAtual;

  const consultasCpf = apiFetch<TotalConsultasCpf>(
    `/solicitacao-servico/consultas-cpf?mes=${mesConsultas}`,
  )
    .then((c) => ({ dados: c, erro: "" }))
    .catch((e) => ({
      dados: null,
      erro:
        (e as { detail?: { message?: string } }).detail?.message ||
        "Erro ao contar as consultas de CPF.",
    }));

  const dados: DadosFila = await apiFetch<Omit<DadosFila, "erro">>(
    `/chamados/fila${tecnicos ? `?tecnicos=${tecnicos}` : ""}`,
  )
    .then((d) => ({
      versao: d.versao ?? "",
      chamados: d.chamados ?? [],
      tecnicos: d.tecnicos ?? [],
      assuntos: d.assuntos ?? [],
      fechados30: d.fechados30 ?? [],
      erro: "",
    }))
    .catch((e) => ({
      versao: "",
      chamados: [],
      tecnicos: [],
      assuntos: [],
      fechados30: [],
      erro:
        (e as { detail?: { message?: string } }).detail?.message ||
        "Erro ao carregar os chamados.",
    }));

  return (
    <FilaChamadosClient
      user={user}
      dados={dados}
      hoje={hoje}
      agora={agoraLocal()}
      consultasCpf={{ ...(await consultasCpf), mes: mesConsultas, mesAtual }}
    />
  );
}
