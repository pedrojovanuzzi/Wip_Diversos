import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { apiFetch } from "@/lib/api";
import { MonitorRede, type RespostaMonitor } from "./_componentes/MonitorRede";

export const metadata = {
  title: "Monitor de rede — Wip Diversos",
};

export default async function MonitorRedePage() {
  // Mesmo nível das outras telas de rede; cadastrar e mover no mapa é nível 5
  // (o backend confere em /api/monitor-rede).
  const user = await requireUser(2);
  if (!user) redirect("/auth/login");

  const { inicial, erroInicial } = await apiFetch<RespostaMonitor>("/monitor-rede")
    .then((d) => ({ inicial: d, erroInicial: null }))
    .catch((e) => ({
      inicial: null,
      erroInicial:
        (e as { detail?: { message?: string } }).detail?.message ||
        "Erro ao carregar o monitor de rede.",
    }));

  return <MonitorRede user={user} inicial={inicial} erroInicial={erroInicial} />;
}
