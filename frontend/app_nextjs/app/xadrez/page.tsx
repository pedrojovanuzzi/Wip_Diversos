import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import XadrezClient from "./XadrezClient";

export const metadata = {
  title: "Xadrez — Wip Diversos",
};

export default async function XadrezPage() {
  const user = await requireUser(0);
  if (!user) redirect("/auth/login");

  return <XadrezClient user={user} />;
}
