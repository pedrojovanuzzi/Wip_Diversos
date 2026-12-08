import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { apiFetch } from "@/lib/api";
import WhatsappChatClient, { type Conversation } from "./WhatsappChatClient";

export const metadata = {
  title: "WhatsApp — Wip Diversos",
};

export default async function WhatsappPage() {
  const user = await requireUser(2);
  if (!user) redirect("/auth/login");

  // A tela abre na aba "recentes" já com a lista; depois o navegador atualiza
  // a cada 10 s. Se falhar aqui, vai null e o navegador busca ao abrir.
  const iniciais = await apiFetch<Conversation[]>("/whatsapp/Lastconversation")
    .then((d) => (Array.isArray(d) ? d : []))
    .catch(() => null);

  return <WhatsappChatClient authUser={user} iniciais={iniciais} />;
}
