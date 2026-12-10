import axios from "axios";
import type { MonitorRedeHost } from "../entities/MonitorRedeHost";
import type { MonitorRedeConfig } from "../entities/MonitorRedeConfig";
import { url as urlWhatsapp, token as tokenWhatsapp } from "../controller/whatsapp/config";

/**
 * Template de utilidade cadastrado no WhatsApp Business (pt_BR), 4 variáveis:
 *
 *   Alerta do monitor de rede.
 *
 *   Equipamento: {{1}}
 *   Situação: {{2}}
 *   Desde: {{3}}
 *   Detalhe: {{4}}
 *
 *   Mensagem automática do painel de monitoramento.
 */
export const TEMPLATE_AVISO = "monitor_rede_alerta";

export type TipoAviso = "queda" | "volta";

type HostAviso = Pick<
  MonitorRedeHost,
  | "id"
  | "nome"
  | "endereco"
  | "tipo"
  | "porta"
  | "ativo"
  | "avisar"
  | "situacao"
  | "situacao_desde"
  | "ultima_mensagem"
  | "pai_id"
  | "alerta_queda_em"
  | "ultimo_alerta_em"
>;

type Regras = Pick<
  MonitorRedeConfig,
  "whatsapp_ativo" | "numeros" | "espera_minutos" | "repetir_minutos" | "avisar_volta"
>;

/** Máximo de números que recebem (cada aviso sai uma vez por número). */
export const MAX_NUMEROS = 10;

/**
 * Lista de números digitada na tela → só dígitos, com 55 quando vier só com
 * DDD (10 ou 11 dígitos). Ignora o que não parece telefone e repetidos.
 */
export function normalizarNumeros(texto: string): string[] {
  const saida: string[] = [];
  // Separa por vírgula, ponto e vírgula ou linha; espaço faz parte do número.
  for (const parte of String(texto || "").split(/[,;\n\r]+/)) {
    let n = parte.replace(/\D/g, "");
    if (n.length === 10 || n.length === 11) n = "55" + n;
    if (n.length < 12 || n.length > 15) continue;
    if (!saida.includes(n)) saida.push(n);
  }
  return saida.slice(0, MAX_NUMEROS);
}

const ms = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : 0);

/**
 * Equipamentos que já podem gerar aviso de queda: caído (não "falhando" nem
 * "inalcançável") há pelo menos `espera_minutos`, ainda sem aviso desta queda
 * e fora do intervalo de repetição do último aviso.
 */
export function escolherQuedas<T extends HostAviso>(hosts: T[], regras: Regras, agora: number): T[] {
  const espera = Math.max(0, regras.espera_minutos) * 60_000;
  const repetir = Math.max(0, regras.repetir_minutos) * 60_000;
  return hosts.filter(
    (h) =>
      h.ativo &&
      h.avisar &&
      h.situacao === "caido" &&
      !h.alerta_queda_em &&
      !!h.situacao_desde &&
      agora - ms(h.situacao_desde) >= espera &&
      (!h.ultimo_alerta_em || agora - ms(h.ultimo_alerta_em) >= repetir),
  );
}

/**
 * Equipamentos cuja queda foi avisada e que voltaram: no ar há pelo menos
 * `espera_minutos` (evita "voltou" e "caiu" de novo em sequência).
 */
export function escolherVoltas<T extends HostAviso>(hosts: T[], regras: Regras, agora: number): T[] {
  const espera = Math.max(0, regras.espera_minutos) * 60_000;
  return hosts.filter(
    (h) =>
      !!h.alerta_queda_em &&
      h.situacao === "ok" &&
      !!h.situacao_desde &&
      agora - ms(h.situacao_desde) >= espera,
  );
}

/** Quantos equipamentos atrás deste (filhos, netos...) estão inalcançáveis. */
export function contarAfetados(host: HostAviso, todos: HostAviso[]): number {
  const filhos = new Map<number, HostAviso[]>();
  for (const h of todos) {
    if (!h.pai_id) continue;
    const lista = filhos.get(h.pai_id) ?? [];
    lista.push(h);
    filhos.set(h.pai_id, lista);
  }
  let total = 0;
  const vistos = new Set<number>([host.id]);
  const fila = [...(filhos.get(host.id) ?? [])];
  while (fila.length) {
    const h = fila.shift()!;
    if (vistos.has(h.id)) continue;
    vistos.add(h.id);
    if (h.ativo && h.situacao === "inalcancavel") total += 1;
    fila.push(...(filhos.get(h.id) ?? []));
  }
  return total;
}

export function dataHora(d: Date | string | number): string {
  return new Date(d)
    .toLocaleString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
    .replace(",", "");
}

function duracao(msTotal: number): string {
  const min = Math.max(1, Math.round(msTotal / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const resto = min % 60;
  return resto ? `${h} h ${resto} min` : `${h} h`;
}

function alvo(h: HostAviso): string {
  return h.tipo === "tcp" ? `${h.endereco}:${h.porta ?? ""}` : h.endereco;
}

/**
 * A Meta recusa variável vazia e variável com quebra de linha, tab ou mais de
 * 4 espaços seguidos; cada uma fica numa linha só e com tamanho limitado.
 */
export function limparVariavel(v: unknown, reserva: string, max = 300): string {
  const t = String(v ?? "").replace(/\s+/g, " ").trim();
  return (t || reserva).slice(0, max);
}

/**
 * As 4 variáveis do template para um grupo de equipamentos que caiu ou voltou
 * no mesmo momento (uma mensagem só por número).
 */
export function montarVariaveis(
  tipo: TipoAviso,
  grupo: HostAviso[],
  todos: HostAviso[],
  agora: number,
  /** Na volta: quando cada equipamento caiu (do histórico), para dizer quanto ficou fora. */
  caiuEm: Record<number, number> = {},
): string[] {
  const primeiro = grupo[0];
  const equipamento =
    grupo.length === 1
      ? `${primeiro.nome} (${alvo(primeiro)})`
      : `${grupo.length} equipamentos: ${grupo.map((h) => h.nome).join(", ")}`;

  const desde = Math.min(...grupo.map((h) => ms(h.situacao_desde) || agora));

  let detalhe: string;
  if (tipo === "queda") {
    const partes: string[] = [];
    if (grupo.length === 1 && primeiro.ultima_mensagem) partes.push(primeiro.ultima_mensagem);
    const afetados = grupo.reduce((s, h) => s + contarAfetados(h, todos), 0);
    if (afetados) {
      partes.push(
        `${afetados} equipamento${afetados > 1 ? "s" : ""} ligado${afetados > 1 ? "s" : ""} atrás também sem resposta`,
      );
    }
    const ativos = todos.filter((h) => h.ativo);
    const fora = ativos.filter((h) => h.situacao === "caido" || h.situacao === "inalcancavel");
    if (ativos.length >= 4 && fora.length / ativos.length >= 0.7) {
      partes.push(
        `${fora.length} de ${ativos.length} sem resposta ao mesmo tempo: confira também a conexão do servidor de monitoramento`,
      );
    }
    detalhe = partes.join(". ") || "Sem resposta aos testes";
  } else {
    const fora = grupo.map((h) => (caiuEm[h.id] ? ms(h.situacao_desde) - caiuEm[h.id] : 0));
    const maior = Math.max(...fora.filter((n) => n > 0), 0);
    detalhe = maior
      ? `Voltou a responder. Ficou fora por ${duracao(maior)}`
      : "Voltou a responder aos testes";
  }

  return [
    limparVariavel(equipamento, "Equipamento"),
    tipo === "queda" ? "FORA DO AR" : "DE VOLTA AO AR",
    dataHora(desde),
    limparVariavel(detalhe, "-"),
  ];
}

/** Manda o template para um número. Devolve o erro da Meta, ou null se foi. */
export async function enviarTemplate(numero: string, variaveis: string[]): Promise<string | null> {
  if (!tokenWhatsapp || !urlWhatsapp || urlWhatsapp.includes("undefined")) {
    return "WhatsApp não configurado no .env (CLOUD_API_ACCESS_TOKEN / WA_PHONE_NUMBER_ID)";
  }
  try {
    await axios.post(
      urlWhatsapp,
      {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: numero,
        type: "template",
        template: {
          name: TEMPLATE_AVISO,
          language: { code: "pt_BR" },
          components: [
            { type: "body", parameters: variaveis.map((text) => ({ type: "text", text })) },
          ],
        },
      },
      {
        timeout: 15_000,
        headers: { Authorization: `Bearer ${tokenWhatsapp}`, "Content-Type": "application/json" },
      },
    );
    return null;
  } catch (e: any) {
    const meta = e?.response?.data?.error;
    return meta
      ? `${meta.message}${meta.error_data?.details ? ` (${meta.error_data.details})` : ""}`
      : e?.message || "erro desconhecido";
  }
}

/** Manda para todos os números; devolve quantos foram e os erros por número. */
export async function enviarParaTodos(
  numeros: string[],
  variaveis: string[],
  enviar: typeof enviarTemplate = enviarTemplate,
): Promise<{ enviados: number; erros: { numero: string; erro: string }[] }> {
  const erros: { numero: string; erro: string }[] = [];
  let enviados = 0;
  for (const numero of numeros) {
    const erro = await enviar(numero, variaveis);
    if (erro) erros.push({ numero, erro });
    else enviados += 1;
  }
  return { enviados, erros };
}
