"use client";

import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import axios from "axios";
import {
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  Divider,
  FormControl,
  FormControlLabel,
  Grid,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  TextFieldProps,
  Tooltip,
  Typography,
  Alert,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from "@mui/material";
import {
  MdAdd,
  MdDelete,
  MdEdit,
  MdRefresh,
  MdRestartAlt,
  MdSave,
  MdStar,
} from "react-icons/md";
import NavBar from "@/components/NavBar";
import type { User } from "@/lib/auth";
import { useRouter } from "next/navigation";

type Conexao = "CABO" | "WIFI" | null;

type EquipamentoLinha = {
  tipo: string;
  qtd: number;
  conexao: Conexao;
  testado: boolean;
};

/** Colaborador do ponto: `valor` é o que a ficha grava, `nome` o que aparece. */
export type TecnicoFicha = { valor: string; nome: string };

const NENHUM: TecnicoFicha = { valor: "NENHUM", nome: "NENHUM" };

const SERVICOS = [
  "TV NH",
  "TV WIP",
  "WATCH TV",
  "TROCA DE PLANO",
  "CDNTV",
  "INSTALACAO",
  "MUDANCA DE END",
  "TROCA DE COMODO",
  "ROTEADOR RESETADO",
  "TROCA DE SENHA",
  "LUZ LOS",
  "JOGOS",
  "CABO",
  "COLAR EQUIPAMENTO",
  "LENTIDAO",
  "ALCANCE WIFI",
  "QUEIMADO/DANIFICADO",
  "SINAL OPTICO ALTO",
  "TRAVAMENTO",
  "TOMADA/ADAPTADOR",
  "MIGRACAO",
  "SEGUNDO_PONTO",
  "CANCELAMENTO",
  "RENOVACAO",
  "OUTROS",
];

const EQUIPAMENTOS_PADRAO: EquipamentoLinha[] = [
  { tipo: "TV SMART", qtd: 0, conexao: null, testado: false },
  { tipo: "TV BOX", qtd: 0, conexao: null, testado: false },
  { tipo: "APP TV WIP", qtd: 0, conexao: null, testado: false },
  { tipo: "TV", qtd: 0, conexao: null, testado: false },
  { tipo: "CELULAR", qtd: 0, conexao: null, testado: false },
  { tipo: "NOTEBOOK", qtd: 0, conexao: null, testado: false },
  { tipo: "COMPUTADOR", qtd: 0, conexao: null, testado: false },
  { tipo: "VIDEO GAME", qtd: 0, conexao: null, testado: false },
  { tipo: "2º ROTEADOR", qtd: 0, conexao: null, testado: false },
  { tipo: "CAMERA/DVR", qtd: 0, conexao: null, testado: false },
  { tipo: "OUTROS", qtd: 0, conexao: null, testado: false },
];

type AprEquipamentoLinha = { item: string; qtd: number; livre?: boolean };
type AprEtapaLinha = { etapa: string; riscos: string; medidas: string };
type AprTrabalhadorLinha = { nome: string; cargo: string; rg: string };

const APR_EQUIPAMENTOS: string[] = [
  "Escada de Fibra",
  "Luvas",
  "Botas de Borracha",
  "Talabarte Corda Regul 02 Mosq",
  "Capacete Seg com Jugular",
  'Cabo Espia tipo "y" com Absorção 55m',
  "Cinto Paraquedista 04 pontos",
  "Óculos de Proteção",
  "Cone de Sinalização",
  "Veículo Pequeno Porte",
  "Corda",
  "Suporte p/ Bobina de Fibra Portátil",
  "Suporte Carreta p/ Bobina de Fibra",
  "Notebook",
  "Uniforme Refletivo",
];

/** Texto gravado quando o técnico não tem como responder um campo da APR. */
const NAO_APLICAVEL = "NÃO APLICÁVEL";
const APR_SERVICO_NA = "Não aplicável";

const APR_SERVICOS: string[] = [
  "Instalação de sinal de internet em rádio e/ou fibra",
  "Mudança de local na residência",
  "Cancelamento de serviço",
  "Manutenção de rotina",
  APR_SERVICO_NA,
];

const APR_EQUIPAMENTOS_PADRAO: AprEquipamentoLinha[] = [
  ...APR_EQUIPAMENTOS.map((item) => ({ item, qtd: 0 })),
  { item: "", qtd: 0, livre: true },
  { item: "", qtd: 0, livre: true },
];

const APR_ETAPAS_PADRAO: AprEtapaLinha[] = [
  { etapa: "", riscos: "", medidas: "" },
  { etapa: "", riscos: "", medidas: "" },
  { etapa: "", riscos: "", medidas: "" },
];

const APR_TRABALHADORES_PADRAO: AprTrabalhadorLinha[] = Array.from(
  { length: 5 },
  () => ({ nome: "", cargo: "", rg: "" }),
);

const upper = (v: string) => (v ?? "").toUpperCase();
const soDigitos = (v: string) => (v ?? "").replace(/\D/g, "");

/**
 * Campo de texto que não briga com o teclado do celular.
 *
 * O teclado do Android mantém um buffer próprio da palavra que está sendo
 * composta (é dele que saem autocorreção e sugestão). Todo input controlado do
 * React reescreve o `value` do DOM a cada tecla; quando esse valor não é
 * exatamente o que o teclado digitou, o buffer dessincroniza e o teclado
 * reinjeta o que ele achava que estava compondo — as letras aparecem
 * repetidas. Encostar em duas teclas ao mesmo tempo é o caso que mais expõe
 * isso, porque manda a composição inteira de uma vez.
 *
 * Aqui a composição corre solta: enquanto ela está ativa o valor sobe cru,
 * igual ao que o teclado tem, então não há o que o React reescrever. Só no
 * fim da composição o valor normalizado (ex.: caixa alta) entra no estado. O
 * maiúsculo continua aparecendo o tempo todo, mas via CSS, que não toca no
 * conteúdo do input.
 */
type CampoTextoProps = Omit<TextFieldProps, "value" | "onChange"> & {
  value: string;
  onValueChange: (v: string) => void;
  /** Normalização aplicada ao sair da composição (ex.: `upper`). */
  transformar?: (v: string) => string;
  /**
   * Mostra o botão "N/A" no fim do campo: preenche "NÃO APLICÁVEL" e trava
   * o campo; clicar de novo limpa e libera.
   */
  naoAplicavel?: boolean;
};

const CampoTexto: React.FC<CampoTextoProps> = ({
  value,
  onValueChange,
  transformar,
  inputProps,
  sx,
  naoAplicavel,
  InputProps,
  ...rest
}) => {
  const compondo = useRef(false);
  // Só o maiúsculo tem equivalente visual em CSS; um filtro de dígitos, não.
  const caixaAlta = transformar === upper;
  const marcadoNa = !!naoAplicavel && value === NAO_APLICAVEL;

  const botaoNa = naoAplicavel ? (
    <InputAdornment position="end">
      <Tooltip title={marcadoNa ? "Voltar a preencher" : "Não aplicável"}>
        <Chip
          label="N/A"
          size="small"
          clickable
          color={marcadoNa ? "warning" : "default"}
          variant={marcadoNa ? "filled" : "outlined"}
          onClick={() => onValueChange(marcadoNa ? "" : NAO_APLICAVEL)}
          sx={{ fontSize: 11, height: 22 }}
        />
      </Tooltip>
    </InputAdornment>
  ) : null;

  const emitir = (bruto: string) => {
    onValueChange(
      transformar && !compondo.current ? transformar(bruto) : bruto,
    );
  };

  return (
    <TextField
      {...rest}
      value={value}
      onChange={(e) => emitir(e.target.value)}
      onCompositionStart={() => {
        compondo.current = true;
      }}
      onCompositionEnd={(e) => {
        compondo.current = false;
        emitir((e.target as HTMLInputElement | HTMLTextAreaElement).value);
      }}
      inputProps={{
        autoCorrect: "off",
        autoCapitalize: caixaAlta ? "characters" : "off",
        spellCheck: false,
        ...inputProps,
        ...(marcadoNa && { readOnly: true }),
      }}
      InputProps={
        botaoNa
          ? { ...InputProps, endAdornment: botaoNa }
          : InputProps
      }
      sx={
        caixaAlta
          ? {
              "& input, & textarea": { textTransform: "uppercase" },
              ...sx,
            }
          : sx
      }
    />
  );
};

type AssinaturaHandle = {
  reiniciar: () => void;
  assinou: () => boolean;
  toDataUrl: () => string | null;
  /** Redesenha uma assinatura salva (rascunho) e a conta como assinada. */
  carregar: (dataUrl: string) => void;
};

/** Canvas de assinatura reutilizável (cliente e responsável pela APR). */
const PainelAssinatura = forwardRef<
  AssinaturaHandle,
  {
    /** Avisa a cada traço terminado (imagem) e ao reiniciar (null). */
    onAlterar?: (dataUrl: string | null) => void;
  }
>(({ onAlterar }, ref) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const desenhandoRef = useRef(false);
  const assinouRef = useRef(false);

  const carregar = (dataUrl: string) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      assinouRef.current = true;
    };
    img.src = dataUrl;
  };

  const inicializarCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const origW = 800;
    const origH = 400;
    canvas.width = origW;
    canvas.height = origH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, origW, origH);
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    const linhaY = origH * 0.75;
    const comp = origW * 0.5;
    const ini = (origW - comp) / 2;
    ctx.beginPath();
    ctx.moveTo(ini, linhaY);
    ctx.lineTo(ini + comp, linhaY);
    ctx.stroke();
    assinouRef.current = false;
  };

  useEffect(() => {
    inicializarCanvas();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(ref, () => ({
    reiniciar: inicializarCanvas,
    assinou: () => assinouRef.current,
    toDataUrl: () => canvasRef.current?.toDataURL("image/png") ?? null,
    carregar,
  }));

  const getCanvasPoint = (
    e:
      React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>,
  ) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const clientX =
      "touches" in e ? e.touches[0].clientX : (e as React.MouseEvent).clientX;
    const clientY =
      "touches" in e ? e.touches[0].clientY : (e as React.MouseEvent).clientY;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  };

  const iniciarDesenho = (
    e:
      React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>,
  ) => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    desenhandoRef.current = true;
    const { x, y } = getCanvasPoint(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const continuarDesenho = (
    e:
      React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>,
  ) => {
    if (!desenhandoRef.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const { x, y } = getCanvasPoint(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    assinouRef.current = true;
  };

  const pararDesenho = () => {
    if (!desenhandoRef.current) return;
    desenhandoRef.current = false;
    if (assinouRef.current) {
      onAlterar?.(canvasRef.current?.toDataURL("image/png") ?? null);
    }
  };

  const reiniciar = () => {
    inicializarCanvas();
    onAlterar?.(null);
  };

  return (
    <>
      <Box
        sx={{
          border: "1px dashed",
          borderColor: "divider",
          borderRadius: 2,
          p: 1,
          bgcolor: "#fff",
        }}
      >
        <canvas
          ref={canvasRef}
          onMouseDown={iniciarDesenho}
          onMouseMove={continuarDesenho}
          onMouseUp={pararDesenho}
          onMouseLeave={pararDesenho}
          onTouchStart={(e) => {
            e.preventDefault();
            iniciarDesenho(e);
          }}
          onTouchMove={(e) => {
            e.preventDefault();
            continuarDesenho(e);
          }}
          onTouchEnd={pararDesenho}
          style={{
            display: "block",
            width: "100%",
            height: "220px",
            touchAction: "none",
          }}
        />
      </Box>
      <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
        <Button
          variant="outlined"
          startIcon={<MdRestartAlt />}
          onClick={reiniciar}
        >
          Reiniciar assinatura
        </Button>
      </Stack>
    </>
  );
});

const SectionCard: React.FC<{
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, icon, children }) => (
  <Card
    elevation={0}
    sx={{
      borderRadius: 3,
      border: "1px solid",
      borderColor: "divider",
      bgcolor: "background.paper",
      mb: 3,
    }}
  >
    <CardContent>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
        {icon}
        <Typography variant="h6" fontWeight={700}>
          {title}
        </Typography>
      </Stack>
      <Divider sx={{ mb: 3 }} />
      {children}
    </CardContent>
  </Card>
);

/**
 * Origem: frontend/app/src/pages/ChamadosFichaTecnica/CriarFichaTecnica.tsx
 * `abertoEm` é o instante em que o servidor montou a página (ISO): a data da
 * APR e o "horário atual" saem dele, para o servidor e o navegador desenharem
 * o mesmo texto.
 */
export default function CriarFichaTecnicaClient({
  user,
  abertoEm,
  tecnicos,
}: {
  user: User;
  abertoEm: string;
  /** Colaboradores ativos do ponto; null = a busca falhou. */
  tecnicos: TecnicoFicha[] | null;
}) {
  const router = useRouter();
  const opcoesTecnico = [NENHUM, ...(tecnicos ?? [])];
  const navigate = (rota: string) => router.push(rota);

  const [chamadoNumber, setChamadoNumber] = useState("");
  /** Número que veio do MKAUTH, para saber se houve troca manual. */
  const [chamadoAutomatico, setChamadoAutomatico] = useState("");
  /** A edição só abre depois do aviso ser aceito. */
  const [chamadoEditavel, setChamadoEditavel] = useState(false);
  const [avisoChamadoAberto, setAvisoChamadoAberto] = useState(false);

  /** O número em uso difere do que veio do MKAUTH? */
  const chamadoTrocado =
    !!chamadoAutomatico && chamadoNumber.trim() !== chamadoAutomatico.trim();
  const [cliente, setCliente] = useState("");
  const [usuario, setUsuario] = useState("");
  const [nomeWifi, setNomeWifi] = useState("");
  const [senhaWifi, setSenhaWifi] = useState("");
  const [temRedeSecundaria, setTemRedeSecundaria] = useState(false);
  const [nomeWifiSecundario, setNomeWifiSecundario] = useState("");
  const [senhaWifiSecundario, setSenhaWifiSecundario] = useState("");
  const [nota, setNota] = useState<number | "">("");
  const [tecExterno, setTecExterno] = useState("NENHUM");
  const [tecInterno, setTecInterno] = useState("NENHUM");
  const [tecCarro, setTecCarro] = useState("NENHUM");
  const [placaCarro, setPlacaCarro] = useState("");
  const [servico, setServico] = useState("");

  const [portaOlt, setPortaOlt] = useState("");
  const [olt, setOlt] = useState("");
  const [caixa, setCaixa] = useState("");
  const [splitter, setSplitter] = useState("");
  const [sinalPowerMeter, setSinalPowerMeter] = useState("");
  const [sinalOnuAntena, setSinalOnuAntena] = useState("");
  const [sinalCcqCaixa, setSinalCcqCaixa] = useState("");
  const [ssid, setSsid] = useState("");
  const [mac, setMac] = useState("");
  const [sn, setSn] = useState("");

  const [equipamentos, setEquipamentos] =
    useState<EquipamentoLinha[]>(EQUIPAMENTOS_PADRAO);
  const [motivo, setMotivo] = useState("");
  /** Testes de velocidade do atendimento, em Mbps. Começa com um. */
  const [testes, setTestes] = useState<{ download: string; upload: string }[]>([
    { download: "", upload: "" },
  ]);
  const [observacao, setObservacao] = useState("");
  const [responsavelNome, setResponsavelNome] = useState("");
  const [responsavelCpf, setResponsavelCpf] = useState("");
  // Número de quem vai avaliar os técnicos; recebe a pesquisa de satisfação.
  const [celularAvaliacao, setCelularAvaliacao] = useState("");

  const [aprArea, setAprArea] = useState("");
  const [aprAtividade, setAprAtividade] = useState("");
  const [aprData, setAprData] = useState(() => abertoEm.slice(0, 10));
  const [aprTrabalhadores, setAprTrabalhadores] = useState<
    AprTrabalhadorLinha[]
  >(APR_TRABALHADORES_PADRAO);
  const [aprServicos, setAprServicos] = useState<string[]>([]);
  const [aprServicoOutro, setAprServicoOutro] = useState("");
  const [aprEquipamentos, setAprEquipamentos] = useState<AprEquipamentoLinha[]>(
    APR_EQUIPAMENTOS_PADRAO,
  );
  const [aprEtapas, setAprEtapas] =
    useState<AprEtapaLinha[]>(APR_ETAPAS_PADRAO);
  const [aprResponsavel, setAprResponsavel] = useState("");

  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [buscandoSinal, setBuscandoSinal] = useState(false);
  const [buscandoChamado, setBuscandoChamado] = useState(false);

  const assinaturaClienteRef = useRef<AssinaturaHandle>(null);
  const assinaturaAprRef = useRef<AssinaturaHandle>(null);

  // ── Rascunho ────────────────────────────────────────────────────────────
  // O técnico preenche a ficha em campo: se a aba fecha, o celular reinicia
  // ou a página recarrega, o que já estava preenchido volta. Fica no
  // localStorage deste navegador, separado por usuário, e some quando a
  // ficha é enviada ou o técnico descarta.
  /** Instante em que a ficha começou (o do rascunho, se houver um). */
  const [inicio, setInicio] = useState(abertoEm);
  const chaveRascunho = `ficha_tecnica_rascunho:${user.id}`;
  const chaveAssCliente = `${chaveRascunho}:assinatura_cliente`;
  const chaveAssApr = `${chaveRascunho}:assinatura_apr`;
  /** Só grava depois de ler: senão o formulário vazio apagaria o rascunho. */
  const [rascunhoLido, setRascunhoLido] = useState(false);
  /** Quando o rascunho restaurado tinha sido salvo (para o aviso). */
  const [rascunhoRestaurado, setRascunhoRestaurado] = useState<string | null>(
    null,
  );
  /** Depois de enviar, nada mais é gravado. */
  const enviadoRef = useRef(false);

  const dadosRascunho = {
    chamadoNumber,
    chamadoAutomatico,
    chamadoEditavel,
    cliente,
    usuario,
    nomeWifi,
    senhaWifi,
    temRedeSecundaria,
    nomeWifiSecundario,
    senhaWifiSecundario,
    nota,
    tecExterno,
    tecInterno,
    tecCarro,
    placaCarro,
    servico,
    portaOlt,
    olt,
    caixa,
    splitter,
    sinalPowerMeter,
    sinalOnuAntena,
    sinalCcqCaixa,
    ssid,
    mac,
    sn,
    equipamentos,
    motivo,
    testes,
    observacao,
    responsavelNome,
    responsavelCpf,
    celularAvaliacao,
    aprArea,
    aprAtividade,
    aprData,
    aprTrabalhadores,
    aprServicos,
    aprServicoOutro,
    aprEquipamentos,
    aprEtapas,
    aprResponsavel,
  };
  type DadosRascunho = typeof dadosRascunho;
  const jsonDados = JSON.stringify(dadosRascunho);
  /** Formulário em branco: igual a ele, não há o que guardar. */
  const [jsonVazio] = useState(jsonDados);

  const removerRascunho = () => {
    try {
      localStorage.removeItem(chaveRascunho);
      localStorage.removeItem(chaveAssCliente);
      localStorage.removeItem(chaveAssApr);
    } catch {
      /* navegador sem storage */
    }
  };

  const salvarAssinatura = (chave: string) => (dataUrl: string | null) => {
    if (enviadoRef.current) return;
    try {
      if (dataUrl) localStorage.setItem(chave, dataUrl);
      else localStorage.removeItem(chave);
    } catch {
      /* cheio ou sem storage: só não lembra a assinatura */
    }
  };

  // Lê o rascunho uma vez, ao abrir (o servidor não tem localStorage).
  useEffect(() => {
    try {
      const bruto = localStorage.getItem(chaveRascunho);
      const assCliente = localStorage.getItem(chaveAssCliente);
      const assApr = localStorage.getItem(chaveAssApr);
      if (assCliente) assinaturaClienteRef.current?.carregar(assCliente);
      if (assApr) assinaturaAprRef.current?.carregar(assApr);

      const salvo = bruto
        ? (JSON.parse(bruto) as {
            salvoEm?: string;
            inicio?: string;
            dados?: Partial<DadosRascunho>;
          })
        : null;
      const d = salvo?.dados;
      if (d) {
        const pega = <T,>(v: T | undefined, set: (v: T) => void) => {
          if (v !== undefined && v !== null) set(v);
        };
        const lista = <T,>(v: T[] | undefined, set: (v: T[]) => void) => {
          if (Array.isArray(v) && v.length) set(v);
        };
        pega(d.chamadoNumber, setChamadoNumber);
        pega(d.chamadoAutomatico, setChamadoAutomatico);
        pega(d.chamadoEditavel, setChamadoEditavel);
        pega(d.cliente, setCliente);
        pega(d.usuario, setUsuario);
        pega(d.nomeWifi, setNomeWifi);
        pega(d.senhaWifi, setSenhaWifi);
        pega(d.temRedeSecundaria, setTemRedeSecundaria);
        pega(d.nomeWifiSecundario, setNomeWifiSecundario);
        pega(d.senhaWifiSecundario, setSenhaWifiSecundario);
        pega(d.nota, setNota);
        pega(d.tecExterno, setTecExterno);
        pega(d.tecInterno, setTecInterno);
        pega(d.tecCarro, setTecCarro);
        pega(d.placaCarro, setPlacaCarro);
        pega(d.servico, setServico);
        pega(d.portaOlt, setPortaOlt);
        pega(d.olt, setOlt);
        pega(d.caixa, setCaixa);
        pega(d.splitter, setSplitter);
        pega(d.sinalPowerMeter, setSinalPowerMeter);
        pega(d.sinalOnuAntena, setSinalOnuAntena);
        pega(d.sinalCcqCaixa, setSinalCcqCaixa);
        pega(d.ssid, setSsid);
        pega(d.mac, setMac);
        pega(d.sn, setSn);
        lista(d.equipamentos, setEquipamentos);
        pega(d.motivo, setMotivo);
        lista(d.testes, setTestes);
        pega(d.observacao, setObservacao);
        pega(d.responsavelNome, setResponsavelNome);
        pega(d.responsavelCpf, setResponsavelCpf);
        pega(d.celularAvaliacao, setCelularAvaliacao);
        pega(d.aprArea, setAprArea);
        pega(d.aprAtividade, setAprAtividade);
        pega(d.aprData, setAprData);
        lista(d.aprTrabalhadores, setAprTrabalhadores);
        if (Array.isArray(d.aprServicos)) setAprServicos(d.aprServicos);
        pega(d.aprServicoOutro, setAprServicoOutro);
        lista(d.aprEquipamentos, setAprEquipamentos);
        lista(d.aprEtapas, setAprEtapas);
        pega(d.aprResponsavel, setAprResponsavel);
        // O registro continua sendo de quando a ficha começou.
        if (salvo?.inicio) setInicio(salvo.inicio);
      }
      if (d || assCliente || assApr) {
        setRascunhoRestaurado(salvo?.salvoEm ?? new Date().toISOString());
      }
    } catch {
      /* rascunho ilegível ou sem storage: começa em branco */
    }
    setRascunhoLido(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Grava a cada mudança. Em branco, apaga (não deixa rascunho fantasma).
  useEffect(() => {
    if (!rascunhoLido || enviadoRef.current) return;
    try {
      if (jsonDados === jsonVazio) {
        localStorage.removeItem(chaveRascunho);
      } else {
        localStorage.setItem(
          chaveRascunho,
          JSON.stringify({
            salvoEm: new Date().toISOString(),
            inicio,
            dados: dadosRascunho,
          }),
        );
      }
    } catch {
      /* cheio ou sem storage: só não lembra */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jsonDados, inicio, rascunhoLido]);

  /** Apaga o rascunho e recarrega a página com o formulário em branco. */
  const descartarRascunho = () => {
    if (!window.confirm("Apagar tudo o que foi preenchido e começar do zero?"))
      return;
    enviadoRef.current = true;
    removerRascunho();
    window.location.reload();
  };

  const buscarChamadoPorLogin = async (pppoeAlvo: string) => {
    const login = (pppoeAlvo || "").trim();
    if (!login) {
      setChamadoNumber("");
      return;
    }
    setBuscandoChamado(true);
    try {
      const response = await axios.get(
        `${process.env.REACT_APP_URL}/chamados-ficha/by-login/${encodeURIComponent(login)}`,
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      setChamadoNumber(String(response.data?.chamado ?? ""));
      // PPPoE novo recomeça o ciclo: volta ao número automático e fecha a
      // edição, para uma troca feita antes não valer para outro cliente.
      setChamadoAutomatico(String(response.data?.chamado ?? ""));
      setChamadoEditavel(false);
      if (response.data?.nome && !cliente) {
        setCliente(upper(String(response.data.nome)));
      }
    } catch (err: any) {
      setChamadoNumber("");
      const msg =
        err?.response?.data?.errors?.[0]?.msg ||
        "Nenhum chamado ABERTO encontrado no MKAUTH para este PPPoE.";
      setErro(msg);
    } finally {
      setBuscandoChamado(false);
    }
  };

  const extrairRxPower = (texto: string): string => {
    if (!texto) return "0";
    const regexes = [
      /recv\s*power[^\-\d]*(-?\d+(?:\.\d+)?)/i,
      /rx\s*power[^\-\d]*(-?\d+(?:\.\d+)?)/i,
      /receive\s*power[^\-\d]*(-?\d+(?:\.\d+)?)/i,
    ];
    for (const regex of regexes) {
      const match = texto.match(regex);
      if (match && match[1]) return match[1];
    }
    return "0";
  };

  const buscarSinalOnu = async (pppoeAlvo: string) => {
    const login = (pppoeAlvo || "").trim();
    if (!login) return;
    setBuscandoSinal(true);
    try {
      const response = await axios.post(
        `${process.env.REACT_APP_URL}/ClientAnalytics/SinalOnu`,
        { pppoe: login },
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      const resposta = response.data?.respostaTelnet;
      if (!resposta || resposta === "Sem Onu" || resposta === "ONU APAGADA") {
        setSinalOnuAntena("0");
      } else {
        setSinalOnuAntena(extrairRxPower(String(resposta)));
      }
    } catch {
      setSinalOnuAntena("0");
    } finally {
      setBuscandoSinal(false);
    }
  };

  const horarioAtual = useMemo(() => {
    const d = new Date(inicio);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(
      d.getHours(),
    )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }, [inicio]);

  const atualizarEquip = (idx: number, patch: Partial<EquipamentoLinha>) => {
    setEquipamentos((prev) =>
      prev.map((e, i) => (i === idx ? { ...e, ...patch } : e)),
    );
  };

  const atualizarAprTrabalhador = (
    idx: number,
    patch: Partial<AprTrabalhadorLinha>,
  ) => {
    setAprTrabalhadores((prev) =>
      prev.map((t, i) => (i === idx ? { ...t, ...patch } : t)),
    );
  };

  const atualizarAprEquip = (
    idx: number,
    patch: Partial<AprEquipamentoLinha>,
  ) => {
    setAprEquipamentos((prev) =>
      prev.map((e, i) => (i === idx ? { ...e, ...patch } : e)),
    );
  };

  const atualizarAprEtapa = (idx: number, patch: Partial<AprEtapaLinha>) => {
    setAprEtapas((prev) =>
      prev.map((e, i) => (i === idx ? { ...e, ...patch } : e)),
    );
  };

  // "Não aplicável" exclui os demais serviços, e vice-versa.
  const alternarAprServico = (servico: string) => {
    setAprServicos((prev) => {
      if (prev.includes(servico)) return prev.filter((s) => s !== servico);
      if (servico === APR_SERVICO_NA) return [APR_SERVICO_NA];
      return [...prev.filter((s) => s !== APR_SERVICO_NA), servico];
    });
  };

  const validar = (): string | null => {
    if (!chamadoNumber) return "Informe o número do chamado.";
    if (!cliente) return "Informe o nome do cliente.";
    if (!usuario) return "Informe o usuário (PPPoE).";
    if (!servico) return "Selecione o resultado final.";
    if (!sinalOnuAntena) return "Informe o sinal da ONU ou Antena.";
    if (!ssid || !mac || !sn) return "Preencha SSID, MAC e SN.";
    if (!placaCarro) return "Informe a placa do carro.";
    if (nota === "" || Number(nota) < 0 || Number(nota) > 5)
      return "Nota precisa ser entre 0 e 5.";
    if (celularAvaliacao.length < 10)
      return "Informe o celular para avaliação, com DDD.";
    if (!assinaturaClienteRef.current?.assinou())
      return "O cliente precisa assinar antes de enviar.";
    return null;
  };

  const handleEnviar = async () => {
    setErro(null);
    setSucesso(null);

    const problema = validar();
    if (problema) {
      setErro(problema);
      return;
    }

    const assinaturaBase64 = assinaturaClienteRef.current?.toDataUrl() ?? null;
    const assinaturaAprBase64 = assinaturaAprRef.current?.assinou()
      ? assinaturaAprRef.current.toDataUrl()
      : null;

    const equipamentosPayload = equipamentos
      .filter((e) => Number(e.qtd) > 0)
      .map((e) => ({
        tipo: e.tipo,
        qtd: Number(e.qtd),
        conexao: e.conexao,
        testado: e.testado,
      }));

    const payload = {
      chamado_number: chamadoNumber,
      cliente: upper(cliente),
      usuario: upper(usuario),
      nome_wifi: upper(nomeWifi),
      senha_wifi: upper(senhaWifi),
      nome_wifi_secundario: temRedeSecundaria ? upper(nomeWifiSecundario) : "",
      senha_wifi_secundario: temRedeSecundaria
        ? upper(senhaWifiSecundario)
        : "",
      nota: Number(nota),
      tec_externo: tecExterno,
      tec_interno: tecInterno,
      tec_carro: tecCarro,
      placa_carro: upper(placaCarro),
      servico,
      porta_olt: portaOlt,
      olt,
      caixa,
      splitter,
      sinal_power_meter: sinalPowerMeter,
      sinal_onu_antena: sinalOnuAntena,
      sinal_ccq_caixa: sinalCcqCaixa,
      ssid,
      mac,
      sn,
      horario_registro: horarioAtual,
      equipamentos: equipamentosPayload,
      // Linhas em branco não vão: o técnico pode deixar uma sobrando.
      testes: testes
        .map((t) => ({
          download: t.download.trim(),
          upload: t.upload.trim(),
        }))
        .filter((t) => t.download || t.upload),
      motivo: upper(motivo),
      observacao: upper(observacao),
      celular_avaliacao: celularAvaliacao,
      responsavel_nome: upper(responsavelNome),
      responsavel_cpf: upper(responsavelCpf),
      assinatura_base64: assinaturaBase64,
      apr: {
        // O processo da APR é sempre o próprio chamado.
        processo: upper(chamadoNumber),
        area: upper(aprArea),
        atividade: upper(aprAtividade),
        data: aprData ? aprData.split("-").reverse().join("/") : "",
        servicos: aprServicos,
        servico_outro: aprServicoOutro,
        responsavel_apr: upper(aprResponsavel),
        trabalhadores: aprTrabalhadores
          .filter((t) => t.nome.trim() || t.cargo.trim() || t.rg.trim())
          .map((t) => ({
            nome: upper(t.nome),
            cargo: upper(t.cargo),
            rg: t.rg,
          })),
        equipamentos: aprEquipamentos
          .filter((e) => e.item.trim() && Number(e.qtd) > 0)
          .map((e) => ({ item: e.item.trim(), qtd: Number(e.qtd) })),
        etapas: aprEtapas
          .filter((e) => e.etapa.trim() || e.riscos.trim() || e.medidas.trim())
          .map((e) => ({
            etapa: upper(e.etapa),
            riscos: upper(e.riscos),
            medidas: upper(e.medidas),
          })),
      },
      apr_assinatura_base64: assinaturaAprBase64,
    };

    setEnviando(true);
    try {
      const response = await axios.post(
        `${process.env.REACT_APP_URL}/chamados-ficha`,
        payload,
        { headers: { Authorization: `Bearer ${user?.token}` } },
      );
      setSucesso(
        `Ficha salva e sincronizada com o MKAUTH (chamado ${response.data?.mkauth_chamado_id ?? ""}).`,
      );
      // Enviada: o rascunho não serve mais.
      enviadoRef.current = true;
      removerRascunho();
      setTimeout(() => navigate("/chamados/ficha-tecnica"), 1500);
    } catch (err: any) {
      const msg =
        err?.response?.data?.errors?.[0]?.msg ||
        err?.response?.data?.message ||
        "Erro ao salvar a ficha técnica.";
      setErro(msg);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-100 sm:p-2">
      <NavBar user={user} />
      <Box
        className="sm:ml-32"
        sx={{ p: { xs: 2, md: 4 }, maxWidth: 1200, mx: "auto" }}
      >
        <Paper
          elevation={0}
          sx={{
            p: 3,
            mb: 3,
            borderRadius: 3,
            background:
              "linear-gradient(135deg, rgba(34,197,94,0.12), rgba(22,163,74,0.05))",
            border: "1px solid",
            borderColor: "divider",
          }}
        >
          <Stack
            direction={{ xs: "column", sm: "row" }}
            justifyContent="space-between"
            alignItems={{ xs: "flex-start", sm: "center" }}
            spacing={2}
          >
            <Box>
              <Typography variant="h5" fontWeight={800}>
                Nova Ficha Técnica de Chamado
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Preencha os dados do atendimento. Após salvar, uma resposta será
                inserida automaticamente no último chamado ABERTO do cliente no
                MKAUTH.
              </Typography>
            </Box>
            <Chip
              label={`Registro: ${horarioAtual}`}
              color="primary"
              variant="outlined"
            />
          </Stack>
        </Paper>

        {erro && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {erro}
          </Alert>
        )}
        {rascunhoRestaurado && !sucesso && (
          <Alert
            severity="info"
            sx={{ mb: 2 }}
            action={
              <Button color="inherit" size="small" onClick={descartarRascunho}>
                Começar do zero
              </Button>
            }
          >
            Os dados preenchidos antes foram recuperados (salvos em{" "}
            {new Date(rascunhoRestaurado).toLocaleString("pt-BR")}).
          </Alert>
        )}
        {sucesso && (
          <Alert severity="success" sx={{ mb: 2 }}>
            {sucesso}
          </Alert>
        )}

        <SectionCard title="APR - Análise Preliminar de Risco">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Preencha a APR do atendimento. Os dados abaixo saem no PDF da ficha.
          </Typography>

          <Grid container spacing={2}>
            <Grid item xs={12} md={4}>
              <TextField
                fullWidth
                label="Processo"
                value={chamadoNumber}
                InputProps={{ readOnly: true }}
                InputLabelProps={{ shrink: true }}
                helperText="Sempre igual ao número do chamado."
              />
            </Grid>
            <Grid item xs={12} md={3}>
              <CampoTexto
                fullWidth
                label="Área"
                naoAplicavel
                value={aprArea}
                onValueChange={setAprArea}
                transformar={upper}
              />
            </Grid>
            <Grid item xs={12} md={3}>
              <CampoTexto
                fullWidth
                label="Atividade"
                naoAplicavel
                value={aprAtividade}
                onValueChange={setAprAtividade}
                transformar={upper}
              />
            </Grid>
            <Grid item xs={12} md={2}>
              <TextField
                fullWidth
                type="date"
                label="Data"
                value={aprData}
                onChange={(e) => setAprData(e.target.value)}
                InputLabelProps={{ shrink: true }}
              />
            </Grid>
          </Grid>

          <Typography variant="subtitle2" sx={{ mt: 3, mb: 1 }}>
            Trabalhadores envolvidos
          </Typography>
          {aprTrabalhadores.map((t, idx) => (
            <Grid container spacing={1} key={idx} sx={{ mb: 1 }}>
              <Grid item xs={12} md={5}>
                <CampoTexto
                  size="small"
                  fullWidth
                  label={`Nome ${idx + 1}`}
                  naoAplicavel
                  value={t.nome}
                  onValueChange={(v) =>
                    atualizarAprTrabalhador(idx, { nome: v })
                  }
                  transformar={upper}
                />
              </Grid>
              <Grid item xs={6} md={4}>
                <CampoTexto
                  size="small"
                  fullWidth
                  label="Cargo"
                  naoAplicavel
                  value={t.cargo}
                  onValueChange={(v) =>
                    atualizarAprTrabalhador(idx, { cargo: v })
                  }
                  transformar={upper}
                />
              </Grid>
              <Grid item xs={6} md={3}>
                <CampoTexto
                  size="small"
                  fullWidth
                  label="RG"
                  naoAplicavel
                  value={t.rg}
                  onValueChange={(v) => atualizarAprTrabalhador(idx, { rg: v })}
                />
              </Grid>
            </Grid>
          ))}

          <Typography variant="subtitle2" sx={{ mt: 3, mb: 1 }}>
            Serviços
          </Typography>
          <Stack>
            {APR_SERVICOS.map((s) => (
              <FormControlLabel
                key={s}
                control={
                  <Checkbox
                    checked={aprServicos.includes(s)}
                    onChange={() => alternarAprServico(s)}
                  />
                }
                label={s}
              />
            ))}
          </Stack>
          <CampoTexto
            fullWidth
            sx={{ mt: 1 }}
            label="Outro serviço"
            value={aprServicoOutro}
            onValueChange={setAprServicoOutro}
            transformar={upper}
          />

          <Typography variant="subtitle2" sx={{ mt: 3, mb: 1 }}>
            Equipamentos — informe a quantidade utilizada
          </Typography>
          <Grid container spacing={1}>
            {aprEquipamentos.map((e, idx) => (
              <Grid item xs={12} md={6} key={idx}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <TextField
                    size="small"
                    type="number"
                    inputProps={{ min: 0 }}
                    label="Qtd"
                    value={e.qtd}
                    onChange={(ev) =>
                      atualizarAprEquip(idx, { qtd: Number(ev.target.value) })
                    }
                    sx={{ width: 90 }}
                  />
                  {e.livre ? (
                    <CampoTexto
                      size="small"
                      fullWidth
                      label="Outro equipamento"
                      value={e.item}
                      onValueChange={(v) => atualizarAprEquip(idx, { item: v })}
                      transformar={upper}
                    />
                  ) : (
                    <Typography variant="body2">{e.item}</Typography>
                  )}
                </Stack>
              </Grid>
            ))}
          </Grid>

          <Typography variant="subtitle2" sx={{ mt: 3, mb: 1 }}>
            Etapas da tarefa
          </Typography>
          {aprEtapas.map((e, idx) => (
            <Grid container spacing={1} key={idx} sx={{ mb: 2 }}>
              <Grid item xs={12} md={4}>
                <CampoTexto
                  size="small"
                  fullWidth
                  label={`${String(idx + 1).padStart(2, "0")} - Etapa da tarefa`}
                  naoAplicavel
                  value={e.etapa}
                  onValueChange={(v) => atualizarAprEtapa(idx, { etapa: v })}
                  transformar={upper}
                />
              </Grid>
              <Grid item xs={12} md={4}>
                <CampoTexto
                  size="small"
                  fullWidth
                  label="Riscos"
                  naoAplicavel
                  value={e.riscos}
                  onValueChange={(v) => atualizarAprEtapa(idx, { riscos: v })}
                  transformar={upper}
                />
              </Grid>
              <Grid item xs={12} md={4}>
                <CampoTexto
                  size="small"
                  fullWidth
                  label="Medidas de controle"
                  naoAplicavel
                  value={e.medidas}
                  onValueChange={(v) => atualizarAprEtapa(idx, { medidas: v })}
                  transformar={upper}
                />
              </Grid>
            </Grid>
          ))}

          <Typography variant="subtitle2" sx={{ mt: 3, mb: 1 }}>
            Responsável pela APR
          </Typography>
          <CampoTexto
            fullWidth
            sx={{ mb: 2 }}
            label="Nome do responsável pela APR"
            naoAplicavel
            value={aprResponsavel}
            onValueChange={setAprResponsavel}
            transformar={upper}
          />
          <PainelAssinatura
            ref={assinaturaAprRef}
            onAlterar={salvarAssinatura(chaveAssApr)}
          />
        </SectionCard>

        <SectionCard title="Identificação do atendimento">
          <Grid container spacing={2}>
            <Grid item xs={12} md={4}>
              <TextField
                fullWidth
                label="Número do chamado"
                value={chamadoNumber}
                onChange={(e) =>
                  chamadoEditavel && setChamadoNumber(e.target.value)
                }
                placeholder="Preenchido ao informar o PPPoE"
                color={chamadoTrocado ? "warning" : undefined}
                focused={chamadoTrocado || undefined}
                helperText={
                  chamadoTrocado
                    ? `Trocado à mão — o automático era ${chamadoAutomatico}.`
                    : chamadoEditavel
                      ? "Edição liberada."
                      : undefined
                }
                InputProps={{
                  readOnly: !chamadoEditavel,
                  endAdornment: buscandoChamado ? (
                    <InputAdornment position="end">
                      <CircularProgress size={18} />
                    </InputAdornment>
                  ) : (
                    <InputAdornment position="end">
                      {chamadoEditavel ? (
                        <Tooltip title="Voltar ao número do MKAUTH">
                          <span>
                            <IconButton
                              size="small"
                              onClick={() => {
                                setChamadoNumber(chamadoAutomatico);
                                setChamadoEditavel(false);
                              }}
                            >
                              <MdRestartAlt />
                            </IconButton>
                          </span>
                        </Tooltip>
                      ) : (
                        <Tooltip title="Editar o número do chamado">
                          <span>
                            <IconButton
                              size="small"
                              disabled={!chamadoAutomatico}
                              onClick={() => setAvisoChamadoAberto(true)}
                            >
                              <MdEdit />
                            </IconButton>
                          </span>
                        </Tooltip>
                      )}
                    </InputAdornment>
                  ),
                }}
                required
              />
            </Grid>
            <Grid item xs={12} md={8}>
              <FormControl fullWidth required>
                <InputLabel>Resultado final</InputLabel>
                <Select
                  label="Resultado final"
                  value={servico}
                  onChange={(e) => setServico(e.target.value as string)}
                >
                  {SERVICOS.map((s) => (
                    <MenuItem key={s} value={s}>
                      {s}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>

            <Grid item xs={12} md={6}>
              <CampoTexto
                fullWidth
                label="Nome do cliente"
                value={cliente}
                onValueChange={setCliente}
                required
                transformar={upper}
              />
            </Grid>
            <Grid item xs={12} md={2}>
              <CampoTexto
                fullWidth
                label="Usuário (PPPoE)"
                value={usuario}
                onValueChange={setUsuario}
                onBlur={(e) => {
                  const v = e.target.value;
                  buscarSinalOnu(v);
                  buscarChamadoPorLogin(v);
                }}
                required
                transformar={upper}
              />
            </Grid>
            <Grid item xs={12} md={2}>
              <CampoTexto
                fullWidth
                label="Nome do Wi-Fi"
                value={nomeWifi}
                onValueChange={setNomeWifi}
                transformar={upper}
              />
            </Grid>
            <Grid item xs={12} md={2}>
              <CampoTexto
                fullWidth
                label="Senha Wifi"
                value={senhaWifi}
                onValueChange={setSenhaWifi}
                transformar={upper}
              />
            </Grid>

            <Grid item xs={12} md={3}>
              <FormControl fullWidth>
                <InputLabel>Tem rede secundária?</InputLabel>
                <Select
                  label="Tem rede secundária?"
                  value={temRedeSecundaria ? "sim" : "nao"}
                  onChange={(e) =>
                    setTemRedeSecundaria(e.target.value === "sim")
                  }
                >
                  <MenuItem value="nao">Não</MenuItem>
                  <MenuItem value="sim">Sim</MenuItem>
                </Select>
              </FormControl>
            </Grid>

            {temRedeSecundaria && (
              <>
                <Grid item xs={12} md={3}>
                  <CampoTexto
                    fullWidth
                    label="Nome do Wifi Secundário (opcional)"
                    value={nomeWifiSecundario}
                    onValueChange={setNomeWifiSecundario}
                    transformar={upper}
                  />
                </Grid>
                <Grid item xs={12} md={3}>
                  <CampoTexto
                    fullWidth
                    label="Senha Wifi Secundário (opcional)"
                    value={senhaWifiSecundario}
                    onValueChange={setSenhaWifiSecundario}
                    transformar={upper}
                  />
                </Grid>
              </>
            )}

            <Grid item xs={12} md={2}>
              <TextField
                fullWidth
                type="number"
                label="Nota (0–5)"
                inputProps={{ min: 0, max: 5 }}
                value={nota}
                onChange={(e) =>
                  setNota(e.target.value === "" ? "" : Number(e.target.value))
                }
                required
              />
            </Grid>
            {tecnicos === null && (
              <Grid item xs={12}>
                <p className="text-[14px] text-red-600">
                  Não foi possível carregar os colaboradores do ponto. Recarregue a página para escolher os técnicos.
                </p>
              </Grid>
            )}
            <Grid item xs={12} md={3}>
              <FormControl fullWidth>
                <InputLabel>Técnico externo</InputLabel>
                <Select
                  label="Técnico externo"
                  value={tecExterno}
                  onChange={(e) => setTecExterno(e.target.value as string)}
                >
                  {opcoesTecnico.map((t) => (
                    <MenuItem key={t.valor} value={t.valor}>
                      {t.nome}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} md={3}>
              <FormControl fullWidth>
                <InputLabel>Técnico interno</InputLabel>
                <Select
                  label="Técnico interno"
                  value={tecInterno}
                  onChange={(e) => setTecInterno(e.target.value as string)}
                >
                  {opcoesTecnico.map((t) => (
                    <MenuItem key={t.valor} value={t.valor}>
                      {t.nome}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} md={2}>
              <FormControl fullWidth>
                <InputLabel>Técnico carro</InputLabel>
                <Select
                  label="Técnico carro"
                  value={tecCarro}
                  onChange={(e) => setTecCarro(e.target.value as string)}
                >
                  {opcoesTecnico.map((t) => (
                    <MenuItem key={t.valor} value={t.valor}>
                      {t.nome}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} md={2}>
              <CampoTexto
                fullWidth
                label="Placa do carro"
                value={placaCarro}
                onValueChange={setPlacaCarro}
                required
                transformar={upper}
              />
            </Grid>
          </Grid>
        </SectionCard>

        <SectionCard title="Infraestrutura">
          <Grid container spacing={2}>
            <Grid item xs={6} md={3}>
              <CampoTexto
                fullWidth
                label="Porta OLT"
                value={portaOlt}
                onValueChange={setPortaOlt}
              />
            </Grid>
            <Grid item xs={6} md={3}>
              <CampoTexto
                fullWidth
                label="OLT"
                value={olt}
                onValueChange={setOlt}
              />
            </Grid>
            <Grid item xs={6} md={3}>
              <CampoTexto
                fullWidth
                label="Caixa"
                value={caixa}
                onValueChange={setCaixa}
              />
            </Grid>
            <Grid item xs={6} md={3}>
              <CampoTexto
                fullWidth
                label="Splitter"
                value={splitter}
                onValueChange={setSplitter}
              />
            </Grid>
            <Grid item xs={6} md={4}>
              <CampoTexto
                fullWidth
                label="Sinal Power Meter"
                value={sinalPowerMeter}
                onValueChange={setSinalPowerMeter}
              />
            </Grid>
            <Grid item xs={6} md={4}>
              <CampoTexto
                fullWidth
                label="Sinal ONU / Antena"
                value={sinalOnuAntena}
                onValueChange={setSinalOnuAntena}
                required
                InputProps={{
                  endAdornment: (
                    <InputAdornment position="end">
                      {buscandoSinal ? (
                        <CircularProgress size={18} />
                      ) : (
                        <Tooltip title="Buscar sinal da ONU">
                          <span>
                            <IconButton
                              size="small"
                              onClick={() => buscarSinalOnu(usuario)}
                              disabled={!usuario || buscandoSinal}
                            >
                              <MdRefresh />
                            </IconButton>
                          </span>
                        </Tooltip>
                      )}
                    </InputAdornment>
                  ),
                }}
              />
            </Grid>
            <Grid item xs={12} md={4}>
              <CampoTexto
                fullWidth
                label="Sinal CCQ / Caixa"
                value={sinalCcqCaixa}
                onValueChange={setSinalCcqCaixa}
              />
            </Grid>
            <Grid item xs={12} md={4}>
              <CampoTexto
                fullWidth
                label="SSID"
                value={ssid}
                onValueChange={setSsid}
                required
              />
            </Grid>
            <Grid item xs={12} md={4}>
              <CampoTexto
                fullWidth
                label="MAC"
                value={mac}
                onValueChange={setMac}
                required
                transformar={upper}
              />
            </Grid>
            <Grid item xs={12} md={4}>
              <CampoTexto
                fullWidth
                label="SN"
                value={sn}
                onValueChange={setSn}
                required
                transformar={upper}
              />
            </Grid>
          </Grid>
        </SectionCard>

        <SectionCard title="Ficha técnica de equipamentos">
          <Grid container spacing={1} sx={{ mb: 1 }}>
            <Grid item xs={4}>
              <Typography variant="caption" fontWeight={700}>
                Equipamento
              </Typography>
            </Grid>
            <Grid item xs={2}>
              <Typography variant="caption" fontWeight={700}>
                QTD
              </Typography>
            </Grid>
            <Grid item xs={4}>
              <Typography variant="caption" fontWeight={700}>
                Conexão
              </Typography>
            </Grid>
            <Grid item xs={2}>
              <Typography variant="caption" fontWeight={700}>
                Testado
              </Typography>
            </Grid>
          </Grid>
          <Divider sx={{ mb: 1 }} />
          {equipamentos.map((e, idx) => (
            <Grid
              key={e.tipo}
              container
              spacing={1}
              alignItems="center"
              sx={{ py: 0.5 }}
            >
              <Grid item xs={4}>
                <Typography variant="body2">{e.tipo}</Typography>
              </Grid>
              <Grid item xs={2}>
                <TextField
                  size="small"
                  type="number"
                  inputProps={{ min: 0 }}
                  value={e.qtd}
                  onChange={(ev) =>
                    atualizarEquip(idx, { qtd: Number(ev.target.value) })
                  }
                  fullWidth
                />
              </Grid>
              <Grid item xs={4}>
                <Stack direction="row" spacing={1}>
                  <Chip
                    label="Cabo"
                    size="small"
                    color={e.conexao === "CABO" ? "primary" : "default"}
                    variant={e.conexao === "CABO" ? "filled" : "outlined"}
                    onClick={() => atualizarEquip(idx, { conexao: "CABO" })}
                  />
                  <Chip
                    label="Wifi"
                    size="small"
                    color={e.conexao === "WIFI" ? "primary" : "default"}
                    variant={e.conexao === "WIFI" ? "filled" : "outlined"}
                    onClick={() => atualizarEquip(idx, { conexao: "WIFI" })}
                  />
                </Stack>
              </Grid>
              <Grid item xs={2}>
                <Chip
                  label={e.testado ? "Testado" : "Não"}
                  size="small"
                  color={e.testado ? "success" : "default"}
                  variant={e.testado ? "filled" : "outlined"}
                  onClick={() => atualizarEquip(idx, { testado: !e.testado })}
                />
              </Grid>
            </Grid>
          ))}

          {/* Testes de velocidade: quantos o técnico precisar. */}
          <Divider sx={{ my: 2 }} />
          <Typography variant="caption" fontWeight={700}>
            TESTES DE VELOCIDADE (Mbps)
          </Typography>

          {testes.map((t, idx) => (
            <Grid
              key={idx}
              container
              spacing={1}
              alignItems="center"
              sx={{ py: 0.5 }}
            >
              <Grid item xs={12} sm={2}>
                <Typography variant="body2" fontWeight={600}>
                  TESTE {idx + 1}
                </Typography>
              </Grid>
              <Grid item xs={5} sm={4}>
                <TextField
                  size="small"
                  label="Download"
                  inputProps={{ inputMode: "decimal" }}
                  value={t.download}
                  onChange={(ev) =>
                    setTestes((prev) =>
                      prev.map((linha, i) =>
                        i === idx
                          ? { ...linha, download: ev.target.value }
                          : linha,
                      ),
                    )
                  }
                  fullWidth
                />
              </Grid>
              <Grid item xs={5} sm={4}>
                <TextField
                  size="small"
                  label="Upload"
                  inputProps={{ inputMode: "decimal" }}
                  value={t.upload}
                  onChange={(ev) =>
                    setTestes((prev) =>
                      prev.map((linha, i) =>
                        i === idx
                          ? { ...linha, upload: ev.target.value }
                          : linha,
                      ),
                    )
                  }
                  fullWidth
                />
              </Grid>
              <Grid item xs={2} sm={2}>
                {testes.length > 1 && (
                  <IconButton
                    size="small"
                    title="Remover este teste"
                    onClick={() =>
                      setTestes((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    <MdDelete />
                  </IconButton>
                )}
              </Grid>
            </Grid>
          ))}

          <Button
            size="small"
            startIcon={<MdAdd />}
            onClick={() =>
              setTestes((prev) => [...prev, { download: "", upload: "" }])
            }
            sx={{ mt: 1 }}
          >
            Adicionar teste
          </Button>

          <CampoTexto
            fullWidth
            sx={{ mt: 3 }}
            label="Motivo pelo qual não foi testado os demais equipamentos"
            value={motivo}
            onValueChange={setMotivo}
            transformar={upper}
          />
        </SectionCard>

        <SectionCard title="Observação">
          <CampoTexto
            fullWidth
            multiline
            minRows={5}
            label="Observação (MAC caso não tenha anotado e outras informações)"
            value={observacao}
            onValueChange={setObservacao}
            transformar={upper}
          />
        </SectionCard>

        <SectionCard title="Assinatura digital do cliente">
          <PainelAssinatura
            ref={assinaturaClienteRef}
            onAlterar={salvarAssinatura(chaveAssCliente)}
          />

          <Typography variant="subtitle2" sx={{ mt: 3, mb: 1 }}>
            Caso não seja o titular, preencher abaixo:
          </Typography>
          <Grid container spacing={2}>
            <Grid item xs={12} md={6}>
              <CampoTexto
                fullWidth
                label="Nome do responsável"
                value={responsavelNome}
                onValueChange={setResponsavelNome}
                transformar={upper}
              />
            </Grid>
            <Grid item xs={12} md={6}>
              <CampoTexto
                fullWidth
                label="CPF do responsável"
                value={responsavelCpf}
                onValueChange={setResponsavelCpf}
                transformar={upper}
              />
            </Grid>
          </Grid>

          <Paper
            variant="outlined"
            sx={{
              mt: 3,
              p: 2.5,
              borderRadius: 2,
              borderWidth: 2,
              borderColor: "warning.main",
              bgcolor: (t) =>
                t.palette.mode === "dark"
                  ? "rgba(255,167,38,0.12)"
                  : "rgba(255,167,38,0.10)",
            }}
          >
            <Stack
              direction="row"
              spacing={1}
              alignItems="center"
              sx={{ mb: 0.5 }}
            >
              <MdStar size={22} color="#ed6c02" />
              <Typography variant="h6" fontWeight={800}>
                Avaliação dos técnicos
              </Typography>
              <Chip
                size="small"
                color="warning"
                label="Obrigatório"
                sx={{ fontWeight: 700 }}
              />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Confirme com o cliente o número que vai receber a pesquisa de
              satisfação por WhatsApp — é nele que a avaliação dos técnicos
              deste atendimento será enviada.
            </Typography>
            <CampoTexto
              fullWidth
              required
              label="Celular para avaliação (com DDD)"
              placeholder="14999999999"
              value={celularAvaliacao}
              onValueChange={setCelularAvaliacao}
              transformar={soDigitos}
              inputProps={{
                inputMode: "numeric",
                maxLength: 13,
                style: { fontSize: "1.25rem", fontWeight: 700 },
              }}
              error={
                celularAvaliacao.length > 0 && celularAvaliacao.length < 10
              }
              helperText={
                celularAvaliacao.length > 0 && celularAvaliacao.length < 10
                  ? "Número incompleto: informe DDD + número."
                  : " "
              }
              sx={{ maxWidth: 360, bgcolor: "background.paper" }}
            />
          </Paper>
        </SectionCard>

        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={2}
          justifyContent="flex-end"
          sx={{ mb: 4 }}
        >
          <Button
            variant="outlined"
            onClick={() => navigate("/chamados/ficha-tecnica")}
            disabled={enviando}
          >
            Cancelar
          </Button>
          <Button
            variant="contained"
            color="success"
            size="large"
            startIcon={
              enviando ? (
                <CircularProgress size={18} color="inherit" />
              ) : (
                <MdSave />
              )
            }
            onClick={handleEnviar}
            disabled={enviando}
          >
            {enviando ? "Enviando..." : "Salvar e enviar ao MKAUTH"}
          </Button>
        </Stack>

        {/* Aviso obrigatório antes de liberar a troca: o número decide onde a
            resposta entra no MKAUTH e o que sai no PDF e na APR. */}
        <Dialog
          open={avisoChamadoAberto}
          onClose={() => setAvisoChamadoAberto(false)}
          maxWidth="sm"
          fullWidth
        >
          <DialogTitle>Trocar o número do chamado?</DialogTitle>
          <DialogContent>
            <DialogContentText component="div">
              <p>
                O número <b>{chamadoAutomatico || "—"}</b> foi preenchido
                automaticamente a partir do último chamado <b>ABERTO</b> deste
                cliente no MKAUTH.
              </p>
              <p>
                Trocando por outro, passa a valer o número que você digitar:
              </p>
              <ul>
                <li>
                  a resposta da ficha será inserida <b>nesse outro chamado</b>;
                </li>
                <li>
                  o PDF e o <b>Processo da APR</b> sairão com ele;
                </li>
                <li>
                  se o número não existir <b>para este cliente</b>, o envio será
                  recusado.
                </li>
              </ul>
              <p>Confira o número antes de salvar.</p>
            </DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setAvisoChamadoAberto(false)}>
              Cancelar
            </Button>
            <Button
              variant="contained"
              color="warning"
              onClick={() => {
                setChamadoEditavel(true);
                setAvisoChamadoAberto(false);
              }}
            >
              Entendi, quero editar
            </Button>
          </DialogActions>
        </Dialog>
      </Box>
    </div>
  );
}
