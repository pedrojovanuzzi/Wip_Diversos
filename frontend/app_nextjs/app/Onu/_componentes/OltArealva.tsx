"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { HiArrowPath, HiExclamationTriangle, HiUserGroup } from "react-icons/hi2";
import { mensagemDeErro } from "./AutorizarOnu";

type Cliente = {
  login: string;
  nome: string;
  bairro: string | null;
  ativo: boolean;
  bloqueado: boolean;
};

type OnuArealva = {
  slot: number;
  pon: number;
  onu: number;
  tipo: string;
  sn: string;
  estado: string;
  /** Sinal que a ONU recebe (RECV POWER). */
  rx: number | null;
  /** O que a OLT recebe da ONU (OLT RECV POWER). */
  rxOlt: number | null;
  sinal: "bom" | "atencao" | "critico" | null;
  ip: string | null;
  /** MAC do roteador atrás da ONU em bridge. */
  macs: string[];
  pppoe: string | null;
  cliente: Cliente | null;
  clienteOrigem: "agora" | "cadastro" | "porta" | "historico" | null;
  clienteVistoEm: string | null;
};

type Lista = {
  atualizadoEm: string;
  sinal: {
    lendo: boolean;
    ponsLidas: number;
    ponsTotal: number;
    lidoEm: string | null;
    erro: string | null;
  };
  slots: {
    slot: number;
    pons: {
      pon: number;
      total: number;
      online: number;
      sinalEm: string | null;
      clientesEm: string | null;
    }[];
  }[];
  onus: OnuArealva[];
};

type FiltroEstado = "todos" | "online" | "fora" | "ruim" | "semcliente";
type Ordem = "onu" | "sinal";

/** Mais que isso trava a tela: com ~2.500 ONUs, filtre por slot/PON ou busque. */
const MAX_LINHAS = 400;

const CAMPO =
  "block w-full rounded-md border border-stone-700 bg-stone-900 px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-indigo-500";
const ROTULO = "block text-xs font-semibold uppercase tracking-wide text-gray-400";

const COR_SINAL: Record<string, string> = {
  bom: "text-emerald-400",
  atencao: "text-amber-400",
  critico: "text-red-400 font-semibold",
};

const dataCurta = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

const local = (o: { slot: number; pon: number; onu: number }) => `${o.slot}/${o.pon}/${o.onu}`;

/**
 * Aba "OLT AREALVA": todas as ONUs da OLT GPON Fiberhome (a mesma das outras
 * abas) com o sinal e o cliente. Só leitura: o backend só manda `show` à OLT.
 * A lista vem em ~10 s; o sinal é lido em segundo plano e vai aparecendo.
 */
export function OltArealva({ token }: { token?: string }) {
  const [dados, setDados] = useState<Lista | null>(null);
  const [loading, setLoading] = useState(false);
  const [identificando, setIdentificando] = useState(false);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [slot, setSlot] = useState<number | "todos">("todos");
  const [pon, setPon] = useState<number | "todas">("todas");
  const [filtro, setFiltro] = useState<FiltroEstado>("todos");
  const [ordem, setOrdem] = useState<Ordem>("onu");
  const montado = useRef(true);
  /** PON aberta na tela: o backend lê o sinal dela primeiro. */
  const ponAberta = slot !== "todos" && pon !== "todas" ? `${slot}/${pon}` : "";
  const ponAbertaRef = useRef("");
  ponAbertaRef.current = ponAberta;

  const cabecalho = { headers: { Authorization: `Bearer ${token}` }, timeout: 120000 };

  async function carregar(atualizar = false, silencioso = false) {
    if (!silencioso) {
      setLoading(true);
      setErro("");
    }
    try {
      const params = new URLSearchParams();
      if (atualizar) params.set("atualizar", "1");
      if (ponAbertaRef.current) params.set("pon", ponAbertaRef.current);
      const r = await axios.get<Lista>(
        `${process.env.REACT_APP_URL}/OltArealva${params.toString() ? `?${params}` : ""}`,
        cabecalho,
      );
      if (montado.current) setDados(r.data);
    } catch (e) {
      if (montado.current && !silencioso) setErro(mensagemDeErro(e));
    } finally {
      if (montado.current && !silencioso) setLoading(false);
    }
  }

  async function identificarClientes() {
    if (slot === "todos" || pon === "todas") return;
    setIdentificando(true);
    setErro("");
    try {
      const r = await axios.get<Lista>(
        `${process.env.REACT_APP_URL}/OltArealva/pon/${slot}/${pon}/clientes`,
        cabecalho,
      );
      if (montado.current) setDados(r.data);
    } catch (e) {
      if (montado.current) setErro(mensagemDeErro(e));
    } finally {
      if (montado.current) setIdentificando(false);
    }
  }

  useEffect(() => {
    montado.current = true;
    carregar();
    return () => {
      montado.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ao abrir uma PON, avisa o backend na hora para ele ler o sinal dela primeiro.
  useEffect(() => {
    if (ponAberta && dados) carregar(false, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ponAberta]);

  // Enquanto o backend lê o sinal, consulta de novo para ir mostrando.
  const lendoSinal = !!dados?.sinal.lendo;
  useEffect(() => {
    if (!lendoSinal) return;
    const t = setInterval(() => carregar(false, true), 8000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lendoSinal]);

  const ponsDoSlot = useMemo(
    () => (slot === "todos" ? [] : dados?.slots.find((s) => s.slot === slot)?.pons ?? []),
    [dados, slot],
  );
  const ponSelecionada = pon === "todas" ? null : ponsDoSlot.find((p) => p.pon === pon) ?? null;

  const filtradas = useMemo(() => {
    if (!dados) return [];
    const termo = busca.trim().toLowerCase();
    const lista = dados.onus.filter((o) => {
      if (slot !== "todos" && o.slot !== slot) return false;
      if (pon !== "todas" && o.pon !== pon) return false;
      if (filtro === "online" && o.estado !== "up") return false;
      if (filtro === "fora" && o.estado === "up") return false;
      if (filtro === "ruim" && o.sinal !== "critico" && o.sinal !== "atencao") return false;
      if (filtro === "semcliente" && o.cliente) return false;
      if (!termo) return true;
      return [o.cliente?.nome, o.cliente?.login, o.pppoe, o.sn, o.ip, o.tipo, local(o), ...o.macs].some(
        (v) => v?.toLowerCase().includes(termo),
      );
    });
    return lista.sort((a, b) =>
      ordem === "sinal"
        ? (a.rx ?? 0) - (b.rx ?? 0)
        : a.slot - b.slot || a.pon - b.pon || a.onu - b.onu,
    );
  }, [dados, busca, slot, pon, filtro, ordem]);
  const lista = filtradas.slice(0, MAX_LINHAS);

  const totalCritico = dados?.onus.filter((o) => o.sinal === "critico").length ?? 0;
  const semCliente = dados?.onus.filter((o) => !o.cliente).length ?? 0;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-stone-800 bg-stone-900 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-white">OLT Arealva · GPON</p>
            <p className="text-xs text-gray-400">
              {dados ? `Lista lida às ${dataCurta(dados.atualizadoEm)}` : "Lendo as ONUs da OLT…"}
              {dados?.sinal.lendo && (
                <span className="ml-2 text-indigo-300">
                  · lendo o sinal: {dados.sinal.ponsLidas} de {dados.sinal.ponsTotal} PONs (escolha um
                  slot e PON para ler ela primeiro)
                </span>
              )}
              {dados && !dados.sinal.lendo && dados.sinal.lidoEm && (
                <span> · sinal lido às {dataCurta(dados.sinal.lidoEm)}</span>
              )}
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => carregar(true)}
            className="inline-flex items-center gap-2 rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:bg-stone-700 disabled:text-gray-400"
          >
            <HiArrowPath className={loading ? "animate-spin" : ""} />
            {loading ? "Lendo a OLT…" : "Atualizar"}
          </button>
        </div>

        {dados && (
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {dados.slots.map((s) => {
              const total = s.pons.reduce((n, p) => n + p.total, 0);
              const online = s.pons.reduce((n, p) => n + p.online, 0);
              return (
                <button
                  key={s.slot}
                  type="button"
                  onClick={() => {
                    setSlot(slot === s.slot ? "todos" : s.slot);
                    setPon("todas");
                  }}
                  className={`rounded-lg border px-3 py-2 text-left ${
                    slot === s.slot
                      ? "border-indigo-500 bg-indigo-950/60"
                      : "border-stone-700 bg-stone-950 hover:bg-stone-800"
                  }`}
                >
                  <p className="text-xs uppercase tracking-wide text-gray-400">Slot {s.slot}</p>
                  <p className="text-lg font-bold text-white">
                    {online}
                    <span className="text-sm font-normal text-gray-400"> / {total} online</span>
                  </p>
                </button>
              );
            })}
            <div className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2">
              <p className="text-xs uppercase tracking-wide text-gray-400">Sinal crítico</p>
              <p className={`text-lg font-bold ${totalCritico ? "text-red-400" : "text-white"}`}>
                {totalCritico}
              </p>
            </div>
            <div className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2">
              <p className="text-xs uppercase tracking-wide text-gray-400">Sem cliente</p>
              <p className="text-lg font-bold text-white">{semCliente}</p>
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem] flex-1">
            <label className={ROTULO}>Buscar</label>
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Nome, login, PPPoE, SN, IP, MAC ou 13/2/5"
              className={`${CAMPO} mt-1`}
            />
          </div>
          <div className="w-28">
            <label className={ROTULO}>Slot</label>
            <select
              value={slot}
              onChange={(e) => {
                setSlot(e.target.value === "todos" ? "todos" : Number(e.target.value));
                setPon("todas");
              }}
              className={`${CAMPO} mt-1`}
            >
              <option value="todos">Todos</option>
              {dados?.slots.map((s) => (
                <option key={s.slot} value={s.slot}>
                  {s.slot}
                </option>
              ))}
            </select>
          </div>
          <div className="w-28">
            <label className={ROTULO}>PON</label>
            <select
              value={pon}
              disabled={slot === "todos"}
              onChange={(e) => setPon(e.target.value === "todas" ? "todas" : Number(e.target.value))}
              className={`${CAMPO} mt-1 disabled:opacity-50`}
            >
              <option value="todas">Todas</option>
              {ponsDoSlot.map((p) => (
                <option key={p.pon} value={p.pon}>
                  {p.pon} ({p.online}/{p.total})
                </option>
              ))}
            </select>
          </div>
          <div className="w-44">
            <label className={ROTULO}>Mostrar</label>
            <select
              value={filtro}
              onChange={(e) => setFiltro(e.target.value as FiltroEstado)}
              className={`${CAMPO} mt-1`}
            >
              <option value="todos">Todas</option>
              <option value="online">Só online</option>
              <option value="fora">Offline</option>
              <option value="ruim">Sinal ruim</option>
              <option value="semcliente">Sem cliente</option>
            </select>
          </div>
          <div className="w-40">
            <label className={ROTULO}>Ordenar</label>
            <select
              value={ordem}
              onChange={(e) => setOrdem(e.target.value as Ordem)}
              className={`${CAMPO} mt-1`}
            >
              <option value="onu">Slot / PON / ONU</option>
              <option value="sinal">Pior sinal primeiro</option>
            </select>
          </div>
        </div>

        {ponSelecionada && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-stone-700 bg-stone-950 px-3 py-2">
            <p className="text-xs text-gray-400">
              PON {slot}/{pon}: {ponSelecionada.online} de {ponSelecionada.total} online
              {ponSelecionada.sinalEm && <> · sinal de {dataCurta(ponSelecionada.sinalEm)}</>}
              {ponSelecionada.clientesEm && (
                <> · clientes identificados às {dataCurta(ponSelecionada.clientesEm)}</>
              )}
            </p>
            <button
              type="button"
              disabled={identificando}
              onClick={identificarClientes}
              title="Lê a WAN de cada ONU online da PON (ou o MAC do roteador, se a ONU estiver em bridge) e procura nas sessões PPPoE abertas do MK-Auth"
              className="inline-flex items-center gap-2 rounded-md border border-indigo-500 px-3 py-1.5 text-sm font-medium text-indigo-200 hover:bg-indigo-950 disabled:border-stone-700 disabled:text-gray-500"
            >
              <HiUserGroup className={identificando ? "animate-pulse" : ""} />
              {identificando ? "Lendo as ONUs da PON…" : "Identificar clientes pelo PPPoE"}
            </button>
          </div>
        )}
      </div>

      {(erro || dados?.sinal.erro) && (
        <p className="flex items-start gap-2 rounded-md border border-red-900 bg-red-950/60 p-3 text-sm text-red-300">
          <HiExclamationTriangle className="mt-0.5 shrink-0" />
          {erro || `Sinal: ${dados?.sinal.erro}`}
        </p>
      )}

      {dados && (
        <div className="overflow-x-auto rounded-xl border border-stone-800 bg-stone-900">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-stone-800 text-xs uppercase tracking-wide text-gray-400">
              <tr>
                <th className="px-3 py-2">Slot/PON/ONU</th>
                <th className="px-3 py-2">Cliente</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2 text-right">RX (dBm)</th>
                <th className="px-3 py-2">Modelo</th>
                <th className="px-3 py-2">SN</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-800">
              {lista.map((o) => (
                <tr key={local(o)} className="hover:bg-stone-800/50">
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-gray-300">{local(o)}</td>
                  <td className="px-3 py-2">
                    {o.cliente ? (
                      <div>
                        <p className="font-medium text-white">{o.cliente.nome}</p>
                        <p className="text-xs text-gray-400">
                          {o.clienteOrigem === "agora" ? (
                            <span
                              className="inline-flex items-center gap-1 font-mono text-emerald-300"
                              title={
                                o.ip
                                  ? `Sessão PPPoE aberta agora com o IP ${o.ip} da WAN desta ONU`
                                  : `Roteador ${o.macs.join(", ")} atrás desta ONU (sessão PPPoE aberta ou MAC no cadastro)`
                              }
                            >
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                              {o.pppoe ? `PPPoE ${o.pppoe}` : `roteador ${o.macs[0]}`}
                            </span>
                          ) : (
                            <span className="font-mono" title="Login (usuário PPPoE) no MK-Auth">
                              PPPoE {o.cliente.login}
                            </span>
                          )}
                          {o.cliente.bloqueado && (
                            <span className="ml-2 rounded bg-red-900/50 px-1.5 text-red-300">
                              bloqueado
                            </span>
                          )}
                          {!o.cliente.ativo && (
                            <span className="ml-2 rounded bg-stone-800 px-1.5 text-gray-400">
                              desativado
                            </span>
                          )}
                          {o.clienteOrigem === "cadastro" && (
                            <span
                              className="ml-2 rounded bg-sky-900/40 px-1.5 text-sky-300"
                              title="O SN desta ONU está no cadastro do cliente (tags, mac_serial, onu_ont ou mac)."
                            >
                              SN no cadastro
                            </span>
                          )}
                          {o.clienteOrigem === "porta" && (
                            <span
                              className="ml-2 rounded bg-violet-900/40 px-1.5 text-violet-300"
                              title="Slot/PON/ONU está no campo Porta OLT do cadastro do cliente."
                            >
                              porta no cadastro
                            </span>
                          )}
                          {o.clienteOrigem === "historico" && (
                            <span
                              className="ml-2 rounded bg-amber-900/40 px-1.5 text-amber-300"
                              title="Último cliente visto nesta ONU pelo PPPoE."
                            >
                              visto em {dataCurta(o.clienteVistoEm)}
                            </span>
                          )}
                        </p>
                      </div>
                    ) : o.pppoe ? (
                      <div>
                        <p className="text-gray-400">Sem cadastro no MK-Auth</p>
                        <p className="font-mono text-xs text-emerald-300">PPPoE {o.pppoe}</p>
                      </div>
                    ) : (
                      <span className="text-gray-500">
                        {o.ip
                          ? `IP ${o.ip} sem sessão PPPoE`
                          : o.macs.length
                            ? `Roteador ${o.macs.join(", ")} sem sessão PPPoE`
                            : o.estado === "up"
                              ? "Não identificado"
                              : "—"}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`whitespace-nowrap rounded border px-2 py-0.5 text-xs ${
                        o.estado === "up"
                          ? "border-emerald-800 bg-emerald-900/50 text-emerald-300"
                          : "border-red-900 bg-red-900/40 text-red-300"
                      }`}
                    >
                      {o.estado === "up" ? "Online" : "Offline"}
                    </span>
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono ${o.sinal ? COR_SINAL[o.sinal] : "text-gray-500"}`}
                  >
                    {o.rx !== null ? (
                      <>
                        {o.rx.toFixed(2)}
                        {o.rxOlt !== null && (
                          <p
                            className="text-xs text-gray-500"
                            title="Potência que a OLT recebe desta ONU (OLT RECV POWER)"
                          >
                            OLT {o.rxOlt.toFixed(2)}
                          </p>
                        )}
                      </>
                    ) : o.estado === "up" && lendoSinal ? (
                      <span title="Sinal ainda na fila de leitura. Escolha a PON para ler ela primeiro.">…</span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-gray-300">{o.tipo}</td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-gray-400">{o.sn}</td>
                </tr>
              ))}
              {lista.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-gray-500">
                    Nenhuma ONU com esse filtro.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {filtradas.length > MAX_LINHAS && (
            <p className="border-t border-stone-800 px-3 py-2 text-xs text-gray-400">
              Mostrando {MAX_LINHAS} de {filtradas.length} ONUs. Escolha um slot/PON ou busque para ver
              as outras.
            </p>
          )}
        </div>
      )}

      <p className="text-xs text-gray-500">
        Sinal (RX da ONU): <span className="text-emerald-400">bom</span> acima de -25 dBm ·{" "}
        <span className="text-amber-400">atenção</span> de -25 a -27 ·{" "}
        <span className="text-red-400">crítico</span> abaixo de -27 (embaixo, em cinza, o que a
        OLT recebe da ONU). O cliente vem do SN da ONU
        (campo tags do cadastro do MK-Auth) ou do slot/PON/ONU no campo Porta OLT ou, ao identificar os clientes de uma PON, da sessão PPPoE aberta (ponto
        verde) com o IP da WAN da ONU ou com o MAC do roteador atrás dela, se estiver em bridge. No
        slot 14 (placa EPON) só pelo cadastro. Só leitura: nada é alterado na OLT.
      </p>
    </div>
  );
}
