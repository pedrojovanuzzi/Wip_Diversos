"use client";

import React, { useState, useTransition } from "react";
import axios from "axios";
import { useRouter } from "next/navigation";
import NavBar from "@/components/NavBar";
import type { User } from "@/lib/auth";
import { useNotification } from "@/lib/NotificationContext";

interface Tecnico {
  id: number;
  nome: string;
}

interface LoginApp {
  id: number;
  login: string;
  ativo: boolean;
  /** ids do sis_func atrelados. */
  tecnicos: number[];
  aparelhos: { id: number; nome: string; visto_em: string; conectado: boolean }[];
}

export interface DadosLoginsApp {
  logins: LoginApp[];
  tecnicos: Tecnico[];
  erro: string;
}

/** Formulário aberto: `id` nulo = login novo. */
interface Formulario {
  id: number | null;
  login: string;
  senha: string;
  tecnicos: Set<number>;
}

const dataHoraBr = (s: string) =>
  `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}`;

const campo =
  "w-full h-[38px] px-3 rounded-md border border-gray-300 bg-white text-gray-800 text-[14px]";
const botao =
  "h-[30px] px-3 rounded-md border border-gray-300 bg-white text-gray-700 text-[13px] font-semibold hover:border-blue-500 hover:text-blue-700 disabled:opacity-50";

export default function NotificacoesAppClient({ user, dados }: { user: User; dados: DadosLoginsApp }) {
  const router = useRouter();
  const { showError, showSuccess } = useNotification();
  const [atualizando, startTransition] = useTransition();
  const [salvando, setSalvando] = useState(false);
  const [form, setForm] = useState<Formulario | null>(null);
  const [busca, setBusca] = useState("");
  // login com a exclusão esperando confirmação
  const [excluindo, setExcluindo] = useState<number | null>(null);

  const { logins, tecnicos, erro } = dados;
  const nomeDe = (id: number) => tecnicos.find((t) => t.id === id)?.nome ?? `#${id}`;

  /** Chama a API, avisa o resultado e busca a lista de novo. */
  const chamar = async (
    metodo: "post" | "put" | "delete",
    caminho: string,
    corpo: object | undefined,
    sucesso: (r: any) => string,
  ) => {
    setSalvando(true);
    try {
      const { data } = await axios.request({
        method: metodo,
        url: `${process.env.REACT_APP_URL}/notificacao-app/logins${caminho}`,
        data: corpo,
        headers: { Authorization: `Bearer ${user.token}` },
      });
      showSuccess(sucesso(data));
      startTransition(() => router.refresh());
      return true;
    } catch (e: any) {
      showError(e?.response?.data?.message || "Não foi possível concluir. Tente de novo.");
      return false;
    } finally {
      setSalvando(false);
    }
  };

  const abrir = (l?: LoginApp) => {
    setBusca("");
    setExcluindo(null);
    setForm({
      id: l?.id ?? null,
      login: l?.login ?? "",
      senha: "",
      // Quem saiu do MK-Auth não entra: a API recusaria.
      tecnicos: new Set((l?.tecnicos ?? []).filter((id) => tecnicos.some((t) => t.id === id))),
    });
  };

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    if (!form.tecnicos.size) {
      showError("Atrele pelo menos um funcionário.");
      return;
    }
    const corpo = {
      login: form.login,
      ...(form.senha ? { senha: form.senha } : {}),
      tecnicos: [...form.tecnicos],
    };
    const ok = form.id
      ? await chamar("put", `/${form.id}`, corpo, () =>
          form.senha
            ? "Login alterado. Com a senha nova, é preciso entrar de novo no app."
            : "Login alterado.",
        )
      : await chamar("post", "", corpo, () => `Login ${form.login} criado.`);
    if (ok) setForm(null);
  };

  const alternarTecnico = (id: number) =>
    setForm((f) => {
      if (!f) return f;
      const n = new Set(f.tecnicos);
      n.has(id) ? n.delete(id) : n.add(id);
      return { ...f, tecnicos: n };
    });

  return (
    <div className="min-h-screen bg-gray-50 text-gray-800">
      <NavBar user={user} />
      <div className="max-w-[1000px] mx-auto px-3 sm:px-6 pt-3 pb-10">
        {/* pl: a seta do menu; pr: os botões do tema e do sino */}
        <div className="mb-4 pl-14 pr-28">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="text-[22px] sm:text-[26px] font-bold leading-tight">App dos técnicos</h1>
            <button
              type="button"
              onClick={() => abrir()}
              className="h-[36px] px-4 rounded-md bg-blue-600 text-white text-[14px] font-semibold hover:bg-blue-700 dark:bg-blue-600 dark:text-white"
            >
              + Novo login
            </button>
          </div>
          <p className="text-[13px] text-gray-500 mt-1">
            Quem entra no app com o login recebe uma notificação quando um chamado é atrelado a um dos
            funcionários dele na fila de chamados ou no MK-Auth.
          </p>
        </div>

        <section className="bg-white rounded-lg border border-gray-200 shadow-sm">
          {logins.map((l) => (
            <article key={l.id} className="p-4 border-b border-gray-200 last:border-b-0">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-[16px] font-bold break-all">
                    {l.login}
                    {!l.ativo && (
                      <span className="ml-2 px-2 py-0.5 rounded-full bg-gray-200 text-gray-700 text-[12px] font-semibold">
                        Desativado
                      </span>
                    )}
                  </h2>
                  <p className="text-[14px] text-gray-700 mt-0.5">
                    <span className="text-gray-500">Funcionários: </span>
                    {l.tecnicos.map(nomeDe).join(", ") || "nenhum"}
                  </p>
                  {l.aparelhos.length === 0 ? (
                    <p className="text-[13px] text-gray-500 mt-0.5">Ninguém entrou no app com este login.</p>
                  ) : (
                    <ul className="text-[13px] mt-0.5">
                      {l.aparelhos.map((a) => (
                        <li key={a.id} className={a.conectado ? "text-green-700" : "text-gray-500"}>
                          {a.nome}:{" "}
                          {a.conectado ? "conectado agora" : `desconectado, visto em ${dataHoraBr(a.visto_em)}`}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {excluindo === l.id ? (
                    <>
                      <button
                        type="button"
                        disabled={salvando}
                        onClick={async () => {
                          if (await chamar("delete", `/${l.id}`, undefined, () => `Login ${l.login} excluído.`)) {
                            setExcluindo(null);
                          }
                        }}
                        className="h-[30px] px-3 rounded-md bg-red-600 text-white text-[13px] font-semibold hover:bg-red-700 disabled:opacity-50 dark:bg-red-600 dark:text-white"
                      >
                        Excluir {l.login}
                      </button>
                      <button type="button" className={botao} onClick={() => setExcluindo(null)}>
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={salvando || !l.ativo || !l.aparelhos.length}
                        title="Manda uma notificação de teste para os aparelhos deste login. Some do celular em 30 segundos."
                        onClick={() =>
                          chamar("post", `/${l.id}/teste`, {}, (r) =>
                            r.conectados
                              ? `Teste enviado para ${r.conectados} aparelho(s).`
                              : "Nenhum aparelho conectado agora. Abra o app no celular e mande o teste de novo.",
                          )
                        }
                        className={botao}
                      >
                        Testar
                      </button>
                      <button type="button" disabled={salvando} onClick={() => abrir(l)} className={botao}>
                        Editar
                      </button>
                      <button
                        type="button"
                        disabled={salvando}
                        title={l.ativo ? "Tira o login dos aparelhos e para de notificar" : "Volta a permitir a entrada no app"}
                        onClick={() =>
                          chamar("put", `/${l.id}`, { ativo: !l.ativo }, () =>
                            l.ativo ? `Login ${l.login} desativado.` : `Login ${l.login} ativado.`,
                          )
                        }
                        className={botao}
                      >
                        {l.ativo ? "Desativar" : "Ativar"}
                      </button>
                      <button
                        type="button"
                        disabled={salvando}
                        onClick={() => setExcluindo(l.id)}
                        className={`${botao} hover:border-red-400 hover:text-red-700`}
                      >
                        Excluir
                      </button>
                    </>
                  )}
                </div>
              </div>
            </article>
          ))}
          {!logins.length && (
            <p className="text-center py-10 px-4 text-[15px] text-gray-500">
              {erro || "Nenhum login ainda. Crie um para cada técnico que vai usar o app."}
            </p>
          )}
        </section>
        <div className="mt-3 text-right">
          <button type="button" disabled={atualizando} onClick={() => startTransition(() => router.refresh())} className={botao}>
            {atualizando ? "Atualizando..." : "Atualizar lista"}
          </button>
        </div>
      </div>

      {form && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"
          onKeyDown={(e) => e.key === "Escape" && !salvando && setForm(null)}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="titulo-login-app"
            onSubmit={salvar}
            autoComplete="off"
            className="w-full max-w-[480px] max-h-full overflow-y-auto bg-white rounded-lg border border-gray-200 shadow-xl p-4 text-[14px] text-gray-800"
          >
            <h2 id="titulo-login-app" className="text-[17px] font-bold mb-3">
              {form.id ? "Editar login do app" : "Novo login do app"}
            </h2>
            <label className="block font-semibold mb-1" htmlFor="login-app">
              Login
            </label>
            <input
              id="login-app"
              autoFocus
              required
              minLength={3}
              maxLength={50}
              autoCapitalize="none"
              autoComplete="off"
              value={form.login}
              onChange={(e) => setForm({ ...form, login: e.target.value.toLowerCase() })}
              className={campo}
            />
            <label className="block font-semibold mt-3 mb-1" htmlFor="senha-app">
              {form.id ? "Senha nova (em branco mantém a atual)" : "Senha"}
            </label>
            {/* Visível de propósito: o administrador cria e passa para o técnico. */}
            <input
              id="senha-app"
              type="text"
              required={!form.id}
              minLength={6}
              maxLength={72}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              value={form.senha}
              onChange={(e) => setForm({ ...form, senha: e.target.value })}
              className={campo}
            />
            <fieldset className="mt-3">
              <legend className="font-semibold mb-1">
                Funcionários atrelados ({form.tecnicos.size})
              </legend>
              {tecnicos.length > 8 && (
                <input
                  type="search"
                  aria-label="Buscar funcionário"
                  placeholder="Buscar funcionário"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  className={`${campo} mb-1`}
                />
              )}
              <div className="max-h-[220px] overflow-y-auto rounded-md border border-gray-300 py-1">
                {tecnicos
                  .filter((t) => (t.nome || "").toLowerCase().includes(busca.trim().toLowerCase()))
                  .map((t) => (
                    <label key={t.id} className="flex items-center gap-2 px-3 py-1.5 cursor-pointer hover:bg-gray-100">
                      <input
                        type="checkbox"
                        checked={form.tecnicos.has(t.id)}
                        onChange={() => alternarTecnico(t.id)}
                        className="w-4 h-4"
                      />
                      {t.nome}
                    </label>
                  ))}
              </div>
            </fieldset>
            <div className="flex justify-end gap-2 mt-4">
              <button
                type="button"
                disabled={salvando}
                onClick={() => setForm(null)}
                className="h-[36px] px-4 rounded-md border border-gray-300 bg-white text-gray-700 font-semibold hover:bg-gray-50 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={salvando}
                className="h-[36px] px-4 rounded-md bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 dark:bg-blue-600 dark:text-white"
              >
                {salvando ? "Salvando..." : form.id ? "Salvar" : "Criar login"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
