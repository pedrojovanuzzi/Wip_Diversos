import { redirect } from "next/navigation";
import Link from "next/link";
import type { IconType } from "react-icons";
import { FaClipboardList, FaFileSignature, FaMoneyBillWave, FaNetworkWired } from "react-icons/fa";
import NavBar from "@/components/NavBar";
import { requireUser } from "@/lib/auth";
import { apiFetch } from "@/lib/api";
import HomeBackupButton from "./HomeBackupButton";

export const metadata = { title: "Home" };

/** Uma linha de detalhe do cartão; `alerta` pinta de vermelho quando > 0. */
type Linha = { rotulo: string; valor: number; alerta?: boolean };

type Cartao = {
  titulo: string;
  icone: IconType;
  href: string;
  acao: string;
  /** null = a busca falhou */
  numero: number | null;
  legenda: string;
  /** O número principal pede atenção quando passa de zero. */
  alerta?: boolean;
  linhas?: Linha[];
};

const ok = <T,>(p: Promise<T>) => p.then((v) => v).catch(() => null);

/**
 * Painel do dia: o que pede atenção hoje, com um clique para a página onde se
 * resolve. Os cartões usam as mesmas rotas das páginas (todas nível 2), então
 * só aparecem para nível 2 ou mais.
 */
async function montarCartoes(hoje: string): Promise<Cartao[]> {
  const [fila, solicitacoes, vencidos, monitor] = await Promise.all([
    ok(apiFetch<{ chamados: { visita: string | null; tecnico: number }[] }>("/chamados/fila")),
    ok(
      apiFetch<{ total: number; links_abertos?: unknown[] }>(
        "/solicitacao-servico?finalizado=false&page=1&limit=1",
      ),
    ),
    ok(apiFetch<{ total: number }>("/mensalidades/clientes?tipo=vencidos20&porPagina=1")),
    ok(apiFetch<{ hosts: { ativo: boolean; situacao: string }[] }>("/monitor-rede")),
  ]);

  const chamados = fila?.chamados ?? [];
  const dia = (v: string | null) => (v ? v.slice(0, 10) : "");
  const atrasados = chamados.filter((c) => c.visita && dia(c.visita) < hoje).length;
  const paraHoje = chamados.filter((c) => dia(c.visita) === hoje).length;
  const semTecnico = chamados.filter((c) => !c.tecnico).length;

  const hosts = (monitor?.hosts ?? []).filter((h) => h.ativo);
  const caidos = hosts.filter((h) => h.situacao === "caido").length;
  const emAlerta = hosts.filter((h) => h.situacao === "alerta").length;
  const inalcancaveis = hosts.filter((h) => h.situacao === "inalcancavel").length;

  const linksSite = solicitacoes?.links_abertos?.length ?? 0;

  return [
    {
      titulo: "Chamados",
      icone: FaClipboardList,
      href: atrasados ? "/chamados/fila?dia=atrasados" : "/chamados/fila",
      acao: "Abrir a fila",
      numero: fila ? atrasados : null,
      legenda: atrasados === 1 ? "atrasado" : "atrasados",
      alerta: true,
      linhas: [
        { rotulo: "Para hoje", valor: paraHoje },
        { rotulo: "Sem técnico", valor: semTecnico, alerta: true },
        { rotulo: "Em aberto", valor: chamados.length },
      ],
    },
    {
      titulo: "Solicitações de serviço",
      icone: FaFileSignature,
      href: "/solicitacoes-servico",
      acao: "Ver solicitações",
      numero: solicitacoes ? Number(solicitacoes.total ?? 0) : null,
      legenda: solicitacoes?.total === 1 ? "pendente" : "pendentes",
      linhas: [
        // A rota devolve no máximo 50 links: acima disso, "50+".
        { rotulo: linksSite >= 50 ? "Links do site em aberto (50+)" : "Links do site em aberto", valor: linksSite },
      ],
    },
    {
      titulo: "Mensalidades",
      icone: FaMoneyBillWave,
      href: "/mensalidades?tipo=vencidos20",
      acao: "Ver os clientes",
      numero: vencidos ? Number(vencidos.total ?? 0) : null,
      legenda:
        vencidos?.total === 1
          ? "cliente vencido há mais de 20 dias"
          : "clientes vencidos há mais de 20 dias",
      alerta: true,
    },
    {
      titulo: "Monitor de rede",
      icone: FaNetworkWired,
      href: "/monitor-rede",
      acao: "Abrir o monitor",
      numero: monitor ? caidos : null,
      legenda: caidos === 1 ? "equipamento fora do ar" : "equipamentos fora do ar",
      alerta: true,
      linhas: [
        { rotulo: "Em alerta", valor: emAlerta, alerta: true },
        { rotulo: "Inalcançáveis", valor: inalcancaveis },
        { rotulo: "Monitorados", valor: hosts.length },
      ],
    },
  ];
}

function CartaoPainel({ c }: { c: Cartao }) {
  const Icone = c.icone;
  const atencao = !!c.alerta && !!c.numero;
  return (
    <Link
      href={c.href}
      className={`group flex flex-col bg-white rounded-lg border border-gray-200 shadow-sm p-4 border-l-4 transition-shadow hover:shadow-md ${
        atencao ? "border-l-red-500 dark:border-l-red-500" : "border-l-gray-300 dark:border-l-slate-600"
      }`}
    >
      <div className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-wide text-gray-500">
        <Icone aria-hidden className="size-4" />
        {c.titulo}
      </div>

      {c.numero === null ? (
        <p className="mt-3 text-[14px] text-gray-500">Não foi possível carregar agora.</p>
      ) : (
        <>
          <p className="mt-2 flex items-baseline gap-2">
            <span
              className={`text-4xl font-bold tabular-nums ${atencao ? "text-red-600" : "text-gray-900"}`}
            >
              {c.numero}
            </span>
            <span className="text-[14px] text-gray-600">{c.legenda}</span>
          </p>
          {c.linhas && (
            <ul className="mt-3 text-[13px] divide-y divide-gray-100">
              {c.linhas.map((l) => (
                <li key={l.rotulo} className="flex justify-between gap-2 py-1">
                  <span className="text-gray-600">{l.rotulo}</span>
                  <span
                    className={`tabular-nums font-semibold ${
                      l.alerta && l.valor ? "text-red-600" : "text-gray-800"
                    }`}
                  >
                    {l.valor}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <span className="mt-auto pt-3 text-[13px] font-semibold text-blue-700 group-hover:underline">
        {c.acao} →
      </span>
    </Link>
  );
}

const LINKS_EXTERNOS = [
  ["Pix", "https://apimk.wiptelecomunicacoes.com.br/"],
  ["Wip Painel", "https://wippainel.wiptelecomunicacoes.com.br/"],
  ["Mensagens WhatsApp", "https://whatsemail.wiptelecomunicacoes.com.br/"],
] as const;

export default async function HomePage() {
  const user = await requireUser(1);
  if (!user) redirect("/auth/login");

  // "Hoje" no servidor (fuso de Brasília), igual à fila de chamados.
  const d = new Date();
  const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const dataLonga = d.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const cartoes = user.permission >= 2 ? await montarCartoes(hoje) : [];

  return (
    <div className="min-h-screen bg-[#f5f6f8]">
      <NavBar user={user} />
      <main className="max-w-[1400px] mx-auto px-3 sm:px-6 py-6">
        <header className="pl-14 mb-5">
          <h1 className="text-2xl font-semibold text-gray-900">Painel do dia</h1>
          <p className="text-[14px] text-gray-500 first-letter:uppercase">{dataLonga}</p>
        </header>

        {cartoes.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {cartoes.map((c) => (
              <CartaoPainel key={c.titulo} c={c} />
            ))}
          </div>
        ) : (
          <p className="text-[14px] text-gray-600">Use o menu para abrir as páginas.</p>
        )}

        {user.permission >= 2 && (
          <footer className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-gray-200 pt-5 text-[14px]">
            <div className="flex items-center gap-3">
              <span className="text-gray-600 whitespace-nowrap">Backup das outras páginas</span>
              <HomeBackupButton />
            </div>
            <nav className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="text-gray-600">Outras páginas:</span>
              {LINKS_EXTERNOS.map(([nome, url]) => (
                <a key={url} href={url} className="font-semibold text-blue-700 hover:underline">
                  {nome}
                </a>
              ))}
            </nav>
          </footer>
        )}
      </main>
    </div>
  );
}
