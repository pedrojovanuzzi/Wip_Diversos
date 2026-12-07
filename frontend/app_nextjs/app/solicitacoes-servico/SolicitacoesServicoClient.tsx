"use client";

import React, { useEffect, useState, useCallback, useMemo, useRef } from "react";
import NavBar from "@/components/NavBar";
import axios from "axios";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Paper,
  TextField,
  Button,
  Typography,
  Box,
  Pagination,
  Select,
  MenuItem,
  InputLabel,
  FormControl,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Alert,
  Chip,
  Stack,
  Tooltip,
  Menu,
  ListItemText,
} from "@mui/material";
import moment from "moment";
import { MdContentCopy } from "react-icons/md";
import type { User } from "@/lib/auth";
import LinkContaWatchTv from "@/components/LinkContaWatchTv";

// Em que ponto do link o cliente parou. Serviços de cliente novo (Instalação)
// não passam por CPF nem por forma de pagamento.
const ETAPA_LABEL: Record<string, string> = {
  identificar: "Aguardando o cliente informar o CPF",
  selecionar: "Escolhendo o cadastro",
  termos: "Lendo os termos",
  pagamento: "Escolhendo a forma de pagamento",
  formulario: "Preenchendo o formulário",
};

/**
 * Nem toda solicitação tem cobrança: sem fatura e sem Pix escolhido não há o
 * que ficar pendente. A instalação é caso à parte — o valor sai na análise.
 */
const rotuloPagamento = (service: any): string => {
  if (service.gratis) return "Grátis";
  if (service.pago) return "Pago";
  // Watch TV avulsa: sem Pix, o proporcional dos dias de uso entra na fatura.
  if (service.dados?.forma_pagamento === "proxima_fatura") {
    const v = service.dados?.valor_proporcional;
    return v ? `Na fatura: R$ ${v}` : "Na fatura";
  }
  if (service.id_fatura || service.dados?.forma_pagamento === "pix")
    return "Pendente";
  if (service.servico === "Instalação") return "A definir";
  return "Sem cobrança";
};

/** Serviços com par de links: identifica de quem é cada link. */
const PAPEL_LABEL: Record<string, string> = {
  titular: "titular atual",
  novo_titular: "novo titular",
};

/**
 * A tabela mistura links e solicitações, cada um com textos de tamanhos bem
 * diferentes. Altura fixa e truncamento com tooltip mantêm todas as linhas do
 * mesmo tamanho sem perder informação.
 */
const LINHA_FIXA = { height: 72 } as const;

const TRUNCAR = {
  display: "block",
  maxWidth: 200,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
} as const;

const PAGAMENTO_CLASSE: Record<string, string> = {
  Grátis: "bg-blue-100 text-blue-800",
  Pago: "bg-green-100 text-green-800",
  Pendente: "bg-red-100 text-red-800",
  "A definir": "bg-amber-100 text-amber-800",
  "Sem cobrança": "bg-gray-100 text-gray-600",
};

/** Primeira página da lista, buscada pelo page.tsx no servidor. */
export interface ListaInicial {
  data: any[];
  links_abertos: any[];
  totalPages: number;
  page: number;
}

/**
 * Origem: frontend/app/src/pages/SolicitacoesServico/SolicitacoesServico.tsx
 * A primeira página da lista chega do page.tsx (servidor). Filtros, paginação
 * e as ações continuam buscando pelo navegador, como no React.
 */
export default function SolicitacoesServicoClient({
  user,
  inicial,
}: {
  user: User;
  inicial: ListaInicial;
}) {
  const [services, setServices] = useState<any[]>(inicial.data);
  // Links enviados ao cliente que ainda não viraram solicitação.
  const [linksAbertos, setLinksAbertos] = useState<any[]>(inicial.links_abertos);
  const [tokenCopiado, setTokenCopiado] = useState<string | null>(null);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(inicial.page);
  const [totalPages, setTotalPages] = useState(inicial.totalPages);
  const [loadingAction, setLoadingAction] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState("pendente");
  const [search, setSearch] = useState("");
  const [manualDialogOpen, setManualDialogOpen] = useState(false);
  const [manualTarget, setManualTarget] = useState<any | null>(null);
  const [manualCpf, setManualCpf] = useState("");
  const [manualNome, setManualNome] = useState("");
  const [detailsDialogOpen, setDetailsDialogOpen] = useState(false);
  const [detailsTarget, setDetailsTarget] = useState<any | null>(null);
  const [alertaDebitoOpen, setAlertaDebitoOpen] = useState(false);
  const [alertaDebitoService, setAlertaDebitoService] = useState<any | null>(null);
  const [instalacaoPagaOpen, setInstalacaoPagaOpen] = useState(false);
  const [instalacaoPagaTarget, setInstalacaoPagaTarget] = useState<any | null>(null);
  const [instalacaoPagaValor, setInstalacaoPagaValor] = useState("");
  const [menuAnchor, setMenuAnchor] = useState<null | HTMLElement>(null);
  const [menuServiceId, setMenuServiceId] = useState<number | null>(null);
  const [manualContratoOpen, setManualContratoOpen] = useState(false);
  const [manualContratoTarget, setManualContratoTarget] = useState<any | null>(null);
  const [manualContratoValor, setManualContratoValor] = useState("");
  const [manualContratoLinkOpen, setManualContratoLinkOpen] = useState(false);
  const [manualContratoLink, setManualContratoLink] = useState("");
  const [manualContratoReaproveitado, setManualContratoReaproveitado] = useState(false);
  const [manualContratoLastService, setManualContratoLastService] = useState<any | null>(null);
  const [manualRegenerarPendente, setManualRegenerarPendente] = useState(false);
  // Solicitações do site não recebem WhatsApp: os links ficam aqui para o
  // atendente copiar e enviar pelo canal que combinar com o cliente.
  const [linksWeb, setLinksWeb] = useState<{
    pix?: string;
    assinatura?: string;
    valor?: string;
    /** Segundo documento a assinar (Termo de Adesão SVA nos planos combo). */
    documento_extra?: string;
    documento_extra_nome?: string;
    /** Serviço que entra na mensalidade: o que lançar na próxima fatura. */
    cobranca?: string;
  } | null>(null);
  const [linkCopiado, setLinkCopiado] = useState<string | null>(null);
  /**
   * Quem ainda precisa mandar o link ao cliente. "bot" é o único caso em que
   * o cliente já recebeu; nos outros o envio é com o atendente.
   */
  const [linksOrigem, setLinksOrigem] = useState<"web" | "bot" | "manual">(
    "web",
  );
  /** Resultado da ação que gerou os links, mostrado dentro do diálogo. */
  const [linksMensagem, setLinksMensagem] = useState<string | null>(null);

  const fetchServices = useCallback(
    async (pageNum = 1) => {
      try {
        const response = await axios.get(
          `${process.env.REACT_APP_URL}/solicitacao-servico`,
          {
            params: {
              startDate,
              endDate,
              page: pageNum,
              limit: 10,
              finalizado:
                statusFilter === "todos"
                  ? "all"
                  : statusFilter === "concluido"
                    ? "true"
                    : statusFilter === "cancelado"
                      ? "cancelado"
                      : "false",
              search: search.trim() || undefined,
            },
            headers: { Authorization: `Bearer ${user?.token}` },
          },
        );
        setServices(response.data.data);
        setLinksAbertos(response.data.links_abertos || []);
        setTotalPages(response.data.totalPages);
        setPage(response.data.page);
      } catch (error) {
        console.error("Erro ao buscar serviços soliciados:", error);
      }
    },
    [user, statusFilter, startDate, endDate, search],
  );

  // Links enviados e solicitações na mesma tabela, do mais recente para o mais
  // antigo — o link não fica preso no topo.
  const linhas = useMemo(
    () =>
      [
        ...linksAbertos.map((l: any) => ({
          tipo: "link" as const,
          data: l.criado_em,
          item: l,
        })),
        ...(services as any[]).map((s: any) => ({
          tipo: "servico" as const,
          data: s.data_solicitacao,
          item: s,
        })),
      ].sort(
        (a, b) => new Date(b.data).getTime() - new Date(a.data).getTime(),
      ),
    [linksAbertos, services],
  );

  const copiarLink = async (token: string) => {
    await navigator.clipboard.writeText(`${window.location.origin}/s/${token}`);
    setTokenCopiado(token);
    setTimeout(() => setTokenCopiado(null), 2000);
  };

  const cancelarLink = async (linkId: number) => {
    if (
      !window.confirm(
        "Cancelar este link? O cliente não conseguirá mais usá-lo.",
      )
    )
      return;
    try {
      await axios.post(
        `${process.env.REACT_APP_URL}/service-links/${linkId}/cancelar`,
        {},
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      fetchServices(page);
    } catch (error: any) {
      alert(
        error?.response?.data?.errors?.[0]?.msg || "Erro ao cancelar o link.",
      );
    }
  };

  /** Abre o quadro de links quando a solicitação veio do site. */
  const tratarResposta = (data: any, mensagemPadrao: string) => {
    const temLink = data?.links?.pix || data?.links?.assinatura;
    // Vale para os dois canais: no site ninguem enviou nada ao cliente, e no
    // bot o link ja foi pelo WhatsApp mas o atendente pode precisar reenviar.
    if (temLink) {
      setLinksOrigem(
        data?.envio_manual ? "manual" : data?.origemWeb ? "web" : "bot",
      );
      setLinksMensagem(data?.message || mensagemPadrao);
      setLinksWeb(data.links);
      return;
    }
    alert(data?.message || mensagemPadrao);
  };

  /** Abre os links guardados da solicitação, de qualquer origem. */
  const abrirLinksSalvos = async (service: any) => {
    setLoadingAction(service.id);
    try {
      const { data } = await axios.get(
        `${process.env.REACT_APP_URL}/solicitacao-servico/${service.id}/links`,
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      const temLink = data?.links?.pix || data?.links?.assinatura;
      if (!temLink) {
        // Sem link ainda: gera o contrato na hora (o mesmo que "Enviar
        // assinatura", sem criar cadastro no MK-Auth) e já mostra os links.
        // No pedido do bot, o link também vai ao cliente pelo WhatsApp.
        const gerado = await axios.post(
          `${process.env.REACT_APP_URL}/solicitacao-servico/enviar-assinatura/${service.id}`,
          { criarCadastro: false },
          { headers: { Authorization: `Bearer ${user?.token}` } },
        );
        tratarResposta(gerado.data, "Contrato gerado.");
        fetchServices(page);
        return;
      }
      setLinksOrigem(service.origem === "web" ? "web" : "bot");
      setLinksMensagem(null);
      setLinksWeb(data.links);
    } catch (e: any) {
      alert(e?.response?.data?.message || "Erro ao buscar os links.");
    } finally {
      setLoadingAction(null);
    }
  };

  const copiarLinkWeb = async (link: string) => {
    await navigator.clipboard.writeText(link);
    setLinkCopiado(link);
    setTimeout(() => setLinkCopiado(null), 2000);
  };

  // Watch TV (avulsa ou do plano combo) que já entrou no cadastro: o cliente
  // cria a conta por um link. Gerar de novo serve para refazer a conta.
  const [watchLink, setWatchLink] = useState<{
    link: string;
    expira_em: string;
    substitui: boolean;
  } | null>(null);
  const watchNoCadastro = (service: any) =>
    ["aguardando_conta", "adicionado", "sem_acesso", "ja_tinha"].includes(
      service?.dados?.servico_cadastro?.status,
    ) && !!(service?.dados?.login || service?.login_cliente);

  const gerarLinkWatch = async (service: any) => {
    setLoadingAction(service.id);
    try {
      const res = await axios.post(
        `${process.env.REACT_APP_URL}/sercontratos/streaming/link`,
        {
          login: service.dados?.login || service.login_cliente,
          solicitacaoId: service.id,
        },
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      setWatchLink({
        ...res.data,
        substitui: service.dados?.servico_cadastro?.status === "adicionado",
      });
      fetchServices(page);
    } catch (e: any) {
      alert(e?.response?.data?.message || "Erro ao gerar o link da Watch TV.");
    } finally {
      setLoadingAction(null);
    }
  };

  const handleConsultarCpf = async (id: number) => {
    if (!window.confirm("Deseja realizar a consulta de CPF agora?")) return;
    setLoadingAction(id);
    try {
      const response = await axios.post(
        `${process.env.REACT_APP_URL}/solicitacao-servico/consultar-cpf/${id}`,
        {},
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      tratarResposta(
        response.data,
        "Consulta finalizada com sucesso! O cliente receberá o retorno no WhatsApp.",
      );
      fetchServices(page);
    } catch (error: any) {
      console.error("Erro ao consultar CPF:", error);
      const message =
        error.response?.data?.message || "Erro ao realizar consulta.";
      alert(message);
      fetchServices(page);
    } finally {
      setLoadingAction(null);
    }
  };

  const handleIgnorarConsulta = async (id: number) => {
    if (!window.confirm("Deseja ignorar a consulta e aprovar como GRÁTIS?"))
      return;
    setLoadingAction(id);
    try {
      const resposta = await axios.post(
        `${process.env.REACT_APP_URL}/solicitacao-servico/ignorar-consulta/${id}`,
        {},
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      tratarResposta(
        resposta.data,
        "Solicitação aprovada como GRÁTIS! O contrato foi enviado ao cliente.",
      );
      fetchServices(page);
    } catch (error) {
      console.error("Erro ao ignorar consulta:", error);
      alert("Erro ao processar.");
    } finally {
      setLoadingAction(null);
    }
  };

  const handleOpenManualConsulta = (service: any) => {
    const dados = service.dados || {};
    setManualTarget(service);
    setManualCpf(dados.cpf || "");
    setManualNome(dados.nome || "");
    setManualDialogOpen(true);
  };

  const handleCloseManualConsulta = () => {
    if (loadingAction) return;
    setManualDialogOpen(false);
    setManualTarget(null);
    setManualCpf("");
    setManualNome("");
  };

  const handleConsultarCpfManual = async () => {
    if (!manualTarget) return;

    if (!manualCpf.trim() || !manualNome.trim()) {
      alert("Informe o CPF e o nome completo antes de continuar.");
      return;
    }

    if (
      !window.confirm(
        "Cada consulta manual possui custo e deve ser usada apenas em caso de erro. Deseja continuar?",
      )
    ) {
      return;
    }

    setLoadingAction(manualTarget.id);
    try {
      const response = await axios.post(
        `${process.env.REACT_APP_URL}/solicitacao-servico/consultar-cpf-manual/${manualTarget.id}`,
        {
          cpf: manualCpf.trim(),
          nome: manualNome.trim(),
        },
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );

      const devePagar = response.data?.devePagar;
      tratarResposta(
        response.data,
        devePagar
          ? "Consulta manual concluída. O cliente foi avisado sobre a cobrança e receberá o PIX."
          : "Consulta manual concluída. O cliente foi avisado e recebeu o link para assinatura.",
      );
      handleCloseManualConsulta();
      fetchServices(page);
    } catch (error: any) {
      console.error("Erro ao consultar CPF manualmente:", error);
      const message =
        error.response?.data?.message || "Erro ao realizar consulta manual.";
      alert(message);
      fetchServices(page);
    } finally {
      setLoadingAction(null);
    }
  };

  const handleOpenDetails = (service: any) => {
    const debito = service.dados?.alertaDebitoAnterior;
    if (debito?.temDebito) {
      setAlertaDebitoService(service);
      setAlertaDebitoOpen(true);
    } else {
      setDetailsTarget(service);
      setDetailsDialogOpen(true);
    }
  };

  const handleCloseDetails = () => {
    setDetailsDialogOpen(false);
    setDetailsTarget(null);
  };

  const handleCloseAlertaDebito = () => {
    setAlertaDebitoOpen(false);
    setDetailsTarget(alertaDebitoService);
    setDetailsDialogOpen(true);
    setAlertaDebitoService(null);
  };

  const handleCancelar = async (id: number) => {
    const motivo = window.prompt(
      "Informe o motivo do cancelamento (opcional). Confirme para cancelar a solicitação:",
      "",
    );
    if (motivo === null) return;
    if (!window.confirm("Tem certeza que deseja CANCELAR esta solicitação?")) return;

    setLoadingAction(id);
    try {
      const response = await axios.post(
        `${process.env.REACT_APP_URL}/solicitacao-servico/cancelar/${id}`,
        { motivo },
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      alert(response.data?.message || "Solicitação cancelada com sucesso.");
      fetchServices(page);
    } catch (error: any) {
      console.error("Erro ao cancelar solicitação:", error);
      const msg = error.response?.data?.message || "Erro ao cancelar solicitação.";
      alert(msg);
    } finally {
      setLoadingAction(null);
    }
  };

  const handleMarcarPago = async (id: number) => {
    if (!window.confirm("Deseja marcar esta solicitação como JÁ PAGA? Esta ação não envia cobrança ao cliente.")) return;

    setLoadingAction(id);
    try {
      const response = await axios.post(
        `${process.env.REACT_APP_URL}/solicitacao-servico/marcar-pago/${id}`,
        {},
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      alert(response.data?.message || "Solicitação marcada como paga.");
      fetchServices(page);
    } catch (error: any) {
      console.error("Erro ao marcar como pago:", error);
      const msg = error.response?.data?.message || "Erro ao marcar como pago.";
      alert(msg);
    } finally {
      setLoadingAction(null);
    }
  };

  const handleCriarSemAssinatura = async (id: number, servico: string) => {
    const servicoNorm = (servico || "").toLowerCase();
    const ehInstalacao =
      servicoNorm === "instalação" || servicoNorm === "instalacao";
    const ehNovoTitular =
      servicoNorm.includes("titularidade") && servicoNorm.includes("novo titular");
    const criaCadastro = ehInstalacao || ehNovoTitular;

    const mensagem = criaCadastro
      ? "Deseja criar o chamado e o cadastro SEM aguardar a assinatura do contrato?"
      : "Deseja criar apenas o chamado SEM aguardar a assinatura do contrato?";

    if (!window.confirm(mensagem)) {
      return;
    }

    setLoadingAction(id);
    try {
      const response = await axios.post(
        `${process.env.REACT_APP_URL}/solicitacao-servico/criar-sem-assinatura/${id}`,
        {},
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      alert(
        response.data?.message ||
          "Chamado e cadastro criados com sucesso (sem assinatura).",
      );
      fetchServices(page);
    } catch (error: any) {
      console.error("Erro ao criar sem assinatura:", error);
      const msg =
        error.response?.data?.message ||
        "Erro ao criar chamado/cadastro sem assinatura.";
      alert(msg);
    } finally {
      setLoadingAction(null);
    }
  };

  const handleEnviarAssinatura = async (id: number, servico: string) => {
    if (!window.confirm("Deseja gerar o contrato e enviar o link de assinatura ao cliente?")) return;

    const servicoNorm = (servico || "").toLowerCase();
    const ehInstalacao = servicoNorm === "instalação" || servicoNorm === "instalacao";
    const ehNovoTitular = servicoNorm.includes("titularidade") && servicoNorm.includes("novo titular");
    const podeCriarCadastro = ehInstalacao || ehNovoTitular;

    let criarCadastro = false;
    if (podeCriarCadastro) {
      criarCadastro = window.confirm(
        "Este serviço permite criar o cadastro do cliente no MKAuth.\n\nDeseja criar o cadastro junto com o envio da assinatura?",
      );
    }

    setLoadingAction(id);
    try {
      const response = await axios.post(
        `${process.env.REACT_APP_URL}/solicitacao-servico/enviar-assinatura/${id}`,
        { criarCadastro },
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      tratarResposta(response.data, "Contrato enviado com sucesso!");
      fetchServices(page);
    } catch (error: any) {
      console.error("Erro ao enviar assinatura:", error);
      const msg =
        error.response?.data?.message || "Erro ao enviar assinatura.";
      alert(msg);
    } finally {
      setLoadingAction(null);
    }
  };

  const handleOpenContratoManual = (service: any) => {
    setManualContratoTarget(service);
    setManualContratoValor("");
    setManualContratoOpen(true);
  };

  const handleCloseContratoManual = () => {
    if (loadingAction) return;
    setManualContratoOpen(false);
    setManualContratoTarget(null);
    setManualContratoValor("");
    setManualRegenerarPendente(false);
  };

  const chamarContratoManual = async (
    service: any,
    valorInput: string,
    regenerar: boolean,
  ) => {
    const servicoNorm = (service.servico || "").toLowerCase();
    const ehInstalacao = servicoNorm === "instalação" || servicoNorm === "instalacao";
    const ehMudancaEndereco =
      servicoNorm === "mudança de endereço" ||
      servicoNorm === "mudanca_endereco" ||
      servicoNorm === "mudanca de endereco";
    const aceitaValor = ehInstalacao || ehMudancaEndereco;

    const body: any = {};
    if (aceitaValor && valorInput.trim()) {
      const valorNum = parseFloat(valorInput.replace(",", "."));
      if (isNaN(valorNum) || valorNum < 0) {
        alert("Informe um valor válido.");
        return false;
      }
      body.valor = valorInput;
    }
    if (regenerar) body.regenerar = true;

    setLoadingAction(service.id);
    try {
      const response = await axios.post(
        `${process.env.REACT_APP_URL}/solicitacao-servico/gerar-contrato-manual/${service.id}`,
        body,
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      setManualContratoLink(response.data?.sign_url || "");
      setManualContratoReaproveitado(Boolean(response.data?.reenvio));
      setManualContratoLastService(service);
      setManualContratoOpen(false);
      setManualContratoTarget(null);
      setManualContratoValor("");
      setManualContratoLinkOpen(true);
      fetchServices(page);
      return true;
    } catch (error: any) {
      console.error("Erro ao gerar contrato manual:", error);
      const msg = error.response?.data?.message || "Erro ao gerar contrato manual.";
      alert(msg);
      return false;
    } finally {
      setLoadingAction(null);
    }
  };

  const handleConfirmarContratoManual = async () => {
    if (!manualContratoTarget) return;
    const regenerar = manualRegenerarPendente;
    const ok = await chamarContratoManual(manualContratoTarget, manualContratoValor, regenerar);
    if (ok) setManualRegenerarPendente(false);
  };

  const handleGerarNovoContrato = () => {
    const service = manualContratoLastService;
    if (!service) return;
    if (
      !window.confirm(
        "Isso vai descartar o contrato atual e gerar um novo na ZapSign. Continuar?",
      )
    ) {
      return;
    }
    setManualContratoLinkOpen(false);
    setManualContratoLink("");
    setManualContratoReaproveitado(false);
    setManualContratoTarget(service);
    setManualContratoValor("");
    setManualContratoOpen(true);
    // Marca o próximo submit como regenerar via closure no confirm button abaixo
    // usando um handler dedicado.
    setManualRegenerarPendente(true);
  };

  const handleCopiarLinkContrato = async () => {
    try {
      await navigator.clipboard.writeText(manualContratoLink);
      alert("Link copiado para a área de transferência.");
    } catch {
      alert("Não foi possível copiar automaticamente. Selecione e copie manualmente.");
    }
  };

  const handleFinalizar = async (id: number) => {
    const ticketId = window.prompt(
      "Para finalizar este serviço, informe o ID do Chamado no MKAuth:",
    );
    if (!ticketId) return;

    setLoadingAction(id);
    try {
      await axios.post(
        `${process.env.REACT_APP_URL}/solicitacao-servico/finalizar/${id}`,
        { id_chamado: ticketId },
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      alert("Serviço finalizado com sucesso!");
      fetchServices(page);
    } catch (error: any) {
      console.error("Erro ao finalizar serviço:", error);
      const msg = error.response?.data?.message || "Erro ao finalizar serviço.";
      alert(msg);
    } finally {
      setLoadingAction(null);
    }
  };

  const handleOpenInstalacaoPaga = (service: any) => {
    setInstalacaoPagaTarget(service);
    setInstalacaoPagaValor("");
    setInstalacaoPagaOpen(true);
  };

  const handleCloseInstalacaoPaga = () => {
    if (loadingAction) return;
    setInstalacaoPagaOpen(false);
    setInstalacaoPagaTarget(null);
    setInstalacaoPagaValor("");
  };

  const handleConfirmarInstalacaoPaga = async () => {
    if (!instalacaoPagaTarget) return;
    const valorNum = parseFloat(instalacaoPagaValor.replace(",", "."));
    if (!instalacaoPagaValor || isNaN(valorNum) || valorNum <= 0) {
      alert("Informe um valor válido para a taxa de instalação.");
      return;
    }

    setLoadingAction(instalacaoPagaTarget.id);
    try {
      const resposta = await axios.post(
        `${process.env.REACT_APP_URL}/solicitacao-servico/instalacao-paga/${instalacaoPagaTarget.id}`,
        { valor: instalacaoPagaValor },
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      tratarResposta(
        resposta.data,
        "PIX de instalação enviado ao cliente com sucesso!",
      );
      handleCloseInstalacaoPaga();
      fetchServices(page);
    } catch (error: any) {
      console.error("Erro ao processar instalação paga:", error);
      const msg = error.response?.data?.message || "Erro ao processar instalação paga.";
      alert(msg);
    } finally {
      setLoadingAction(null);
    }
  };

  // A 1ª página já veio do servidor: só busca de novo quando um filtro mudar.
  const primeiraCarga = useRef(true);
  useEffect(() => {
    if (primeiraCarga.current) {
      primeiraCarga.current = false;
      return;
    }
    fetchServices(1);
  }, [fetchServices]);

  const handlePageChange = (
    event: React.ChangeEvent<unknown>,
    value: number,
  ) => {
    fetchServices(value);
  };

  const handleFilter = () => {
    fetchServices(1);
  };

  return (
    <div className="min-h-screen bg-gray-100 sm:p-2">
      <NavBar user={user} />
      <Box p={4} className="sm:ml-32">
        <Typography
          variant="h5"
          gutterBottom
          className="font-bold text-gray-800"
        >
          Serviços Solicitados
        </Typography>

        <Box
          display="flex"
          gap={2}
          mb={4}
          alignItems="center"
          bgcolor="background.paper"
          p={3}
          borderRadius={2}
          boxShadow={1}
        >
          <TextField
            label="Buscar por Nome ou CPF"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            size="small"
            placeholder="Nome ou CPF..."
            sx={{ minWidth: 220 }}
          />
          <TextField
            label="Data Início"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            InputLabelProps={{ shrink: true }}
            size="small"
          />
          <TextField
            label="Data Fim"
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            InputLabelProps={{ shrink: true }}
            size="small"
          />
          <Button variant="contained" color="success" onClick={handleFilter}>
            Filtrar
          </Button>
          <FormControl size="small" style={{ minWidth: 150 }}>
            <InputLabel>Status</InputLabel>
            <Select
              value={statusFilter}
              label="Status"
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <MenuItem value="pendente">Pendentes</MenuItem>
              <MenuItem value="concluido">Concluídos</MenuItem>
              <MenuItem value="cancelado">Cancelados</MenuItem>
              <MenuItem value="todos">Todos</MenuItem>
            </Select>
          </FormControl>
        </Box>

        <TableContainer
          component={Paper}
          elevation={3}
          // Lista longa rola dentro do quadro, com o cabeçalho sempre visível.
          sx={{ maxHeight: "calc(100vh - 320px)" }}
        >
          <Table
            size="small"
            stickyHeader
            sx={{
              // Altura uniforme: o conteúdo de cada célula fica centralizado e
              // nenhuma linha estica por causa de um texto maior.
              "& .MuiTableCell-root": {
                py: 1,
                verticalAlign: "middle",
              },
              // Zebra ajuda a seguir a linha até a coluna de ações.
              "& tbody tr:nth-of-type(odd)": {
                backgroundColor: "action.hover",
              },
              "& tbody tr:hover": {
                backgroundColor: "action.selected",
              },
              // Cabeçalho fixo precisa de fundo próprio, senão as linhas
              // aparecem por baixo ao rolar.
              "& thead th": {
                backgroundColor: "background.paper",
                fontWeight: 700,
                whiteSpace: "nowrap",
              },
            }}
          >
            <TableHead>
              <TableRow>
                <TableCell>ID</TableCell>
                <TableCell>Serviço</TableCell>
                <TableCell>Origem</TableCell>
                <TableCell>
                  Pagamento
                </TableCell>
                <TableCell>Cliente</TableCell>
                <TableCell>Data</TableCell>
                <TableCell>
                  Assinatura
                </TableCell>
                <TableCell>CPF</TableCell>
                <TableCell>Chamado</TableCell>
                <TableCell>Ações</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {linhas.map((linha) => {
                if (linha.tipo === "link") {
                  const l: any = linha.item;
                  return (
                <TableRow key={`link-${l.link_id}`} hover sx={LINHA_FIXA}>
                  <TableCell>
                    <Chip
                      label="Link enviado"
                      size="small"
                      color="info"
                      variant="outlined"
                    />
                  </TableCell>
                  <TableCell>
                    <Tooltip title={l.servico}>
                      <Box component="span" sx={{ ...TRUNCAR, maxWidth: 150 }}>
                        {l.servico}
                      </Box>
                    </Tooltip>
                    {PAPEL_LABEL[l.papel] && (
                      <Chip
                        size="small"
                        variant="outlined"
                        color={l.papel === "titular" ? "default" : "secondary"}
                        label={PAPEL_LABEL[l.papel]}
                        sx={{ height: 18, fontSize: "0.65rem" }}
                      />
                    )}
                  </TableCell>
                  <TableCell>
                    <Chip label="web" size="small" variant="outlined" />
                  </TableCell>
                  <TableCell>
                    <span className="px-2 py-1 rounded-full text-xs font-semibold whitespace-nowrap bg-gray-100 text-gray-600">
                      —
                    </span>
                  </TableCell>
                  <TableCell>
                    <Tooltip title={l.cliente || ETAPA_LABEL[l.etapa] || ""}>
                      <Box component="span" sx={TRUNCAR}>
                        {l.cliente || (
                          <Typography variant="caption" color="text.secondary">
                            {ETAPA_LABEL[l.etapa] ?? "Aguardando o cliente"}
                          </Typography>
                        )}
                      </Box>
                    </Tooltip>
                  </TableCell>
                  <TableCell>
                    <Box sx={{ whiteSpace: "nowrap" }}>
                      {moment(l.criado_em).format("DD/MM/YYYY HH:mm")}
                    </Box>
                    {l.criado_por && (
                      <Tooltip title={`por ${l.criado_por}`}>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ ...TRUNCAR, maxWidth: 140 }}
                        >
                          por {l.criado_por}
                        </Typography>
                      </Tooltip>
                    )}
                  </TableCell>
                  <TableCell>—</TableCell>
                  <TableCell>—</TableCell>
                  <TableCell>
                    <Chip
                      size="small"
                      color={l.expirado ? "error" : "warning"}
                      label={
                        l.expirado
                          ? "Link expirado"
                          : l.status === "em_andamento"
                            ? "Preenchendo"
                            : "Aguardando cliente"
                      }
                    />
                    <Tooltip
                      title={`${
                        !l.expirado && ETAPA_LABEL[l.etapa]
                          ? `${ETAPA_LABEL[l.etapa]} · `
                          : ""
                      }vale até ${moment(l.expira_em).format("DD/MM HH:mm")}`}
                    >
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ ...TRUNCAR, maxWidth: 170 }}
                      >
                        {!l.expirado && ETAPA_LABEL[l.etapa]
                          ? `${ETAPA_LABEL[l.etapa]} · `
                          : ""}
                        vale até {moment(l.expira_em).format("DD/MM HH:mm")}
                      </Typography>
                    </Tooltip>
                  </TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={1} flexWrap="nowrap">
                      <Button
                        size="small"
                        variant="outlined"
                        sx={{ whiteSpace: "nowrap" }}
                        onClick={() => copiarLink(l.token)}
                      >
                        {tokenCopiado === l.token ? "Copiado!" : "Copiar link"}
                      </Button>
                      <Button
                        size="small"
                        variant="outlined"
                        color="error"
                        onClick={() => cancelarLink(l.link_id)}
                      >
                        Cancelar
                      </Button>
                    </Stack>
                  </TableCell>
                </TableRow>
                  );
                }

                const service: any = linha.item;
                return (
                <TableRow key={service.id} hover sx={LINHA_FIXA}>
                  <TableCell>
                    {service.id}
                    {service.dados?.alertaDebitoAnterior?.temDebito && (
                      <Chip
                        label="⚠️ Débito anterior"
                        color="error"
                        size="small"
                        sx={{ ml: 1, fontSize: "0.7rem" }}
                      />
                    )}
                    {service.cancelado && (
                      <Chip
                        label="Cancelado"
                        color="error"
                        size="small"
                        sx={{ ml: 1, fontSize: "0.7rem" }}
                      />
                    )}
                  </TableCell>
                  <TableCell>
                    <Tooltip title={service.servico}>
                      <Box component="span" sx={{ ...TRUNCAR, maxWidth: 150 }}>
                        {service.servico}
                      </Box>
                    </Tooltip>
                  </TableCell>
                  <TableCell>
                    <Chip
                      size="small"
                      variant="outlined"
                      label={service.origem === "web" ? "web" : "bot"}
                      color={service.origem === "web" ? "primary" : "default"}
                    />
                  </TableCell>
                  <TableCell>
                    <span
                      className={`px-2 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${
                        PAGAMENTO_CLASSE[rotuloPagamento(service)] ??
                        // "Na fatura: R$ X" traz o valor no texto.
                        "bg-green-100 text-green-800"
                      }`}
                      title={service.dados?.cobranca_proporcional || undefined}
                    >
                      {rotuloPagamento(service)}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Tooltip title={service.login_cliente || ""}>
                      <Box component="span" sx={TRUNCAR}>
                        {service.login_cliente}
                      </Box>
                    </Tooltip>
                  </TableCell>
                  <TableCell sx={{ whiteSpace: "nowrap" }}>
                    {moment(service.data_solicitacao).format(
                      "DD/MM/YYYY HH:mm",
                    )}
                  </TableCell>
                  <TableCell>
                    {!service.token_zapsign ? (
                      service.servico === "Mudança de Cômodo" ? (
                        <span className="px-2 py-1 rounded-full text-xs font-semibold whitespace-nowrap bg-green-500 text-white">
                          Sem Assinatura
                        </span>
                      ) : (
                        <span className="px-2 py-1 rounded-full text-xs font-semibold whitespace-nowrap bg-gray-100 text-gray-800">
                          Pendente
                        </span>
                      )
                    ) : service.assinado ? (
                      <span className="px-2 py-1 rounded-full text-xs font-semibold whitespace-nowrap bg-blue-100 text-blue-800">
                        Assinado
                      </span>
                    ) : (
                      <span className="px-2 py-1 rounded-full text-xs font-semibold whitespace-nowrap bg-gray-100 text-gray-800">
                        Pendente
                      </span>
                    )}

                    {/* Solicitação do site: o cliente não recebe WhatsApp, então
                        o link fica aqui para o atendente enviar. */}
                    {/* Solicitação do site: cópia rápida sem esticar a linha. */}
                    <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }}>
                      {service.links_envio?.assinatura && !service.assinado && (
                        <Tooltip title="Copiar link do contrato">
                          <Chip
                            size="small"
                            variant="outlined"
                            clickable
                            label={
                              linkCopiado === service.links_envio.assinatura
                                ? "Copiado!"
                                : "Contrato"
                            }
                            onClick={() =>
                              copiarLinkWeb(service.links_envio.assinatura)
                            }
                            sx={{ height: 20, fontSize: "0.65rem" }}
                          />
                        </Tooltip>
                      )}
                      {service.links_envio?.pix && !service.pago && (
                        <Tooltip
                          title={`Copiar link do Pix${
                            service.links_envio.valor
                              ? ` (R$ ${service.links_envio.valor})`
                              : ""
                          }`}
                        >
                          <Chip
                            size="small"
                            variant="outlined"
                            color="success"
                            clickable
                            label={
                              linkCopiado === service.links_envio.pix
                                ? "Copiado!"
                                : "Pix"
                            }
                            onClick={() =>
                              copiarLinkWeb(service.links_envio.pix)
                            }
                            sx={{ height: 20, fontSize: "0.65rem" }}
                          />
                        </Tooltip>
                      )}
                    </Stack>

                    {/* Watch TV no cadastro: o link da conta tem que chamar a
                        atenção, senão o cliente fica cobrado e sem acesso. */}
                    {service.dados?.servico_cadastro?.link ? (
                      <Tooltip title="O cliente ainda não criou a conta da Watch TV. Clique para copiar o link e envie a ele.">
                        <Chip
                          size="small"
                          color="warning"
                          clickable
                          icon={<MdContentCopy />}
                          label={
                            linkCopiado === service.dados.servico_cadastro.link
                              ? "Copiado!"
                              : "Enviar link Watch TV"
                          }
                          onClick={() =>
                            copiarLinkWeb(service.dados.servico_cadastro.link)
                          }
                          sx={{ mt: 0.5, fontWeight: 700 }}
                        />
                      </Tooltip>
                    ) : (
                      watchNoCadastro(service) && (
                        <Tooltip title="Gerar link para o cliente criar a conta da Watch TV (substitui a atual, se houver)">
                          <Chip
                            size="small"
                            variant="outlined"
                            color="secondary"
                            clickable
                            disabled={loadingAction === service.id}
                            label="Link conta Watch"
                            onClick={() => gerarLinkWatch(service)}
                            sx={{ mt: 0.5, height: 20, fontSize: "0.65rem" }}
                          />
                        </Tooltip>
                      )
                    )}
                  </TableCell>
                  <TableCell>
                    {service.dados?.consultaConsultCenter ? (
                      <Box>
                        <span
                          className={`px-2 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${
                            service.dados.consultaConsultCenter.devePagar
                              ? "bg-red-100 text-red-800"
                              : "bg-green-100 text-green-800"
                          }`}
                        >
                          {service.dados.consultaConsultCenter.devePagar
                            ? `Dívida: R$ ${Number(service.dados.consultaConsultCenter.totalDivida).toFixed(2)}`
                            : "Sem restrição"}
                        </span>
                        {service.dados.consultaConsultCenter.nome && (
                          <Tooltip title={service.dados.consultaConsultCenter.nome}>
                            <Typography
                              variant="caption"
                              sx={{
                                ...TRUNCAR,
                                maxWidth: 160,
                                mt: 0.5,
                                color: "text.secondary",
                              }}
                            >
                              {service.dados.consultaConsultCenter.nome}
                            </Typography>
                          </Tooltip>
                        )}
                      </Box>
                    ) : (
                      <span className="px-2 py-1 rounded-full text-xs font-semibold whitespace-nowrap bg-gray-100 text-gray-500">
                        Não consultado
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {!service.id_chamado ? (
                      <span className="px-2 py-1 rounded-full text-xs font-semibold whitespace-nowrap bg-gray-100 text-gray-500">
                        Sem chamado
                      </span>
                    ) : service.status_chamado === "fechado" ? (
                      <span className="px-2 py-1 rounded-full text-xs font-semibold whitespace-nowrap bg-green-100 text-green-800">
                        Fechado
                      </span>
                    ) : service.status_chamado === "aberto" ? (
                      <span className="px-2 py-1 rounded-full text-xs font-semibold whitespace-nowrap bg-yellow-100 text-yellow-800">
                        Aberto
                      </span>
                    ) : (
                      <span className="px-2 py-1 rounded-full text-xs font-semibold whitespace-nowrap bg-blue-100 text-blue-800">
                        {service.status_chamado}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Box
                      display="flex"
                      gap={0.5}
                      alignItems="center"
                      flexWrap="nowrap"
                      sx={{ whiteSpace: "nowrap" }}
                    >
                      <Tooltip title="Visualizar todos os dados enviados pelo cliente" arrow>
                        <Button variant="outlined" size="small" sx={{ textTransform: "none" }} onClick={() => handleOpenDetails(service)}>
                          Info
                        </Button>
                      </Tooltip>
                      {/* Vale para os dois canais: no bot o link foi pelo
                          WhatsApp, mas o atendente pode precisar reenviar. */}
                      {!service.cancelado && (
                        <Tooltip title="Mostrar os links de contrato e Pix para enviar ao cliente" arrow>
                          <span>
                            <Button
                              variant="outlined"
                              color="secondary"
                              size="small"
                              sx={{ textTransform: "none" }}
                              disabled={loadingAction === service.id}
                              onClick={() => abrirLinksSalvos(service)}
                            >
                              Links
                            </Button>
                          </span>
                        </Tooltip>
                      )}
                      {service.servico === "Instalação" && !service.pago && !service.gratis && (
                        <>
                          {!service.consulta_cpf_realizada && (
                            <Tooltip title="Realizar consulta automática do CPF do cliente para verificar restrições" arrow>
                              <span>
                                <Button variant="contained" color="primary" size="small" sx={{ textTransform: "none" }} onClick={() => handleConsultarCpf(service.id)} disabled={loadingAction === service.id}>
                                  Consultar CPF
                                </Button>
                              </span>
                            </Tooltip>
                          )}
                          <Tooltip title="Ignorar a consulta de CPF e aprovar como instalação GRATIS" arrow>
                            <span>
                              <Button variant="outlined" color="secondary" size="small" sx={{ textTransform: "none" }} onClick={() => handleIgnorarConsulta(service.id)} disabled={loadingAction === service.id}>
                                Ignorar
                              </Button>
                            </span>
                          </Tooltip>
                          <Tooltip title="Definir valor da taxa de instalação e enviar PIX de cobrança ao cliente" arrow>
                            <span>
                              <Button variant="contained" size="small" sx={{ textTransform: "none", bgcolor: "#f59e0b", "&:hover": { bgcolor: "#d97706" } }} onClick={() => handleOpenInstalacaoPaga(service)} disabled={loadingAction === service.id}>
                                Inst. Paga
                              </Button>
                            </span>
                          </Tooltip>
                        </>
                      )}
                      {!service.finalizado && !service.cancelado && (
                        <Tooltip title="Finalizar esta solicitação informando o ID do chamado no MKAuth" arrow>
                          <span>
                            <Button variant="contained" color="success" size="small" sx={{ textTransform: "none" }} onClick={() => handleFinalizar(service.id)} disabled={loadingAction === service.id}>
                              Finalizar
                            </Button>
                          </span>
                        </Tooltip>
                      )}
                      {!service.cancelado && (
                        <>
                          <Tooltip title="Mais ações" arrow>
                            <Button
                              variant="outlined"
                              size="small"
                              sx={{ minWidth: 32, px: 0.5, textTransform: "none" }}
                              onClick={(e) => { setMenuAnchor(e.currentTarget); setMenuServiceId(service.id); }}
                              disabled={loadingAction === service.id}
                            >
                              ...
                            </Button>
                          </Tooltip>
                          <Menu
                            anchorEl={menuAnchor}
                            open={menuServiceId === service.id && Boolean(menuAnchor)}
                            onClose={() => { setMenuAnchor(null); setMenuServiceId(null); }}
                            transformOrigin={{ horizontal: "right", vertical: "top" }}
                            anchorOrigin={{ horizontal: "right", vertical: "bottom" }}
                          >
                            {!service.finalizado && !service.assinado && (
                              <Tooltip title="Gerar contrato, enviar link de assinatura ao cliente e criar cadastro (caso o bot não tenha enviado)" arrow placement="left">
                                <MenuItem onClick={() => { setMenuAnchor(null); setMenuServiceId(null); handleEnviarAssinatura(service.id, service.servico); }}>
                                  <ListItemText>Enviar Assinatura</ListItemText>
                                </MenuItem>
                              </Tooltip>
                            )}
                            {!service.finalizado && !service.assinado && (() => {
                              const sNorm = (service.servico || "").toLowerCase();
                              const elegivel =
                                sNorm === "instalação" ||
                                sNorm === "instalacao" ||
                                sNorm === "mudança de endereço" ||
                                sNorm === "mudanca_endereco" ||
                                sNorm === "mudanca de endereco";
                              if (!elegivel) return null;
                              return (
                                <Tooltip title="Gerar o contrato e receber o link aqui para enviar manualmente ao cliente (não envia por WhatsApp)" arrow placement="left">
                                  <MenuItem onClick={() => { setMenuAnchor(null); setMenuServiceId(null); handleOpenContratoManual(service); }}>
                                    <ListItemText>Gerar Contrato Manual</ListItemText>
                                  </MenuItem>
                                </Tooltip>
                              );
                            })()}
                            {!service.finalizado && (
                              <Tooltip title="Criar o chamado e cadastro imediatamente, sem aguardar a assinatura do contrato" arrow placement="left">
                                <MenuItem onClick={() => { setMenuAnchor(null); setMenuServiceId(null); handleCriarSemAssinatura(service.id, service.servico); }}>
                                  <ListItemText>Criar Sem Assinatura</ListItemText>
                                </MenuItem>
                              </Tooltip>
                            )}
                            {service.servico === "Instalação" && !service.pago && !service.gratis && service.consulta_cpf_realizada && (
                              <Tooltip title="Consultar CPF manualmente. Cada consulta possui custo, use apenas em caso de erro" arrow placement="left">
                                <MenuItem onClick={() => { setMenuAnchor(null); setMenuServiceId(null); handleOpenManualConsulta(service); }}>
                                  <ListItemText>Consulta Manual</ListItemText>
                                </MenuItem>
                              </Tooltip>
                            )}
                            {(user?.permission || 0) >= 5 && !service.pago && !service.gratis && (
                              <Tooltip title="Marcar manualmente como já pago, sem cobrar o cliente" arrow placement="left">
                                <MenuItem onClick={() => { setMenuAnchor(null); setMenuServiceId(null); handleMarcarPago(service.id); }} sx={{ color: "success.main" }}>
                                  <ListItemText>Marcar como Pago</ListItemText>
                                </MenuItem>
                              </Tooltip>
                            )}
                            {(user?.permission || 0) >= 5 && (
                              <Tooltip title="Cancelar esta solicitação. Será solicitado um motivo" arrow placement="left">
                                <MenuItem onClick={() => { setMenuAnchor(null); setMenuServiceId(null); handleCancelar(service.id); }} sx={{ color: "error.main" }}>
                                  <ListItemText>Cancelar Solicitacao</ListItemText>
                                </MenuItem>
                              </Tooltip>
                            )}
                          </Menu>
                        </>
                      )}
                    </Box>
                  </TableCell>
                </TableRow>
                );
              })}
              {linhas.length === 0 && (
                <TableRow>
                  <TableCell colSpan={10} align="center">
                    Nenhum serviço solicitado encontrado.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>

        <Box display="flex" justifyContent="center" mt={4}>
          <Pagination
            count={totalPages}
            page={page}
            onChange={handlePageChange}
            color="primary"
          />
        </Box>

        <Dialog
          open={manualDialogOpen}
          onClose={handleCloseManualConsulta}
          fullWidth
          maxWidth="sm"
        >
          <DialogTitle>Consulta Manual de CPF</DialogTitle>
          <DialogContent>
            <Box display="flex" flexDirection="column" gap={2} mt={1}>
              <Alert severity="warning">
                Cada consulta manual possui custo e deve ser usada apenas em
                caso de erro na consulta normal.
              </Alert>
              <TextField
                label="CPF"
                value={manualCpf}
                onChange={(e) => setManualCpf(e.target.value)}
                fullWidth
                size="small"
              />
              <TextField
                label="Nome Completo"
                value={manualNome}
                onChange={(e) => setManualNome(e.target.value)}
                fullWidth
                size="small"
              />
            </Box>
          </DialogContent>
          <DialogActions>
            <Button onClick={handleCloseManualConsulta} disabled={!!loadingAction}>
              Cancelar
            </Button>
            <Button
              onClick={handleConsultarCpfManual}
              variant="contained"
              color="warning"
              disabled={!!loadingAction}
            >
              Consultar Manualmente
            </Button>
          </DialogActions>
        </Dialog>

        <Dialog
          open={detailsDialogOpen}
          onClose={handleCloseDetails}
          fullWidth
          maxWidth="md"
        >
          <DialogTitle>Dados da Solicitação</DialogTitle>
          <DialogContent>
            <Box display="flex" flexDirection="column" gap={1} mt={1}>
              {/* Serviço que entrou no cadastro sozinho após a assinatura:
                  quando a ativação não completa, o atendente precisa saber. */}
              {detailsTarget?.dados?.servico_cadastro && (
                <Alert
                  severity={
                    detailsTarget.dados.servico_cadastro.status === "adicionado"
                      ? "success"
                      : detailsTarget.dados.servico_cadastro.status ===
                          "ja_tinha"
                        ? "info"
                        : "warning"
                  }
                >
                  {detailsTarget.dados.servico_cadastro.status === "adicionado"
                    ? `${detailsTarget.dados.servico_cadastro.servico || "Watch TV"} adicionado ao cadastro e ativado` +
                      (detailsTarget.dados.servico_cadastro.email
                        ? ` (conta: ${detailsTarget.dados.servico_cadastro.email}).`
                        : ".")
                    : detailsTarget.dados.servico_cadastro.status === "ja_tinha"
                      ? "O cliente já tinha o serviço no cadastro."
                      : detailsTarget.dados.servico_cadastro.motivo ||
                        "Não foi possível adicionar o serviço ao cadastro."}
                </Alert>
              )}
              {detailsTarget?.dados?.servico_cadastro?.link ? (
                <LinkContaWatchTv
                  link={detailsTarget.dados.servico_cadastro.link}
                  substitui={
                    detailsTarget.dados.servico_cadastro.status === "adicionado"
                  }
                />
              ) : (
                watchNoCadastro(detailsTarget) && (
                  <Box>
                    <Button
                      size="small"
                      variant="outlined"
                      color="secondary"
                      disabled={loadingAction === detailsTarget.id}
                      onClick={() => gerarLinkWatch(detailsTarget)}
                    >
                      Gerar link para o cliente criar/refazer a conta da Watch TV
                    </Button>
                  </Box>
                )
              )}
              <Typography variant="body2">
                <strong>Serviço:</strong> {detailsTarget?.servico || "-"}
              </Typography>
              <Typography variant="body2">
                <strong>Cliente:</strong> {detailsTarget?.login_cliente || "-"}
              </Typography>
              <Typography variant="body2">
                <strong>Data:</strong>{" "}
                {detailsTarget?.data_solicitacao
                  ? moment(detailsTarget.data_solicitacao).format(
                      "DD/MM/YYYY HH:mm",
                    )
                  : "-"}
              </Typography>

              <Box
                mt={1}
                p={2}
                border="1px solid"
                borderColor="divider"
                borderRadius={2}
                bgcolor="action.hover"
              >
                {detailsTarget?.dados &&
                Object.keys(detailsTarget.dados).length > 0 ? (
                  Object.entries(detailsTarget.dados).map(([key, value]) => (
                    <Typography
                      key={key}
                      variant="body2"
                      style={{ marginBottom: 8, wordBreak: "break-word" }}
                    >
                      <strong>{key.replace(/_/g, " ")}:</strong>{" "}
                      {value === null || value === undefined || value === ""
                        ? "-"
                        : typeof value === "object"
                          ? // Sem isso, um objeto vira "[object Object]".
                            JSON.stringify(value)
                          : String(value)}
                    </Typography>
                  ))
                ) : (
                  <Typography variant="body2">
                    Nenhum dado adicional enviado pelo cliente.
                  </Typography>
                )}
              </Box>
            </Box>
          </DialogContent>
          <DialogActions>
            <Button onClick={handleCloseDetails}>Fechar</Button>
          </DialogActions>
        </Dialog>

        <Dialog
          open={instalacaoPagaOpen}
          onClose={handleCloseInstalacaoPaga}
          fullWidth
          maxWidth="xs"
        >
          <DialogTitle>Instalação Paga</DialogTitle>
          <DialogContent>
            <Box display="flex" flexDirection="column" gap={2} mt={1}>
              <Alert severity="info">
                Informe o valor da taxa de instalação. O cliente receberá uma mensagem explicando a cobrança e um PIX para pagamento. O contrato será gerado automaticamente após a confirmação do pagamento.
              </Alert>
              <TextField
                label="Valor da Taxa (R$)"
                value={instalacaoPagaValor}
                onChange={(e) => setInstalacaoPagaValor(e.target.value)}
                placeholder="Ex: 350.00"
                fullWidth
                size="small"
                type="number"
                inputProps={{ min: 0, step: "0.01" }}
              />
              {instalacaoPagaValor && !isNaN(parseFloat(instalacaoPagaValor)) && parseFloat(instalacaoPagaValor) > 0 && (
                <Alert severity="warning">
                  Multa dificuldade de acesso: R$ 600,00 + Taxa: R$ {parseFloat(instalacaoPagaValor).toFixed(2)} = <strong>Total: R$ {(600 + parseFloat(instalacaoPagaValor)).toFixed(2)}</strong>
                </Alert>
              )}
            </Box>
          </DialogContent>
          <DialogActions>
            <Button onClick={handleCloseInstalacaoPaga} disabled={!!loadingAction}>
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmarInstalacaoPaga}
              variant="contained"
              sx={{ bgcolor: "#f59e0b", "&:hover": { bgcolor: "#d97706" } }}
              disabled={!!loadingAction}
            >
              Enviar PIX ao Cliente
            </Button>
          </DialogActions>
        </Dialog>

        <Dialog
          open={manualContratoOpen}
          onClose={handleCloseContratoManual}
          fullWidth
          maxWidth="xs"
        >
          <DialogTitle>
            {manualRegenerarPendente ? "Gerar Novo Contrato" : "Gerar Contrato Manual"}
          </DialogTitle>
          <DialogContent>
            <Box display="flex" flexDirection="column" gap={2} mt={1}>
              {manualRegenerarPendente ? (
                <Alert severity="warning">
                  O contrato anterior será substituído por um novo na ZapSign.
                  Informe o valor desejado (vazio ou 0 para grátis).
                </Alert>
              ) : (
                <Alert severity="info">
                  O contrato será gerado na ZapSign e o link será exibido aqui para
                  você enviar manualmente ao cliente. Nenhuma mensagem será enviada
                  pelo WhatsApp.
                </Alert>
              )}
              {(() => {
                const servicoNorm = (manualContratoTarget?.servico || "").toLowerCase();
                const ehInstalacao = servicoNorm === "instalação" || servicoNorm === "instalacao";
                const ehMudancaEndereco =
                  servicoNorm === "mudança de endereço" ||
                  servicoNorm === "mudanca_endereco" ||
                  servicoNorm === "mudanca de endereco";
                if (!ehInstalacao && !ehMudancaEndereco) return null;
                const label = ehInstalacao
                  ? "Valor da Instalação (R$)"
                  : "Valor do Serviço (R$)";
                return (
                  <TextField
                    label={label}
                    value={manualContratoValor}
                    onChange={(e) => setManualContratoValor(e.target.value)}
                    placeholder="Ex: 350.00 (deixe vazio para grátis)"
                    fullWidth
                    size="small"
                    type="number"
                    inputProps={{ min: 0, step: "0.01" }}
                    helperText="Deixe em branco para gerar contrato sem cobrança (grátis)."
                  />
                );
              })()}
            </Box>
          </DialogContent>
          <DialogActions>
            <Button onClick={handleCloseContratoManual} disabled={!!loadingAction}>
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmarContratoManual}
              variant="contained"
              color="primary"
              disabled={!!loadingAction}
            >
              Gerar Contrato
            </Button>
          </DialogActions>
        </Dialog>

        <Dialog
          open={!!linksWeb}
          onClose={() => {
            setLinksWeb(null);
            setLinksMensagem(null);
          }}
          fullWidth
          maxWidth="sm"
        >
          <DialogTitle>Links para enviar ao cliente</DialogTitle>
          <DialogContent dividers>
            {linksMensagem && (
              <Alert severity="success" sx={{ mb: 2 }}>
                {linksMensagem}
              </Alert>
            )}
            <Alert
              severity={linksOrigem === "manual" ? "warning" : "info"}
              sx={{ mb: 2 }}
            >
              {linksOrigem === "manual"
                ? "O cliente NÃO recebeu nada: este termo não é enviado automaticamente. Confira o pedido e mande o link você mesmo."
                : linksOrigem === "web"
                  ? "Esta solicitação veio do site, então o bot não enviou nada pelo WhatsApp. Copie os links abaixo e encaminhe ao cliente."
                  : "O link já foi enviado ao cliente pelo WhatsApp. Se precisar reenviar por outro canal, copie abaixo."}
            </Alert>

            {linksWeb?.pix && (
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" fontWeight={700}>
                  Pagamento via Pix
                  {linksWeb.valor ? ` — R$ ${linksWeb.valor}` : ""}
                </Typography>
                <Typography variant="body2" sx={{ wordBreak: "break-all" }}>
                  {linksWeb.pix}
                </Typography>
                <Button
                  size="small"
                  sx={{ mt: 0.5 }}
                  onClick={() => copiarLinkWeb(linksWeb.pix as string)}
                >
                  {linkCopiado === linksWeb.pix ? "Copiado!" : "Copiar link do Pix"}
                </Button>
              </Box>
            )}

            {linksWeb?.cobranca && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                <b>Sem Pix:</b> {linksWeb.cobranca} Lance o proporcional na
                próxima fatura do cliente.
              </Alert>
            )}

            {linksWeb?.assinatura && (
              <Box>
                <Typography variant="body2" fontWeight={700}>
                  Contrato para assinatura
                </Typography>
                <Typography variant="body2" sx={{ wordBreak: "break-all" }}>
                  {linksWeb.assinatura}
                </Typography>
                <Button
                  size="small"
                  sx={{ mt: 0.5 }}
                  onClick={() => copiarLinkWeb(linksWeb.assinatura as string)}
                >
                  {linkCopiado === linksWeb.assinatura
                    ? "Copiado!"
                    : "Copiar link do contrato"}
                </Button>
              </Box>
            )}

            {linksWeb?.documento_extra && (
              <Box sx={{ mt: 2 }}>
                <Typography variant="body2" fontWeight={700}>
                  {linksWeb.documento_extra_nome || "Documento adicional"} — o
                  cliente assina os dois
                </Typography>
                <Typography variant="body2" sx={{ wordBreak: "break-all" }}>
                  {linksWeb.documento_extra}
                </Typography>
                <Button
                  size="small"
                  sx={{ mt: 0.5 }}
                  onClick={() =>
                    copiarLinkWeb(linksWeb.documento_extra as string)
                  }
                >
                  {linkCopiado === linksWeb.documento_extra
                    ? "Copiado!"
                    : "Copiar link do documento"}
                </Button>
              </Box>
            )}
          </DialogContent>
          <DialogActions>
            <Button
              onClick={() => {
                setLinksWeb(null);
                setLinksMensagem(null);
              }}
            >
              Fechar
            </Button>
          </DialogActions>
        </Dialog>

        <Dialog
          open={manualContratoLinkOpen}
          onClose={() => setManualContratoLinkOpen(false)}
          fullWidth
          maxWidth="sm"
        >
          <DialogTitle>Link do Contrato</DialogTitle>
          <DialogContent>
            <Box display="flex" flexDirection="column" gap={2} mt={1}>
              {manualContratoReaproveitado ? (
                <Alert severity="info">
                  Esta solicitação já possuía um contrato gerado. Reutilizamos o
                  mesmo link — copie abaixo e envie manualmente ao cliente. Se
                  precisar alterar o valor, clique em <strong>Gerar Novo Contrato</strong>.
                </Alert>
              ) : (
                <Alert severity="success">
                  Contrato gerado com sucesso. Copie o link abaixo e envie
                  manualmente ao cliente.
                </Alert>
              )}
              <TextField
                label="Link de Assinatura"
                value={manualContratoLink}
                fullWidth
                size="small"
                InputProps={{ readOnly: true }}
                onFocus={(e) => e.target.select()}
              />
            </Box>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setManualContratoLinkOpen(false)}>Fechar</Button>
            <Button onClick={handleGerarNovoContrato} color="warning">
              Gerar Novo Contrato
            </Button>
            <Button onClick={handleCopiarLinkContrato} variant="contained" color="primary">
              Copiar Link
            </Button>
          </DialogActions>
        </Dialog>

        <Dialog
          open={alertaDebitoOpen}
          onClose={() => {
            setAlertaDebitoOpen(false);
            setAlertaDebitoService(null);
          }}
          fullWidth
          maxWidth="sm"
        >
          <DialogTitle sx={{ color: "error.main" }}>
            ⚠️ Débito Anterior Identificado
          </DialogTitle>
          <DialogContent>
            <Box display="flex" flexDirection="column" gap={2} mt={1}>
              <Alert severity="warning">
                Este CPF possui cadastro(s) desativado(s) com faturas vencidas no MKAuth.
              </Alert>
              {alertaDebitoService?.dados?.alertaDebitoAnterior?.contas?.map(
                (conta: any, idx: number) => (
                  <Box
                    key={idx}
                    p={2}
                    border="1px solid"
                    borderColor="divider"
                    borderRadius={2}
                    // Tom de erro claro no tema claro, translúcido no escuro.
                    sx={{
                      bgcolor: (t) =>
                        t.palette.mode === "dark"
                          ? "rgba(239, 68, 68, 0.12)"
                          : "#fef2f2",
                    }}
                  >
                    <Typography variant="body2">
                      <strong>Login:</strong> {conta.login}
                    </Typography>
                    <Typography variant="body2">
                      <strong>Nome:</strong> {conta.nome}
                    </Typography>
                    <Typography variant="body2">
                      <strong>Faturas vencidas:</strong> {conta.totalFaturas}
                    </Typography>
                    <Typography variant="body2">
                      <strong>Valor total:</strong> R${" "}
                      {Number(conta.valorTotal).toFixed(2)}
                    </Typography>
                  </Box>
                ),
              )}
            </Box>
          </DialogContent>
          <DialogActions>
            <Button
              onClick={() => {
                setAlertaDebitoOpen(false);
                setAlertaDebitoService(null);
              }}
            >
              Fechar
            </Button>
            <Button
              variant="contained"
              color="primary"
              onClick={handleCloseAlertaDebito}
            >
              Ver detalhes mesmo assim
            </Button>
          </DialogActions>
        </Dialog>

        <Dialog
          open={!!watchLink}
          onClose={() => setWatchLink(null)}
          fullWidth
          maxWidth="sm"
        >
          <DialogTitle>Link da conta Watch TV</DialogTitle>
          <DialogContent>
            {watchLink && (
              <LinkContaWatchTv
                link={watchLink.link}
                expiraEm={watchLink.expira_em}
                substitui={watchLink.substitui}
              />
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setWatchLink(null)}>Fechar</Button>
          </DialogActions>
        </Dialog>
      </Box>
    </div>
  );
}
