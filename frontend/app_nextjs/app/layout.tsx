import type { Metadata } from "next";
import "./globals.css";
import LocalhostBanner from "@/components/LocalhostBanner";

export const metadata: Metadata = {
  title: "Wip Diversos",
  description: "Wip Diversos — Next.js",
  // Os mesmos do public/index.html do app React.
  icons: { icon: "/favicon.png", apple: "/logo192.png" },
  manifest: "/manifest.json",
};

import { getUser } from "@/lib/auth";
import { NotificationProvider } from "@/lib/NotificationContext";
// Estilos do MUI (emotion) no SSR do App Router. Sem isso as telas com MUI
// piscam sem estilo até o JavaScript carregar.
import { AppRouterCacheProvider } from "@mui/material-nextjs/v15-appRouter";
import { cookies } from "next/headers";
import { TemaProvider } from "@/components/Tema";
import { COOKIE_TEMA, type Tema } from "@/lib/tema";

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getUser();
  // Lido aqui para o HTML já sair com o tema certo, sem piscar.
  const tema: Tema =
    (await cookies()).get(COOKIE_TEMA)?.value === "escuro" ? "escuro" : "claro";

  return (
    <html lang="pt-BR" className={tema === "escuro" ? "dark" : undefined}>
      <body suppressHydrationWarning>
        <AppRouterCacheProvider>
          <TemaProvider temaInicial={tema}>
            <NotificationProvider user={user}>
              <LocalhostBanner />
              {children}
            </NotificationProvider>
          </TemaProvider>
        </AppRouterCacheProvider>
      </body>
    </html>
  );
}
