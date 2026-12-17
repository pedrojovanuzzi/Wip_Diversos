import net from "net";
import fs from "fs";
import path from "path";
import MkauthSource from "../database/MkauthSource";

/**
 * OLT EPON de Jacuba (192.168.22.2, CLI com prompt `epon#`).
 *
 * Esta OLT é de outro fabricante que a OLT principal (Onu.ts): os comandos são
 * `show olt <pon> ...` e ela não guarda nome do cliente na ONU. O cliente é
 * descoberto pela tabela de MAC da PON: o MAC do roteador que passa pela ONU
 * é o mesmo `callingstationid` da sessão PPPoE aberta no `radacct` (dá o
 * usuário PPPoE = login do MK-Auth) e, se o cadastro tiver, o `sis_cliente.mac`.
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
const SESSOES = 4;
const CACHE_MS = 60_000;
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
  cliente: ClienteOnu | null;
  /**
   * "agora": achado pelo roteador que passa pela ONU nesta leitura (PPPoE ou
   * MAC do roteador no cadastro); "cadastro": o MAC da própria ONU está no
   * cadastro (vale até com a ONU desligada); "historico": último visto.
   */
  clienteOrigem: "agora" | "cadastro" | "historico" | null;
  clienteVistoEm: string | null;
};

export type LeituraJacuba = {
  atualizadoEm: string;
  pons: { pon: number; total: number; online: number }[];
  onus: OnuJacuba[];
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

    await this.esperar(/Username:\s*$/i, 15_000);
    this.sock.write(LOGIN() + "\r\n");
    await this.esperar(/Password:\s*$/i, 15_000);
    this.sock.write(SENHA() + "\r\n");
    await this.esperar(/epon#|incorrect|fail|invalid/i, 15_000);
    if (!/epon#/.test(this.buffer))
      throw new Error("A OLT Jacuba recusou o usuário/senha.");
  }

  async exec(comando: string, timeout = 60_000): Promise<string> {
    this.buffer = "";
    this.paginasRespondidas = 0;
    this.sock.write(comando + "\r\n");
    await this.esperar(/epon#/, timeout);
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

  private esperar(re: RegExp, timeout: number) {
    return new Promise<void>((resolve, reject) => {
      const inicio = Date.now();
      const tick = setInterval(() => {
        if (re.test(this.buffer)) {
          clearInterval(tick);
          resolve();
        } else if (this.fechada) {
          clearInterval(tick);
          reject(new Error("A OLT Jacuba fechou a conexão."));
        } else if (Date.now() - inicio > timeout) {
          clearInterval(tick);
          reject(new Error("A OLT Jacuba não respondeu a tempo."));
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

/** Tira separadores e espaços do MAC no SQL, para comparar só os 12 dígitos. */
const hexSql = (coluna: string) =>
  `UPPER(REPLACE(REPLACE(REPLACE(REPLACE(TRIM(${coluna}), ':', ''), '-', ''), '.', ''), ' ', ''))`;

/**
 * MAC → cliente pelo cadastro do MK-Auth. Compara com os três campos onde o
 * MAC costuma ser digitado: `mac` (roteador), `mac_serial` e `onu_ont` (ONU).
 * Assim serve tanto para o MAC do roteador quanto para o MAC da própria ONU.
 */
async function clientesPorMac(macs: string[]): Promise<Map<string, ClienteOnu>> {
  const mapa = new Map<string, ClienteOnu>();
  const hex = [...new Set(macs.map((m) => m.replace(/:/g, "")).filter(Boolean))];
  if (hex.length === 0) return mapa;
  const colunas = ["mac", "mac_serial", "onu_ont"];
  const linhas: any[] = await MkauthSource.query(
    `SELECT login, nome, bairro, cli_ativado, bloqueado,
            ${colunas.map((c) => `${hexSql(c)} AS ${c}_hex`).join(", ")}
       FROM sis_cliente
      WHERE ${colunas.map((c) => `${hexSql(c)} IN (?)`).join(" OR ")}
      ORDER BY cli_ativado = 's'`,
    colunas.map(() => hex),
  );
  // Ativos por último: se dois cadastros tiverem o mesmo MAC, fica o ativo.
  for (const l of linhas) {
    const cliente: ClienteOnu = {
      login: l.login,
      nome: l.nome,
      bairro: l.bairro || null,
      ativo: l.cli_ativado === "s",
      bloqueado: l.bloqueado === "sim",
    };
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
    `SELECT login, nome, bairro, cli_ativado, bloqueado FROM sis_cliente WHERE login IN (?)`,
    [[...new Set(logins)]],
  );
  for (const l of linhas)
    mapa.set(l.login, {
      login: l.login,
      nome: l.nome,
      bairro: l.bairro || null,
      ativo: l.cli_ativado === "s",
      bloqueado: l.bloqueado === "sim",
    });
  return mapa;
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

  const onus: OnuJacuba[] = info.map((o) => {
    const k = chave(o.pon, o.onu);
    const op = opticaPorOnu.get(k);
    // O próprio MAC da ONU também aparece na tabela: não é cliente.
    const aprendidos = (macsPorOnu.get(k) || []).filter((m) => m !== o.mac);
    const pppoe = pppoeDaOnu(aprendidos);
    // A sessão PPPoE aberta vale mais que o MAC do cadastro, que fica velho
    // quando o roteador é trocado.
    const peloRoteador =
      (pppoe ? porLoginPppoe.get(pppoe) : undefined) ||
      aprendidos.map((m) => porMac.get(m)).find(Boolean) ||
      null;
    const pelaOnu = peloRoteador ? null : porMac.get(o.mac) || null;
    const cliente = peloRoteador || pelaOnu;
    if (peloRoteador) historico[chaveHistorico(o)] = { login: peloRoteador.login, vistoEm: agora };
    return {
      ...o,
      rx: op?.rx ?? null,
      tx: op?.tx ?? null,
      temperatura: op?.temperatura ?? null,
      voltagem: op?.voltagem ?? null,
      sinal: classificarSinal(op?.rx ?? null),
      macs: aprendidos,
      pppoe,
      cliente,
      clienteOrigem: peloRoteador ? "agora" : pelaOnu ? "cadastro" : null,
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
  deps.gravarHistorico(historico);

  const pons = [...new Set(info.map((o) => o.pon))].sort((a, b) => a - b).map((pon) => {
    const daPon = info.filter((o) => o.pon === pon);
    return { pon, total: daPon.length, online: daPon.filter((o) => o.estado === "online").length };
  });

  return { atualizadoEm: agora, pons, onus };
}

type LeituraPon = { info: OnuInfo[]; optica: OnuOptica[]; macs: MacAprendido[] };

async function lerPon(sessao: SessaoEpon, pon: number): Promise<LeituraPon> {
  const info = parseOnuInfo(await sessao.exec(`show olt ${pon} all-onu-info`));
  if (!info.some((o) => o.estado === "online")) return { info, optica: [], macs: [] };
  const optica = parseOptica(await sessao.exec(`show olt ${pon} optical-online-onu`));
  const macs = parseTabelaMac(await sessao.exec(`show olt ${pon} mac-address-table`), pon);
  return { info, optica, macs };
}

/**
 * A OLT é lenta (por PON: ~5 s a ótica e ~9 s a tabela de MAC); numa sessão só
 * a leitura inteira passava de 90 s e estourava o tempo da tela. Lê as PONs em
 * paralelo, em até SESSOES sessões Telnet (a OLT aceita 5 ao mesmo tempo:
 * deixamos uma livre para quem estiver no terminal). Se uma sessão cair, a PON
 * volta para a fila e outra sessão lê.
 */
async function lerDaOlt(): Promise<LeituraJacuba> {
  const fila = [...PONS];
  const lidas = new Map<number, LeituraPon>();
  let ultimoErro: Error | null = null;

  async function trabalhador() {
    const sessao = new SessaoEpon();
    try {
      await sessao.abrir();
      for (let pon = fila.shift(); pon !== undefined; pon = fila.shift()) {
        try {
          lidas.set(pon, await lerPon(sessao, pon));
        } catch (e) {
          fila.push(pon);
          throw e;
        }
      }
    } catch (e: any) {
      ultimoErro = e;
    } finally {
      sessao.fechar();
    }
  }

  await Promise.all(Array.from({ length: SESSOES }, trabalhador));
  // Sobrou PON (sessões caíram): termina numa sessão só.
  if (fila.length > 0 && lidas.size > 0) await trabalhador();
  if (fila.length > 0) throw ultimoErro || new Error("Não leu todas as PONs da OLT Jacuba.");

  const ordenadas = [...lidas.keys()].sort((a, b) => a - b).map((p) => lidas.get(p)!);
  return await montarLeitura(
    ordenadas.flatMap((l) => l.info),
    ordenadas.flatMap((l) => l.optica),
    ordenadas.flatMap((l) => l.macs),
  );
}

let cache: LeituraJacuba | null = null;
let cacheEm = 0;
let emAndamento: Promise<LeituraJacuba> | null = null;

/**
 * Lê a OLT inteira (todas as PONs com ONU). Guarda por 60 s e não abre duas
 * sessões ao mesmo tempo: quem chegar durante uma leitura espera a mesma.
 */
export async function lerOltJacuba(forcar = false): Promise<LeituraJacuba> {
  if (!forcar && cache && Date.now() - cacheEm < CACHE_MS) return cache;
  if (!emAndamento) {
    emAndamento = lerDaOlt()
      .then((r) => {
        cache = r;
        cacheEm = Date.now();
        return r;
      })
      .finally(() => (emAndamento = null));
  }
  return emAndamento;
}
