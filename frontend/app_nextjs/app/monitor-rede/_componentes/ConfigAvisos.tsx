"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import { FaWhatsapp } from "react-icons/fa";
import { FiSend, FiX } from "react-icons/fi";

type Config = {
  whatsapp_ativo: boolean;
  numeros: string[];
  espera_minutos: number;
  repetir_minutos: number;
  avisar_volta: boolean;
};

type ResultadoTeste = { enviados: number; erros: { numero: string; erro: string }[] };

const campo =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-200";
const rotulo = "block text-xs font-medium text-slate-600 mb-1";

/** Engrenagem dos avisos por WhatsApp (só nível 5 abre). */
export function ConfigAvisos({
  api,
  token,
  aoFechar,
  aoSalvar,
}: {
  api: string;
  token: string;
  aoFechar: () => void;
  aoSalvar: (msg: string) => void;
}) {
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  const [cfg, setCfg] = useState<Config | null>(null);
  const [numeros, setNumeros] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [testando, setTestando] = useState(false);
  const [teste, setTeste] = useState<ResultadoTeste | null>(null);

  useEffect(() => {
    axios
      .get<Config>(`${api}/config`, auth)
      .then((r) => {
        setCfg(r.data);
        setNumeros(r.data.numeros.join("\n"));
      })
      .catch((e) => setErro(e.response?.data?.message || "Erro ao carregar a configuração."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mudar = <K extends keyof Config>(k: K, v: Config[K]) =>
    setCfg((c) => (c ? { ...c, [k]: v } : c));

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfg) return;
    setSalvando(true);
    setErro(null);
    try {
      await axios.put(`${api}/config`, { ...cfg, numeros }, auth);
      aoSalvar(cfg.whatsapp_ativo ? "Avisos por WhatsApp ligados." : "Avisos por WhatsApp desligados.");
      aoFechar();
    } catch (e: any) {
      setErro(e.response?.data?.message || "Erro ao salvar.");
    } finally {
      setSalvando(false);
    }
  };

  const enviarTeste = async () => {
    setTestando(true);
    setTeste(null);
    setErro(null);
    try {
      const r = await axios.post<ResultadoTeste>(`${api}/config/teste`, { numeros }, auth);
      setTeste(r.data);
    } catch (e: any) {
      setErro(e.response?.data?.message || "Erro ao enviar o teste.");
    } finally {
      setTestando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={aoFechar}>
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={salvar}
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <FaWhatsapp className="text-emerald-600" /> Avisos por WhatsApp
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

        {!cfg ? (
          <p className="py-8 text-center text-sm text-slate-500">{erro ?? "Carregando…"}</p>
        ) : (
          <div className="space-y-4">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
              <input
                type="checkbox"
                checked={cfg.whatsapp_ativo}
                onChange={(e) => mudar("whatsapp_ativo", e.target.checked)}
                className="size-4 rounded border-slate-300"
              />
              Mandar aviso quando um equipamento cair
            </label>

            <div>
              <label className={rotulo}>Números que recebem (um por linha, com DDD)</label>
              <textarea
                className={`${campo} font-mono`}
                rows={3}
                value={numeros}
                onChange={(e) => setNumeros(e.target.value)}
                placeholder={"Ex.: 11 99999-8888\n(um número por linha)"}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={rotulo}>Avisar depois de caído por (min)</label>
                <input
                  className={campo}
                  type="number"
                  min={0}
                  max={120}
                  value={cfg.espera_minutos}
                  onChange={(e) => mudar("espera_minutos", Number(e.target.value))}
                />
              </div>
              <div>
                <label className={rotulo}>Não repetir o mesmo antes de (min)</label>
                <input
                  className={campo}
                  type="number"
                  min={0}
                  max={1440}
                  value={cfg.repetir_minutos}
                  onChange={(e) => mudar("repetir_minutos", Number(e.target.value))}
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={cfg.avisar_volta}
                onChange={(e) => mudar("avisar_volta", e.target.checked)}
                className="size-4 rounded border-slate-300"
              />
              Avisar também quando voltar
            </label>

            <div className="rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
              <p className="mb-1 font-semibold text-slate-700">Contra alarme falso</p>
              Só avisa equipamento <b>caído</b> (já passou das falhas seguidas dele) há o tempo acima, e
              testa de novo na hora de mandar. Equipamento <b>inalcançável</b> (o pai caiu) não avisa
              sozinho: entra como "equipamentos atrás". Quedas no mesmo momento vão numa mensagem só. A
              volta só é avisada se a queda foi, e depois do mesmo tempo no ar. Cada equipamento pode
              desligar o aviso no cadastro dele.
            </div>

            {teste && (
              <div
                className={`rounded-lg px-3 py-2 text-sm ${
                  teste.erros.length ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"
                }`}
              >
                {teste.enviados} teste{teste.enviados === 1 ? "" : "s"} enviado
                {teste.enviados === 1 ? "" : "s"}.
                {teste.erros.map((e) => (
                  <p key={e.numero} className="mt-1 text-xs">
                    {e.numero}: {e.erro}
                  </p>
                ))}
              </div>
            )}
            {erro && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{erro}</p>}
          </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={enviarTeste}
            disabled={!cfg || testando || !numeros.trim()}
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
          >
            <FiSend /> {testando ? "Enviando…" : "Enviar teste"}
          </button>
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
              disabled={!cfg || salvando}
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
