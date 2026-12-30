"use client";

import React, { useEffect, useMemo, useState, useTransition } from "react";
import axios from "axios";
import Link from "next/link";
import { FaEye, FaHome } from "react-icons/fa";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import NavBar from "@/components/NavBar";
import type { User } from "@/lib/auth";
import { useNotification } from "@/lib/NotificationContext";
import { agoraLocal } from "@/lib/hora";
import { NovoChamado } from "./NovoChamado";
import { CampoAssunto } from "./CampoAssunto";
import { CampoTecnicos } from "./CampoTecnicos";
import { MensagensChamado } from "./MensagensChamado";
import { EnderecoChamado } from "./EnderecoChamado";
import { AvisarCliente, SITUACAO_AVISO, type AvisoChamado } from "./AvisarCliente";
import { GraficoAssuntos, type PeriodoFechados } from "./GraficoAssuntos";
import { ChamadosPorTecnico, type Arrastado } from "./ChamadosPorTecnico";
import { BARRA_CRITICO, PRIORIDADES, criticoPendente, prioridadeDe } from "./prioridades";
import { useFilaAoVivo } from "./useFilaAoVivo";
import { buscarNaFila } from "./busca";
import { ConsultasCpf, type TotalConsultasCpf } from "./ConsultasCpf";

export interface ChamadoFila {
  id: number;
  chamado: string;
  assunto: string | null;
  /** PPPoE do cliente. */
  login: string | null;
  nome: string | null;
  atendente: string | null;
  prioridade: string | null;
  /** Técnico principal, o do MK-Auth (id do sis_func); 0 = sem técnico. */
  tecnico: number;
  tecnico_nome: string | null;
  /** Todos os técnicos do chamado, o principal primeiro. */
  tecnicos: { id: number; nome: string }[];
  /** "aaaa-mm-dd hh:mm" */
  abertura: string | null;
  /** Data de visita (prazo para concluir), "aaaa-mm-dd hh:mm". */
  visita: string | null;
  /** Só alta/crítica: desde quando o cliente espera, "aaaa-mm-dd hh:mm". */
  urgente_desde: string | null;
  /** Marcado como concluído (aguardando ser fechado), "aaaa-mm-dd hh:mm". */
  concluido_em?: string | null;
  concluido_por?: string | null;
  /** Em atendimento desde quando (o tempo recomeça daqui), "aaaa-mm-dd hh:mm". */
  atendimento_em?: string | null;
  atendimento_por?: string | null;
  /** Marcado como "precisa visualizar" (sai quando alguém abre), "aaaa-mm-dd hh:mm". */
  visualizar_em?: string | null;
  visualizar_por?: string | null;
  /** O assunto tem aviso pronto de WhatsApp para o cliente. */
  pode_avisar?: boolean;
  /** Último aviso mandado. */
  aviso?: AvisoChamado | null;
  /** Endereços do cadastro do cliente (vazio = sem endereço). */
  enderecos?: { rotulo: string; texto: string; busca: string }[];
}

export interface TecnicoFila {
  id: number;
  nome: string;
  abertos: number;
}

export interface DadosFila {
  /** Muda quando a fila muda; a tela compara para saber se recarrega. */
  versao: string;
  chamados: ChamadoFila[];
  tecnicos: TecnicoFila[];
  /** Assuntos já usados no MK-Auth, opções do select de assunto. */
  assuntos: string[];
  /** Fechados no período escolhido (padrão: 30 dias), por assunto (mesmo filtro de técnicos). */
  fechados30: { assunto: string; total: number }[];
  erro: string;
}

/** Colunas que o cabeçalho ordena ("" = ordem de atendimento). */
const ORDENACOES = ["", "prioridade", "assunto", "abertura"] as const;
type Ordenacao = (typeof ORDENACOES)[number];

/** Posição na ordem de urgência (0 = crítica); desconhecida vale como normal. */
const urgencia = (p: string | null) => PRIORIDADES.indexOf(prioridadeDe(p) ?? PRIORIDADES[2]);

const SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** "aaaa-mm-dd" -> "dd/mm". */
const diaBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const diaSemana = (iso: string) =>
  SEMANA[new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))).getDay()];
const dataHoraBr = (s: string | null) =>
  s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}` : "—";
/** Dias entre duas datas "aaaa-mm-dd" (b - a). */
const diasEntre = (a: string, b: string) =>
  Math.round(
    (Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) -
      Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) /
      86_400_000,
  );

/** Tempo entre duas datas-hora: "12min", "3h 05min", "2d 4h". */
const espera = (desde: string, agora: string) => {
  const ms = (s: string) => Date.parse(`${s.slice(0, 16).replace(" ", "T")}Z`);
  const min = Math.max(0, Math.floor((ms(agora) - ms(desde)) / 60_000));
  const h = Math.floor(min / 60);
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h ? `${h}h ${String(min % 60).padStart(2, "0")}min` : `${min}min`;
};

/** Chave do grupo "por dia": concluídos, atrasados, sem data ou o próprio dia. */
const grupoDe = (c: ChamadoFila, hoje: string) => {
  if (c.concluido_em) return "concluidos";
  if (!c.visita) return "sem-data";
  const dia = c.visita.slice(0, 10);
  return dia < hoje ? "atrasados" : dia;
};

export default function FilaChamadosClient({
  user,
  dados,
  hoje,
  agora: agoraInicial,
  periodoFechados,
  consultasCpf,
}: {
  user: User;
  dados: DadosFila;
  hoje: string;
  /** Hora de Brasília em que o servidor montou a tela (depois o relógio anda aqui). */
  agora: string;
  /** Período da pizza dos chamados fechados. */
  periodoFechados: PeriodoFechados;
  /** Consultas de CPF do mês escolhido (linha embaixo dos gráficos). */
  consultasCpf: { dados: TotalConsultasCpf | null; erro: string; mes: string; mesAtual: string };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [carregando, startTransition] = useTransition();
  const { showError, showSuccess } = useNotification();
  // id do chamado sendo salvo (trava os campos da linha)
  const [salvando, setSalvando] = useState<number | null>(null);
  // assunto em edição: id do chamado e o texto
  const [editandoAssunto, setEditandoAssunto] = useState<{ id: number; valor: string } | null>(null);
  // chamado com a janela de fechar aberta, e o motivo digitado
  const [fechando, setFechando] = useState<ChamadoFila | null>(null);
  const [motivo, setMotivo] = useState("");
  // chamado com a janela de mensagens aberta
  const [vendo, setVendo] = useState<ChamadoFila | null>(null);
  // chamado com a janela de endereço aberta
  const [vendoEndereco, setVendoEndereco] = useState<ChamadoFila | null>(null);
  // chamado com a janela do aviso por WhatsApp aberta
  const [avisando, setAvisando] = useState<ChamadoFila | null>(null);
  const [criando, setCriando] = useState(false);
  // busca da lista (só aqui na tela: nome de cliente não vai para a URL)
  const [busca, setBusca] = useState("");
  // chamado sendo arrastado para um técnico (a lista não recarrega no meio)
  const [arrastando, setArrastando] = useState<Arrastado | null>(null);
  // relógio do tempo de espera dos chamados altos e críticos
  const [agora, setAgora] = useState(agoraInicial);
  useEffect(() => {
    const t = setInterval(() => setAgora(agoraLocal()), 15_000);
    return () => clearInterval(t);
  }, []);
  const aoVivo = useFilaAoVivo({
    token: user.token,
    versao: dados.versao,
    pausado: salvando !== null || carregando || arrastando !== null,
  });
  const headers = { Authorization: `Bearer ${user.token}` };

  const alterar = async (
    c: ChamadoFila,
    mudanca: { tecnicos?: number[]; prioridade?: string; assunto?: string },
    /** Quem chamou mostra o sucesso (sem a janela, que pede um Ok). */
    semJanela = false,
  ): Promise<boolean> => {
    setSalvando(c.id);
    try {
      await axios.put(`${process.env.REACT_APP_URL}/chamados/fila/${c.id}`, mudanca, { headers });
      if (!semJanela) showSuccess(
        mudanca.tecnicos !== undefined
          ? `Técnicos do chamado ${c.chamado} alterados.`
          : mudanca.assunto !== undefined
            ? `Assunto do chamado ${c.chamado} alterado.`
            : `Prioridade do chamado ${c.chamado} alterada.`,
      );
      setEditandoAssunto(null);
      // A ordem e as contagens mudam: o servidor manda a lista nova.
      startTransition(() => router.refresh());
      return true;
    } catch (e: any) {
      showError(e?.response?.data?.message || "Erro ao alterar o chamado.");
      return false;
    } finally {
      setSalvando(null);
    }
  };

  /** O técnico é obrigatório para concluir e para fechar (o servidor confere também). */
  const temTecnico = (c: ChamadoFila) => {
    if (c.tecnico) return true;
    showError(`Escolha o técnico do chamado ${c.chamado} primeiro.`);
    return false;
  };

  const concluir = async (c: ChamadoFila, concluido: boolean) => {
    if (concluido && !temTecnico(c)) return;
    setSalvando(c.id);
    try {
      await axios.put(
        `${process.env.REACT_APP_URL}/chamados/fila/${c.id}/concluido`,
        { concluido },
        { headers },
      );
      showSuccess(
        concluido
          ? `Chamado ${c.chamado} concluído: foi para o fim da fila, aguardando ser fechado.`
          : `Chamado ${c.chamado} voltou para a fila, em espera.`,
      );
      startTransition(() => router.refresh());
    } catch (e: any) {
      showError(e?.response?.data?.message || "Erro ao marcar o chamado.");
    } finally {
      setSalvando(null);
    }
  };

  const atender = async (c: ChamadoFila, atendimento: boolean) => {
    setSalvando(c.id);
    try {
      await axios.put(
        `${process.env.REACT_APP_URL}/chamados/fila/${c.id}/atendimento`,
        { atendimento },
        { headers },
      );
      showSuccess(
        atendimento
          ? `Chamado ${c.chamado} em atendimento: foi para o topo da fila e o tempo recomeçou.`
          : `Chamado ${c.chamado} voltou para a espera.`,
      );
      startTransition(() => router.refresh());
    } catch (e: any) {
      showError(e?.response?.data?.message || "Erro ao marcar o chamado.");
    } finally {
      setSalvando(null);
    }
  };

  /** Marca "precisa visualizar" (destaque para todos) ou tira a marca. */
  const marcarVisualizar = async (c: ChamadoFila, visualizar: boolean) => {
    setSalvando(c.id);
    try {
      await axios.put(
        `${process.env.REACT_APP_URL}/chamados/fila/${c.id}/visualizar`,
        { visualizar },
        { headers },
      );
      startTransition(() => router.refresh());
    } catch (e: any) {
      showError(e?.response?.data?.message || "Erro ao marcar o chamado.");
    } finally {
      setSalvando(null);
    }
  };

  /** Abre as mensagens; quem estava marcado para visualizar passa a visto. */
  const abrirMensagens = (c: ChamadoFila) => {
    setVendo(c);
    if (c.visualizar_em) void marcarVisualizar(c, false);
  };

  const fechar = async () => {
    if (!fechando) return;
    if (!motivo.trim()) {
      showError("Escreva o motivo do fechamento.");
      return;
    }
    setSalvando(fechando.id);
    try {
      await axios.post(
        `${process.env.REACT_APP_URL}/chamados/fila/${fechando.id}/fechar`,
        { motivo: motivo.trim() },
        { headers },
      );
      showSuccess(`Chamado ${fechando.chamado} fechado.`);
      setFechando(null);
      setMotivo("");
      startTransition(() => router.refresh());
    } catch (e: any) {
      showError(e?.response?.data?.message || "Erro ao fechar o chamado.");
    } finally {
      setSalvando(null);
    }
  };

  const marcados = useMemo(
    () =>
      new Set(
        (params.get("tecnicos") || "")
          .split(",")
          .filter((t) => /^\d+$/.test(t))
          .map(Number),
      ),
    [params],
  );
  const diaFiltro = params.get("dia") || "";
  // Técnicos escolhidos no quadro "Em aberto por técnico" (não mexe na lista).
  const verTecnicos = useMemo(
    () => new Set((params.get("ver_tecnicos") || "").split(",").filter((t) => /^\d+$/.test(t)).map(Number)),
    [params],
  );
  /** Só muda a URL: os chamados já estão na tela, não precisa buscar de novo. */
  const escolherVerTecnicos = (ids: number[]) => {
    const p = new URLSearchParams(params.toString());
    if (ids.length) p.set("ver_tecnicos", ids.join(","));
    else p.delete("ver_tecnicos");
    const qs = p.toString();
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  };

  const mudar = (novos: Record<string, string>) => {
    const p = new URLSearchParams(params.toString());
    Object.entries(novos).forEach(([k, v]) => (v ? p.set(k, v) : p.delete(k)));
    const qs = p.toString();
    startTransition(() => router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  const alternarTecnico = (id: number) => {
    const n = new Set(marcados);
    n.has(id) ? n.delete(id) : n.add(id);
    mudar({ tecnicos: Array.from(n).sort((a, b) => a - b).join(","), dia: "" });
  };

  const { chamados, erro } = dados;
  const prioridades = useMemo(
    () => new Set((params.get("prioridades") || "").split(",").filter((v) => PRIORIDADES.some((p) => p.valor === v))),
    [params],
  );
  const alternarPrioridade = (valor: string) => {
    const n = new Set(prioridades);
    n.has(valor) ? n.delete(valor) : n.add(valor);
    mudar({ prioridades: Array.from(n).join(","), dia: "" });
  };
  const filtrados = useMemo(
    () =>
      prioridades.size
        ? chamados.filter((c) => prioridades.has(prioridadeDe(c.prioridade)?.valor ?? ""))
        : chamados,
    [chamados, prioridades],
  );
  // Técnicos com chamado em aberto primeiro; os outros ficam escondidos atrás
  // de "sem chamados", a não ser que estejam marcados.
  const semTecnico = useMemo(
    () => chamados.filter((c) => !c.tecnico).length,
    [chamados],
  );
  const tecnicosVisiveis = dados.tecnicos.filter((t) => t.abertos > 0 || marcados.has(t.id));

  // Quantos por dia (dos filtros de técnicos e prioridade atuais).
  const porDia = useMemo(() => {
    const m = new Map<string, number>();
    filtrados.forEach((c) => {
      const g = grupoDe(c, hoje);
      m.set(g, (m.get(g) || 0) + 1);
    });
    const dias = Array.from(m.keys())
      .filter((k) => !["atrasados", "sem-data", "concluidos"].includes(k))
      .sort();
    return [
      ...(m.has("atrasados") ? ["atrasados"] : []),
      ...dias,
      ...(m.has("sem-data") ? ["sem-data"] : []),
      ...(m.has("concluidos") ? ["concluidos"] : []),
    ].map((k) => ({ chave: k, total: m.get(k) || 0 }));
  }, [filtrados, hoje]);

  // Ordenação escolhida no cabeçalho (fica na URL). Sem ela, a ordem de
  // atendimento que vem do servidor.
  const ordenar = (ORDENACOES as readonly string[]).includes(params.get("ordenar") || "")
    ? (params.get("ordenar") as Ordenacao)
    : "";
  const decrescente = params.get("sentido") === "desc";
  const lista = useMemo(() => {
    const filtrada = diaFiltro
      ? filtrados.filter((c) => grupoDe(c, hoje) === diaFiltro)
      : filtrados;
    if (!ordenar) return filtrada;
    return [...filtrada].sort((a, b) => {
      // Concluídos sempre no fim, em qualquer ordenação.
      if (!a.concluido_em !== !b.concluido_em) return a.concluido_em ? 1 : -1;
      // Em atendimento sempre no topo.
      if (!a.concluido_em && !a.atendimento_em !== !b.atendimento_em) return a.atendimento_em ? -1 : 1;
      // Empate mantém a ordem de atendimento.
      if (ordenar === "prioridade") {
        const r = urgencia(a.prioridade) - urgencia(b.prioridade);
        return decrescente ? -r : r;
      }
      const va = a[ordenar] || "";
      const vb = b[ordenar] || "";
      // vazio (sem data / sem assunto) sempre no fim
      if (!va || !vb) return va ? -1 : vb ? 1 : 0;
      const r = va.localeCompare(vb, "pt-BR");
      return decrescente ? -r : r;
    });
  }, [filtrados, diaFiltro, hoje, ordenar, decrescente]);
  // A busca vale só para a tabela: os gráficos e os totais seguem os filtros.
  const buscando = busca.trim() !== "";
  const visiveis = useMemo(() => buscarNaFila(lista, busca), [lista, busca]);
  const temFiltro = marcados.size > 0 || prioridades.size > 0 || !!diaFiltro;
  // A ordem é a posição na fila de atendimento inteira (do filtro de
  // técnicos), mesmo olhando um dia só ou ordenando por outra coluna.
  const ordem = useMemo(() => new Map(chamados.map((c, i) => [c.id, i + 1])), [chamados]);

  /** Clicar na mesma coluna inverte; em outra, começa crescente. */
  const ordenarPor = (coluna: Ordenacao) =>
    mudar(
      coluna === ""
        ? { ordenar: "", sentido: "" }
        : { ordenar: coluna, sentido: ordenar === coluna && !decrescente ? "desc" : "" },
    );

  const cabecalho = (coluna: Ordenacao, children: React.ReactNode) => {
    const ativo = ordenar === coluna;
    return (
      <th
        className="px-2 py-1"
        aria-sort={ativo ? (coluna && decrescente ? "descending" : "ascending") : undefined}
      >
        <button
          type="button"
          onClick={() => ordenarPor(coluna)}
          title={coluna ? "Ordenar por esta coluna (clique de novo para inverter)" : "Voltar à ordem de atendimento"}
          className={`inline-flex items-center gap-1 uppercase tracking-wide hover:text-blue-700 ${
            ativo ? "text-blue-700 font-bold" : ""
          }`}
        >
          {children}
          <span aria-hidden className="text-[10px]">
            {ativo ? (coluna && decrescente ? "▼" : "▲") : "↕"}
          </span>
        </button>
      </th>
    );
  };

  const rotuloGrupo = (k: string) =>
    k === "atrasados"
      ? "Atrasados"
      : k === "sem-data"
        ? "Sem data"
        : k === "concluidos"
          ? "Concluídos"
          : k === hoje
            ? "Hoje"
            : diasEntre(hoje, k) === 1
              ? "Amanhã"
              : `${diaSemana(k)} ${diaBr(k)}`;

  const tituloFiltro = "text-[11px] font-bold uppercase tracking-wide text-gray-500 mr-0.5";
  const chip = (
    ativo: boolean,
    inativo = "bg-white text-gray-700 border-gray-300 hover:border-blue-500 hover:text-blue-700",
  ) =>
    `inline-flex items-center gap-1 h-[24px] px-2.5 rounded-full border text-[12px] font-semibold transition-colors ${
      ativo
        ? "bg-blue-600 text-white border-blue-600 dark:bg-blue-500 dark:border-blue-500"
        : inativo
    }`;

  return (
    <div className="min-h-screen bg-gray-50 text-gray-800">
      <NavBar user={user} />
      <div className="max-w-[1500px] mx-auto px-3 sm:px-6 pt-3 pb-10">
        {/* pl: a seta do menu fica no canto de cima, à esquerda */}
        <div className="mb-2 pl-14">
          {/* O botão fica junto do título: o canto direito é do tema e do sino. */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="text-[22px] sm:text-[26px] font-bold text-gray-800 leading-tight">
              Fila de chamados
            </h1>
            <button
              type="button"
              onClick={() => setCriando(true)}
              className="h-[36px] px-4 rounded-md bg-blue-600 text-white text-[14px] font-semibold hover:bg-blue-700 dark:bg-blue-600 dark:text-white"
            >
              + Novo chamado
            </button>
            <span role="status" className="text-[13px] font-semibold">
              {aoVivo === "ok" ? (
                <span
                  className="inline-flex items-center gap-1.5 text-green-700"
                  title="A lista muda sozinha quando um chamado muda, aqui ou no MK-Auth"
                >
                  <span aria-hidden className="w-2 h-2 rounded-full bg-green-600" />
                  Atualiza sozinha
                </span>
              ) : aoVivo === "sem-conexao" ? (
                <span className="inline-block px-3 py-1 rounded-md bg-red-100 text-red-800">
                  Sem conexão: a lista pode estar desatualizada. Tentando de novo...
                </span>
              ) : (
                <span className="inline-block px-3 py-1 rounded-md bg-red-100 text-red-800">
                  Sessão vencida: a lista parou de atualizar.{" "}
                  <a href="/auth/login" className="underline">
                    Entrar de novo
                  </a>
                </span>
              )}
            </span>
          </div>
          <p
            className="text-[12px] text-gray-500"
            title="Técnico, prioridade e assunto mudam direto na lista. Clique em Prioridade, Assunto ou Aberto em para ordenar."
          >
            {carregando
              ? "Carregando..."
              : `${filtrados.length} chamado(s) em aberto desde 2026, de cadastros ativos${marcados.size ? " dos técnicos marcados" : ""}${prioridades.size ? " nas prioridades marcadas" : ""} · ordem: em atendimento no topo, depois prioridade, prazo e abertura; concluídos no fim`}
          </p>
        </div>

        {/* Filtros: técnicos, prioridade e dia num bloco só */}
        <section className="bg-white rounded-lg border border-gray-200 shadow-sm px-3 py-2 mb-3 flex flex-wrap items-start gap-x-6 gap-y-1.5">
          <div role="search" className="w-full flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <input
              type="search"
              aria-label="Buscar na fila"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setBusca("")}
              placeholder="Buscar por cliente, PPPoE, endereço, assunto ou nº do chamado"
              className="h-[34px] w-full sm:w-[460px] px-3 rounded-md border border-gray-300 bg-white text-gray-800 text-[13px] placeholder:text-gray-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            {buscando && (
              <>
                <span role="status" className="text-[12px] text-gray-600">
                  {visiveis.length} de {lista.length} chamado(s)
                </span>
                <button
                  type="button"
                  onClick={() => setBusca("")}
                  className="text-[12px] font-semibold text-blue-700 hover:underline"
                >
                  Limpar busca
                </button>
              </>
            )}
          </div>

          <div role="group" aria-label="Técnicos" className="flex flex-wrap items-center gap-1.5">
            <h2 className={tituloFiltro}>Técnicos</h2>
            <button
              type="button"
              aria-pressed={marcados.size === 0}
              onClick={() => mudar({ tecnicos: "", dia: "" })}
              className={chip(marcados.size === 0)}
            >
              Todos
            </button>
            {tecnicosVisiveis.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={marcados.has(t.id)}
                onClick={() => alternarTecnico(t.id)}
                className={chip(marcados.has(t.id))}
              >
                {t.nome}
                <span className="text-[11px] opacity-80">{t.abertos}</span>
              </button>
            ))}
            <button
              type="button"
              aria-pressed={marcados.has(0)}
              onClick={() => alternarTecnico(0)}
              className={chip(marcados.has(0))}
              title="Chamados sem técnico escolhido"
            >
              Sem técnico
              {marcados.size === 0 && <span className="text-[11px] opacity-80">{semTecnico}</span>}
            </button>
          </div>

          <div role="group" aria-label="Prioridade" className="flex flex-wrap items-center gap-1.5">
            <h2 className={tituloFiltro}>Prioridade</h2>
            <button
              type="button"
              aria-pressed={prioridades.size === 0}
              onClick={() => mudar({ prioridades: "", dia: "" })}
              className={chip(prioridades.size === 0)}
            >
              Todas
            </button>
            {PRIORIDADES.map((p) => (
              <button
                key={p.valor}
                type="button"
                aria-pressed={prioridades.has(p.valor)}
                onClick={() => alternarPrioridade(p.valor)}
                className={chip(prioridades.has(p.valor))}
              >
                {p.rotulo}
                <span className="text-[11px] opacity-80">
                  {chamados.filter((c) => prioridadeDe(c.prioridade)?.valor === p.valor).length}
                </span>
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Chamados por dia (data de visita)"
            className="flex flex-wrap items-center gap-1.5"
          >
            <h2 className={tituloFiltro} title="Chamados por dia (data de visita)">
              Visita
            </h2>
            <button
              type="button"
              aria-pressed={!diaFiltro}
              onClick={() => mudar({ dia: "" })}
              className={chip(!diaFiltro)}
            >
              Todos os dias
            </button>
            {porDia.map(({ chave, total }) => {
              const ativo = diaFiltro === chave;
              return (
                <button
                  key={chave}
                  type="button"
                  aria-pressed={ativo}
                  onClick={() => mudar({ dia: ativo ? "" : chave })}
                  className={chip(
                    ativo,
                    chave === "atrasados"
                      ? "bg-red-50 text-red-700 border-red-200 hover:border-red-400"
                      : chave === "concluidos"
                        ? "bg-green-50 text-green-700 border-green-200 hover:border-green-400"
                        : undefined,
                  )}
                >
                  {rotuloGrupo(chave)}
                  <span className="text-[13px] font-bold">{total}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Lista */}
        <section className="bg-white rounded-lg border border-gray-200 shadow-sm overflow-hidden mb-4">
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-left text-[10.5px] uppercase tracking-wide text-gray-500">
                  {cabecalho("", "Ordem")}
                  {cabecalho("prioridade", "Prioridade")}
                  <th className="px-2 py-1">Endereço</th>
                  <th className="px-2 py-1">PPPoE</th>
                  <th className="px-2 py-1">Cliente</th>
                  {cabecalho("assunto", "Assunto")}
                  <th className="px-2 py-1">Técnico</th>
                  {cabecalho("abertura", "Aberto em")}
                  <th className="px-2 py-1">
                    <span className="sr-only">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visiveis.map((c) => {
                  const p = prioridadeDe(c.prioridade);
                  const salvandoEste = salvando === c.id;
                  const dia = c.visita?.slice(0, 10) || "";
                  const concluido = !!c.concluido_em;
                  const atendendo = !concluido && !!c.atendimento_em;
                  const critico = criticoPendente(c);
                  const atraso = !concluido && dia && dia < hoje ? diasEntre(dia, hoje) : 0;
                  return (
                    <tr
                      key={c.id}
                      className={`border-b border-gray-100 last:border-b-0 align-top ${
                        c.visualizar_em ? "tema-claro bg-yellow-300 dark:!bg-yellow-300 text-gray-800" : concluido ? "bg-green-100" : atendendo ? "bg-blue-100" : critico ? "bg-red-200 dark:bg-red-900/60" : atraso ? "bg-red-50" : "hover:bg-gray-50"
                      }`}
                    >
                      <td className={`px-2 py-1 font-bold text-gray-800 whitespace-nowrap ${critico ? `pl-3.5 ${BARRA_CRITICO}` : ""}`}>
                        {ordem.get(c.id)}º
                        <button
                          type="button"
                          onClick={() => abrirMensagens(c)}
                          aria-label={`Ver e responder as mensagens do chamado ${c.chamado}`}
                          title="Ver e responder as mensagens"
                          className="ml-1.5 inline-flex items-center justify-center w-[18px] h-[18px] rounded-full border border-blue-500 text-blue-700 font-serif italic text-[10.5px] leading-none align-middle hover:bg-blue-100"
                        >
                          i
                        </button>
                        <button
                          type="button"
                          onClick={() => setVendoEndereco(c)}
                          aria-label={`Ver o endereço do cliente do chamado ${c.chamado}`}
                          title="Ver o endereço do cliente"
                          className="ml-1 inline-flex items-center justify-center w-[18px] h-[18px] rounded-full border border-blue-500 text-blue-700 text-[10.5px] leading-none align-middle hover:bg-blue-100"
                        >
                          <FaHome aria-hidden />
                        </button>
                        <button
                          type="button"
                          disabled={salvandoEste}
                          aria-pressed={!!c.visualizar_em}
                          onClick={() => marcarVisualizar(c, !c.visualizar_em)}
                          aria-label={`Precisa visualizar o chamado ${c.chamado}`}
                          title={
                            c.visualizar_em
                              ? "Clique para tirar a marca de visualizar"
                              : "Marcar que precisa visualizar: fica destacado para todos até alguém abrir as mensagens"
                          }
                          className={`ml-1 inline-flex items-center justify-center w-[18px] h-[18px] rounded-full border text-[10.5px] leading-none align-middle disabled:opacity-50 ${
                            c.visualizar_em
                              ? "cor-fixa border-amber-500 bg-amber-400 text-black"
                              : "border-blue-500 text-blue-700 hover:bg-blue-100"
                          }`}
                        >
                          <FaEye aria-hidden />
                        </button>
                        {c.visualizar_em && (
                          <span
                            className="cor-fixa block w-fit mt-1 px-1.5 rounded bg-amber-400 text-black text-[10.5px] font-bold uppercase motion-safe:animate-pulse"
                            title={`Marcado em ${dataHoraBr(c.visualizar_em)}${c.visualizar_por ? `, por ${c.visualizar_por}` : ""}`}
                          >
                            Visualizar
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1">
                        <select
                          aria-label={`Prioridade do chamado ${c.chamado}`}
                          value={p?.valor ?? c.prioridade ?? ""}
                          disabled={salvandoEste}
                          onChange={(e) => alterar(c, { prioridade: e.target.value })}
                          className={`h-[22px] pl-2 pr-6 py-0 rounded-full border text-[10.5px] font-bold cursor-pointer disabled:opacity-50 ${
                            p?.classe ?? "bg-white text-gray-700 border-gray-300"
                          }`}
                        >
                          {!p && <option value={c.prioridade ?? ""}>{c.prioridade || "—"}</option>}
                          {PRIORIDADES.map((x) => (
                            <option key={x.valor} value={x.valor} className="bg-white text-gray-800 normal-case">
                              {x.rotulo}
                            </option>
                          ))}
                        </select>
                        {atendendo && c.atendimento_em && (
                          <span
                            className="block whitespace-nowrap text-[10.5px] font-bold text-blue-800"
                            title={`Desde ${dataHoraBr(c.atendimento_em)}${c.atendimento_por ? `, por ${c.atendimento_por}` : ""}`}
                          >
                            em atendimento há {espera(c.atendimento_em, agora)}
                          </span>
                        )}
                        {c.urgente_desde && !concluido && !atendendo && (
                          <span
                            className="block whitespace-nowrap text-[10.5px] font-bold text-red-700"
                            title={`Desde ${dataHoraBr(c.urgente_desde)}`}
                          >
                            aguardando há {espera(c.urgente_desde, agora)}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1 min-w-[190px] max-w-[300px] text-gray-800">
                        {c.enderecos?.[0]?.texto.split("\n").join(", ") || <span className="text-gray-400">—</span>}
                        {atraso > 0 && (
                          <span
                            className="block text-[10.5px] font-bold text-red-700"
                            title={`Era para concluir até ${dataHoraBr(c.visita)}`}
                          >
                            atrasado há {atraso} dia{atraso > 1 ? "s" : ""}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1 font-mono text-[12px]">
                        {c.login ? (
                          <Link
                            prefetch={false}
                            href={`/mensalidades/${encodeURIComponent(c.login)}`}
                            className="text-blue-700 hover:underline"
                            title="Abrir o cliente em Mensalidades"
                          >
                            {c.login}
                          </Link>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-2 py-1 text-gray-800">{c.nome || "—"}</td>
                      <td className="px-2 py-1 text-gray-700">
                        {editandoAssunto?.id === c.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              alterar(c, { assunto: editandoAssunto.valor.trim() });
                            }}
                            className="flex flex-col gap-1"
                            onKeyDown={(e) => e.key === "Escape" && setEditandoAssunto(null)}
                          >
                            <CampoAssunto
                              autoFocus
                              aria-label={`Novo assunto do chamado ${c.chamado}`}
                              assuntos={dados.assuntos}
                              valor={editandoAssunto.valor}
                              onMudar={(valor) => setEditandoAssunto({ id: c.id, valor })}
                              disabled={salvandoEste}
                              className="h-[30px] w-full min-w-[180px] max-w-[260px] px-2 rounded-md border border-gray-300 bg-white text-gray-800 text-[13px]"
                            />
                            <span className="flex gap-2 text-[12px]">
                              <button
                                type="submit"
                                disabled={salvandoEste || !editandoAssunto.valor.trim()}
                                className="font-bold text-blue-700 hover:underline disabled:opacity-50"
                              >
                                {salvandoEste ? "salvando..." : "salvar"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditandoAssunto(null)}
                                className="text-gray-500 hover:underline"
                              >
                                cancelar
                              </button>
                            </span>
                          </form>
                        ) : (
                          <>
                            {c.assunto || "—"}
                            <button
                              type="button"
                              disabled={salvandoEste}
                              onClick={() => setEditandoAssunto({ id: c.id, valor: (c.assunto || "").trim().toUpperCase() })}
                              className="ml-1.5 text-[10.5px] text-blue-700 hover:underline disabled:opacity-50"
                              title="Mudar o assunto"
                            >
                              alterar
                            </button>
                          </>
                        )}
                        <span className={`block text-[10.5px] font-mono ${c.visualizar_em ? "text-gray-700" : "text-gray-400"}`}>nº {c.chamado}</span>
                        {c.pode_avisar && (
                          <button
                            type="button"
                            disabled={salvandoEste}
                            onClick={() => setAvisando(c)}
                            title={
                              c.aviso
                                ? `Aviso de ${dataHoraBr(c.aviso.em)}, por ${c.aviso.por}${c.aviso.erro ? `: ${c.aviso.erro}` : ""}`
                                : "Mandar o aviso deste assunto ao cliente, pelo WhatsApp"
                            }
                            className={`mt-1 h-[22px] px-2 rounded-md border bg-white text-[11px] font-semibold whitespace-nowrap disabled:opacity-50 ${
                              c.aviso?.situacao === "falhou"
                                ? "border-red-400 text-red-700 hover:bg-red-50"
                                : "border-green-600 text-green-700 hover:bg-green-50"
                            }`}
                          >
                            {c.aviso
                              ? `Aviso: ${(SITUACAO_AVISO[c.aviso.situacao] ?? c.aviso.situacao).toLowerCase()}`
                              : "Avisar cliente"}
                          </button>
                        )}
                      </td>
                      <td className="px-2 py-1">
                        <CampoTecnicos
                          chamado={c.chamado}
                          atuais={c.tecnicos}
                          tecnicos={dados.tecnicos}
                          disabled={salvandoEste}
                          onSalvar={(tecnicos) => alterar(c, { tecnicos })}
                        />
                        {salvandoEste && (
                          <span className="block text-[10.5px] text-gray-500 mt-0.5">salvando...</span>
                        )}
                      </td>
                      <td className="px-2 py-1 whitespace-nowrap text-gray-500 text-[12px]">
                        {dataHoraBr(c.abertura)}
                        {c.atendente && <span className="block text-[10.5px]">por {c.atendente}</span>}
                      </td>
                      <td className="px-2 py-1 text-right whitespace-nowrap">
                        {!concluido && (
                          <button
                            type="button"
                            disabled={salvandoEste}
                            onClick={() => atender(c, !atendendo)}
                            title={
                              atendendo
                                ? "Clique para voltar para em espera (volta a contar o tempo de antes)"
                                : "Clique para colocar em atendimento: vai para o topo, fica azul e o tempo recomeça"
                            }
                            className={`h-[24px] w-[112px] mr-1.5 rounded-md border text-[12px] font-semibold disabled:opacity-50 ${
                              atendendo
                                ? "border-blue-600 bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-600 dark:border-blue-600 dark:text-white"
                                : "border-blue-500 bg-white text-blue-700 hover:bg-blue-50"
                            }`}
                          >
                            {atendendo ? "Em atendimento" : "Em espera"}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={salvandoEste}
                          onClick={() => concluir(c, !concluido)}
                          title={
                            concluido
                              ? `Concluído em ${dataHoraBr(c.concluido_em ?? null)}${c.concluido_por ? `, por ${c.concluido_por}` : ""}. Clique para tirar de concluído: volta para a fila, em espera`
                              : "Marcar como concluído: vai para o fim da fila, aguardando ser fechado"
                          }
                          className={`h-[24px] px-2 mr-1.5 rounded-md border text-[12px] font-semibold disabled:opacity-50 ${
                            concluido
                              ? "border-gray-300 bg-white text-gray-700 hover:border-blue-500 hover:text-blue-700"
                              : "border-green-600 bg-green-600 text-white hover:bg-green-700 dark:bg-green-700 dark:border-green-700 dark:text-white"
                          }`}
                        >
                          {concluido ? "Retornar para espera" : "Concluído"}
                        </button>
                        <button
                          type="button"
                          disabled={salvandoEste}
                          onClick={() => {
                            if (!temTecnico(c)) return;
                            setMotivo("");
                            setFechando(c);
                          }}
                          className="h-[24px] px-2 rounded-md border border-gray-300 bg-white text-gray-700 text-[12px] font-semibold hover:border-red-400 hover:text-red-700 disabled:opacity-50 whitespace-nowrap"
                        >
                          Fechar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!carregando && visiveis.length === 0 && (
            <p className="text-center py-10 text-[15px] text-gray-500">
              {erro ||
                (buscando && lista.length > 0
                  ? `Nenhum chamado encontrado para "${busca.trim()}"${temFiltro ? " nos filtros marcados" : ""}.`
                  : "Nenhum chamado em aberto.")}
            </p>
          )}
        </section>

        {/* Pizzas dos assuntos: em aberto (segue os filtros de técnico,
            prioridade e dia) e fechados no período escolhido (segue o filtro de técnico) */}
        <GraficoAssuntos
          base={chamados}
          lista={lista}
          fechados30={dados.fechados30}
          periodo={periodoFechados}
          hoje={hoje}
          carregando={carregando}
          aoMudarPeriodo={(de, ate) => mudar({ fechados_de: de, fechados_ate: ate })}
        />

        {/* Quantos e quais chamados estão com cada técnico (segue os filtros do topo) */}
        <ChamadosPorTecnico
          lista={lista}
          tecnicos={dados.tecnicos}
          escolhidos={verTecnicos}
          filtrado={temFiltro}
          hoje={hoje}
          carregando={carregando}
          chip={chip}
          aoEscolher={escolherVerTecnicos}
          aoAbrir={abrirMensagens}
          salvando={salvando}
          arrastando={arrastando}
          setArrastando={setArrastando}
          aoAtribuir={(c, tecnicos) => alterar(c, { tecnicos }, true)}
        />

        {/* Consultas de CPF (Consult Center) no mês escolhido */}
        <ConsultasCpf
          {...consultasCpf}
          aoMudarMes={(mes) => mudar({ consultas: mes === consultasCpf.mesAtual ? "" : mes })}
        />
      </div>

      {vendo && (
        <MensagensChamado token={user.token} chamado={vendo} onFechar={() => setVendo(null)} />
      )}

      {vendoEndereco && (
        <EnderecoChamado chamado={vendoEndereco} onFechar={() => setVendoEndereco(null)} />
      )}

      {avisando && (
        <AvisarCliente
          token={user.token}
          chamado={avisando}
          onFechar={() => setAvisando(null)}
          onEnviado={() => {
            showSuccess(`Aviso do chamado ${avisando.chamado} enviado.`);
            setAvisando(null);
            startTransition(() => router.refresh());
          }}
        />
      )}

      {criando && (
        <NovoChamado
          token={user.token}
          tecnicos={dados.tecnicos}
          assuntos={dados.assuntos}
          onFechar={() => setCriando(false)}
          onCriado={(numero) => {
            setCriando(false);
            showSuccess(`Chamado ${numero} aberto.`);
            startTransition(() => router.refresh());
          }}
        />
      )}

      {/* Fechar chamado */}
      {fechando && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"
          onClick={() => salvando === null && setFechando(null)}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="titulo-fechar"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              fechar();
            }}
            onKeyDown={(e) => e.key === "Escape" && salvando === null && setFechando(null)}
            className="w-full max-w-[480px] bg-white rounded-lg border border-gray-200 shadow-xl p-4 text-[14px] text-gray-800"
          >
            <h2 id="titulo-fechar" className="text-[17px] font-bold mb-1">
              Fechar chamado nº {fechando.chamado}
            </h2>
            <p className="text-[13px] text-gray-500 mb-3">
              {fechando.assunto || "—"} · {fechando.nome || fechando.login || "—"}
            </p>
            <label className="block text-[13px] font-semibold mb-1" htmlFor="motivo-fechar">
              Motivo do fechamento
            </label>
            <textarea
              id="motivo-fechar"
              autoFocus
              required
              rows={4}
              maxLength={5000}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="O que foi feito / por que está sendo fechado"
              className="w-full px-3 py-2 rounded-md border border-gray-300 bg-white text-gray-800 text-[14px]"
            />
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 mt-3">
              <button
                type="button"
                disabled={salvando !== null}
                onClick={() => setFechando(null)}
                className="h-[36px] px-4 rounded-md border border-gray-300 bg-white text-gray-700 font-semibold hover:bg-gray-50 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={salvando !== null || !motivo.trim()}
                className="h-[36px] px-4 rounded-md bg-red-600 text-white font-semibold hover:bg-red-700 disabled:opacity-50 dark:bg-red-600 dark:text-white"
              >
                {salvando !== null ? "Fechando..." : "Fechar chamado"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
