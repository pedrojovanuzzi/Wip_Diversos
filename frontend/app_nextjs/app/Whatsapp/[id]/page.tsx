import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { apiFetch } from "@/lib/api";
import UserChatClient, { type Conversation } from "./UserChatClient";

export const metadata = {
  title: "Conversa WhatsApp — Wip Diversos",
};

export default async function UserChatPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireUser(2);
  if (!user) redirect("/auth/login");

  const { id } = await params;

  // A tela já abre com a conversa; depois o navegador atualiza a cada segundo.
  // Se falhar aqui, vai null e o navegador busca assim que a tela abre.
  const inicial = await apiFetch<{ conversations?: Conversation[] }>("/whatsapp/conversation", {
    method: "POST",
    body: { id },
  })
    .then((d) => d?.conversations?.[0] ?? null)
    .catch(() => null);

  return <UserChatClient authUser={user} id={id} inicial={inicial} />;
}
