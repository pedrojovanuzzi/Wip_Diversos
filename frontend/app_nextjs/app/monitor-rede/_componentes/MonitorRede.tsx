"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import {
  FiActivity,
  FiBell,
  FiBellOff,
  FiList,
  FiMap,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiSettings,
} from "react-icons/fi";
import NavBar from "@/components/NavBar";
import type { User } from "@/lib/auth";
import { useNotification } from "@/lib/NotificationContext";
import {
  Grafico,
  ORDEM,
  SITUACOES,
  SeloSituacao,
  descreverAlvo,
  desde,
  type Host,
  type Situacao,
} from "./comum";
import { Mapa, organizarEmArvore } from "./Mapa";
import { FormHost, type DadosForm } from "./FormHost";
import { Historico } from "./Historico";
import { ConfigAvisos } from "./ConfigAvisos";

export type RespostaMonitor = { agora: string; hosts: Host[] };

const ATUALIZAR_MS = 5000;
const CHAVE_SOM = "monitor-rede:som";

/** Bipe curto pelo próprio navegador (sem arquivo de áudio). */
function bipar() {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [0, 0.25, 0.5].forEach((atraso) => {
      const osc = ctx.createOscillator();
      const ganho = ctx.createGain();
      osc.type = "square";
      osc.frequency.value = 880;
      ganho.gain.value = 0.08;
      osc.connect(ganho).connect(ctx.destination);
      osc.start(ctx.currentTime + atraso);
      osc.stop(ctx.currentTime + atraso + 0.15);
    });
    setTimeout(() => ctx.close().catch(() => undefined), 1200);
  } catch {
    // navegador sem áudio: segue só com o aviso na tela
  }
}

/** Próxima posição livre no mapa para um equipamento novo. */
function posicaoLivre(hosts: Host[]) {
  const n = hosts.length;
  return { pos_x: 40 + (n % 6) * 190, pos_y: 40 + Math.floor(n / 6) * 100 };
}

export function MonitorRede({
  user,
  inicial,
  erroInicial,
}: {
  user: User;
  inicial: RespostaMonitor | null;
  erroInicial: string | null;
}) {
  const token = user.token;
  const podeEditar = user.permission >= 5;
  const { showError, showSuccess } = useNotification();
  const api = `${process.env.REACT_APP_URL}/monitor-rede`;
  const auth = useMemo(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);

  const [hosts, setHosts] = useState<Host[]>(inicial?.hosts ?? []);
  const [erro, setErro] = useState<string | null>(erroInicial);
  // Só no navegador: no servidor o horário (e o fuso) seria outro e quebraria a hidratação.
  const [atualizadoEm, setAtualizadoEm] = useState<Date | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [visao, setVisao] = useState<"mapa" | "lista">("mapa");
  const [busca, setBusca] = useState("");
  const [grupo, setGrupo] = useState("");
  const [filtroSituacao, setFiltroSituacao] = useState<Situacao | "">("");
  const [som, setSom] = useState(false);

  const [editando, setEditando] = useState<Host | "novo" | null>(null);
  // Equipamento novo criado pelo mapa: posição do clique e pai já escolhido.
  const [novoNoMapa, setNovoNoMapa] = useState<{
    pos_x: number;
    pos_y: number;
    pai?: Host;
  } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erroForm, setErroForm] = useState<string | null>(null);
  const [detalheId, setDetalheId] = useState<number | null>(null);
  const [testando, setTestando] = useState<number | null>(null);
  const [configAberta, setConfigAberta] = useState(false);
  // Aviso rápido no rodapé para ações do mapa (ligar, pausar...): sem janela para fechar.
  const [aviso, setAviso] = useState<string | null>(null);
  const tempoAviso = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const avisoRapido = useCallback((texto: string) => {
    setAviso(texto);
    clearTimeout(tempoAviso.current);
    tempoAviso.current = setTimeout(() => setAviso(null), 3500);
  }, []);

  const situacaoAnterior = useRef(new Map(hosts.map((h) => [h.id, h.situacao])));
  const somRef = useRef(som);
  somRef.current = som;

  useEffect(() => {
    setSom(localStorage.getItem(CHAVE_SOM) === "1");
    if (inicial) setAtualizadoEm(new Date());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Avisa (som, notificação do sistema e mensagem) o que acabou de cair. */
  const avisarQuedas = useCallback(
    (novos: Host[]) => {
      const antes = situacaoAnterior.current;
      const cairam = novos.filter(
        (h) => h.situacao === "caido" && antes.has(h.id) && antes.get(h.id) !== "caido",
      );
      const voltaram = novos.filter(
        (h) => h.situacao === "ok" && antes.get(h.id) === "caido",
      );
      situacaoAnterior.current = new Map(novos.map((h) => [h.id, h.situacao]));

      if (cairam.length) {
        const nomes = cairam.map((h) => h.nome).join(", ");
        showError(`Caiu: ${nomes}`);
        if (somRef.current) bipar();
        if (typeof Notification !== "undefined" && Notification.permission === "granted") {
          new Notification("Equipamento caiu", { body: nomes, tag: "monitor-rede" });
        }
      }
      if (voltaram.length) showSuccess(`Voltou: ${voltaram.map((h) => h.nome).join(", ")}`);
    },
    [showError, showSuccess],
  );

  const carregar = useCallback(async () => {
    try {
      const r = await axios.get<RespostaMonitor>(api, auth);
      setHosts(r.data.hosts);
      setErro(null);
      setAtualizadoEm(new Date());
      avisarQuedas(r.data.hosts);
    } catch (e: any) {
      setErro(e.response?.data?.message || "Erro ao atualizar o monitor de rede.");
    }
  }, [api, auth, avisarQuedas]);

  useEffect(() => {
    const t = setInterval(carregar, ATUALIZAR_MS);
    return () => clearInterval(t);
  }, [carregar]);

  // Quantos estão caídos aparece no título da aba.
  const caidos = hosts.filter((h) => h.situacao === "caido").length;
  useEffect(() => {
    document.title = caidos ? `(${caidos} caído${caidos > 1 ? "s" : ""}) Monitor de rede` : "Monitor de rede — Wip Diversos";
  }, [caidos]);

  const alternarSom = async () => {
    const ligar = !som;
    setSom(ligar);
    localStorage.setItem(CHAVE_SOM, ligar ? "1" : "0");
    if (ligar) {
      bipar(); // o clique libera o áudio no navegador e já serve de teste
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        await Notification.requestPermission().catch(() => undefined);
      }
    }
  };

  const contagem = useMemo(() => {
    const c = Object.fromEntries(ORDEM.map((s) => [s, 0])) as Record<Situacao, number>;
    hosts.forEach((h) => (c[h.situacao] = (c[h.situacao] ?? 0) + 1));
    return c;
  }, [hosts]);

  const grupos = useMemo(
    () => [...new Set(hosts.map((h) => h.grupo).filter(Boolean))].sort() as string[],
    [hosts],
  );

  const filtrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return hosts
      .filter((h) => !grupo || h.grupo === grupo)
      .filter((h) => !filtroSituacao || h.situacao === filtroSituacao)
      .filter(
        (h) =>
          !termo ||
          h.nome.toLowerCase().includes(termo) ||
          h.endereco.toLowerCase().includes(termo),
      )
      .sort(
        (a, b) =>
          ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao) ||
          a.nome.localeCompare(b.nome, "pt-BR"),
      );
  }, [hosts, busca, grupo, filtroSituacao]);

  const visiveis = useMemo(() => new Set(filtrados.map((h) => h.id)), [filtrados]);
  const detalhe = detalheId !== null ? hosts.find((h) => h.id === detalheId) ?? null : null;

  const testar = async (h: Host) => {
    setTestando(h.id);
    try {
      const r = await axios.post<Host>(`${api}/${h.id}/testar`, {}, auth);
      setHosts((lista) => lista.map((x) => (x.id === h.id ? { ...x, ...r.data } : x)));
      await carregar();
    } catch (e: any) {
      showError(e.response?.data?.message || "Erro ao testar.");
    } finally {
      setTestando(null);
    }
  };

  const mover = async (id: number, x: number, y: number) => {
    setHosts((lista) => lista.map((h) => (h.id === id ? { ...h, pos_x: x, pos_y: y } : h)));
    try {
      await axios.put(`${api}/${id}/posicao`, { x, y }, auth);
    } catch (e: any) {
      showError(e.response?.data?.message || "Não foi possível salvar a posição.");
    }
  };

  /** Liga `filhoId` ao pai (ou desliga, com null). O servidor recusa ciclo. */
  const ligar = async (filhoId: number, paiId: number | null) => {
    const filho = hosts.find((h) => h.id === filhoId);
    const pai = paiId ? hosts.find((h) => h.id === paiId) : null;
    if (!filho) return;
    setHosts((lista) => lista.map((h) => (h.id === filhoId ? { ...h, pai_id: paiId } : h)));
    try {
      await axios.put(`${api}/${filhoId}`, { pai_id: paiId }, auth);
      avisoRapido(
        pai ? `${filho.nome} agora é alcançado por ${pai.nome}.` : `${filho.nome} desligado do pai.`,
      );
      await carregar();
    } catch (e: any) {
      showError(e.response?.data?.message || "Não foi possível ligar os equipamentos.");
      await carregar();
    }
  };

  const pausar = async (h: Host) => {
    try {
      await axios.put(`${api}/${h.id}`, { ativo: !h.ativo }, auth);
      avisoRapido(h.ativo ? `${h.nome} pausado.` : `${h.nome} voltou a ser testado.`);
      await carregar();
    } catch (e: any) {
      showError(e.response?.data?.message || "Erro ao pausar.");
    }
  };

  const organizar = async () => {
    if (!window.confirm("Reorganizar o mapa em árvore? A posição atual de todos será trocada.")) {
      return;
    }
    const novas = organizarEmArvore(hosts);
    setHosts((lista) =>
      lista.map((h) => (novas[h.id] ? { ...h, pos_x: novas[h.id].x, pos_y: novas[h.id].y } : h)),
    );
    const mudaram = hosts.filter(
      (h) => novas[h.id] && (novas[h.id].x !== h.pos_x || novas[h.id].y !== h.pos_y),
    );
    // De 5 em 5 para não afogar o servidor.
    let falhas = 0;
    for (let i = 0; i < mudaram.length; i += 5) {
      const lote = mudaram.slice(i, i + 5);
      const r = await Promise.allSettled(
        lote.map((h) => axios.put(`${api}/${h.id}/posicao`, novas[h.id], auth)),
      );
      falhas += r.filter((x) => x.status === "rejected").length;
    }
    if (falhas) showError(`${falhas} posição(ões) não foram salvas.`);
    else avisoRapido("Mapa organizado.");
  };

  const abrirNovo = (pos?: { pos_x: number; pos_y: number }, pai?: Host) => {
    setErroForm(null);
    setNovoNoMapa(pos ? { ...pos, pai } : null);
    setEditando("novo");
  };

  const salvar = async (d: DadosForm) => {
    setSalvando(true);
    setErroForm(null);
    const corpo = {
      nome: d.nome,
      tipo: d.tipo,
      endereco: d.endereco.trim(),
      porta: d.tipo === "tcp" ? Number(d.porta) : null,
      intervalo: Number(d.intervalo),
      timeout_ms: Number(d.timeout_ms),
      falhas_para_cair: Number(d.falhas_para_cair),
      pai_id: d.pai_id ? Number(d.pai_id) : null,
      grupo: d.grupo,
      avisar: d.avisar,
    };
    try {
      if (editando === "novo") {
        const posicao = novoNoMapa
          ? { pos_x: novoNoMapa.pos_x, pos_y: novoNoMapa.pos_y }
          : posicaoLivre(hosts);
        await axios.post(api, { ...corpo, ...posicao }, auth);
        showSuccess(`${d.nome} adicionado ao monitor.`);
      } else if (editando) {
        await axios.put(`${api}/${editando.id}`, { ...corpo, ativo: d.ativo }, auth);
        showSuccess(`${d.nome} salvo.`);
      }
      setEditando(null);
      await carregar();
    } catch (e: any) {
      setErroForm(e.response?.data?.message || "Erro ao salvar.");
    } finally {
      setSalvando(false);
    }
  };

  const remover = async (h: Host) => {
    setSalvando(true);
    try {
      await axios.delete(`${api}/${h.id}`, auth);
      showSuccess(`${h.nome} removido.`);
      setEditando(null);
      setDetalheId(null);
      await carregar();
    } catch (e: any) {
      setErroForm(e.response?.data?.message || "Erro ao remover.");
    } finally {
      setSalvando(false);
    }
  };

  const botaoVisao = (ativo: boolean) =>
    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
      ativo ? "bg-slate-900 text-white dark:bg-sky-600" : "text-slate-600 hover:bg-slate-100"
    }`;

  return (
    <div className="min-h-screen bg-slate-100">
      <NavBar user={user} />
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Cabeçalho */}
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="inline-flex rounded-xl bg-slate-900 p-2.5 text-emerald-300">
              <FiActivity className="size-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                Monitor de rede
              </h1>
              <p className="mt-0.5 text-sm text-slate-500">
                Ping, porta e HTTP dos equipamentos, testados pelo servidor o tempo todo
                {atualizadoEm && ` · atualizado às ${atualizadoEm.toLocaleTimeString("pt-BR")}`}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              onClick={alternarSom}
              title={som ? "Desligar alarme sonoro" : "Ligar alarme sonoro quando algo cair"}
              className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium shadow-sm transition ${
                som
                  ? "border-amber-300 bg-amber-100 text-amber-800"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {som ? <FiBell /> : <FiBellOff />}
              <span className="hidden sm:inline">{som ? "Alarme ligado" : "Alarme desligado"}</span>
            </button>
            <button
              onClick={() => {
                setCarregando(true);
                carregar().finally(() => setCarregando(false));
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50"
            >
              <FiRefreshCw className={carregando ? "animate-spin" : ""} />
              <span className="hidden sm:inline">Atualizar</span>
            </button>
            {podeEditar && (
              <button
                onClick={() => setConfigAberta(true)}
                title="Avisos por WhatsApp"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50"
              >
                <FiSettings />
                <span className="hidden sm:inline">Avisos</span>
              </button>
            )}
            {podeEditar && (
              <button
                onClick={() => abrirNovo()}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-medium text-white shadow-sm hover:bg-emerald-700"
              >
                <FiPlus /> Adicionar
              </button>
            )}
          </div>
        </div>

        {erro && (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {erro}
          </div>
        )}

        {/* Resumo por situação (clique filtra) */}
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {ORDEM.map((s) => (
            <button
              key={s}
              onClick={() => setFiltroSituacao((f) => (f === s ? "" : s))}
              className={`rounded-2xl border bg-white p-3 text-left shadow-sm transition hover:shadow ${
                filtroSituacao === s ? "border-sky-500 ring-2 ring-sky-200" : "border-slate-200"
              }`}
            >
              <span className="flex items-center gap-1.5 text-xs text-slate-500">
                <span className={`size-2 rounded-full ${SITUACOES[s].ponto}`} />
                {SITUACOES[s].rotulo}
              </span>
              <span className="mt-1 block text-2xl font-bold text-slate-900">{contagem[s]}</span>
            </button>
          ))}
        </div>

        {/* Filtros e troca de visão */}
        <div className="mt-4 flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por nome ou endereço"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
            />
          </div>
          <select
            value={grupo}
            onChange={(e) => setGrupo(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          >
            <option value="">Todos os grupos</option>
            {grupos.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
          <div className="flex gap-1 rounded-xl border border-slate-200 p-1">
            <button onClick={() => setVisao("mapa")} className={botaoVisao(visao === "mapa")}>
              <FiMap /> Mapa
            </button>
            <button onClick={() => setVisao("lista")} className={botaoVisao(visao === "lista")}>
              <FiList /> Lista
            </button>
          </div>
        </div>

        <div className="mt-4">
          {visao === "mapa" ? (
            <>
              <Mapa
                hosts={hosts}
                visiveis={visiveis}
                podeEditar={podeEditar}
                testando={testando}
                aoClicar={(h) => setDetalheId(h.id)}
                aoMover={mover}
                aoLigar={ligar}
                aoTestar={testar}
                aoEditar={(h) => {
                  setErroForm(null);
                  setEditando(h);
                }}
                aoPausar={pausar}
                aoNovo={abrirNovo}
                aoOrganizar={organizar}
              />
              <p className="mt-2 text-xs text-slate-500">
                As linhas ligam cada equipamento ao &quot;pai&quot; dele: se o pai cair, quem está
                atrás fica como inalcançável em vez de caído. Filtros e busca apagam no mapa o que
                não bate, sem esconder.
              </p>
            </>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              {filtrados.length === 0 ? (
                <p className="p-10 text-center text-sm text-slate-500">
                  {hosts.length ? "Nada com esse filtro." : "Nenhum equipamento cadastrado ainda."}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
                      <tr>
                        <th className="px-3 py-2 text-left">Situação</th>
                        <th className="px-3 py-2 text-left">Equipamento</th>
                        <th className="px-3 py-2 text-left">Endereço</th>
                        <th className="px-3 py-2 text-right">Latência</th>
                        <th className="px-3 py-2 text-left">Últimos testes</th>
                        <th className="px-3 py-2 text-right">No ar 24h</th>
                        <th className="px-3 py-2 text-left">Desde</th>
                        <th className="px-3 py-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filtrados.map((h) => (
                        <tr
                          key={h.id}
                          onClick={() => setDetalheId(h.id)}
                          className={`cursor-pointer hover:bg-slate-50 ${
                            h.situacao === "caido" ? "bg-rose-50" : ""
                          }`}
                        >
                          <td className="px-3 py-2">
                            <SeloSituacao situacao={h.situacao} />
                          </td>
                          <td className="px-3 py-2">
                            <p className="font-semibold text-slate-900">{h.nome}</p>
                            {h.grupo && <p className="text-xs text-slate-500">{h.grupo}</p>}
                          </td>
                          <td className="px-3 py-2 font-mono text-xs text-slate-700">
                            <span className="mr-1 rounded bg-slate-100 px-1 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                              {h.tipo}
                            </span>
                            {descreverAlvo(h)}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-700">
                            {h.latencia_ms !== null ? `${h.latencia_ms} ms` : "—"}
                          </td>
                          <td className="px-3 py-2">
                            <Grafico pontos={h.historico ?? []} />
                          </td>
                          <td className="px-3 py-2 text-right text-slate-700">
                            {h.disponibilidade_24h != null ? `${h.disponibilidade_24h}%` : "—"}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap text-xs text-slate-500">
                            {desde(h.situacao_desde)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                testar(h);
                              }}
                              disabled={testando === h.id || !h.ativo}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            >
                              <FiRefreshCw className={testando === h.id ? "animate-spin" : ""} />
                              Testar
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {detalhe && (
        <Historico
          host={detalhe}
          token={token}
          podeEditar={podeEditar}
          testando={testando === detalhe.id}
          aoTestar={testar}
          aoEditar={(h) => {
            setErroForm(null);
            setEditando(h);
          }}
          aoFechar={() => setDetalheId(null)}
        />
      )}

      {aviso && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-lg dark:bg-slate-700"
        >
          {aviso}
        </div>
      )}

      {configAberta && (
        <ConfigAvisos
          api={api}
          token={token}
          aoFechar={() => setConfigAberta(false)}
          aoSalvar={showSuccess}
        />
      )}

      {editando && (
        <FormHost
          host={editando === "novo" ? null : editando}
          padrao={
            novoNoMapa?.pai
              ? { pai_id: String(novoNoMapa.pai.id), grupo: novoNoMapa.pai.grupo ?? "" }
              : undefined
          }
          hosts={hosts}
          salvando={salvando}
          erro={erroForm}
          aoSalvar={salvar}
          aoRemover={remover}
          aoFechar={() => setEditando(null)}
        />
      )}
    </div>
  );
}
