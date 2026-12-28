import { NextRequest, NextResponse } from "next/server";

/**
 * Guard de rotas.
 *   - PROTECTED_PREFIXES: exige o cookie "user" (o prefixo cobre as subrotas)
 *   - PUBLIC_EXACT e /feedback/*: abertas
 *   - "/auth/login" NÃO redireciona aqui só por ter cookie: quem decide é a
 *     própria página, depois de validar o token. Se o middleware mandasse pra
 *     "/" só pela presença do cookie, um token vencido (ou o backend fora do
 *     ar) fazia "/" mandar pro login e o login mandar de volta pra "/", em
 *     loop, e a tela ficava eternamente em "Carregando...".
 *   - rota que não está em nenhuma lista fica aberta aqui (as públicas do app
 *     antigo: /s/:token, /Prefeitura/*, /TokenAutoAtendimento/*, /doc/*,
 *     /Cameras/Setup/*, /WatchTv/Conta/*)
 *
 * O middleware só verifica PRESENÇA do cookie. A validação real (e o nível de permissão)
 * acontece no Server Component via `requireUser(N)`, que pode redirecionar se necessário.
 * Esse design evita uma chamada HTTP por request no middleware (que não tem `cache` por request).
 */

const PROTECTED_PREFIXES = [
  "/",
  "/licencas",
  "/Onu",
  "/PowerDns",
  "/Pm2Logs",
  "/ServerLogs",
  "/TimeTracking",
  "/NFSE",
  "/BuscarNfseGerada",
  "/GerarNotaDeServicoIndependente",
  "/nfe/comodato",
  "/BuscarNfe",
  "/Nfcom",
  "/Nfcom/Buscar",
  "/Pix",
  "/Whatsapp",
  "/whatsapp/broadcast",
  "/NfeComodato",
  "/LogViewer",
  "/Create",
  "/feedbackCreate",
  "/arquivos",
  "/servicos",
  "/ClientAnalytics",
  "/DDDOS",
  "/ClientLogsSearch",
  "/mensalidades",
  "/calculadora-debitos",
  "/auditoria",
  "/notificacoes-app",
  "/codef",
  "/tv-wip",
  "/solicitacoes-servico",
  "/phone-location",
  "/chamados",
  "/grafico-instalacoes",
  "/SerContratos",
  "/Streaming",
  "/Cameras/Admin",
  "/ZapSignConfig",
  "/zapsign-config",
  "/zapsign-teste",
  "/whatsapp-teste",
];

const PUBLIC_EXACT = new Set<string>([
  "/auth/login",
  "/feedback/Opnion",
  "/TimeTracking/ClockIn",
]);

function isProtected(pathname: string): boolean {
  if (PUBLIC_EXACT.has(pathname)) return false;
  if (pathname.startsWith("/feedback/")) return false;
  return PROTECTED_PREFIXES.some(
    (p) => pathname === p || (p !== "/" && pathname.startsWith(p + "/")),
  );
}

/**
 * Totem de autoatendimento: público, nunca pede login. O React Router do app
 * antigo ignorava maiúsculas, então o totem pode estar com a URL em outra
 * grafia (ex.: /tokenautoatendimento). No Next isso dava 404, o 404 manda pra
 * "/" e a "/" pro login. Aqui a grafia é corrigida antes.
 */
const TOTEM = "/TokenAutoAtendimento";

function corrigirGrafiaDoTotem(req: NextRequest): NextResponse | null {
  const { pathname } = req.nextUrl;
  const minusculo = pathname.toLowerCase();
  const prefixo = TOTEM.toLowerCase();
  if (minusculo !== prefixo && !minusculo.startsWith(prefixo + "/")) return null;
  // As subpáginas (pagar-fatura, criar-chamado, fazer-cadastro) são minúsculas.
  const certo = TOTEM + minusculo.slice(prefixo.length);
  if (certo === pathname) return null;
  const url = req.nextUrl.clone();
  url.pathname = certo;
  return NextResponse.redirect(url);
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasCookie = req.cookies.has("user");

  const totem = corrigirGrafiaDoTotem(req);
  if (totem) return totem;

  if (isProtected(pathname) && !hasCookie) {
    const url = new URL("/auth/login", req.url);
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // tudo, exceto assets estáticos / api routes do próprio next
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|gif|webp|ico|css|js|map)$).*)",
  ],
};
