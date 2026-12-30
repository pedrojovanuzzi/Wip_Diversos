import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { apiFetch } from "@/lib/api";
import EnviarMensagemClient, { type ModeloWhatsapp } from "./EnviarMensagemClient";

export const metadata = {
  title: "Disparo WhatsApp — Wip Diversos",
};

// Fica no route group (marketing) porque no Windows a pasta "whatsapp"
// colide com "Whatsapp" (o disco não diferencia maiúsculas). A URL continua
// /whatsapp/broadcast, igual ao app antigo.
export default async function EnviarMensagemPage() {
  const user = await requireUser(5);
  if (!user) redirect("/auth/login");

  // Sem a lista, a tela continua servindo com o template personalizado.
  // Sem os assuntos (MK-Auth fora do ar), só o filtro por chamado fica vazio.
  const [modelos, assuntos] = await Promise.all([
    apiFetch<{ modelos?: ModeloWhatsapp[] }>("/whatsapp/modelos")
      .then((r) => r.modelos ?? [])
      .catch(() => []),
    apiFetch<{ assuntos?: string[] }>("/whatsapp/assuntos")
      .then((r) => r.assuntos ?? [])
      .catch(() => []),
  ]);

  return <EnviarMensagemClient user={user} modelos={modelos} assuntos={assuntos} />;
}
