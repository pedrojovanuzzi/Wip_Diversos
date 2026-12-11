"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import axios from "axios";
import { FaRobot, FaPaperPlane, FaDatabase, FaTrash } from "react-icons/fa";
import NavBar from "@/components/NavBar";
import type { User } from "@/lib/auth";

export interface Situacao {
  online: boolean;
  modelo: string;
  baixado: boolean;
  mensagem?: string;
}

interface Consulta {
  ferramenta: string;
  banco?: string;
  sql?: string;
  tabela?: string;
  linhas?: number;
  erro?: string;
}

interface Mensagem {
  papel: "usuario" | "assistente";
  texto: string;
  consultas?: Consulta[];
  ms?: number;
  erro?: boolean;
}

const EXEMPLOS = [
  "Quantos clientes ativos temos hoje?",
  "Quantas faturas estão vencidas e qual o valor total?",
  "Quais os 5 planos com mais clientes ativos?",
  "Quantas NF-e de comodato foram autorizadas este mês?",
  "Quantos chamados de suporte estão abertos?",
];

const CHAVE_CONVERSA = "assistente-ia:conversa";

/** Negrito (**x**) e código (`x`) dentro de uma linha. */
function emLinha(texto: string): ReactNode[] {
  return texto.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((parte, i) => {
    if (parte.startsWith("**") && parte.endsWith("**")) return <strong key={i}>{parte.slice(2, -2)}</strong>;
    if (parte.startsWith("`") && parte.endsWith("`"))
      return (
        <code key={i} className="rounded bg-gray-100 px-1 text-[0.85em]">
          {parte.slice(1, -1)}
        </code>
      );
    return parte;
  });
}

/** Markdown simples da resposta: tabelas com |, listas e parágrafos. */
function Texto({ texto }: { texto: string }) {
  const linhas = texto.split("\n");
  const blocos: ReactNode[] = [];
  for (let i = 0; i < linhas.length; i++) {
    const l = linhas[i];
    if (/^\s*\|.*\|\s*$/.test(l)) {
      const tabela: string[][] = [];
      while (i < linhas.length && /^\s*\|.*\|\s*$/.test(linhas[i])) {
        if (!/^\s*\|[\s:|-]+\|\s*$/.test(linhas[i])) {
          tabela.push(linhas[i].trim().slice(1, -1).split("|").map((c) => c.trim()));
        }
        i++;
      }
      i--;
      const [cab, ...corpo] = tabela;
      blocos.push(
        <div key={i} className="my-2 overflow-x-auto">
          <table className="min-w-full border border-gray-200 text-sm">
            <thead className="bg-gray-50">
              <tr>
                {cab?.map((c, j) => (
                  <th key={j} className="border-b border-gray-200 px-2 py-1 text-left font-semibold">
                    {emLinha(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {corpo.map((linha, k) => (
                <tr key={k} className="odd:bg-white even:bg-gray-50">
                  {linha.map((c, j) => (
                    <td key={j} className="border-b border-gray-100 px-2 py-1">
                      {emLinha(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      blocos.push(
        <div key={i} className="flex gap-2 pl-2">
          <span className="text-gray-400">{/^\s*\d+\./.test(l) ? l.trim().split(" ")[0] : "•"}</span>
          <span>{emLinha(l.replace(/^\s*([-*]|\d+\.)\s+/, "").replace(/^#+\s*/, ""))}</span>
        </div>,
      );
    } else if (l.trim()) {
      const titulo = /^#+\s+/.test(l);
      blocos.push(
        <p key={i} className={titulo ? "mt-2 font-semibold" : ""}>
          {emLinha(l.replace(/^#+\s+/, ""))}
        </p>,
      );
    } else {
      blocos.push(<div key={i} className="h-2" />);
    }
  }
  return <div className="space-y-0.5 leading-relaxed">{blocos}</div>;
}

function Consultas({ consultas }: { consultas: Consulta[] }) {
  if (!consultas.length) return null;
  return (
    <details className="mt-2 text-xs text-gray-500">
      <summary className="cursor-pointer select-none hover:text-gray-700">
        <FaDatabase className="mr-1 inline size-3" />
        {consultas.length} consulta{consultas.length > 1 ? "s" : ""} ao banco
      </summary>
      <ul className="mt-2 space-y-2">
        {consultas.map((c, i) => (
          <li key={i} className="rounded-lg border border-gray-200 bg-gray-50 p-2">
            <div className="font-medium text-gray-600">
              {c.ferramenta}
              {c.banco ? ` · ${c.banco}` : ""}
              {c.tabela ? ` · ${c.tabela}` : ""}
              {c.linhas !== undefined && !c.erro ? ` · ${c.linhas} linha(s)` : ""}
            </div>
            {c.sql && <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[11px] text-gray-700">{c.sql}</pre>}
            {c.erro && <div className="mt-1 text-red-600">{c.erro}</div>}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function AssistenteIA({ user, situacaoInicial }: { user: User; situacaoInicial: Situacao | null }) {
  const api = `${process.env.REACT_APP_URL}/assistente-ia`;
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const fim = useRef<HTMLDivElement>(null);

  const situacao = situacaoInicial;
  const fora = !situacao || !situacao.online || !situacao.baixado;

  // A conversa fica na aba (sessionStorage): some ao fechar o navegador.
  useEffect(() => {
    try {
      const salvo = sessionStorage.getItem(CHAVE_CONVERSA);
      if (salvo) setMensagens(JSON.parse(salvo));
    } catch {
      /* ignora conversa corrompida */
    }
  }, []);
  useEffect(() => {
    sessionStorage.setItem(CHAVE_CONVERSA, JSON.stringify(mensagens.slice(-30)));
    fim.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [mensagens]);

  useEffect(() => {
    if (!enviando) return;
    setSegundos(0);
    const t = setInterval(() => setSegundos((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [enviando]);

  const enviar = async (pergunta: string) => {
    const p = pergunta.trim();
    if (!p || enviando) return;
    const historico = mensagens.filter((m) => !m.erro).map(({ papel, texto }) => ({ papel, texto }));
    setMensagens((m) => [...m, { papel: "usuario", texto: p }]);
    setTexto("");
    setEnviando(true);
    try {
      const { data } = await axios.post(
        `${api}/perguntar`,
        { pergunta: p, historico },
        { headers: { Authorization: `Bearer ${user.token}` } },
      );
      setMensagens((m) => [...m, { papel: "assistente", texto: data.resposta, consultas: data.consultas, ms: data.ms }]);
    } catch (e) {
      const msg =
        (axios.isAxiosError(e) && (e.response?.data?.message as string)) || "Não foi possível falar com o assistente.";
      setMensagens((m) => [...m, { papel: "assistente", texto: msg, erro: true }]);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100">
      <NavBar user={user} />
      <div className="mx-auto flex max-w-4xl flex-col px-4 py-8 sm:px-6">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="inline-flex rounded-xl bg-slate-900 p-2.5 text-emerald-300">
              <FaRobot className="size-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Assistente de IA</h1>
              <p className="text-sm text-gray-500">
                Pergunte sobre clientes, faturas, notas e chamados. Ele só lê os bancos, não altera nada.
              </p>
            </div>
          </div>
          {mensagens.length > 0 && (
            <button
              onClick={() => setMensagens([])}
              disabled={enviando}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              <FaTrash className="size-3" /> Nova conversa
            </button>
          )}
        </div>

        {fora && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            <strong>Assistente indisponível.</strong>{" "}
            {situacao?.mensagem ?? "Não foi possível verificar o servidor do assistente."}
          </div>
        )}

        <div className="flex-1 space-y-4 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-6">
          {mensagens.length === 0 && (
            <div className="py-6 text-center">
              <p className="mb-4 text-gray-500">Experimente perguntar:</p>
              <div className="flex flex-wrap justify-center gap-2">
                {EXEMPLOS.map((ex) => (
                  <button
                    key={ex}
                    onClick={() => enviar(ex)}
                    disabled={enviando || fora}
                    className="rounded-full border border-gray-200 bg-gray-50 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-100 disabled:opacity-50"
                  >
                    {ex}
                  </button>
                ))}
              </div>
            </div>
          )}

          {mensagens.map((m, i) =>
            m.papel === "usuario" ? (
              <div key={i} className="flex justify-end">
                <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-slate-800 px-4 py-2 text-white dark:bg-slate-600">
                  {m.texto}
                </div>
              </div>
            ) : (
              <div key={i} className="flex gap-3">
                <div className="mt-1 inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                  <FaRobot className="size-4" />
                </div>
                <div
                  className={`max-w-[85%] rounded-2xl rounded-tl-sm px-4 py-2 text-gray-800 ${
                    m.erro ? "border border-red-200 bg-red-50 text-red-700" : "bg-gray-100"
                  }`}
                >
                  <Texto texto={m.texto} />
                  {m.consultas && <Consultas consultas={m.consultas} />}
                  {m.ms !== undefined && (
                    <div className="mt-1 text-[11px] text-gray-400">{(m.ms / 1000).toFixed(1)}s</div>
                  )}
                </div>
              </div>
            ),
          )}

          {enviando && (
            <div className="flex items-center gap-3 text-sm text-gray-500">
              <div className="inline-flex size-8 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <FaRobot className="size-4 animate-pulse" />
              </div>
              Consultando os bancos… {segundos}s
            </div>
          )}
          <div ref={fim} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            enviar(texto);
          }}
          className="mt-4 flex gap-2"
        >
          <textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                enviar(texto);
              }
            }}
            rows={2}
            maxLength={1000}
            placeholder={fora ? "Assistente indisponível" : "Escreva sua pergunta (Enter envia, Shift+Enter quebra linha)"}
            disabled={fora}
            className="flex-1 resize-none rounded-xl border border-gray-300 bg-white px-4 py-3 text-gray-900 placeholder:text-gray-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200 disabled:bg-gray-100"
          />
          <button
            type="submit"
            disabled={enviando || fora || !texto.trim()}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <FaPaperPlane className="size-4" /> Enviar
          </button>
        </form>
        <p className="mt-2 text-xs text-gray-400">
          Modelo local {situacao?.modelo ?? ""} (gratuito, roda no servidor). Pode errar: confira os números importantes nas
          telas do sistema. Senhas e tokens nunca são lidos
          {user.permission < 5 ? "; CPF/CNPJ aparecem mascarados" : ""}.
        </p>
      </div>
    </div>
  );
}
