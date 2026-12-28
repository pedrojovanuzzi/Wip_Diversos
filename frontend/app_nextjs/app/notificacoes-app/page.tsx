import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { apiFetch } from "@/lib/api";
import NotificacoesAppClient, { type DadosLoginsApp } from "./NotificacoesAppClient";

export const metadata = {
  title: "App dos técnicos — Wip Diversos",
};

/** Logins do app que notifica o técnico quando um chamado é atrelado a ele. */
export default async function NotificacoesAppPage() {
  const user = await requireUser(5);
  if (!user) redirect("/auth/login");

  const dados: DadosLoginsApp = await apiFetch<Omit<DadosLoginsApp, "erro">>("/notificacao-app/logins")
    .then((d) => ({ logins: d.logins ?? [], tecnicos: d.tecnicos ?? [], erro: "" }))
    .catch((e) => ({
      logins: [],
      tecnicos: [],
      erro:
        (e as { detail?: { message?: string } }).detail?.message ||
        "Erro ao carregar os logins do app.",
    }));

  return <NotificacoesAppClient user={user} dados={dados} />;
}
