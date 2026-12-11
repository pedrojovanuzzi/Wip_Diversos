import os from "os";
import moment from "moment-timezone";
import {
  BANCOS,
  NOMES_BANCOS,
  bancoValido,
  consultar,
  listarTabelas,
  verColunas,
} from "./bancos";

/**
 * Assistente de IA que responde perguntas lendo os bancos.
 *
 * O modelo é aberto e gratuito e roda no próprio servidor pelo Ollama
 * (https://ollama.com), que sobe pelo backend/docker-compose.yml (serviços ollama e
 * ollama-modelo): nenhum dado de cliente sai da rede. Ele não toca no
 * banco: pede uma das três ferramentas abaixo e o backend executa, com a
 * validação de `sqlSeguro.ts` (só leitura).
 *
 * .env:
 *   OLLAMA_URL=http://127.0.0.1:11434   (padrão)
 *   ASSISTENTE_IA_MODELO=qwen2.5:7b      (padrão; qwen2.5:3b é mais leve e erra mais JOIN)
 *   ASSISTENTE_IA_PARALELO=2             (perguntas ao mesmo tempo; o compose usa o mesmo valor)
 *   ASSISTENTE_IA_THREADS=               (núcleos usados; padrão = metade dos processadores lógicos)
 *
 * No processador, o gargalo é a memória RAM (o modelo inteiro é lido a cada
 * palavra escrita), não o número de núcleos. Por isso:
 *  - usar os núcleos físicos rende ~2x mais que usar todos os lógicos
 *    (medido num i9-10850K: 20 threads 2,5 tok/s; 10 threads 5,5 tok/s);
 *  - 2 perguntas em paralelo dividem a mesma leitura da memória e quase não
 *    ficam mais lentas que uma só.
 */

const OLLAMA_URL = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
export const MODELO = process.env.ASSISTENTE_IA_MODELO || "qwen2.5:7b";

/** Rodadas de ferramenta por pergunta antes de forçar a resposta. */
const MAX_PASSOS = 8;
/**
 * Tempo máximo de uma chamada ao Ollama. Sem placa de vídeo o 7b leva de 20 a
 * 40 s por resposta, e a primeira depois de ligar ainda carrega 4,7 GB do disco.
 */
const TEMPO_OLLAMA_MS = 300_000;
/** Quanto tempo o modelo fica na memória depois da última pergunta. */
const MANTER_CARREGADO = "24h";
/** Linhas de resultado que vão para o modelo (contexto pequeno). */
const LINHAS_PARA_MODELO = 30;
function inteiroDoEnv(nome: string, padrao: number, min: number, max: number): number {
  const n = Math.round(Number(process.env[nome]));
  return Number.isFinite(n) && n >= min ? Math.min(n, max) : padrao;
}

/**
 * Perguntas rodando ao mesmo tempo (tem que bater com OLLAMA_NUM_PARALLEL do
 * container, que o compose lê da mesma variável) e quantas esperam na fila.
 */
const MAX_SIMULTANEAS = inteiroDoEnv("ASSISTENTE_IA_PARALELO", 2, 1, 8);
const MAX_NA_FILA = MAX_SIMULTANEAS * 4;
/** Threads do modelo: núcleos físicos (metade dos lógicos, com hyper-threading). */
const THREADS = inteiroDoEnv("ASSISTENTE_IA_THREADS", Math.max(1, Math.floor(os.cpus().length / 2)), 1, 256);
/** Opções do modelo, iguais em toda chamada (inclusive a pré-carga). */
const OPCOES_MODELO = { temperature: 0.1, num_ctx: 8192, num_thread: THREADS };

export interface MensagemHistorico {
  papel: "usuario" | "assistente";
  texto: string;
}

export interface ConsultaFeita {
  ferramenta: string;
  banco?: string;
  sql?: string;
  tabela?: string;
  linhas?: number;
  erro?: string;
}

export interface RespostaAssistente {
  resposta: string;
  consultas: ConsultaFeita[];
  modelo: string;
  ms: number;
}

/** Erro com status HTTP para o controller repassar. */
export class ErroAssistente extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

interface MensagemOllama {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: { function: { name: string; arguments: Record<string, unknown> | string } }[];
  tool_name?: string;
}

const PARAM_BANCO = { type: "string", enum: NOMES_BANCOS };

const FERRAMENTAS = [
  {
    type: "function",
    function: {
      name: "listar_tabelas",
      description: "Lista as tabelas de um banco.",
      parameters: {
        type: "object",
        properties: { banco: PARAM_BANCO, filtro: { type: "string", description: "parte do nome (opcional)" } },
        required: ["banco"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "ver_colunas",
      description: "Colunas e tipos de uma tabela.",
      parameters: {
        type: "object",
        properties: { banco: PARAM_BANCO, tabela: { type: "string" } },
        required: ["banco", "tabela"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "consultar",
      description: "Roda um SELECT e devolve até 100 linhas.",
      parameters: {
        type: "object",
        properties: { banco: PARAM_BANCO, sql: { type: "string" } },
        required: ["banco", "sql"],
      },
    },
  },
];

/**
 * Instruções do modelo. Curtas de propósito: no processador, ler cada 1.000
 * tokens leva ~20 s. O começo é sempre igual (o Ollama reaproveita o que já
 * leu); o que muda (nível, data) fica no fim.
 */
const INSTRUCOES_FIXAS = `Você é o assistente interno da WIP Telecom (provedor de internet, Arealva-SP). Responda perguntas da equipe consultando os bancos com as ferramentas.

Bancos:
- mkauth (MK-Auth, MariaDB): clientes, faturas, planos, chamados, conexões.
- diversos: notas NF-e/NFS-e/NFCom, jobs, solicitações de serviço, licenças, ponto (time_records, employees).
- api_mk: conversas do WhatsApp. cams: câmeras. canais: canais da TV. painel: banco do painel.

Tabelas do mkauth:
- sis_cliente: login (identifica o cliente), nome, cpf_cnpj, plano (= sis_plano.nome), cli_ativado ('s'/'n'), bloqueado ('sim'/'nao'), endereco, bairro, cidade, celular, venc, data_ins.
- sis_lanc (faturas): login, datavenc, valor, status ('aberto','vencido','pago','cancelado'), datapag, valorpag.
- sis_plano: nome, valor, veldown, velup (não tem coluna id).
- sis_suporte (chamados): login, assunto, status ('aberto','fechado'), abertura, fechamento, tecnico.
- radacct: username (= login), acctstarttime, acctstoptime (NULL = conectado agora). Enorme: filtre por username ou período.
Tabelas do diversos: nfe (status 'autorizado'/'cancelado'/'erro_emissao'/'processando', tipo_operacao 'saida_comodato'/'entrada_comodato', destinatario_nome, data_emissao, valor_total); jobs (name, status, created_at).

Exemplos:
- Clientes ativos: [mkauth] SELECT COUNT(*) AS ativos FROM sis_cliente WHERE cli_ativado = 's'
- Vencidas e total: [mkauth] SELECT COUNT(*) AS qtd, SUM(valor) AS total FROM sis_lanc WHERE status = 'vencido'
- Planos mais usados: [mkauth] SELECT plano, COUNT(*) AS clientes FROM sis_cliente WHERE cli_ativado = 's' GROUP BY plano ORDER BY clientes DESC LIMIT 5
- Cliente teste01 (palavra sem espaço é login): [mkauth] SELECT login, nome, cpf_cnpj, plano FROM sis_cliente WHERE login = 'teste01' (só pelo nome se vier nome de pessoa: nome LIKE '%Maria Souza%')
- Ativos numa cidade: [mkauth] SELECT COUNT(*) AS ativos FROM sis_cliente WHERE cli_ativado = 's' AND cidade LIKE '%Arealva%'
- Recebido no mês: [mkauth] SELECT SUM(valorpag) AS recebido FROM sis_lanc WHERE status = 'pago' AND datapag >= '2026-11-01' AND datapag < '2026-12-01'
- NF-e no ano: [diversos] SELECT COUNT(*) AS notas FROM nfe WHERE status = 'autorizado' AND data_emissao >= '2026-01-01' AND data_emissao < '2027-01-01'

Regras:
1. Sempre consulte antes de responder; nunca invente. Coluna incerta: use ver_colunas.
2. Um SELECT por vez, colunas pelo nome (sem SELECT *). No SQL a data é sempre 'AAAA-MM-DD' (ex.: '2026-11-01'), nunca dd/mm/aaaa.
3. "Ativo" é sempre cli_ativado = 's'. Pagamento é datapag/valorpag, não datavenc.
4. Contas no SQL (COUNT, SUM, GROUP BY), nunca de cabeça; copie os números como vieram.
5. Deu erro: corrija o SQL e chame a ferramenta de novo na hora.
6. Senhas, tokens e algumas tabelas são bloqueados: diga que não tem acesso, sem tentar contornar.
Responda em português, curto, com lista ou tabela markdown quando ajudar; na resposta, datas dd/mm/aaaa e valores em R$.`;

function instrucoes(nivel: number): string {
  const agora = moment().tz("America/Sao_Paulo");
  const hoje = `${agora.format("DD/MM/YYYY")} (no SQL: '${agora.format("YYYY-MM-DD")}')`;
  const restricao =
    nivel < 5 ? "\nCPF/CNPJ voltam mascarados (***.***.***-01): mostre assim. Coordenadas GPS (latitude/longitude) são só para administrador; cidade, bairro e endereço pode consultar." : "";
  return `${INSTRUCOES_FIXAS}${restricao}\nHoje é ${hoje}.`;
}

/** Fila simples: um modelo local atende uma pergunta por vez. */
let rodando = 0;
const fila: (() => void)[] = [];

async function naVez<T>(fn: () => Promise<T>): Promise<T> {
  if (rodando >= MAX_SIMULTANEAS) {
    if (fila.length >= MAX_NA_FILA) {
      throw new ErroAssistente("O assistente está ocupado com outras perguntas. Tente de novo em instantes.", 429);
    }
    await new Promise<void>((ok) => fila.push(ok));
  }
  rodando++;
  try {
    return await fn();
  } finally {
    rodando--;
    fila.shift()?.();
  }
}

async function chamarOllama(mensagens: MensagemOllama[], comFerramentas: boolean): Promise<MensagemOllama> {
  let res: Response;
  try {
    res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODELO,
        messages: mensagens,
        ...(comFerramentas ? { tools: FERRAMENTAS } : {}),
        stream: false,
        keep_alive: MANTER_CARREGADO,
        options: OPCOES_MODELO,
      }),
      signal: AbortSignal.timeout(TEMPO_OLLAMA_MS),
    });
  } catch (e) {
    const err = e as Error;
    if (err.name === "TimeoutError") {
      throw new ErroAssistente("O modelo demorou demais para responder. Tente uma pergunta mais simples.", 504);
    }
    throw new ErroAssistente(
      `O assistente está fora do ar: o Ollama não respondeu em ${OLLAMA_URL}. Confira se ele está instalado e rodando no servidor.`,
      503,
    );
  }
  if (!res.ok) {
    const texto = await res.text().catch(() => "");
    if (res.status === 404 && /model/i.test(texto)) {
      throw new ErroAssistente(`O modelo ${MODELO} não está baixado no servidor. Em backend/ rode: docker compose up -d ollama-modelo`, 503);
    }
    throw new ErroAssistente(`O Ollama respondeu ${res.status}: ${texto.slice(0, 200)}`, 502);
  }
  const corpo = (await res.json()) as { message?: MensagemOllama };
  return corpo.message ?? { role: "assistant", content: "" };
}

/** Modelos pequenos às vezes escrevem a chamada como JSON no texto. */
function chamadaNoTexto(conteudo: string): MensagemOllama["tool_calls"] {
  const t = conteudo.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  if (!t.startsWith("{")) return undefined;
  try {
    const obj = JSON.parse(t) as { name?: string; arguments?: Record<string, unknown>; parameters?: Record<string, unknown> };
    if (obj.name && FERRAMENTAS.some((f) => f.function.name === obj.name)) {
      return [{ function: { name: obj.name, arguments: obj.arguments ?? obj.parameters ?? {} } }];
    }
  } catch {
    /* não era chamada */
  }
  return undefined;
}

async function executarFerramenta(
  nome: string,
  argsBrutos: Record<string, unknown> | string,
  nivel: number,
  registro: ConsultaFeita[],
): Promise<string> {
  let args: Record<string, unknown>;
  try {
    args = typeof argsBrutos === "string" ? JSON.parse(argsBrutos) : argsBrutos ?? {};
  } catch {
    return "Erro: argumentos inválidos (JSON).";
  }
  const banco = args.banco;
  const item: ConsultaFeita = { ferramenta: nome, banco: typeof banco === "string" ? banco : undefined };
  registro.push(item);

  try {
    if (!bancoValido(banco)) throw new Error(`Banco inválido. Use um destes: ${NOMES_BANCOS.join(", ")}.`);

    if (nome === "listar_tabelas") {
      const filtro = typeof args.filtro === "string" && args.filtro.trim() ? args.filtro.trim().slice(0, 60) : undefined;
      const tabelas = await listarTabelas(banco, nivel, filtro);
      item.linhas = tabelas.length;
      return JSON.stringify(tabelas.slice(0, 150));
    }
    if (nome === "ver_colunas") {
      const tabela = String(args.tabela ?? "").trim();
      item.tabela = tabela;
      const colunas = await verColunas(banco, nivel, tabela);
      item.linhas = colunas.length;
      return JSON.stringify(colunas);
    }
    if (nome === "consultar") {
      const sql = String(args.sql ?? "");
      item.sql = sql;
      const r = await consultar(banco, sql, nivel);
      item.sql = r.sql;
      item.linhas = r.total;
      const parte = r.linhas.slice(0, LINHAS_PARA_MODELO);
      const aviso =
        r.total > LINHAS_PARA_MODELO
          ? ` (mostrando ${LINHAS_PARA_MODELO} de ${r.total}${r.total >= 100 ? " ou mais" : ""}; use COUNT/SUM/GROUP BY para totais)`
          : "";
      return `${r.total} linha(s)${aviso}:\n${JSON.stringify(parte)}`;
    }
    throw new Error(`Ferramenta desconhecida: ${nome}`);
  } catch (e) {
    item.erro = (e as Error).message;
    return `Erro: ${item.erro}`;
  }
}

export async function perguntar(
  pergunta: string,
  historico: MensagemHistorico[],
  nivel: number,
): Promise<RespostaAssistente> {
  return naVez(async () => {
    const inicio = Date.now();
    const consultas: ConsultaFeita[] = [];
    const mensagens: MensagemOllama[] = [
      { role: "system", content: instrucoes(nivel) },
      // Só o texto das últimas trocas: o contexto do modelo pequeno é curto.
      ...historico.slice(-6).map<MensagemOllama>((m) => ({
        role: m.papel === "usuario" ? "user" : "assistant",
        content: m.texto.slice(0, 2000),
      })),
      { role: "user", content: pergunta },
    ];

    let erroNaRodada = false;
    let insistencias = 0;
    for (let passo = 0; passo < MAX_PASSOS; passo++) {
      const msg = await chamarOllama(mensagens, true);
      const chamadas = msg.tool_calls?.length ? msg.tool_calls : chamadaNoTexto(msg.content ?? "");
      if (!chamadas?.length) {
        // Modelo pequeno costuma parar em "vou tentar de novo" depois de um erro:
        // manda corrigir e chamar a ferramenta, no máximo duas vezes.
        if (erroNaRodada && insistencias < 2) {
          insistencias++;
          erroNaRodada = false;
          mensagens.push({ role: "assistant", content: msg.content ?? "" });
          mensagens.push({
            role: "user",
            content: "A última consulta deu erro. Corrija o SQL (veja as dicas e os exemplos) e chame a ferramenta agora, antes de responder.",
          });
          continue;
        }
        return { resposta: (msg.content ?? "").trim() || "Não consegui responder.", consultas, modelo: MODELO, ms: Date.now() - inicio };
      }
      mensagens.push({ role: "assistant", content: msg.content ?? "", tool_calls: chamadas });
      erroNaRodada = false;
      for (const c of chamadas) {
        const antes = consultas.length;
        const saida = await executarFerramenta(c.function.name, c.function.arguments, nivel, consultas);
        if (consultas.slice(antes).some((x) => x.erro)) erroNaRodada = true;
        mensagens.push({ role: "tool", tool_name: c.function.name, content: saida });
      }
    }

    // Passou do limite de rodadas: pede a resposta com o que já tem.
    mensagens.push({
      role: "user",
      content: "Responda agora com o que já foi consultado, sem usar mais ferramentas. Se faltou informação, diga o que faltou.",
    });
    const final = await chamarOllama(mensagens, false);
    return {
      resposta: (final.content ?? "").trim() || "Não consegui responder.",
      consultas,
      modelo: MODELO,
      ms: Date.now() - inicio,
    };
  });
}

/**
 * Lê as instruções e as ferramentas em todas as vagas do Ollama (cada vaga
 * guarda o seu próprio começo de conversa já lido). No processador isso leva
 * ~30 s por vaga; depois, cada pergunta só lê o que é novo. Roda no máximo a
 * cada 10 min e nunca enquanto há pergunta em andamento, para não tomar a vaga.
 */
let ultimoAquecimento = 0;
function aquecer(): void {
  if (rodando > 0 || Date.now() - ultimoAquecimento < 10 * 60_000) return;
  ultimoAquecimento = Date.now();
  const corpo = JSON.stringify({
    model: MODELO,
    messages: [{ role: "system", content: instrucoes(2) }, { role: "user", content: "oi" }],
    tools: FERRAMENTAS,
    stream: false,
    keep_alive: MANTER_CARREGADO,
    // Mesmas opções das perguntas: se num_ctx/num_thread mudarem, o Ollama recarrega.
    options: { ...OPCOES_MODELO, num_predict: 1 },
  });
  for (let i = 0; i < MAX_SIMULTANEAS; i++) {
    fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: corpo,
      signal: AbortSignal.timeout(TEMPO_OLLAMA_MS),
    }).catch(() => undefined);
  }
}

/** Situação do Ollama e do modelo, para a tela avisar antes de perguntar. */
export async function situacao(): Promise<{ online: boolean; modelo: string; baixado: boolean; mensagem?: string }> {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(3_000) });
    if (!res.ok) return { online: false, modelo: MODELO, baixado: false, mensagem: `Ollama respondeu ${res.status}.` };
    const corpo = (await res.json()) as { models?: { name: string }[] };
    const nomes = (corpo.models ?? []).map((m) => m.name);
    const baixado = nomes.some((n) => n === MODELO || n === `${MODELO}:latest`);
    // Quem abriu a tela vai perguntar: já carrega o modelo e lê as instruções
    // em cada vaga paralela, para a primeira pergunta não esperar isso.
    if (baixado) aquecer();
    return {
      online: true,
      modelo: MODELO,
      baixado,
      ...(baixado ? {} : { mensagem: `O modelo ${MODELO} ainda não foi baixado (ou está baixando). Em backend/ rode: docker compose up -d ollama-modelo` }),
    };
  } catch {
    return {
      online: false,
      modelo: MODELO,
      baixado: false,
      mensagem: `O Ollama não está rodando em ${OLLAMA_URL}. Em backend/ rode: docker compose up -d ollama ollama-modelo`,
    };
  }
}
