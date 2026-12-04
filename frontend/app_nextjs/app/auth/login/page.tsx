import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import LoginForm from "./LoginForm";

export const metadata: Metadata = { title: "Login" };

export default async function LoginPage() {
  // Já logado com um token que o backend aceita: vai direto pra Home.
  // Usa o mesmo nível da Home (1); se usasse menos, um usuário de nível 0
  // ficaria pulando entre "/" e "/auth/login".
  if (await requireUser(1)) redirect("/");

  return (
    <div className="bg-black h-screen sm:flex sm:justify-center sm:items-center">
      <LoginForm />
    </div>
  );
}
