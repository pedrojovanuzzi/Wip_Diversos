/**
 * Templates do WhatsApp que já vêm prontos no painel (tela de disparo e fila
 * de chamados). Para acrescentar um, cadastre e aprove o template no
 * Gerenciador do WhatsApp e ponha uma entrada aqui, com o mesmo nome e texto.
 */
export interface ModeloWhatsapp {
  /** Nome do template na Meta. */
  nome: string;
  titulo: string;
  /** Texto aprovado, com {{1}}, {{2}}... null = só existe na Meta. */
  corpo: string | null;
  /** Valor de {{1}}, {{2}}..., com os coringas ({nome}, {login}, {chamado}, {abertura}). */
  parametros: string[];
  /** Só vai para cliente com chamado em aberto com este assunto. */
  assunto?: string;
}

export const MODELOS_WHATSAPP: ModeloWhatsapp[] = [
  {
    nome: "cancelamento_pela_empresa",
    titulo: "Cancelamento pela empresa",
    assunto: "CANCELAMENTO PELA EMPRESA",
    parametros: ["{nome}", "{chamado}", "{login}", "{abertura}"],
    corpo: `Olá, {{1}}.

Informamos que foi aberto o chamado nº {{2}} para o cancelamento do seu contrato de internet por iniciativa da empresa.

Login: {{3}}
Data de abertura: {{4}}

Se houver equipamentos da empresa no local, como roteador ou ONU, nossa equipe entrará em contato para combinar a retirada.

Se tiver dúvidas ou quiser regularizar a situação, responda a esta mensagem.`,
  },
  {
    nome: "bem_vindo",
    titulo: "Boas-vindas",
    parametros: [],
    corpo: null,
  },
];

const normalizar = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim().toUpperCase();

export const modeloPorNome = (nome: unknown) =>
  MODELOS_WHATSAPP.find((m) => m.nome === String(nome ?? "").trim());

/** Modelo ligado ao assunto do chamado, se houver. */
export const modeloDoAssunto = (assunto: unknown) =>
  MODELOS_WHATSAPP.find((m) => m.assunto && m.assunto === normalizar(assunto));

/** Texto final: troca {{1}}, {{2}}... pelos valores. */
export const montarTexto = (corpo: string, valores: string[]) =>
  corpo.replace(/\{\{(\d+)\}\}/g, (original, n) => valores[Number(n) - 1] ?? original);

/**
 * Celular (ou telefone) do cadastro no formato da Meta: 55 + DDD + número.
 * Pelo tamanho, e não pelo começo, porque 55 também é DDD.
 */
export function numeroWhatsapp(...telefones: unknown[]): string | null {
  for (const t of telefones) {
    const n = String(t ?? "").replace(/\D/g, "").replace(/^0+/, "");
    if (n.length === 10 || n.length === 11) return `55${n}`;
    if ((n.length === 12 || n.length === 13) && n.startsWith("55")) return n;
  }
  return null;
}
