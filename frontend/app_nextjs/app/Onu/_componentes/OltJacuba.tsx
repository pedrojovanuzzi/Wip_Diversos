"use client";

import React, { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { HiArrowPath, HiExclamationTriangle } from "react-icons/hi2";
import { mensagemDeErro } from "./AutorizarOnu";

type Cliente = {
  login: string;
  nome: string;
  bairro: string | null;
  ativo: boolean;
  bloqueado: boolean;
};

type OnuJacuba = {
  pon: number;
  onu: number;
  mac: string;
  estado: string;
  versao: string;
  rx: number | null;
  tx: number | null;
  temperatura: number | null;
  sinal: "bom" | "atencao" | "critico" | null;
  macs: string[];
  pppoe: string | null;
  cliente: Cliente | null;
  clienteOrigem: "agora" | "cadastro" | "historico" | null;
  clienteVistoEm: string | null;
};

type Leitura = {
  atualizadoEm: string;
  pons: { pon: number; total: number; online: number }[];
  onus: OnuJacuba[];
};

type FiltroEstado = "todos" | "online" | "fora" | "ruim";
type Ordem = "onu" | "sinal";

const CAMPO =
  "block w-full rounded-md border border-stone-700 bg-stone-900 px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-indigo-500";

const COR_SINAL: Record<string, string> = {
  bom: "text-emerald-400",
  atencao: "text-amber-400",
  critico: "text-red-400 font-semibold",
};

const COR_ESTADO: Record<string, string> = {
  online: "bg-emerald-900/50 text-emerald-300 border-emerald-800",
  offline: "bg-red-900/40 text-red-300 border-red-900",
  powerdown: "bg-stone-800 text-gray-400 border-stone-700",
};

const ROTULO_ESTADO: Record<string, string> = {
  online: "Online",
  offline: "Offline (LOS)",
  powerdown: "Desligada",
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

/**
 * Usuário PPPoE do cliente. Com sessão aberta agora pela ONU, ganha o ponto
 * verde; sem sessão (achado pelo cadastro ou pelo histórico), só o login.
 */
function SeloPppoe({ pppoe, login }: { pppoe: string | null; login: string }) {
  if (!pppoe)
    return <span title="Login / usuário PPPoE no MK-Auth">{login}</span>;
  return (
    <span
      className="inline-flex items-center gap-1 font-mono text-emerald-300"
      title="Sessão PPPoE aberta agora com o MAC do roteador desta ONU"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
      PPPoE {pppoe}
    </span>
  );
}

/**
 * Aba "OLT JACUBA": todas as ONUs da OLT EPON 192.168.22.2 com o sinal e o
 * cliente (achado pelo MAC do roteador no MK-Auth). Só leitura.
 */
export function OltJacuba({ token }: { token?: string }) {
  const [dados, setDados] = useState<Leitura | null>(null);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [pon, setPon] = useState<number | "todas">("todas");
  const [filtro, setFiltro] = useState<FiltroEstado>("todos");
  const [ordem, setOrdem] = useState<Ordem>("onu");

  async function carregar(atualizar = false) {
    setLoading(true);
    setErro("");
    try {
      const r = await axios.get<Leitura>(
        `${process.env.REACT_APP_URL}/OltJacuba${atualizar ? "?atualizar=1" : ""}`,
        { headers: { Authorization: `Bearer ${token}` }, timeout: 120000 },
      );
      setDados(r.data);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lista = useMemo(() => {
    if (!dados) return [];
    const termo = busca.trim().toLowerCase();
    const filtrada = dados.onus.filter((o) => {
      if (pon !== "todas" && o.pon !== pon) return false;
      if (filtro === "online" && o.estado !== "online") return false;
      if (filtro === "fora" && o.estado === "online") return false;
      if (filtro === "ruim" && o.sinal !== "critico" && o.sinal !== "atencao")
        return false;
      if (!termo) return true;
      return [
        o.cliente?.nome,
        o.cliente?.login,
        o.pppoe,
        o.mac,
        ...o.macs,
        `${o.pon}/${o.onu}`,
      ].some((v) => v?.toLowerCase().includes(termo));
    });
    return [...filtrada].sort((a, b) =>
      ordem === "sinal"
        ? (a.rx ?? 0) - (b.rx ?? 0)
        : a.pon - b.pon || a.onu - b.onu,
    );
  }, [dados, busca, pon, filtro, ordem]);

  const totalRuim =
    dados?.onus.filter((o) => o.sinal === "critico").length ?? 0;
  const semCliente = dados?.onus.filter((o) => !o.cliente).length ?? 0;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-stone-800 bg-stone-900 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-white">
              OLT Jacuba · 192.168.22.2
            </p>
            <p className="text-xs text-gray-400">
              {dados
                ? `Lido às ${dataCurta(dados.atualizadoEm)}`
                : "Lendo as ONUs da OLT…"}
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
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {dados.pons.map((p) => (
              <button
                key={p.pon}
                type="button"
                onClick={() => setPon(pon === p.pon ? "todas" : p.pon)}
                className={`rounded-lg border px-3 py-2 text-left ${
                  pon === p.pon
                    ? "border-indigo-500 bg-indigo-950/60"
                    : "border-stone-700 bg-stone-950 hover:bg-stone-800"
                }`}
              >
                <p className="text-xs uppercase tracking-wide text-gray-400">
                  PON {p.pon}
                </p>
                <p className="text-lg font-bold text-white">
                  {p.online}
                  <span className="text-sm font-normal text-gray-400">
                    {" "}
                    / {p.total} online
                  </span>
                </p>
              </button>
            ))}
            <div className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2">
              <p className="text-xs uppercase tracking-wide text-gray-400">
                Sinal crítico
              </p>
              <p
                className={`text-lg font-bold ${totalRuim ? "text-red-400" : "text-white"}`}
              >
                {totalRuim}
              </p>
            </div>
            <div className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2">
              <p className="text-xs uppercase tracking-wide text-gray-400">
                Sem cliente
              </p>
              <p className="text-lg font-bold text-white">{semCliente}</p>
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem] flex-1">
            <label className="block text-xs font-semibold uppercase tracking-wide text-gray-400">
              Buscar
            </label>
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Nome, PPPoE, MAC ou 6/17"
              className={`${CAMPO} mt-1`}
            />
          </div>
          <div className="w-44">
            <label className="block text-xs font-semibold uppercase tracking-wide text-gray-400">
              Mostrar
            </label>
            <select
              value={filtro}
              onChange={(e) => setFiltro(e.target.value as FiltroEstado)}
              className={`${CAMPO} mt-1`}
            >
              <option value="todos">Todas</option>
              <option value="online">Só online</option>
              <option value="fora">Desligadas / offline</option>
              <option value="ruim">Sinal ruim</option>
            </select>
          </div>
          <div className="w-40">
            <label className="block text-xs font-semibold uppercase tracking-wide text-gray-400">
              Ordenar
            </label>
            <select
              value={ordem}
              onChange={(e) => setOrdem(e.target.value as Ordem)}
              className={`${CAMPO} mt-1`}
            >
              <option value="onu">PON / ONU</option>
              <option value="sinal">Pior sinal primeiro</option>
            </select>
          </div>
        </div>
      </div>

      {erro && (
        <p className="flex items-start gap-2 rounded-md border border-red-900 bg-red-950/60 p-3 text-sm text-red-300">
          <HiExclamationTriangle className="mt-0.5 shrink-0" />
          {erro}
        </p>
      )}

      {dados && (
        <div className="overflow-x-auto rounded-xl border border-stone-800 bg-stone-900">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-stone-800 text-xs uppercase tracking-wide text-gray-400">
              <tr>
                <th className="px-3 py-2">PON/ONU</th>
                <th className="px-3 py-2">Cliente</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2 text-right">RX (dBm)</th>
                <th className="px-3 py-2 text-right">TX (dBm)</th>
                <th className="px-3 py-2 text-right">Temp.</th>
                <th className="px-3 py-2">MAC da ONU</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-800">
              {lista.map((o) => (
                <tr key={`${o.pon}/${o.onu}`} className="hover:bg-stone-800/50">
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-gray-300">
                    {o.pon}/{o.onu}
                  </td>
                  <td className="px-3 py-2">
                    {o.cliente ? (
                      <div>
                        <p className="font-medium text-white">
                          {o.cliente.nome}
                        </p>
                        <p className="text-xs text-gray-400">
                          <SeloPppoe pppoe={o.pppoe} login={o.cliente.login} />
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
                              title="O MAC desta ONU está no cadastro do cliente (mac, mac_serial ou onu_ont)."
                            >
                              MAC da ONU
                            </span>
                          )}
                          {o.clienteOrigem === "historico" && (
                            <span
                              className="ml-2 rounded bg-amber-900/40 px-1.5 text-amber-300"
                              title="A ONU não está passando tráfego agora; este é o último cliente visto nela."
                            >
                              visto em {dataCurta(o.clienteVistoEm)}
                            </span>
                          )}
                        </p>
                      </div>
                    ) : o.pppoe ? (
                      <div>
                        <p className="text-gray-400">Sem cadastro no MK-Auth</p>
                        <p className="text-xs text-gray-400">
                          <SeloPppoe pppoe={o.pppoe} login={o.pppoe} />
                        </p>
                      </div>
                    ) : (
                      <span className="text-gray-500">
                        {o.estado === "online" ? "Não identificado" : "—"}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`whitespace-nowrap rounded border px-2 py-0.5 text-xs ${
                        COR_ESTADO[o.estado] || "border-stone-700 text-gray-300"
                      }`}
                    >
                      {ROTULO_ESTADO[o.estado] || o.estado}
                    </span>
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono ${o.sinal ? COR_SINAL[o.sinal] : "text-gray-500"}`}
                  >
                    {o.rx !== null ? o.rx.toFixed(2) : "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-gray-300">
                    {o.tx !== null ? o.tx.toFixed(2) : "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-gray-300">
                    {o.temperatura !== null
                      ? `${o.temperatura.toFixed(0)}°`
                      : "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-gray-400">
                    {o.mac}
                  </td>
                </tr>
              ))}
              {lista.length === 0 && (
                <tr>
                  <td
                    colSpan={7}
                    className="px-3 py-6 text-center text-gray-500"
                  >
                    Nenhuma ONU com esse filtro.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-gray-500">
        Sinal: <span className="text-emerald-400">bom</span> acima de -25 dBm ·{" "}
        <span className="text-amber-400">atenção</span> de -25 a -27 ·{" "}
        <span className="text-red-400">crítico</span> abaixo de -27. O cliente
        vem do MAC do roteador que passa pela ONU (sessão PPPoE aberta, com
        ponto verde, ou MAC do cadastro) ou do MAC da própria ONU no cadastro
        do MK-Auth.
      </p>
    </div>
  );
}
