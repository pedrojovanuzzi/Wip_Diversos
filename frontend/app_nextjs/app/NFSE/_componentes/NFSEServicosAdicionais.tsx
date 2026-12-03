"use client";

import React, { useEffect, useRef, useState } from "react";
import axios from "axios";
import NavBar from "@/components/NavBar";
import type { User } from "@/lib/auth";
import { useNotification } from "@/lib/NotificationContext";
import { useUltimoRps } from "./useUltimoRps";

export interface ClienteServico {
  login: string;
  nome: string;
  email: string;
  cidade: string;
  cpf_cnpj: string;
  cli_ativado: string;
  qtd_streamer: number | string;
  qtd_camera: number | string;
  valor_streamer: number | string;
  valor_camera: number | string;
  valor_total: number | string;
  /** Descrições completas montadas pelo backend (null quando não tem o serviço). */
  nome_streamer?: string | null;
  nome_camera?: string | null;
}

/**
 * Origem: frontend/app/src/pages/Nfse/NFSEServicosAdicionais.tsx
 * A lista inicial (produção) e o último RPS chegam do page.tsx.
 */
export function NFSEServicosAdicionais({
  user,
  clientesIniciais,
  ultimoRpsInicial,
}: {
  user: User;
  clientesIniciais: ClienteServico[];
  ultimoRpsInicial: string;
}) {
  const token = user?.token;
  const { showError, showSuccess } = useNotification();

  const [clientes, setClientes] = useState<ClienteServico[]>(clientesIniciais);
  const [selecionados, setSelecionados] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [emitting, setEmitting] = useState(false);

  // filtros
  const [cpf, setCpf] = useState("");
  const [cidade, setCidade] = useState("");
  const [ativo, setAtivo] = useState<string>("");

  // params NFSE
  const [password, setPassword] = useState("");
  const [ambiente, setAmbiente] = useState("producao");
  const [servico, setServico] = useState("010501");
  /** Último RPS usado. A nota sai com o seguinte (o backend soma 1). */
  const [ultimoRps, setUltimoRps] = useState(ultimoRpsInicial);
  // O último RPS vem preenchido; o número da nota vem da API nacional.
  useUltimoRps(ambiente, token, setUltimoRps, true);

  const headers = { Authorization: `Bearer ${token}` };
  const base = process.env.REACT_APP_URL;

  const buscar = async () => {
    setLoading(true);
    try {
      const res = await axios.post<ClienteServico[]>(
        `${base}/nfse/BuscarClientesServicos`,
        { cpf, cidade, ativo: ativo || undefined, ambiente },
        { headers },
      );
      setClientes(res.data || []);
      setSelecionados([]);
    } catch (e: any) {
      showError(e?.response?.data?.error || "Erro ao buscar clientes.");
    } finally {
      setLoading(false);
    }
  };

  // Busca de novo ao trocar o ambiente: a lista esconde quem já tem nota
  // deste mês naquele ambiente.
  // A 1ª busca já veio do servidor (page.tsx): só busca de novo ao mudar.
  const primeiraCarga = useRef(true);
  useEffect(() => {
    if (primeiraCarga.current) {
      primeiraCarga.current = false;
      return;
    }
    buscar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ambiente]);

  // Só dá para emitir nota de quem tem valor: total R$ 0,00 não entra na seleção.
  const temValor = (c: ClienteServico) => Number(c.valor_total || 0) > 0;
  const selecionaveis = clientes.filter(temValor);

  const toggle = (login: string) => {
    const c = clientes.find((x) => x.login === login);
    if (!c || !temValor(c)) return;
    setSelecionados((prev) =>
      prev.includes(login) ? prev.filter((l) => l !== login) : [...prev, login],
    );
  };

  const toggleAll = () => {
    if (selecionados.length === selecionaveis.length) {
      setSelecionados([]);
    } else {
      setSelecionados(selecionaveis.map((c) => c.login));
    }
  };

  const totalSelecionado = clientes
    .filter((c) => selecionados.includes(c.login))
    .reduce((s, c) => s + Number(c.valor_total || 0), 0);

  const emitir = async () => {
    if (selecionados.length === 0) {
      showError("Selecione ao menos um cliente.");
      return;
    }
    if (!password) {
      showError("Informe a senha do certificado.");
      return;
    }
    // A NFSE exige o RPS: informa-se o último usado e a nota sai com o seguinte.
    if (!/^\d+$/.test(ultimoRps.trim())) {
      showError("Informe o último número de RPS usado.");
      return;
    }
    setEmitting(true);
    try {
      const res = await axios.post(
        `${base}/nfse/EmitirNfseServicos`,
        {
          logins: selecionados,
          password,
          ambiente,
          servico,
          ultimoRps: ultimoRps.trim(),
        },
        { headers, timeout: 600000 },
      );
      const okCount = (res.data?.results || []).filter((r: any) => r.ok).length;
      const total = (res.data?.results || []).length;
      if (okCount === total) {
        showSuccess(res.data.message || `${okCount} nota(s) emitidas.`);
      } else {
        showError(`${okCount}/${total} emitidas. Verifique falhas no console.`);
        console.warn("Resultados emissão:", res.data?.results);
      }
      await buscar();
    } catch (e: any) {
      showError(e?.response?.data?.error || "Erro ao emitir notas.");
      console.error(e);
    } finally {
      setEmitting(false);
    }
  };

  return (
    <div>
      <NavBar user={user} />
      <div className="max-w-6xl mx-auto p-6">
        <h1 className="text-2xl font-bold mb-4">
          NFSE — Serviços Adicionais (WatchTV Brasil / Gravação em Nuvem)
        </h1>

        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            buscar();
          }}
          className="bg-white p-4 rounded shadow mb-4 grid grid-cols-1 md:grid-cols-4 gap-3"
        >
          <input
            type="text"
            name="filter-cpf"
            autoComplete="off"
            value={cpf}
            onChange={(e) => setCpf(e.target.value)}
            placeholder="CPF/CNPJ"
            className="border p-2 rounded"
          />
          <input
            type="text"
            name="filter-cidade"
            autoComplete="off"
            value={cidade}
            onChange={(e) => setCidade(e.target.value)}
            placeholder="Cidade"
            className="border p-2 rounded"
          />
          <select
            value={ativo}
            onChange={(e) => setAtivo(e.target.value)}
            className="border p-2 rounded"
          >
            <option value="">Todos</option>
            <option value="s">Ativos</option>
            <option value="n">Inativos</option>
          </select>
          <button
            type="submit"
            disabled={loading}
            className="bg-indigo-600 text-white rounded font-semibold disabled:bg-gray-400"
          >
            {loading ? "Buscando..." : "Buscar"}
          </button>
        </form>

        <div className="bg-white rounded shadow overflow-hidden mb-4">
          <table className="w-full text-sm">
            <thead className="bg-gray-100 text-gray-700">
              <tr>
                <th className="p-2">
                  <input
                    type="checkbox"
                    checked={
                      selecionados.length > 0 &&
                      selecionados.length === selecionaveis.length
                    }
                    disabled={selecionaveis.length === 0}
                    onChange={toggleAll}
                  />
                </th>
                <th className="p-2 text-left">Login</th>
                <th className="p-2 text-left">Nome</th>
                <th className="p-2 text-left">Cidade</th>
                <th className="p-2 text-left">Serviços</th>
                <th className="p-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {clientes.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-4 text-center text-gray-500">
                    Nenhum cliente com nota pendente neste mês.
                  </td>
                </tr>
              ) : (
                clientes.map((c) => (
                  <tr
                    key={c.login}
                    className={`border-t hover:bg-gray-50 ${temValor(c) ? "" : "opacity-50"}`}
                  >
                    <td className="p-2 text-center">
                      <input
                        type="checkbox"
                        checked={selecionados.includes(c.login)}
                        disabled={!temValor(c)}
                        title={temValor(c) ? undefined : "Total R$ 0,00: não gera nota"}
                        onChange={() => toggle(c.login)}
                      />
                    </td>
                    <td className="p-2 font-mono">{c.login}</td>
                    <td className="p-2">{c.nome}</td>
                    <td className="p-2">{c.cidade}</td>
                    <td className="p-2">
                      <ul className="space-y-0.5">
                        {Number(c.qtd_streamer) > 0 && (
                          <li>
                            {c.nome_streamer ?? "WatchTV Brasil"} —{" "}
                            <span className="text-gray-600">
                              {c.qtd_streamer}x R${" "}
                              {Number(c.valor_streamer).toFixed(2)}
                            </span>
                          </li>
                        )}
                        {Number(c.qtd_camera) > 0 && (
                          <li>
                            {c.nome_camera ?? "Gravação em Nuvem"} —{" "}
                            <span className="text-gray-600">
                              R$ {Number(c.valor_camera).toFixed(2)}
                            </span>
                          </li>
                        )}
                        {Number(c.qtd_streamer) === 0 &&
                          Number(c.qtd_camera) === 0 && <li>-</li>}
                      </ul>
                    </td>
                    <td className="p-2 text-right font-semibold">
                      R$ {Number(c.valor_total).toFixed(2)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {clientes.length > 0 && (
              <tfoot>
                <tr className="bg-gray-50 font-bold">
                  <td className="p-2" colSpan={5}>
                    {selecionados.length} selecionado(s) — Total
                  </td>
                  <td className="p-2 text-right text-green-700">
                    R$ {totalSelecionado.toFixed(2)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        <form
          autoComplete="off"
          onSubmit={(e) => e.preventDefault()}
          className="bg-white p-4 rounded shadow grid grid-cols-1 md:grid-cols-3 gap-3"
        >
          {/* dummies pra atrapalhar autofill do Chrome */}
          <input
            type="text"
            name="fake-user"
            autoComplete="username"
            style={{ display: "none" }}
            readOnly
          />
          <input
            type="password"
            name="fake-pass"
            autoComplete="new-password"
            style={{ display: "none" }}
            readOnly
          />
          <input
            type="password"
            name="cert-password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Senha do certificado"
            className="border p-2 rounded"
          />
          <select
            value={ambiente}
            onChange={(e) => setAmbiente(e.target.value)}
            className="border p-2 rounded"
          >
            <option value="homologacao">Homologação</option>
            <option value="producao">Produção</option>
          </select>
          <input
            type="text"
            name="item-lista-servico"
            autoComplete="off"
            value={servico}
            onChange={(e) => setServico(e.target.value)}
            placeholder="Item Lista Serviço (ex: 010501)"
            className="border p-2 rounded"
          />
          <div className="flex flex-col">
            <input
              type="text"
              inputMode="numeric"
              value={ultimoRps}
              onChange={(e) => setUltimoRps(e.target.value.replace(/\D/g, ""))}
              placeholder="Último Nº RPS *"
              title="Último RPS usado: a nota sai com o número seguinte."
              // Vermelho só quando falta: o campo vem preenchido sozinho.
              className={`p-2 rounded ${
                ultimoRps ? "border" : "border-2 border-red-400"
              }`}
            />
            <span className="mt-1 text-xs text-gray-500">
              {ultimoRps
                ? `Último RPS gravado. A primeira nota sai com o RPS ${
                    Number(ultimoRps) + 1
                  }.`
                : "Obrigatório: informe o último RPS usado."}
            </span>
          </div>
          <button
            onClick={emitir}
            disabled={emitting || selecionados.length === 0}
            className="md:col-span-3 bg-violet-700 hover:bg-violet-600 text-white py-3 rounded font-semibold disabled:bg-gray-400"
          >
            {emitting
              ? "Emitindo..."
              : `Emitir ${selecionados.length} NFSE(s) — R$ ${totalSelecionado.toFixed(2)}`}
          </button>
        </form>
      </div>
    </div>
  );
}
