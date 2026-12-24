"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import NavBar from "@/components/NavBar";
import type { User } from "@/lib/auth";
import { HiArrowPath, HiArrowUturnLeft, HiArrowsUpDown } from "react-icons/hi2";
import {
  chave,
  codificar,
  emXeque,
  fimDeJogo,
  jogar,
  lancesLegais,
  melhorLance,
  reproduzir,
  type Cor,
  type Lance,
  type Peca,
  type Tipo,
} from "./motor";

const GLIFO: Record<Tipo, string> = { K: "♚", Q: "♛", R: "♜", B: "♝", N: "♞", P: "♟" };
const NOME_COR: Record<Cor, string> = { w: "Brancas", b: "Pretas" };
const VALOR: Record<Tipo, number> = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };

type Modo = "humano" | "computador";

/** O tabuleiro salvo (GET /api/xadrez): um só para todos. */
interface Partida {
  modo: Modo;
  /** Lado das pessoas no modo computador. */
  cor: Cor;
  nivel: 1 | 2 | 3;
  lances: string;
  versao: number;
}

/** De quanto em quanto tempo a tela procura lances feitos em outro computador. */
const ATUALIZAR_MS = 1_500;

const api = `${process.env.REACT_APP_URL}/xadrez`;

const mensagemDe = (e: unknown) =>
  (axios.isAxiosError(e) && e.response?.data?.message) || "Sem conexão com o servidor. Tentando de novo…";

/** Peça desenhada: glifo cheio, branco com contorno escuro ou preto. */
function PecaSvg({ p, tamanho = "text-4xl sm:text-5xl" }: { p: Peca; tamanho?: string }) {
  const branca = p[0] === "w";
  return (
    <span
      className={`cor-fixa select-none leading-none ${tamanho} ${
        branca
          ? "text-white [text-shadow:0_0_2px_#000,0_0_1px_#000,1px_1px_0_#000]"
          : "text-black [text-shadow:0_0_1px_#fff6]"
      }`}
    >
      {GLIFO[p[1] as Tipo]}
    </span>
  );
}

export default function XadrezClient({ user }: { user: User }) {
  const auth = useMemo(() => ({ headers: { Authorization: `Bearer ${user.token}` } }), [user.token]);
  const [partida, setPartida] = useState<Partida | null>(null);
  const [erro, setErro] = useState("");
  const [selecionada, setSelecionada] = useState<number | null>(null);
  const [promocao, setPromocao] = useState<Lance[] | null>(null);
  const [virado, setVirado] = useState(false);
  const [pensando, setPensando] = useState(false);

  // O que está na tela, para as respostas que chegam depois não usarem um velho.
  const atual = useRef<Partida | null>(null);
  // Pedidos ao servidor em ordem: o lance do computador só vai depois do meu.
  const fila = useRef<Promise<unknown>>(Promise.resolve());
  // O último lance veio de outro computador (que é quem calcula a resposta).
  const veioDeFora = useRef(false);

  const mostrar = useCallback((p: Partida) => {
    atual.current = p;
    setPartida(p);
  }, []);

  /** Busca o tabuleiro salvo. `forcar` descarta o que a tela mostrava. */
  const atualizar = useCallback(
    async (forcar = false) => {
      try {
        const versao = forcar ? undefined : atual.current?.versao;
        const r = await axios.get<Partida>(api, { ...auth, params: { versao } });
        setErro("");
        const agora = atual.current;
        // Sem forçar, só o que é mais novo: meu lance pode ainda estar indo.
        if (r.status === 204 || (!forcar && agora && r.data.versao <= agora.versao)) return;
        veioDeFora.current = !!agora;
        if (!agora) setVirado(r.data.modo === "computador" && r.data.cor === "b");
        mostrar(r.data);
      } catch (e) {
        setErro(mensagemDe(e));
      }
    },
    [auth, mostrar],
  );

  /** Mostra a mudança na hora e salva. */
  const mudar = (mudanca: Partial<Partida>) => {
    const p = atual.current;
    if (!p) return;
    const novo = { ...p, ...mudanca };
    veioDeFora.current = false;
    mostrar({ ...novo, versao: p.versao + 1 });
    fila.current = fila.current
      .then(() => axios.put(api, novo, auth))
      // Outro computador mudou antes (409) ou a rede falhou: vale o servidor.
      .catch(() => atualizar(true));
  };

  // Procura novidades enquanto a aba está visível, e na hora em que volta a ficar.
  useEffect(() => {
    atualizar();
    const seVisivel = () => {
      if (!document.hidden) atualizar();
    };
    const t = setInterval(seVisivel, ATUALIZAR_MS);
    document.addEventListener("visibilitychange", seVisivel);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", seVisivel);
    };
  }, [atualizar]);

  const lances = partida?.lances ?? "";
  const { jogadas, estado } = useMemo(() => reproduzir(lances), [lances]);
  // Lance novo, daqui ou de fora: a seleção antiga não vale mais.
  useEffect(() => {
    setSelecionada(null);
    setPromocao(null);
  }, [lances]);

  const minhaCor = partida?.cor ?? "w";
  const modo = partida?.modo ?? "humano";
  const nivel = partida?.nivel ?? 2;
  const historico = useMemo(
    () => [...jogadas.map((j) => chave(j.antes)), chave(estado)],
    [jogadas, estado],
  );
  const legais = useMemo(() => lancesLegais(estado), [estado]);
  const fim = useMemo(() => fimDeJogo(estado, historico), [estado, historico]);
  const xeque = emXeque(estado);
  const ultimo = jogadas.at(-1)?.lance;
  const vezDoComputador = modo === "computador" && estado.vez !== minhaCor && !fim;

  const executar = (m: Lance) => mudar({ lances: lances ? `${lances} ${codificar(m)}` : codificar(m) });

  // Vez do computador: calcula fora do clique, para a tela desenhar antes. Com
  // a partida aberta em dois PCs, responde o que fez o lance; o outro só entra
  // se a resposta não chegar (a aba de lá foi fechada).
  useEffect(() => {
    if (!vezDoComputador) return;
    setPensando(true);
    const t = setTimeout(
      () => {
        const m = melhorLance(estado, nivel);
        setPensando(false);
        if (m) executar(m);
      },
      veioDeFora.current ? 6_000 : 250,
    );
    return () => {
      clearTimeout(t);
      setPensando(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vezDoComputador, estado, nivel]);

  const destinos = useMemo(
    () => new Set(selecionada === null ? [] : legais.filter((m) => m.de === selecionada).map((m) => m.para)),
    [selecionada, legais],
  );

  const clicar = (i: number) => {
    if (!partida || fim || vezDoComputador || promocao) return;
    const p = estado.casas[i];
    if (selecionada !== null && destinos.has(i)) {
      const opcoes = legais.filter((m) => m.de === selecionada && m.para === i);
      if (opcoes.length > 1) setPromocao(opcoes);
      else executar(opcoes[0]);
      return;
    }
    if (p && p[0] === estado.vez) setSelecionada(i === selecionada ? null : i);
    else setSelecionada(null);
  };

  const voltar = () => {
    if (!jogadas.length || pensando) return;
    // Contra o computador, volta até ser a vez do jogador de novo.
    let n = 1;
    if (modo === "computador") {
      n = jogadas.at(-1)!.antes.vez === minhaCor ? 1 : 2;
      if (n > jogadas.length) n = jogadas.length;
    }
    mudar({ lances: lances.split(" ").slice(0, -n).join(" ") });
  };

  const capturadas = useMemo(() => {
    const inicio: Record<string, number> = { P: 8, N: 2, B: 2, R: 2, Q: 1 };
    const res: Record<Cor, Peca[]> = { w: [], b: [] };
    for (const cor of ["w", "b"] as Cor[]) {
      for (const t of Object.keys(inicio) as Tipo[]) {
        const tem = estado.casas.filter((p) => p === `${cor}${t}`).length;
        // Promoção pode deixar "a mais"; só mostra o que falta.
        for (let k = tem; k < inicio[t]; k++) res[cor].push(`${cor}${t}` as Peca);
      }
    }
    return res;
  }, [estado]);
  const pontos = (pecas: Peca[]) => pecas.reduce((s, p) => s + VALOR[p[1] as Tipo], 0);
  // Vantagem de material: quem capturou mais.
  const vantagem = pontos(capturadas.b) - pontos(capturadas.w);

  const status = !partida
    ? "Carregando…"
    : fim
      ? fim.tipo === "xequemate"
        ? `Xeque-mate! ${NOME_COR[fim.vencedor]} vencem.`
        : fim.tipo === "afogamento"
          ? "Empate por afogamento."
          : fim.tipo === "material"
            ? "Empate: material insuficiente."
            : fim.tipo === "cinquenta"
              ? "Empate pela regra dos 50 lances."
              : "Empate por repetição tripla."
      : pensando
        ? "Computador pensando…"
        : `Vez das ${NOME_COR[estado.vez].toLowerCase()}${xeque ? " — xeque!" : ""}`;

  const ordem = virado ? [...Array(64).keys()].reverse() : [...Array(64).keys()];
  const reiEmXeque = xeque ? estado.casas.indexOf(`${estado.vez}K`) : -1;

  const linhas: { n: number; b?: string; p?: string }[] = [];
  jogadas.forEach((j, k) => {
    if (k % 2 === 0) linhas.push({ n: k / 2 + 1, b: j.san });
    else linhas[linhas.length - 1].p = j.san;
  });

  const BotaoModo = ({ v, rotulo }: { v: Modo; rotulo: string }) => (
    <button
      onClick={() => mudar({ modo: v })}
      className={`flex-1 rounded px-3 py-1.5 text-sm font-medium ${
        modo === v ? "bg-indigo-600 text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"
      }`}
    >
      {rotulo}
    </button>
  );

  const FaixaCapturas = ({ cor }: { cor: Cor }) => {
    // Peças da cor oposta que `cor` capturou.
    const lista = capturadas[cor === "w" ? "b" : "w"];
    const extra = cor === "w" ? vantagem : -vantagem;
    return (
      <div className="flex h-7 items-center gap-0.5 rounded bg-gray-200 px-2">
        <span className="mr-2 text-xs font-semibold text-gray-600">{NOME_COR[cor]}</span>
        {lista.map((p, k) => (
          <PecaSvg key={k} p={p} tamanho="text-lg" />
        ))}
        {extra > 0 && <span className="ml-1 text-xs font-semibold text-gray-600">+{extra}</span>}
      </div>
    );
  };

  const corCima: Cor = virado ? "w" : "b";
  const corBaixo: Cor = virado ? "b" : "w";

  return (
    <div className="min-h-screen bg-gray-50">
      <NavBar user={user} />
      <div className="mx-auto max-w-5xl px-4 py-6">
        <h1 className="text-2xl font-bold text-gray-800">Xadrez</h1>
        <p className="mb-4 text-sm text-gray-500">
          O tabuleiro é um só e fica salvo: qualquer pessoa, em qualquer computador, pode mexer nos dois lados.
        </p>
        {erro && (
          <p role="alert" className="mb-4 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
            {erro}
          </p>
        )}

        <div className="flex flex-col gap-6 lg:flex-row">
          {/* Tabuleiro */}
          <div className="w-full max-w-[min(90vw,560px)]">
            <FaixaCapturas cor={corCima} />
            <div className="relative my-1 grid aspect-square grid-cols-8 grid-rows-8 overflow-hidden rounded border-4 border-amber-900 shadow-lg">
              {ordem.map((i) => {
                const l = Math.floor(i / 8), c = i % 8;
                const clara = (l + c) % 2 === 0;
                const p = estado.casas[i];
                const ehUltimo = ultimo && (ultimo.de === i || ultimo.para === i);
                const destino = destinos.has(i);
                return (
                  <button
                    key={i}
                    onClick={() => clicar(i)}
                    className={`cor-fixa relative flex items-center justify-center ${
                      clara ? "bg-[#f0d9b5]" : "bg-[#b58863]"
                    }`}
                    aria-label={"abcdefgh"[c] + (8 - l)}
                  >
                    {ehUltimo && <span className="absolute inset-0 bg-yellow-400/40" />}
                    {selecionada === i && <span className="absolute inset-0 bg-green-500/50" />}
                    {reiEmXeque === i && (
                      <span className="absolute inset-0 bg-[radial-gradient(circle,#ef4444_0%,#ef444400_70%)]" />
                    )}
                    {p && (
                      <span className="relative">
                        <PecaSvg p={p} />
                      </span>
                    )}
                    {destino &&
                      (p ? (
                        <span className="absolute inset-0.5 rounded-full border-4 border-black/30" />
                      ) : (
                        <span className="absolute h-1/4 w-1/4 rounded-full bg-black/25" />
                      ))}
                    {/* Coordenadas na borda */}
                    {(virado ? c === 7 : c === 0) && (
                      <span
                        className={`cor-fixa absolute left-0.5 top-0 text-[10px] font-bold ${
                          clara ? "text-[#b58863]" : "text-[#f0d9b5]"
                        }`}
                      >
                        {8 - l}
                      </span>
                    )}
                    {(virado ? l === 0 : l === 7) && (
                      <span
                        className={`cor-fixa absolute bottom-0 right-1 text-[10px] font-bold ${
                          clara ? "text-[#b58863]" : "text-[#f0d9b5]"
                        }`}
                      >
                        {"abcdefgh"[c]}
                      </span>
                    )}
                  </button>
                );
              })}

              {promocao && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                  <div className="rounded-lg bg-white p-4 shadow-xl">
                    <p className="mb-2 text-center text-sm font-semibold text-gray-700">Promover para</p>
                    <div className="flex gap-2">
                      {promocao.map((m) => (
                        <button
                          key={m.promocao}
                          onClick={() => executar(m)}
                          className="cor-fixa flex h-16 w-16 items-center justify-center rounded bg-[#f0d9b5] hover:bg-[#e2c290]"
                        >
                          <PecaSvg p={`${estado.vez}${m.promocao}` as Peca} />
                        </button>
                      ))}
                    </div>
                    <button
                      onClick={() => {
                        setPromocao(null);
                        setSelecionada(null);
                      }}
                      className="mt-3 w-full text-xs text-gray-500 hover:underline"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>
            <FaixaCapturas cor={corBaixo} />
          </div>

          {/* Painel */}
          <div className="flex w-full flex-col gap-4 lg:w-72">
            <div
              className={`rounded-lg border px-4 py-3 text-center font-semibold ${
                fim
                  ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                  : xeque
                    ? "border-red-300 bg-red-50 text-red-700"
                    : "border-gray-200 bg-white text-gray-800"
              }`}
            >
              {status}
            </div>

            <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
              <div className="flex gap-2">
                <BotaoModo v="humano" rotulo="2 jogadores" />
                <BotaoModo v="computador" rotulo="Contra o computador" />
              </div>

              {modo === "computador" && (
                <>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-gray-600">
                    Jogar com
                    <select
                      value={minhaCor}
                      onChange={(ev) => {
                        const c = ev.target.value as Cor;
                        mudar({ cor: c });
                        setVirado(c === "b");
                      }}
                      className="mt-1 block w-full rounded border border-gray-300 bg-white p-2 text-sm normal-case text-gray-800"
                    >
                      <option value="w">Brancas (começa)</option>
                      <option value="b">Pretas</option>
                    </select>
                  </label>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-gray-600">
                    Dificuldade
                    <select
                      value={nivel}
                      onChange={(ev) => mudar({ nivel: Number(ev.target.value) as 1 | 2 | 3 })}
                      className="mt-1 block w-full rounded border border-gray-300 bg-white p-2 text-sm normal-case text-gray-800"
                    >
                      <option value={1}>Fácil</option>
                      <option value={2}>Médio</option>
                      <option value={3}>Difícil</option>
                    </select>
                  </label>
                </>
              )}

              <div className="flex gap-2">
                <button
                  onClick={() => mudar({ lances: "" })}
                  disabled={!partida}
                  className="flex flex-1 items-center justify-center gap-1 rounded bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
                >
                  <HiArrowPath /> Nova
                </button>
                <button
                  onClick={voltar}
                  disabled={!jogadas.length || pensando}
                  className="flex flex-1 items-center justify-center gap-1 rounded bg-gray-100 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-200 disabled:opacity-50"
                >
                  <HiArrowUturnLeft /> Voltar
                </button>
                <button
                  onClick={() => setVirado((v) => !v)}
                  title="Virar tabuleiro"
                  className="flex items-center justify-center rounded bg-gray-100 px-3 py-1.5 text-gray-700 hover:bg-gray-200"
                >
                  <HiArrowsUpDown />
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-white p-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-600">Lances</p>
              {linhas.length === 0 ? (
                <p className="text-sm text-gray-400">Nenhum lance ainda.</p>
              ) : (
                <ol className="max-h-72 overflow-y-auto font-mono text-sm text-gray-800">
                  {linhas.map((r) => (
                    <li key={r.n} className="grid grid-cols-[2.5rem_1fr_1fr] odd:bg-gray-50">
                      <span className="text-gray-400">{r.n}.</span>
                      <span>{r.b}</span>
                      <span>{r.p ?? ""}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
