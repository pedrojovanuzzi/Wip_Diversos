import net from "net";
import fs from "fs";
import path from "path";
import MkauthSource from "../database/MkauthSource";

/**
 * OLT EPON de Jacuba (192.168.22.2, CLI com prompt `epon#`).
 *
 * Esta OLT é de outro fabricante que a OLT principal (Onu.ts): os comandos são
 * `show olt <pon> ...` e ela não guarda nome do cliente na ONU. A OLT dá dois
 * MACs por ONU: o da própria ONU (`all-onu-info`) e o do roteador atrás dela
 * (`mac-address-table` da PON). O cliente é procurado primeiro por esses dois
 * no cadastro (`sis_cliente.mac`, `tags`, `mac_serial`, `onu_ont`); sem eles,
 * o MAC do roteador é o `callingstationid` da sessão PPPoE aberta no `radacct`
 * (dá o usuário PPPoE = login do MK-Auth).
 * ONU offline não aparece na tabela,
 * então guardamos o último cliente visto em cada ONU (storage/olt-jacuba-clientes.json).
 *
 * Só usa comandos `show`: nada é alterado na OLT.
 */

/**
 * Endereço da OLT. OLT_JACUBA_IP aceita "host" ou "host:porta" (em produção a
 * OLT é alcançada por um IP público com a porta redirecionada, ex.
 * "143.255.135.49:836"); OLT_JACUBA_PORT também vale. Sem porta, 23.
 */
export function enderecoOlt(
  valor = process.env.OLT_JACUBA_IP,
  portaEnv = process.env.OLT_JACUBA_PORT,
): { host: string; porta: number } {
  const bruto = String(valor || "192.168.22.2").trim();
  const m = bruto.match(/^(.+):(\d+)$/);
  const host = m ? m[1] : bruto;
  const porta = Number(m ? m[2] : portaEnv) || 23;
  return { host, porta };
}
const LOGIN = () => process.env.OLT_JACUBA_LOGIN || "admin";
const SENHA = () => process.env.OLT_JACUBA_PASSWORD || "";
const PONS = [1, 2, 3, 4, 5, 6, 7, 8];
/**
 * Máximo de sessões da leitura do sinal. A OLT aceita 5 ao mesmo tempo: uma
 * fica para reler a lista e outra para quem estiver no terminal. Elas abrem
 * uma de cada vez e só enquanto o login der certo (pelo IP público, com
 * redirecionamento de porta, nem sempre cabem várias).
 */
const SESSOES = 3;
/** Depois de uma leitura do sinal com erro, tenta de novo a partir deste tempo. */
const RETENTAR_MS = 30_000;
const CACHE_MS = 60_000;
/** Idade a partir da qual um pedido da lista dispara nova leitura do sinal. */
const SINAL_MS = 5 * 60_000;
const ARQUIVO_HISTORICO = path.resolve(
  __dirname,
  "../../storage/olt-jacuba-clientes.json",
);

// ---------------------------------------------------------------- tipos

export type OnuInfo = {
  pon: number;
  onu: number;
  mac: string;
  estado: string;
  versao: string;
};

export type OnuOptica = {
  pon: number;
  onu: number;
  voltagem: number;
  tx: number;
  rx: number;
  bias: number;
  temperatura: number;
};

export type MacAprendido = { pon: number; onu: number; mac: string };

export type ClienteOnu = {
  login: string;
  nome: string;
  bairro: string | null;
  ativo: boolean;
  bloqueado: boolean;
  /** Caixa hermética/CTO e porta do splitter do cadastro. */
  caixa?: string | null;
  splitter?: string | null;
  /** PON da Porta OLT do cadastro ("3004" → 4); null se for de outra OLT ou vazia. */
  ponCadastro?: number | null;
};

/** Cliente do cadastro com porta_olt desta OLT (prefixo + PON), para comparar com as ONUs da PON. */
export type ClienteDaPon = ClienteOnu & {
  pon: number;
  caixa: string | null;
  splitter: string | null;
  /** MACs das sessões PPPoE abertas agora com o login do cliente. */
  macsSessao: string[];
  /** ONU onde o cliente foi achado nesta leitura, "pon/onu" (pode ser de outra PON); null: compare pela caixa/splitter. */
  onu: string | null;
};

export type OnuJacuba = OnuInfo & {
  rx: number | null;
  tx: number | null;
  temperatura: number | null;
  voltagem: number | null;
  sinal: "bom" | "atencao" | "critico" | null;
  macs: string[];
  /** Usuário PPPoE com sessão aberta agora de um MAC que passa pela ONU. */
  pppoe: string | null;
  /** MAC do roteador (aprendido na ONU) que achou o cliente no cadastro. */
  macRoteador: string | null;
  cliente: ClienteOnu | null;
  /**
   * Na ordem em que são tentados: "cadastro": o MAC da própria ONU está no
   * cadastro (vale até com a ONU desligada); "roteador": o MAC do roteador que
   * passa pela ONU está no cadastro; "agora": sessão PPPoE aberta agora de um
   * MAC que passa pela ONU; "porta": cliente com porta_olt desta PON cuja
   * sessão PPPoE aberta vem de um MAC que passa pela ONU; "historico": último visto.
   */
  clienteOrigem: "cadastro" | "roteador" | "agora" | "porta" | "historico" | null;
  clienteVistoEm: string | null;
};

export type LeituraJacuba = {
  atualizadoEm: string;
  pons: { pon: number; total: number; online: number; sinalEm?: string | null }[];
  onus: OnuJacuba[];
  /** Clientes do cadastro de cada PON (porta_olt), com caixa/splitter e a ONU em que foram achados. */
  cadastroPorPon?: Record<number, ClienteDaPon[]>;
  /** Leitura do sinal e da tabela de MAC em segundo plano: a tela consulta de novo enquanto `lendo`. */
  sinal?: {
    lendo: boolean;
    ponsLidas: number;
    ponsTotal: number;
    lidoEm: string | null;
    erro: string | null;
  };
};

// ---------------------------------------------------------------- parsers

/** MAC em maiúsculas com ":" (aceita "80-14-a8-..", "80:14:A8:.." ou "8014a8.."). */
export function normalizarMac(mac: string | null | undefined): string {
  const hex = String(mac || "").replace(/[^0-9a-f]/gi, "").toUpperCase();
  if (hex.length !== 12) return "";
  return hex.match(/.{2}/g)!.join(":");
}

/** Tira escapes de terminal e o aviso de paginação, que gruda na linha seguinte. */
export function limparSaida(texto: string): string {
  return texto
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/\[\d+D/g, "")
    .replace(/\0/g, "")
    .replace(/Press any key to continue \(Q to quit\)\s*/g, "\n")
    .replace(/\r/g, "");
}

/** `show olt N all-onu-info`: Port  ONU  MAC  State  Software-Ver  Template */
export function parseOnuInfo(texto: string): OnuInfo[] {
  const lista: OnuInfo[] = [];
  for (const linha of limparSaida(texto).split("\n")) {
    const m = linha.match(
      /^\s*(\d+)\s+(\d+)\s+((?:[0-9a-f]{2}-){5}[0-9a-f]{2})\s+(\S+)\s+(.*?)\s*\d+\(\w+\)\s*$/i,
    );
    if (!m) continue;
    lista.push({
      pon: Number(m[1]),
      onu: Number(m[2]),
      mac: normalizarMac(m[3]),
      estado: m[4].toLowerCase(),
      versao: m[5].trim(),
    });
  }
  return lista;
}

/** `show olt N optical-online-onu`: PON ONU Voltage Tx Rx bias Temperature */
export function parseOptica(texto: string): OnuOptica[] {
  const lista: OnuOptica[] = [];
  const num = "(-?\\d+(?:\\.\\d+)?)";
  const re = new RegExp(`^\\s*(\\d+)\\s+(\\d+)\\s+${num}\\s+${num}\\s+${num}\\s+${num}\\s+${num}\\s*$`);
  for (const linha of limparSaida(texto).split("\n")) {
    const m = linha.match(re);
    if (!m) continue;
    lista.push({
      pon: Number(m[1]),
      onu: Number(m[2]),
      voltagem: Number(m[3]),
      tx: Number(m[4]),
      rx: Number(m[5]),
      bias: Number(m[6]),
      temperatura: Number(m[7]),
    });
  }
  return lista;
}

/** `show olt N mac-address-table`: Index  MAC  ONU  VID  Aging */
export function parseTabelaMac(texto: string, pon: number): MacAprendido[] {
  const lista: MacAprendido[] = [];
  for (const linha of limparSaida(texto).split("\n")) {
    const m = linha.match(
      /^\s*\d+\s+((?:[0-9a-f]{2}:){5}[0-9a-f]{2})\s+(\d+)\s+\d+\s+\d+\s*$/i,
    );
    if (!m) continue;
    lista.push({ pon, onu: Number(m[2]), mac: normalizarMac(m[1]) });
  }
  return lista;
}

/** Faixas para EPON (sensibilidade da ONU por volta de -27 dBm). */
export function classificarSinal(rx: number | null): OnuJacuba["sinal"] {
  if (rx === null || Number.isNaN(rx)) return null;
  if (rx < -27 || rx > -8) return "critico";
  if (rx < -25) return "atencao";
  return "bom";
}

// ---------------------------------------------------------------- telnet

/**
 * Sessão Telnet crua: a OLT pagina com "Press any key" e manda alarmes
 * (EVT_OAM_ALERT) a qualquer momento, então cada comando termina quando o
 * próximo `epon#` aparece, não quando a saída "parece" completa.
 */
class SessaoEpon {
  private sock!: net.Socket;
  private buffer = "";
  private fechada = false;
  private paginasRespondidas = 0;

  async abrir() {
    if (!SENHA()) throw new Error("OLT_JACUBA_PASSWORD não configurada no .env.");
    const { host, porta } = enderecoOlt();
    const onde = `${host}:${porta}`;
    this.sock = net.connect(porta, host);
    this.sock.setTimeout(90_000);
    this.sock.on("data", (d) => this.receber(d));
    this.sock.on("close", () => (this.fechada = true));
    this.sock.on("timeout", () => this.sock.destroy());
    // Sem o "close" e o prazo aqui, uma OLT que não completa a conexão deixava
    // a promessa pendurada para sempre (e todas as leituras seguintes esperando).
    await new Promise<void>((resolve, reject) => {
      const prazo = setTimeout(() => {
        this.sock.destroy();
        reject(new Error(`Sem conexão com a OLT Jacuba (${onde}).`));
      }, 15_000);
      this.sock.once("connect", () => {
        clearTimeout(prazo);
        resolve();
      });
      this.sock.once("error", (e) => {
        clearTimeout(prazo);
        reject(new Error(`Sem conexão com a OLT Jacuba (${onde}): ${e.message}`));
      });
      this.sock.once("close", () => {
        clearTimeout(prazo);
        reject(new Error(`A OLT Jacuba fechou a conexão (${onde}).`));
      });
    });
    this.sock.on("error", () => (this.fechada = true));

    await this.esperar(/Username:\s*$/i, 30_000, "o pedido de Username");
    this.sock.write(LOGIN() + "\r\n");
    await this.esperar(/Password:\s*$/i, 30_000, "o pedido de Password");
    this.sock.write(SENHA() + "\r\n");
    await this.esperar(/epon#|incorrect|fail|invalid/i, 30_000, "o login (prompt epon#)");
    if (!/epon#/.test(this.buffer))
      throw new Error("A OLT Jacuba recusou o usuário/senha.");
  }

  async exec(comando: string, timeout = 120_000): Promise<string> {
    this.buffer = "";
    this.paginasRespondidas = 0;
    this.sock.write(comando + "\r\n");
    await this.esperar(/epon#/, timeout, `"${comando}"`);
    return this.buffer;
  }

  fechar() {
    if (!this.sock) return;
    try {
      this.sock.write("exit\r\n");
    } catch {
      /* já fechou */
    }
    this.sock.end();
    setTimeout(() => this.sock.destroy(), 1000).unref();
  }

  private receber(dados: Buffer) {
    // Negociação Telnet (IAC): recusa tudo e tira os bytes da saída.
    const limpos: number[] = [];
    for (let i = 0; i < dados.length; i++) {
      if (dados[i] === 255) {
        const cmd = dados[i + 1];
        const opt = dados[i + 2];
        if (cmd === 253) this.sock.write(Buffer.from([255, 252, opt]));
        if (cmd === 251) this.sock.write(Buffer.from([255, 254, opt]));
        i += cmd >= 251 && cmd <= 254 ? 2 : 1;
        continue;
      }
      limpos.push(dados[i]);
    }
    this.buffer += Buffer.from(limpos).toString("latin1");
    // Uma resposta (espaço) por aviso de paginação, nem mais nem menos.
    const avisos = (this.buffer.match(/Press any key to continue/gi) || []).length;
    while (this.paginasRespondidas < avisos) {
      this.paginasRespondidas++;
      this.sock.write(" ");
    }
  }

  /** `oque` entra na mensagem de erro, para saber onde a OLT parou de responder. */
  private esperar(re: RegExp, timeout: number, oque: string) {
    return new Promise<void>((resolve, reject) => {
      const inicio = Date.now();
      const tick = setInterval(() => {
        if (re.test(this.buffer)) {
          clearInterval(tick);
          resolve();
        } else if (this.fechada) {
          clearInterval(tick);
          reject(new Error(`A OLT Jacuba fechou a conexão esperando ${oque}.`));
        } else if (Date.now() - inicio > timeout) {
          clearInterval(tick);
          reject(new Error(`A OLT Jacuba não respondeu a tempo (esperando ${oque} por ${timeout / 1000} s).`));
        }
      }, 100);
    });
  }
}

// ---------------------------------------------------------------- histórico

type Historico = Record<
  string,
  { login: string; vistoEm: string }
>; // chave: "pon/onu|MAC-da-ONU"

function lerHistorico(): Historico {
  try {
    return JSON.parse(fs.readFileSync(ARQUIVO_HISTORICO, "utf8"));
  } catch {
    return {};
  }
}

function gravarHistorico(h: Historico) {
  try {
    fs.mkdirSync(path.dirname(ARQUIVO_HISTORICO), { recursive: true });
    fs.writeFileSync(ARQUIVO_HISTORICO, JSON.stringify(h, null, 1));
  } catch (e: any) {
    console.error("OLT Jacuba: não gravou o histórico:", e?.message);
  }
}

const chaveHistorico = (o: OnuInfo) => `${o.pon}/${o.onu}|${o.mac}`;

// ---------------------------------------------------------------- MK-Auth

/** Campos do cliente lidos do sis_cliente (com CTO, splitter e a PON da Porta OLT). */
const CAMPOS_CLIENTE = "login, nome, bairro, cli_ativado, bloqueado, porta_olt, caixa_herm, porta_splitter";

function paraCliente(l: any): ClienteOnu {
  return {
    login: l.login,
    nome: l.nome,
    bairro: l.bairro || null,
    ativo: l.cli_ativado === "s",
    bloqueado: l.bloqueado === "sim",
    caixa: String(l.caixa_herm || "").trim() || null,
    splitter: String(l.porta_splitter || "").trim() || null,
    ponCadastro: ponDaPorta(l.porta_olt),
  };
}

/** Tira separadores e espaços do MAC no SQL, para comparar só os 12 dígitos. */
const hexSql = (coluna: string) =>
  `UPPER(REPLACE(REPLACE(REPLACE(REPLACE(TRIM(${coluna}), ':', ''), '-', ''), '.', ''), ' ', ''))`;

/**
 * MAC → cliente pelo cadastro do MK-Auth. Compara com os campos onde o MAC
 * costuma ser digitado: `mac` (roteador), `tags` (onde o resto do sistema
 * guarda o SN/MAC da ONU, ver ClientAnalytics.ts), `mac_serial` e `onu_ont`.
 * Assim serve tanto para o MAC do roteador quanto para o MAC da própria ONU.
 */
async function clientesPorMac(macs: string[]): Promise<Map<string, ClienteOnu>> {
  const mapa = new Map<string, ClienteOnu>();
  const hex = [...new Set(macs.map((m) => m.replace(/:/g, "")).filter(Boolean))];
  if (hex.length === 0) return mapa;
  const colunas = ["mac", "tags", "mac_serial", "onu_ont"];
  const linhas: any[] = await MkauthSource.query(
    `SELECT ${CAMPOS_CLIENTE},
            ${colunas.map((c) => `${hexSql(c)} AS ${c}_hex`).join(", ")}
       FROM sis_cliente
      WHERE ${colunas.map((c) => `${hexSql(c)} IN (?)`).join(" OR ")}
      ORDER BY cli_ativado = 's'`,
    colunas.map(() => hex),
  );
  // Ativos por último: se dois cadastros tiverem o mesmo MAC, fica o ativo.
  for (const l of linhas) {
    const cliente = paraCliente(l);
    for (const c of colunas) {
      const mac = normalizarMac(l[`${c}_hex`]);
      if (mac && hex.includes(mac.replace(/:/g, ""))) mapa.set(mac, cliente);
    }
  }
  return mapa;
}

/**
 * MAC → usuário PPPoE das sessões abertas no radacct. Só sessões abertas
 * (`acctstoptime IS NULL`, coluna com índice): o radacct inteiro é enorme.
 * O MikroTik grava o MAC como "AA:BB:..", mas aceitamos outras grafias.
 */
async function pppoePorMac(macs: string[]): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  const variantes = [
    ...new Set(
      macs
        .filter(Boolean)
        .flatMap((m) => [m, m.toLowerCase(), m.replace(/:/g, "-"), m.replace(/:/g, "-").toLowerCase()]),
    ),
  ];
  if (variantes.length === 0) return mapa;
  const linhas: any[] = await MkauthSource.query(
    `SELECT username, callingstationid
       FROM radacct
      WHERE acctstoptime IS NULL AND callingstationid IN (?)
      ORDER BY acctstarttime`,
    [variantes],
  );
  // Ordem crescente: se o mesmo MAC tiver duas sessões abertas, fica a mais nova.
  for (const l of linhas) {
    const mac = normalizarMac(l.callingstationid);
    if (mac && l.username) mapa.set(mac, String(l.username));
  }
  return mapa;
}

async function clientesPorLogin(logins: string[]): Promise<Map<string, ClienteOnu>> {
  const mapa = new Map<string, ClienteOnu>();
  if (logins.length === 0) return mapa;
  const linhas: any[] = await MkauthSource.query(
    `SELECT ${CAMPOS_CLIENTE} FROM sis_cliente WHERE login IN (?)`,
    [[...new Set(logins)]],
  );
  for (const l of linhas) mapa.set(l.login, paraCliente(l));
  return mapa;
}

// ---------------------------------------------------------------- porta_olt

/**
 * Prefixo do porta_olt dos clientes desta OLT: no MK-Auth a porta é "30" + PON
 * com 2 dígitos ("3002" = PON 2). As placas da OLT Arealva são 11 a 15, então
 * não há confusão. Configurável por OLT_JACUBA_PREFIXO_PORTA.
 */
const PREFIXO_PORTA = () => (process.env.OLT_JACUBA_PREFIXO_PORTA || "30").trim();

/** porta_olt → PON desta OLT ("3002" → 2), ou null se for de outra OLT. */
export function ponDaPorta(portaOlt: string | null | undefined, prefixo = PREFIXO_PORTA()): number | null {
  const d = String(portaOlt || "").replace(/\D/g, "");
  if (!prefixo || d.length !== prefixo.length + 2 || !d.startsWith(prefixo)) return null;
  const pon = Number(d.slice(prefixo.length));
  return PONS.includes(pon) ? pon : null;
}

let cadastroCache: { em: number; dados: Promise<Map<number, ClienteDaPon[]>> } | null = null;

/**
 * Clientes ativos do cadastro com porta_olt desta OLT, por PON, com as sessões
 * PPPoE abertas de cada um (MAC do roteador). Guardado por 60 s.
 */
function cadastroPorPon(): Promise<Map<number, ClienteDaPon[]>> {
  if (cadastroCache && Date.now() - cadastroCache.em < CACHE_MS) return cadastroCache.dados;
  const dados = (async () => {
    const prefixo = PREFIXO_PORTA();
    const linhas: any[] = await MkauthSource.query(
      `SELECT ${CAMPOS_CLIENTE}
         FROM sis_cliente
        WHERE cli_ativado = 's' AND REPLACE(TRIM(porta_olt), ' ', '') LIKE ?`,
      [`${prefixo}%`],
    );
    const clientes: ClienteDaPon[] = [];
    for (const l of linhas) {
      const pon = ponDaPorta(l.porta_olt, prefixo);
      if (!pon) continue;
      const c = paraCliente(l);
      clientes.push({ ...c, pon, caixa: c.caixa ?? null, splitter: c.splitter ?? null, macsSessao: [], onu: null });
    }
    const sessoes: any[] = clientes.length
      ? await MkauthSource.query(
          `SELECT username, callingstationid FROM radacct
            WHERE acctstoptime IS NULL AND username IN (?)`,
          [clientes.map((c) => c.login)],
        )
      : [];
    const macsPorLogin = new Map<string, string[]>();
    for (const sessao of sessoes) {
      const mac = normalizarMac(sessao.callingstationid);
      if (mac) macsPorLogin.set(sessao.username, [...(macsPorLogin.get(sessao.username) || []), mac]);
    }
    const porPon = new Map<number, ClienteDaPon[]>();
    for (const c of clientes) {
      c.macsSessao = macsPorLogin.get(c.login) || [];
      porPon.set(c.pon, [...(porPon.get(c.pon) || []), c]);
    }
    return porPon;
  })();
  cadastroCache = { em: Date.now(), dados };
  dados.catch(() => (cadastroCache = null));
  return dados;
}

/**
 * Compara as ONUs com os clientes do cadastro desta OLT (Porta OLT "30" + PON):
 * o cliente da PON cuja sessão PPPoE aberta vem de um MAC aprendido na ONU é
 * dela. Vale só o cadastro: cliente cuja Porta OLT diz outra PON não fica numa
 * ONU desta (nem pelo PPPoE de agora nem pelo histórico), a não ser que tenha
 * sido achado pelo MAC da ONU ou do roteador no cadastro; sem Porta OLT desta
 * OLT, fica como veio. Dá CTO/splitter a todo cliente achado e devolve, por
 * PON do cadastro, a lista com a ONU de cada um ("pon/onu"; null = comparar
 * pela caixa/splitter). Muda `onus` no lugar. Separado para teste.
 */
export function casarPorPorta(
  onus: OnuJacuba[],
  porPon: Map<number, ClienteDaPon[]>,
): Record<number, ClienteDaPon[]> {
  const copias = new Map<number, ClienteDaPon[]>();
  for (const [pon, lista] of porPon) copias.set(pon, lista.map((c) => ({ ...c, onu: null })));
  const todos = [...copias.values()].flat();
  const porLogin = new Map(todos.map((c) => [c.login, c]));
  const porMacSessao = new Map<string, ClienteDaPon>();
  for (const c of todos) for (const m of c.macsSessao) porMacSessao.set(`${c.pon}|${m}`, c);

  for (const o of onus) {
    // Achado pelo MAC da ONU ou do roteador no cadastro fica, mesmo com a Porta
    // OLT de outra PON: o MAC é mais firme que a porta digitada.
    const peloMac = o.clienteOrigem === "cadastro" || o.clienteOrigem === "roteador";
    if (o.cliente && !peloMac) {
      const ponCadastro = porLogin.get(o.cliente.login)?.pon ?? o.cliente.ponCadastro;
      if (ponCadastro != null && ponCadastro !== o.pon) {
        o.cliente = null;
        o.pppoe = null;
        o.clienteOrigem = null;
        o.clienteVistoEm = null;
      }
    }
    if (!o.cliente || o.clienteOrigem === "historico") {
      const achado = o.macs.map((m) => porMacSessao.get(`${o.pon}|${m}`)).find(Boolean);
      if (achado) {
        const { pon: _pon, macsSessao: _m, onu: _o, ...cliente } = achado;
        o.cliente = cliente;
        o.pppoe = o.pppoe || achado.login;
        o.clienteOrigem = "porta";
        o.clienteVistoEm = null;
      }
    }
    const c = o.cliente ? porLogin.get(o.cliente.login) : undefined;
    if (c && o.cliente) {
      o.cliente = {
        ...o.cliente,
        caixa: o.cliente.caixa ?? c.caixa,
        splitter: o.cliente.splitter ?? c.splitter,
        ponCadastro: c.pon,
      };
      if (o.clienteOrigem !== "historico" || c.onu === null) c.onu = `${o.pon}/${o.onu}`;
    }
  }

  const num = (v: string | null) => Number(String(v || "").replace(/\D/g, "")) || 0;
  const resultado: Record<number, ClienteDaPon[]> = {};
  for (const [pon, lista] of copias)
    resultado[pon] = lista.sort(
      (a, b) => num(a.caixa) - num(b.caixa) || num(a.splitter) - num(b.splitter) || a.nome.localeCompare(b.nome),
    );
  return resultado;
}

// ---------------------------------------------------------------- leitura

/** Junta o que veio da OLT com o MK-Auth e o histórico. Separado para teste. */
export async function montarLeitura(
  info: OnuInfo[],
  optica: OnuOptica[],
  macs: MacAprendido[],
  deps = { clientesPorMac, pppoePorMac, clientesPorLogin, lerHistorico, gravarHistorico },
): Promise<LeituraJacuba> {
  const agora = new Date().toISOString();
  const chave = (pon: number, onu: number) => `${pon}/${onu}`;
  const opticaPorOnu = new Map(optica.map((o) => [chave(o.pon, o.onu), o]));
  const macsPorOnu = new Map<string, string[]>();
  for (const m of macs) {
    const k = chave(m.pon, m.onu);
    macsPorOnu.set(k, [...(macsPorOnu.get(k) || []), m.mac]);
  }

  const todosMacs = macs.map((m) => m.mac);
  const [porMac, pppoeDoMac] = await Promise.all([
    // MACs dos roteadores e das próprias ONUs (estas, até desligadas).
    deps.clientesPorMac([...todosMacs, ...info.map((o) => o.mac)]),
    deps.pppoePorMac(todosMacs),
  ]);
  // Usuário PPPoE de cada ONU (o MAC da própria ONU fica de fora logo abaixo).
  const pppoeDaOnu = (aprendidos: string[]) =>
    aprendidos.map((m) => pppoeDoMac.get(m)).find(Boolean) || null;
  const porLoginPppoe = await deps.clientesPorLogin([...new Set(pppoeDoMac.values())]);
  const historico = deps.lerHistorico();
  let mudouHistorico = false;

  const onus: OnuJacuba[] = info.map((o) => {
    const k = chave(o.pon, o.onu);
    const op = opticaPorOnu.get(k);
    // O próprio MAC da ONU também aparece na tabela: não é cliente.
    const aprendidos = (macsPorOnu.get(k) || []).filter((m) => m !== o.mac);
    const pppoe = pppoeDaOnu(aprendidos);
    // Os dois MACs que a OLT dá vêm primeiro no cadastro: o da própria ONU
    // (vale até com ela desligada) e o do roteador atrás dela. Só sem nenhum
    // dos dois no cadastro é que vale a sessão PPPoE aberta do roteador.
    const pelaOnu = porMac.get(o.mac) || null;
    const macRoteador = pelaOnu ? undefined : aprendidos.find((m) => porMac.has(m));
    const peloMacRoteador = macRoteador ? porMac.get(macRoteador)! : null;
    const peloPppoe =
      pelaOnu || peloMacRoteador ? null : (pppoe ? porLoginPppoe.get(pppoe) : undefined) || null;
    const peloRoteador = peloMacRoteador || peloPppoe;
    const cliente = pelaOnu || peloRoteador;
    // A tela consulta a cada 8 s enquanto lê o sinal: só regrava o histórico
    // quando o cliente muda ou a última visita tem mais de 1 min.
    const h = historico[chaveHistorico(o)];
    if (peloRoteador && (h?.login !== peloRoteador.login || Date.parse(agora) - Date.parse(h.vistoEm) > CACHE_MS)) {
      historico[chaveHistorico(o)] = { login: peloRoteador.login, vistoEm: agora };
      mudouHistorico = true;
    }
    return {
      ...o,
      rx: op?.rx ?? null,
      tx: op?.tx ?? null,
      temperatura: op?.temperatura ?? null,
      voltagem: op?.voltagem ?? null,
      sinal: classificarSinal(op?.rx ?? null),
      macs: aprendidos,
      pppoe,
      macRoteador: macRoteador || null,
      cliente,
      clienteOrigem: pelaOnu ? "cadastro" : peloMacRoteador ? "roteador" : peloPppoe ? "agora" : null,
      clienteVistoEm: peloRoteador ? agora : null,
    };
  });

  // ONU sem cliente agora (offline, roteador desligado): usa o último visto.
  const faltando = onus.filter((o) => !o.cliente && historico[chaveHistorico(o)]);
  const porLogin = await deps.clientesPorLogin(
    faltando.map((o) => historico[chaveHistorico(o)].login),
  );
  for (const o of faltando) {
    const h = historico[chaveHistorico(o)];
    const c = porLogin.get(h.login);
    if (!c) continue;
    o.cliente = c;
    o.clienteOrigem = "historico";
    o.clienteVistoEm = h.vistoEm;
  }
  if (mudouHistorico) deps.gravarHistorico(historico);

  const pons = [...new Set(info.map((o) => o.pon))].sort((a, b) => a - b).map((pon) => {
    const daPon = info.filter((o) => o.pon === pon);
    return { pon, total: daPon.length, online: daPon.filter((o) => o.estado === "online").length };
  });

  return { atualizadoEm: agora, pons, onus };
}

/**
 * A lista (`show olt N all-onu-info`, ~0,4 s por PON) volta sozinha, em
 * poucos segundos. A parte lenta (por PON: ~5 s a ótica e ~9 s a tabela de
 * MAC, que dá o cliente) é lida em segundo plano, em SESSOES sessões
 * paralelas, e vai aparecendo na tela. A PON aberta na tela passa para a
 * frente da fila. Se uma sessão cair, a PON volta para a fila.
 */

let lista: { em: number; info: OnuInfo[] } | null = null;
let listaEmAndamento: Promise<OnuInfo[]> | null = null;
/** Ótica e tabela de MAC de cada PON já lida. */
const lidasPorPon = new Map<number, { em: number; optica: OnuOptica[]; macs: MacAprendido[] }>();
let varredura: { fila: number[]; ponsTotal: number; ponsLidas: number } | null = null;
let ultimaVarredura: { fim: number; erro: string | null } | null = null;

/** Abre uma sessão, roda `fazer` e fecha. */
async function comSessao<T>(fazer: (s: SessaoEpon) => Promise<T>): Promise<T> {
  const sessao = new SessaoEpon();
  try {
    await sessao.abrir();
    return await fazer(sessao);
  } finally {
    sessao.fechar();
  }
}

function lerLista(): Promise<OnuInfo[]> {
  if (!listaEmAndamento) {
    listaEmAndamento = comSessao(async (sessao) => {
      const info: OnuInfo[] = [];
      for (const pon of PONS) info.push(...parseOnuInfo(await sessao.exec(`show olt ${pon} all-onu-info`)));
      return info;
    })
      .then((info) => {
        lista = { em: Date.now(), info };
        return info;
      })
      .finally(() => (listaEmAndamento = null));
  }
  return listaEmAndamento;
}

/** Lista de ONUs. Com mais de 60 s devolve a que tem e relê por trás; só `forcar` espera. */
async function onusDaOlt(forcar: boolean): Promise<OnuInfo[]> {
  if (!forcar && lista) {
    if (Date.now() - lista.em > CACHE_MS && !listaEmAndamento)
      lerLista().catch((e) => console.error("OLT Jacuba: lista:", e?.message || e));
    return lista.info;
  }
  return lerLista();
}

function iniciarVarredura(info: OnuInfo[], primeira?: number) {
  if (varredura) return;
  const fila = [...new Set(info.filter((o) => o.estado === "online").map((o) => o.pon))].sort((a, b) => a - b);
  if (primeira && fila.includes(primeira)) fila.splice(fila.indexOf(primeira), 1), fila.unshift(primeira);
  const atual = { fila, ponsTotal: fila.length, ponsLidas: 0 };
  varredura = atual;
  let ultimoErro: Error | null = null;

  const sessoes: Promise<unknown>[] = [];
  // Cada sessão, depois de logar, abre a próxima (até SESSOES): se o login de
  // uma falhar, a leitura segue só com as que já abriram.
  const abrirSessao = () => {
    sessoes.push(trabalhador(() => {
      if (sessoes.length < SESSOES && atual.fila.length > 1) abrirSessao();
    }));
  };
  const trabalhador = (logou: () => void = () => {}) =>
    comSessao(async (sessao) => {
      logou();
      for (let pon = atual.fila.shift(); pon !== undefined; pon = atual.fila.shift()) {
        try {
          const optica = parseOptica(await sessao.exec(`show olt ${pon} optical-online-onu`));
          const macs = parseTabelaMac(await sessao.exec(`show olt ${pon} mac-address-table`), pon);
          lidasPorPon.set(pon, { em: Date.now(), optica, macs });
        } catch (e) {
          atual.fila.unshift(pon);
          throw e;
        }
        atual.ponsLidas++;
      }
    }).catch((e) => (ultimoErro = e));

  abrirSessao();
  (async () => {
    // A lista cresce enquanto as sessões logam: espera todas, inclusive as abertas depois.
    for (let i = 0; i < sessoes.length; i++) await sessoes[i];
  })()
    .then(async () => {
      // Sobrou PON (sessões caíram): termina numa sessão só.
      if (atual.fila.length > 0 && atual.ponsLidas > 0) await trabalhador();
      if (atual.fila.length > 0) throw ultimoErro || new Error("Não leu todas as PONs da OLT Jacuba.");
      ultimaVarredura = { fim: Date.now(), erro: null };
    })
    .catch((e: any) => {
      console.error("OLT Jacuba: leitura do sinal:", e?.message || e);
      ultimaVarredura = { fim: Date.now(), erro: e?.message || "Falha ao ler o sinal." };
    })
    .finally(() => (varredura = null));
}

/**
 * Lista todas as ONUs com o sinal e o cliente das PONs já lidas. Dispara a
 * leitura do sinal se a última tiver mais de 5 min (ou com `forcar`); a PON
 * `prioridade` (a aberta na tela) é lida primeiro.
 */
export async function lerOltJacuba(forcar = false, prioridade?: number): Promise<LeituraJacuba> {
  const info = await onusDaOlt(forcar);
  const prio = prioridade && PONS.includes(prioridade) ? prioridade : undefined;
  const idade = ultimaVarredura ? Date.now() - ultimaVarredura.fim : Infinity;
  if (!varredura && (forcar || idade > SINAL_MS || (ultimaVarredura?.erro && idade > RETENTAR_MS))) {
    iniciarVarredura(info, prio);
  } else if (prio) {
    const lida = lidasPorPon.get(prio);
    if (varredura) {
      const i = varredura.fila.indexOf(prio);
      if (i > 0) varredura.fila.unshift(...varredura.fila.splice(i, 1));
    } else if (!lida || Date.now() - lida.em > SINAL_MS) {
      iniciarVarredura(info, prio);
    }
  }

  const lidas = [...lidasPorPon.values()];
  const [leitura, porPon] = await Promise.all([
    montarLeitura(
    info,
    // ONU que caiu depois da última leitura não mostra o sinal velho.
    lidas.flatMap((l) => l.optica).filter((op) => info.some((o) => o.pon === op.pon && o.onu === op.onu && o.estado === "online")),
    lidas.flatMap((l) => l.macs),
    ),
    cadastroPorPon(),
  ]);
  const cadastro = casarPorPorta(leitura.onus, porPon);
  // Cliente achado pela porta também entra no histórico (ONU desligada mostra o último visto).
  const achadosPorPorta = leitura.onus.filter((o) => o.clienteOrigem === "porta" && o.cliente);
  if (achadosPorPorta.length) {
    const historico = lerHistorico();
    let mudou = false;
    for (const o of achadosPorPorta) {
      const h = historico[chaveHistorico(o)];
      if (h?.login !== o.cliente!.login || Date.now() - Date.parse(h.vistoEm) > CACHE_MS) {
        historico[chaveHistorico(o)] = { login: o.cliente!.login, vistoEm: new Date().toISOString() };
        mudou = true;
      }
    }
    if (mudou) gravarHistorico(historico);
  }
  const iso = (n: number | undefined) => (n ? new Date(n).toISOString() : null);
  return {
    ...leitura,
    atualizadoEm: new Date(lista?.em || Date.now()).toISOString(),
    pons: leitura.pons.map((p) => ({ ...p, sinalEm: iso(lidasPorPon.get(p.pon)?.em) })),
    cadastroPorPon: cadastro,
    sinal: {
      lendo: !!varredura,
      ponsLidas: varredura?.ponsLidas ?? 0,
      ponsTotal: varredura?.ponsTotal ?? 0,
      lidoEm: iso(ultimaVarredura?.fim),
      erro: varredura ? null : ultimaVarredura?.erro ?? null,
    },
  };
}
