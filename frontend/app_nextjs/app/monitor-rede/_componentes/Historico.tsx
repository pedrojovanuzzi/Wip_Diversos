"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import { format } from "date-fns";
import { FiArrowRight, FiEdit2, FiRefreshCw, FiX } from "react-icons/fi";
import {
  Grafico,
  SeloSituacao,
  descreverAlvo,
  desde,
  type Evento,
  type Host,
} from "./comum";

/** Detalhes de um equipamento: situação, latência recente e quedas. */
export function Historico({
  host,
  token,
  podeEditar,
  testando,
  aoTestar,
  aoEditar,
  aoFechar,
}: {
  host: Host;
  token: string;
  podeEditar: boolean;
  testando: boolean;
  aoTestar: (host: Host) => void;
  aoEditar: (host: Host) => void;
  aoFechar: () => void;
}) {
  const [eventos, setEventos] = useState<Evento[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  // Recarrega quando a situação muda (o pai atualiza `host` a cada consulta).
  useEffect(() => {
    let cancelado = false;
    axios
      .get(`${process.env.REACT_APP_URL}/monitor-rede/${host.id}/eventos`, {
        headers: { Authorization: `Bearer ${token}` },
        params: { limite: 100 },
      })
      .then((r) => !cancelado && setEventos(r.data.eventos ?? []))
      .catch((e) => !cancelado && setErro(e.response?.data?.message || "Erro ao buscar o histórico."));
    return () => {
      cancelado = true;
    };
  }, [host.id, host.situacao, token]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onClick={aoFechar}>
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 p-4">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-bold text-slate-900">{host.nome}</h2>
            <p className="truncate font-mono text-xs text-slate-500">
              {host.tipo.toUpperCase()} · {descreverAlvo(host)}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <SeloSituacao situacao={host.situacao} />
              <span className="text-xs text-slate-500">{desde(host.situacao_desde)}</span>
            </div>
          </div>
          <button
            onClick={aoFechar}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            aria-label="Fechar"
          >
            <FiX />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 p-4 text-center">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
            <p className="text-[11px] text-slate-500">Latência</p>
            <p className="text-sm font-semibold text-slate-900">
              {host.latencia_ms !== null ? `${host.latencia_ms} ms` : "—"}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
            <p className="text-[11px] text-slate-500">No ar (24h)</p>
            <p className="text-sm font-semibold text-slate-900">
              {host.disponibilidade_24h != null ? `${host.disponibilidade_24h}%` : "—"}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
            <p className="text-[11px] text-slate-500">Testa a cada</p>
            <p className="text-sm font-semibold text-slate-900">{host.intervalo}s</p>
          </div>
        </div>

        <div className="px-4">
          <p className="mb-1 text-xs text-slate-500">Últimos testes</p>
          <Grafico pontos={host.historico ?? []} largura={380} altura={48} />
          <p className="mt-2 text-xs text-slate-600">{host.ultima_mensagem ?? "Ainda não testado."}</p>
          <p className="mt-1 text-xs text-slate-500">
            {!host.avisar
              ? "Aviso no WhatsApp desligado para este equipamento."
              : host.alerta_queda_em
                ? `Aviso de queda enviado no WhatsApp ${desde(host.alerta_queda_em)}.`
                : host.ultimo_alerta_em
                  ? `Último aviso no WhatsApp ${desde(host.ultimo_alerta_em)}.`
                  : null}
          </p>
        </div>

        <div className="flex gap-2 p-4">
          <button
            onClick={() => aoTestar(host)}
            disabled={testando || !host.ativo}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50 dark:bg-sky-600 dark:hover:bg-sky-500"
          >
            <FiRefreshCw className={testando ? "animate-spin" : ""} /> Testar agora
          </button>
          {podeEditar && (
            <button
              onClick={() => aoEditar(host)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <FiEdit2 /> Editar
            </button>
          )}
        </div>

        <div className="flex-1 overflow-auto border-t border-slate-200">
          <p className="px-4 pt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Mudanças de situação
          </p>
          {erro ? (
            <p className="p-4 text-sm text-rose-600">{erro}</p>
          ) : eventos === null ? (
            <p className="p-4 text-sm text-slate-500">Carregando…</p>
          ) : eventos.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">Nenhuma mudança registrada ainda.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {eventos.map((e) => (
                <li key={e.id} className="px-4 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs text-slate-500">
                      {format(new Date(e.created_at), "dd/MM HH:mm:ss")}
                    </span>
                    <SeloSituacao situacao={e.de} />
                    <FiArrowRight className="text-slate-400" />
                    <SeloSituacao situacao={e.para} />
                  </div>
                  {e.mensagem && <p className="mt-1 text-xs text-slate-600">{e.mensagem}</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
