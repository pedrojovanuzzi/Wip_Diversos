"use client";

import { useState } from "react";
import { FiTrash2, FiX } from "react-icons/fi";
import type { Host, TipoSonda } from "./comum";

export type DadosForm = {
  nome: string;
  tipo: TipoSonda;
  endereco: string;
  porta: string;
  intervalo: string;
  timeout_ms: string;
  falhas_para_cair: string;
  pai_id: string;
  grupo: string;
  ativo: boolean;
  avisar: boolean;
};

const campo =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-200";
const rotulo = "block text-xs font-medium text-slate-600 mb-1";

const DICA: Record<TipoSonda, string> = {
  ping: "IP ou nome do equipamento, ex.: 10.0.0.1",
  tcp: "IP ou nome; a porta vai no campo ao lado",
  http: "URL completa, ex.: https://site.com.br/status",
};

/** Janela de adicionar/editar equipamento (só nível 5 abre). */
export function FormHost({
  host,
  padrao,
  hosts,
  salvando,
  erro,
  aoSalvar,
  aoRemover,
  aoFechar,
}: {
  host: Host | null;
  /** Valores iniciais de um equipamento novo (ex.: "Adicionar ligado a este"). */
  padrao?: Partial<DadosForm>;
  hosts: Host[];
  salvando: boolean;
  erro: string | null;
  aoSalvar: (dados: DadosForm) => void;
  aoRemover: (host: Host) => void;
  aoFechar: () => void;
}) {
  const [dados, setDados] = useState<DadosForm>({
    nome: host?.nome ?? "",
    tipo: host?.tipo ?? "ping",
    endereco: host?.endereco ?? "",
    porta: host?.porta ? String(host.porta) : "",
    intervalo: String(host?.intervalo ?? 30),
    timeout_ms: String(host?.timeout_ms ?? 2000),
    falhas_para_cair: String(host?.falhas_para_cair ?? 2),
    pai_id: host?.pai_id ? String(host.pai_id) : "",
    grupo: host?.grupo ?? "",
    ativo: host?.ativo ?? true,
    avisar: host?.avisar ?? true,
    ...(host ? {} : padrao),
  });
  const [confirmarRemocao, setConfirmarRemocao] = useState(false);

  const mudar = <K extends keyof DadosForm>(chave: K, valor: DadosForm[K]) =>
    setDados((d) => ({ ...d, [chave]: valor }));

  const grupos = [...new Set(hosts.map((h) => h.grupo).filter(Boolean))] as string[];
  const pais = hosts.filter((h) => h.id !== host?.id);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={aoFechar}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          aoSalvar(dados);
        }}
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">
            {host ? `Editar ${host.nome}` : "Adicionar equipamento"}
          </h2>
          <button
            type="button"
            onClick={aoFechar}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            aria-label="Fechar"
          >
            <FiX />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className={rotulo}>Nome</label>
            <input
              className={campo}
              value={dados.nome}
              onChange={(e) => mudar("nome", e.target.value)}
              placeholder="Ex.: Concentrador PPPoE 1"
              required
              autoFocus
            />
          </div>

          <div>
            <label className={rotulo}>Como testar</label>
            <select
              className={campo}
              value={dados.tipo}
              onChange={(e) => mudar("tipo", e.target.value as TipoSonda)}
            >
              <option value="ping">Ping (ICMP)</option>
              <option value="tcp">Porta TCP</option>
              <option value="http">HTTP / site</option>
            </select>
          </div>

          <div>
            <label className={rotulo}>Grupo</label>
            <input
              className={campo}
              list="monitor-rede-grupos"
              value={dados.grupo}
              onChange={(e) => mudar("grupo", e.target.value)}
              placeholder="Ex.: Torres, Servidores"
            />
            <datalist id="monitor-rede-grupos">
              {grupos.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </div>

          <div className={dados.tipo === "tcp" ? "" : "col-span-2"}>
            <label className={rotulo}>Endereço</label>
            <input
              className={`${campo} font-mono`}
              value={dados.endereco}
              onChange={(e) => mudar("endereco", e.target.value)}
              placeholder={DICA[dados.tipo]}
              required
            />
          </div>

          {dados.tipo === "tcp" && (
            <div>
              <label className={rotulo}>Porta</label>
              <input
                className={campo}
                type="number"
                min={1}
                max={65535}
                value={dados.porta}
                onChange={(e) => mudar("porta", e.target.value)}
                placeholder="Ex.: 22, 443, 8291"
                required
              />
            </div>
          )}

          <div>
            <label className={rotulo}>Testar a cada (segundos)</label>
            <input
              className={campo}
              type="number"
              min={5}
              max={3600}
              value={dados.intervalo}
              onChange={(e) => mudar("intervalo", e.target.value)}
            />
          </div>

          <div>
            <label className={rotulo}>Esperar resposta por (ms)</label>
            <input
              className={campo}
              type="number"
              min={200}
              max={15000}
              step={100}
              value={dados.timeout_ms}
              onChange={(e) => mudar("timeout_ms", e.target.value)}
            />
          </div>

          <div>
            <label className={rotulo}>Falhas seguidas até "caído"</label>
            <input
              className={campo}
              type="number"
              min={1}
              max={10}
              value={dados.falhas_para_cair}
              onChange={(e) => mudar("falhas_para_cair", e.target.value)}
            />
          </div>

          <div>
            <label className={rotulo}>Ligado em (pai)</label>
            <select
              className={campo}
              value={dados.pai_id}
              onChange={(e) => mudar("pai_id", e.target.value)}
            >
              <option value="">— nenhum —</option>
              {pais.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.nome}
                </option>
              ))}
            </select>
          </div>

          <p className="col-span-2 text-xs text-slate-500">
            Se o equipamento pai cair, este aparece como <b>inalcançável</b> em vez de caído,
            para não disparar alarme de tudo que está atrás dele.
          </p>

          <label className="col-span-2 flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={dados.avisar}
              onChange={(e) => mudar("avisar", e.target.checked)}
              className="size-4 rounded border-slate-300"
            />
            Avisar no WhatsApp quando cair
          </label>

          {host && (
            <label className="col-span-2 flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={dados.ativo}
                onChange={(e) => mudar("ativo", e.target.checked)}
                className="size-4 rounded border-slate-300"
              />
              Monitorando (desmarque para pausar)
            </label>
          )}
        </div>

        {erro && (
          <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{erro}</p>
        )}

        <div className="mt-5 flex items-center justify-between gap-2">
          {host ? (
            confirmarRemocao ? (
              <button
                type="button"
                onClick={() => aoRemover(host)}
                disabled={salvando}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-3 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                <FiTrash2 /> Confirmar remoção
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmarRemocao(true)}
                className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700 hover:bg-rose-100"
              >
                <FiTrash2 /> Remover
              </button>
            )
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={aoFechar}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={salvando}
              className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50 dark:bg-sky-600 dark:hover:bg-sky-500"
            >
              {salvando ? "Salvando…" : "Salvar"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
