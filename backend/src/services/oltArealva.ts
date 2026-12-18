import net from "net";
import fs from "fs";
import path from "path";
import MkauthSource from "../database/MkauthSource";

/**
 * OLT GPON de Arealva (Fiberhome, 172.16.255.2, a mesma de Onu.ts), só leitura.
 *
 * A CLI tem prompt `Admin\onu#` depois do `en`. São 5 placas (slot 11 a 15),
 * ~60 PONs e ~2.500 ONUs.
 * - `onu> show authorization slot all pon all`: todas as ONUs (slot/pon/onu,
 *   modelo, SN e se está up/dn) em ~10 s. É o que a tela espera.
 * - O sinal é lido em segundo plano e vai aparecendo, ONU por ONU
 *   (`onu> show optic_module`, ~0,35 s cada): "RECV POWER" é o que a ONU
 *   recebe (o sinal que o técnico confere) e "OLT RECV POWER" o que a OLT
 *   recebe dela. O `card> show optic_module_para` da PON inteira é mais
 *   rápido, mas só traz o que a OLT recebe (ex. ONU 11/3/21: -29,87 ali e
 *   -24,43 na ONU), e a placa do slot 14 nem tem (erro -19). Numa sessão só:
 *   várias em paralelo disputam a CPU da OLT e ficam mais lentas (até o login
 *   de outra sessão estoura o tempo). A OLT inteira leva uns 14 min, a PON
 *   aberta na tela vai na frente, e é relida 5 min depois da última leitura.
 *
 * O cliente vem do SN da ONU no cadastro do MK-Auth: campo tags (onde o resto
 * do sistema guarda o SN, ver ClientAnalytics.ts), mac_serial, onu_ont ou mac;
 * no slot 14, placa EPON, o "SN" é o MAC da ONU. Ao pedir "identificar
 * clientes" de uma PON, lemos de cada ONU online a WAN (`show wan_info`, ~0,15 s)
 * e, se ela estiver em bridge (sem WAN), o MAC do roteador atrás dela
 * (`show mac_list ... port 1`, ~0,2 s; a placa EPON não responde a esse
 * comando). O IP da WAN PPPoE (framedipaddress) ou o MAC do roteador
 * (callingstationid) dá o usuário pela sessão aberta no radacct; o MAC do
 * roteador também vale no campo mac do cadastro. Sem nada disso, vale o número
 * da ONU no campo porta_olt do cadastro (slot e PON com 2 dígitos cada e a ONU
 * em seguida, ex. "131405" = 13/14/5; ver parsePortaOlt). O último cliente visto em cada ONU fica em
 * storage/olt-arealva-clientes.json, para quando a ONU estiver desligada.
 *
 * Só manda `cd onu`, `cd card`, `cd ..` e `show ...`: qualquer outro comando é
 * recusado antes de chegar à OLT (ver comandoSeguro).
 */

const LOGIN = () => process.env.OLT_LOGIN || "GEPON";
const SENHA = () => process.env.OLT_PASSWORD || "";
/** Sessões ao mesmo tempo: mais de uma disputa a CPU da OLT e fica mais lento. */
const SESSOES = 1;
const CACHE_MS = 60_000;
/** Idade a partir da qual um pedido da lista dispara nova leitura do sinal. */
const SINAL_MS = 5 * 60_000;
const ARQUIVO_HISTORICO = path.resolve(
  __dirname,
  "../../storage/olt-arealva-clientes.json",
);

/** OLT_IP aceita "host" ou "host:porta"; sem porta, 23. */
export function enderecoArealva(valor = process.env.OLT_IP): { host: string; porta: number } {
  const bruto = String(valor || "172.16.255.2").trim();
  const m = bruto.match(/^(.+):(\d+)$/);
  return { host: m ? m[1] : bruto, porta: Number(m?.[2]) || 23 };
}

/** Só troca de pasta (onu/card) e `show ...` (sem `;`, que encadearia outro comando). */
export function comandoSeguro(comando: string): boolean {
  const c = comando.trim();
  return ["cd onu", "cd card", "cd .."].includes(c) || /^show [\w\- ]+$/.test(c);
}

// ---------------------------------------------------------------- tipos

export type OnuAutorizada = {
  slot: number;
  pon: number;
  onu: number;
  tipo: string;
  sn: string;
  /** "up" ou "dn", coluna OST do `show authorization`. */
  estado: string;
};

export type ClienteOnu = {
  login: string;
  nome: string;
  bairro: string | null;
  ativo: boolean;
  bloqueado: boolean;
};

/** WAN (ou MAC do roteador, com a ONU em bridge) lida ao identificar os clientes da PON. */
export type WanOnu = {
  ip: string | null;
  macs: string[];
  pppoe: string | null;
  lidoEm: string;
};

export type OnuArealva = OnuAutorizada & {
  /** Potência que a ONU recebe (dBm), "RECV POWER" do `optic_module`; null com a ONU fora. */
  rx: number | null;
  /** Potência que a OLT recebe da ONU (dBm), "OLT RECV POWER". */
  rxOlt: number | null;
  sinal: "bom" | "atencao" | "critico" | null;
  ip: string | null;
  /** MAC do roteador atrás da ONU em bridge (lido ao identificar os clientes). */
  macs: string[];
  pppoe: string | null;
  cliente: ClienteOnu | null;
  /**
   * "agora": sessão PPPoE aberta com o IP da WAN da ONU ou com o MAC do
   * roteador atrás dela, ou esse MAC no cadastro; "cadastro": SN da ONU no
   * cadastro; "porta": slot/PON/ONU no porta_olt do cadastro; "historico":
   * último cliente visto nesta ONU.
   */
  clienteOrigem: "agora" | "cadastro" | "porta" | "historico" | null;
  clienteVistoEm: string | null;
};

export type ListaArealva = {
  atualizadoEm: string;
  /** Leitura do sinal em segundo plano: a tela consulta de novo enquanto `lendo`. */
  sinal: {
    lendo: boolean;
    ponsLidas: number;
    ponsTotal: number;
    lidoEm: string | null;
    erro: string | null;
  };
  slots: {
    slot: number;
    pons: {
      pon: number;
      total: number;
      online: number;
      sinalEm: string | null;
      clientesEm: string | null;
    }[];
  }[];
  onus: OnuArealva[];
};

// ---------------------------------------------------------------- parsers

/** Tira escapes, backspaces e o aviso de paginação (que gruda na linha seguinte). */
export function limparSaida(texto: string): string {
  return texto
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/[\0\x08]/g, "")
    .replace(/\s*--Press any key to continue Ctrl\+c to stop--\s*/g, "\n")
    .replace(/\r/g, "");
}

/** `show authorization slot ... pon ...`: Slot Pon Onu OnuType ST Lic OST PhyId ... */
export function parseAutorizacao(texto: string): OnuAutorizada[] {
  const lista: OnuAutorizada[] = [];
  for (const linha of limparSaida(texto).split("\n")) {
    const m = linha.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+\w\s+\d+\s+(up|dn)\s+(\S+)/i);
    if (!m) continue;
    lista.push({
      slot: Number(m[1]),
      pon: Number(m[2]),
      onu: Number(m[3]),
      tipo: m[4],
      estado: m[5].toLowerCase(),
      sn: m[6].toUpperCase(),
    });
  }
  return lista;
}

/**
 * `onu> show optic_module slot S pon P onu O`: "RECV POWER : -24.43 (Dbm)" é
 * o que a ONU recebe e "OLT RECV POWER : -29.87 (Dbm)" o que a OLT recebe dela.
 */
export function parseOpticaOnu(texto: string): { rx: number | null; rxOlt: number | null } {
  const limpo = limparSaida(texto);
  const valor = (re: RegExp) => {
    const m = limpo.match(re);
    return m ? Number(m[1]) : null;
  };
  return {
    rx: valor(/^\s*RECV POWER\s*:\s*(-?\d+(?:\.\d+)?)/im),
    rxOlt: valor(/^\s*OLT RECV POWER\s*:\s*(-?\d+(?:\.\d+)?)/im),
  };
}

/** `show wan_info slot S pon P onu O`: IPs das WANs, a PPPoE primeiro. */
export function parseWanIps(texto: string): string[] {
  const blocos = limparSaida(texto).split(/WAN CONNECT INDEX/i).slice(1);
  const ips = blocos
    .map((b) => ({
      pppoe: /GET IP MODE TYPE\s*:\s*pppoe/i.test(b),
      ip: b.match(/STATIC IPADDR\s*:\s*(\d+\.\d+\.\d+\.\d+)/i)?.[1] || "",
    }))
    .filter((w) => w.ip && w.ip !== "0.0.0.0");
  return [...ips.filter((w) => w.pppoe), ...ips.filter((w) => !w.pppoe)].map((w) => w.ip);
}

/** MAC em maiúsculas com ":" (aceita "BC-0F-9A-..", "bc:0f:.." ou "bc0f9a.."). */
export function normalizarMac(mac: string | null | undefined): string {
  const hex = String(mac || "").replace(/[^0-9a-f]/gi, "").toUpperCase();
  return hex.length === 12 ? hex.match(/.{2}/g)!.join(":") : "";
}

/** `show mac_list slot S pon P onu O port 1`: "001  BC-0F-9A-C2-77-83  Vid:0". */
export function parseMacList(texto: string): string[] {
  const macs: string[] = [];
  for (const linha of limparSaida(texto).split("\n")) {
    const m = linha.match(/^\s*\d+\s+((?:[0-9a-f]{2}[-:]){5}[0-9a-f]{2})\b/i);
    if (m) macs.push(normalizarMac(m[1]));
  }
  return [...new Set(macs)];
}

/**
 * porta_olt do MK-Auth → slot/PON/ONU. O começo é slot e PON com 2 dígitos
 * cada (é o que Whatsapp.ts e ClientAnalytics.ts usam) e o resto é a ONU:
 * "131405", "1314005" e "1314 5" dão 13/14/5. Com separador ("13/14/5",
 * "13-14-05") vale cada número. Sem ONU, null.
 */
export function parsePortaOlt(valor: string | null | undefined): string | null {
  const texto = String(valor || "").trim();
  const partes = texto.split(/[^0-9]+/).filter(Boolean);
  let slot: number, pon: number, onu: number;
  if (partes.length >= 3) {
    [slot, pon, onu] = partes.slice(0, 3).map(Number);
  } else {
    const d = partes.join("");
    if (d.length < 5) return null;
    slot = Number(d.slice(0, 2));
    pon = Number(d.slice(2, 4));
    onu = Number(d.slice(4));
  }
  if (!slot || !pon || !onu || onu > 256) return null;
  return `${slot}/${pon}/${onu}`;
}

/** Mesmas faixas da OLT Jacuba (sensibilidade da ONU por volta de -27 dBm). */
export function classificarSinal(rx: number | null | undefined): OnuArealva["sinal"] {
  if (rx === null || rx === undefined || Number.isNaN(rx)) return null;
  if (rx < -27 || rx > -8) return "critico";
  if (rx < -25) return "atencao";
  return "bom";
}

// ---------------------------------------------------------------- telnet

/**
 * Sessão Telnet crua na Fiberhome: Login / Password / `en` / Password e o
 * prompt `Admin\onu#`. Cada comando termina quando o prompt volta; a paginação
 * ("--Press any key...--") é respondida com espaço.
 */
class SessaoFiberhome {
  private sock!: net.Socket;
  private buffer = "";
  private fechada = false;
  private paginasRespondidas = 0;
  private pasta = "";

  async abrir() {
    if (!SENHA()) throw new Error("OLT_PASSWORD não configurada no .env.");
    const { host, porta } = enderecoArealva();
    const onde = `${host}:${porta}`;
    this.sock = net.connect(porta, host);
    this.sock.setTimeout(90_000);
    this.sock.on("data", (d) => this.receber(d));
    this.sock.on("close", () => (this.fechada = true));
    this.sock.on("timeout", () => this.sock.destroy());
    await new Promise<void>((resolve, reject) => {
      const prazo = setTimeout(() => {
        this.sock.destroy();
        reject(new Error(`Sem conexão com a OLT Arealva (${onde}).`));
      }, 15_000);
      this.sock.once("connect", () => {
        clearTimeout(prazo);
        resolve();
      });
      this.sock.once("error", (e) => {
        clearTimeout(prazo);
        reject(new Error(`Sem conexão com a OLT Arealva (${onde}): ${e.message}`));
      });
      this.sock.once("close", () => {
        clearTimeout(prazo);
        reject(new Error(`A OLT Arealva fechou a conexão (${onde}).`));
      });
    });
    this.sock.on("error", () => (this.fechada = true));

    await this.esperar(/Login:\s*$/i, 30_000);
    this.enviar(LOGIN());
    await this.esperar(/Password:\s*$/i, 30_000);
    this.enviar(SENHA());
    await this.esperar(/User>\s*$|incorrect|fail|invalid|retry/i, 30_000);
    if (!/User>\s*$/.test(this.buffer)) throw new Error("A OLT Arealva recusou o usuário/senha.");
    this.enviar("en");
    await this.esperar(/Password:\s*$/i, 30_000);
    this.enviar(SENHA());
    await this.esperar(/Admin[^\n#]*#\s*$|incorrect|fail|invalid|retry/i, 30_000);
    if (!/Admin[^\n#]*#\s*$/.test(this.buffer))
      throw new Error("A OLT Arealva recusou a senha do modo admin (en).");
  }

  /** Entra na pasta `onu` ou `card` da CLI (os `show` de cada uma são outros). */
  async ir(pasta: "onu" | "card") {
    if (this.pasta === pasta) return;
    if (this.pasta) await this.exec("cd ..");
    await this.exec(`cd ${pasta}`);
    this.pasta = pasta;
  }

  async exec(comando: string, timeout = 60_000): Promise<string> {
    if (!comandoSeguro(comando))
      throw new Error(`Comando recusado (a tela da OLT Arealva é só leitura): ${comando}`);
    this.enviar(comando);
    await this.esperar(/Admin[^\n#]*#\s*$/, timeout);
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

  private enviar(texto: string) {
    this.buffer = "";
    this.paginasRespondidas = 0;
    this.sock.write(texto + "\r\n");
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
          reject(new Error("A OLT Arealva fechou a conexão."));
        } else if (Date.now() - inicio > timeout) {
          clearInterval(tick);
          reject(new Error("A OLT Arealva não respondeu a tempo."));
        }
      }, 50);
    });
  }
}

/**
 * Roda `tarefas` em até `sessoes` sessões. Se uma sessão cair, a tarefa volta
 * para a fila e outra sessão (ou uma nova, no fim) termina.
 */
async function emParalelo<T>(
  tarefas: T[],
  fazer: (sessao: SessaoFiberhome, t: T) => Promise<void>,
  sessoes = SESSOES,
) {
  const fila = [...tarefas];
  let ultimoErro: Error | null = null;
  let feitas = 0;
  async function trabalhador() {
    const sessao = new SessaoFiberhome();
    try {
      await sessao.abrir();
      for (let t = fila.shift(); t !== undefined; t = fila.shift()) {
        try {
          await fazer(sessao, t);
          feitas++;
        } catch (e) {
          fila.push(t);
          throw e;
        }
      }
    } catch (e: any) {
      ultimoErro = e;
    } finally {
      sessao.fechar();
    }
  }
  await Promise.all(Array.from({ length: Math.min(sessoes, tarefas.length) }, trabalhador));
  if (fila.length > 0 && feitas > 0) await trabalhador();
  if (fila.length > 0) throw ultimoErro || new Error("A OLT Arealva não respondeu.");
}

// ---------------------------------------------------------------- histórico

type Historico = Record<string, { login: string; vistoEm: string }>; // "slot/pon/onu|SN"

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
    console.error("OLT Arealva: não gravou o histórico:", e?.message);
  }
}

const chaveHistorico = (o: OnuAutorizada) => `${o.slot}/${o.pon}/${o.onu}|${o.sn}`;

// ---------------------------------------------------------------- MK-Auth

const paraCliente = (l: any): ClienteOnu => ({
  login: l.login,
  nome: l.nome,
  bairro: l.bairro || null,
  ativo: l.cli_ativado === "s",
  bloqueado: l.bloqueado === "sim",
});

/** SN ou MAC sem separadores e em maiúsculas: é assim que se compara com o cadastro. */
export const chaveSn = (sn: string) => String(sn || "").replace(/[\s:.\-]/g, "").toUpperCase();

/** Só os dígitos hexadecimais: é como ClientAnalytics compara o SN do `tags` ("FHTTfe02b1b2" → "FFE02B1B2"). */
export const chaveHex = (sn: string) => String(sn || "").toUpperCase().replace(/[^0-9A-F]/g, "");

/**
 * Os 8 dígitos hex de um SN GPON ("FHTT" + "FE02B5AB"), ou o próprio valor se
 * ele já for só esses 8 (quem digita o SN às vezes deixa de fora as letras do
 * fabricante). Vazio se não for nenhum dos dois.
 */
export const chaveSufixo = (sn: string) => {
  const c = chaveSn(sn);
  const m = c.match(/^[A-Z]{4}([0-9A-F]{8})$/) || c.match(/^([0-9A-F]{8})$/);
  return m ? m[1] : "";
};

/**
 * Índice do cadastro: SN/MAC (campos tags, mac_serial, onu_ont e mac) e
 * slot/PON/ONU (porta_olt) → cliente. O formato desses campos varia, então
 * lemos os preenchidos (uns poucos milhares) e casamos em código. Guardado
 * por 60 s, porque a tela consulta a lista a cada 8 s enquanto lê o sinal.
 */
type IndiceCadastro = { porChave: Map<string, ClienteOnu>; porPorta: Map<string, ClienteOnu> };
let indice: { em: number; dados: Promise<IndiceCadastro> } | null = null;

function indiceCadastro(): Promise<IndiceCadastro> {
  if (indice && Date.now() - indice.em < CACHE_MS) return indice.dados;
  const dados = (async () => {
    const colunas = ["tags", "mac_serial", "onu_ont", "mac"];
    const linhas: any[] = await MkauthSource.query(
      `SELECT login, nome, bairro, cli_ativado, bloqueado, porta_olt, ${colunas.join(", ")}
         FROM sis_cliente
        WHERE ${colunas.map((c) => `TRIM(COALESCE(${c}, '')) <> ''`).join(" OR ")}
           OR TRIM(COALESCE(porta_olt, '')) <> ''
        ORDER BY cli_ativado = 's', id`,
    );
    // Ativos (e os mais novos) por último: num SN ou porta repetidos, fica o cliente atual.
    const porChave = new Map<string, ClienteOnu>();
    const porPorta = new Map<string, ClienteOnu>();
    for (const l of linhas) {
      const cliente = paraCliente(l);
      for (const c of colunas)
        for (const pedaco of String(l[c] || "").split(/[\s,;|/]+/)) {
          const sem = chaveSn(pedaco);
          const hex = chaveHex(pedaco);
          if (sem.length >= 8) porChave.set(sem, cliente);
          if (hex.length >= 8) porChave.set("HEX:" + hex, cliente);
          if (chaveSufixo(pedaco)) porChave.set("SUF:" + chaveSufixo(pedaco), cliente);
        }
      const porta = parsePortaOlt(l.porta_olt);
      if (porta) porPorta.set(porta, cliente);
    }
    return { porChave, porPorta };
  })();
  indice = { em: Date.now(), dados };
  dados.catch(() => (indice = null));
  return dados;
}

/**
 * SN da ONU (ou MAC: da ONU EPON ou do roteador) → cliente, sem separadores ou
 * só pelos dígitos hex. A chave do mapa devolvido é `chaveSn` do que foi pedido.
 */
export async function clientesPorSn(sns: string[]): Promise<Map<string, ClienteOnu>> {
  const { porChave } = await indiceCadastro();
  const mapa = new Map<string, ClienteOnu>();
  for (const sn of sns) {
    const c =
      porChave.get(chaveSn(sn)) ||
      (chaveHex(sn).length >= 8 ? porChave.get("HEX:" + chaveHex(sn)) : undefined) ||
      (chaveSufixo(sn) ? porChave.get("SUF:" + chaveSufixo(sn)) : undefined);
    if (c) mapa.set(chaveSn(sn), c);
  }
  return mapa;
}

/** "slot/pon/onu" → cliente pelo porta_olt do cadastro (quando ele traz a ONU). */
export async function clientesPorPorta(): Promise<Map<string, ClienteOnu>> {
  return (await indiceCadastro()).porPorta;
}

/** IP → usuário PPPoE, só nas sessões abertas do radacct. */
async function pppoePorIp(ips: string[]): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  const lista = [...new Set(ips.filter(Boolean))];
  if (lista.length === 0) return mapa;
  const linhas: any[] = await MkauthSource.query(
    `SELECT username, framedipaddress
       FROM radacct
      WHERE acctstoptime IS NULL AND framedipaddress IN (?)
      ORDER BY acctstarttime`,
    [lista],
  );
  for (const l of linhas) if (l.username) mapa.set(String(l.framedipaddress), String(l.username));
  return mapa;
}

/** MAC do roteador → usuário PPPoE das sessões abertas (callingstationid, em qualquer grafia). */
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
  for (const l of linhas) {
    const mac = normalizarMac(l.callingstationid);
    if (mac && l.username) mapa.set(mac, String(l.username));
  }
  return mapa;
}

async function clientesPorLogin(logins: string[]): Promise<Map<string, ClienteOnu>> {
  const mapa = new Map<string, ClienteOnu>();
  const lista = [...new Set(logins.filter(Boolean))];
  if (lista.length === 0) return mapa;
  const linhas: any[] = await MkauthSource.query(
    `SELECT login, nome, bairro, cli_ativado, bloqueado FROM sis_cliente WHERE login IN (?)`,
    [lista],
  );
  for (const l of linhas) mapa.set(l.login, paraCliente(l));
  return mapa;
}

// ---------------------------------------------------------------- montagem

export type Deps = {
  clientesPorSn: typeof clientesPorSn;
  clientesPorPorta: typeof clientesPorPorta;
  clientesPorLogin: typeof clientesPorLogin;
  lerHistorico: typeof lerHistorico;
  gravarHistorico: typeof gravarHistorico;
};

const DEPS: Deps = { clientesPorSn, clientesPorPorta, clientesPorLogin, lerHistorico, gravarHistorico };

const chaveOnu = (o: { slot: number; pon: number; onu: number }) => `${o.slot}/${o.pon}/${o.onu}`;

/**
 * Junta a lista da OLT com o RX, a WAN já lida, o MK-Auth e o histórico.
 * Ordem do cliente: sessão PPPoE aberta agora > SN no cadastro > porta_olt no
 * cadastro > último visto.
 * Separado para teste.
 */
export async function montarOnus(
  autorizadas: OnuAutorizada[],
  rx: Map<string, number>,
  wans: Map<string, WanOnu>,
  deps: Deps = DEPS,
): Promise<OnuArealva[]> {
  // SNs das ONUs e MACs dos roteadores atrás delas, numa consulta só.
  const macsRoteador = [...wans.values()].flatMap((w) => w.macs);
  const [porSn, porPorta] = await Promise.all([
    deps.clientesPorSn([...autorizadas.map((o) => o.sn), ...macsRoteador]),
    deps.clientesPorPorta(),
  ]);
  const pppoes = autorizadas.map((o) => wans.get(chaveOnu(o))?.pppoe).filter(Boolean) as string[];
  const porPppoe = await deps.clientesPorLogin(pppoes);
  /** Cliente achado pelo que passa pela ONU agora: sessão PPPoE ou MAC do roteador no cadastro. */
  const peloTrafego = (w: WanOnu | undefined) =>
    (w?.pppoe ? porPppoe.get(w.pppoe) : undefined) ||
    w?.macs.map((m) => porSn.get(chaveSn(m))).find(Boolean);
  const historico = deps.lerHistorico();
  const faltam = autorizadas
    .filter(
      (o) =>
        !porSn.get(chaveSn(o.sn)) && !porPorta.get(chaveOnu(o)) && !peloTrafego(wans.get(chaveOnu(o))),
    )
    .map((o) => historico[chaveHistorico(o)]?.login)
    .filter(Boolean) as string[];
  const porLoginHist = await deps.clientesPorLogin(faltam);
  let mudouHistorico = false;

  const onus = autorizadas.map((o): OnuArealva => {
    const k = chaveOnu(o);
    const w = wans.get(k);
    const agora = peloTrafego(w);
    const cadastro = agora ? undefined : porSn.get(chaveSn(o.sn));
    const porta = agora || cadastro ? undefined : porPorta.get(k);
    const h = historico[chaveHistorico(o)];
    const hist = agora || cadastro || porta || !h ? undefined : porLoginHist.get(h.login);
    if (agora && w && h?.vistoEm !== w.lidoEm) {
      historico[chaveHistorico(o)] = { login: agora.login, vistoEm: w.lidoEm };
      mudouHistorico = true;
    }
    // ONU que caiu depois da última leitura do sinal não mostra o RX velho.
    const r = o.estado === "up" ? rx.get(k) ?? null : null;
    return {
      ...o,
      rx: r,
      rxOlt: o.estado === "up" ? rxOlt.get(k) ?? null : null,
      sinal: classificarSinal(r),
      ip: w?.ip ?? null,
      macs: w?.macs ?? [],
      pppoe: w?.pppoe ?? null,
      cliente: agora || cadastro || porta || hist || null,
      clienteOrigem: agora ? "agora" : cadastro ? "cadastro" : porta ? "porta" : hist ? "historico" : null,
      clienteVistoEm: agora ? w!.lidoEm : hist ? h.vistoEm : null,
    };
  });
  if (mudouHistorico) deps.gravarHistorico(historico);
  return onus;
}

// ---------------------------------------------------------------- leitura

let lista: { em: number; onus: OnuAutorizada[] } | null = null;
let listaEmAndamento: Promise<OnuAutorizada[]> | null = null;
/** RX da ONU e o que a OLT recebe dela, por ONU ("slot/pon/onu"), e quando cada PON ("slot/pon") foi lida. */
const rx = new Map<string, number>();
const rxOlt = new Map<string, number>();
const sinalLidoEm = new Map<string, number>();
/**
 * Leitura do sinal em andamento: fila de PONs ("slot/pon") ainda por ler. A
 * PON aberta na tela passa para a frente (ver priorizarPon).
 */
let varredura: { fila: string[]; ponsTotal: number; ponsLidas: number } | null = null;
let ultimaVarredura: { fim: number; erro: string | null } | null = null;
/** WAN de cada ONU ("slot/pon/onu") das PONs em que já se pediu os clientes. */
const wans = new Map<string, WanOnu>();
const clientesLidosEm = new Map<string, number>();
const ponEmAndamento = new Map<string, Promise<void>>();

/**
 * Todas as ONUs autorizadas, uma leitura por vez. Com mais de 60 s devolve a
 * que tem e relê em segundo plano; só `forcar` (botão Atualizar) espera.
 */
async function autorizadas(forcar: boolean): Promise<OnuAutorizada[]> {
  if (!forcar && lista) {
    if (Date.now() - lista.em > CACHE_MS && !listaEmAndamento)
      lerAutorizadas().catch((e) => console.error("OLT Arealva: lista:", e?.message || e));
    return lista.onus;
  }
  return lerAutorizadas();
}

function lerAutorizadas(): Promise<OnuAutorizada[]> {
  if (!listaEmAndamento) {
    listaEmAndamento = (async () => {
      let saida = "";
      await emParalelo([0], async (sessao) => {
        await sessao.ir("onu");
        saida = await sessao.exec("show authorization slot all pon all", 120_000);
      });
      const onus = parseAutorizacao(saida);
      if (onus.length === 0) throw new Error("A OLT Arealva não devolveu nenhuma ONU.");
      lista = { em: Date.now(), onus };
      return onus;
    })().finally(() => (listaEmAndamento = null));
  }
  return listaEmAndamento;
}

/**
 * Sinal das ONUs online de uma PON, ONU por ONU: o `optic_module_para` da PON
 * inteira só dá o que a OLT recebe, não o sinal na ONU.
 */
async function lerSinalPon(sessao: SessaoFiberhome, slot: number, pon: number, online: OnuAutorizada[]) {
  await sessao.ir("onu");
  const valores = new Map<number, { rx: number | null; rxOlt: number | null }>();
  for (const o of online)
    valores.set(o.onu, parseOpticaOnu(await sessao.exec(`show optic_module slot ${slot} pon ${pon} onu ${o.onu}`)));
  for (const mapa of [rx, rxOlt])
    for (const k of [...mapa.keys()]) if (k.startsWith(`${slot}/${pon}/`)) mapa.delete(k);
  for (const [onu, v] of valores) {
    if (v.rx !== null) rx.set(`${slot}/${pon}/${onu}`, v.rx);
    if (v.rxOlt !== null) rxOlt.set(`${slot}/${pon}/${onu}`, v.rxOlt);
  }
  sinalLidoEm.set(`${slot}/${pon}`, Date.now());
}

/**
 * Lê o sinal das PONs em segundo plano, numa sessão só, na ordem slot/PON
 * (a `primeira` antes). Se a sessão cair, a PON que estava sendo lida volta
 * para a frente e uma sessão nova continua a fila.
 */
function iniciarVarredura(onus: OnuAutorizada[], primeira?: string) {
  if (varredura) return;
  const porPon = new Map<string, OnuAutorizada[]>();
  for (const o of onus.filter((x) => x.estado === "up")) {
    const k = `${o.slot}/${o.pon}`;
    porPon.set(k, [...(porPon.get(k) || []), o]);
  }
  const fila = [...porPon.keys()];
  if (primeira && fila.includes(primeira)) fila.splice(fila.indexOf(primeira), 1), fila.unshift(primeira);
  const atual = { fila, ponsTotal: fila.length, ponsLidas: 0 };
  varredura = atual;
  emParalelo([0], async (sessao) => {
    for (let k = atual.fila.shift(); k !== undefined; k = atual.fila.shift()) {
      const [slot, pon] = k.split("/").map(Number);
      try {
        await lerSinalPon(sessao, slot, pon, porPon.get(k)!);
      } catch (e) {
        atual.fila.unshift(k);
        throw e;
      }
      atual.ponsLidas++;
    }
  })
    .then(() => (ultimaVarredura = { fim: Date.now(), erro: null }))
    .catch((e: any) => {
      console.error("OLT Arealva: leitura do sinal:", e?.message || e);
      ultimaVarredura = { fim: Date.now(), erro: e?.message || "Falha ao ler o sinal." };
    })
    .finally(() => (varredura = null));
}

/**
 * A PON aberta na tela é lida primeiro: na leitura em andamento ela passa
 * para a frente da fila; sem leitura, e com o sinal dela velho, começa uma
 * nova leitura por ela.
 */
function priorizarPon(onus: OnuAutorizada[], k: string) {
  const lida = sinalLidoEm.get(k);
  if (lida && Date.now() - lida < CACHE_MS) return;
  if (varredura) {
    const i = varredura.fila.indexOf(k);
    if (i > 0) varredura.fila.unshift(...varredura.fila.splice(i, 1));
  } else if (!lida || Date.now() - lida > SINAL_MS) {
    iniciarVarredura(onus, k);
  }
}

/**
 * Todas as ONUs da OLT com o sinal já lido e o cliente. Dispara a leitura do
 * sinal em segundo plano se a última tiver mais de 5 min (ou com `forcar`).
 */
export async function listarArealva(forcar = false, prioridade?: string): Promise<ListaArealva> {
  const autorizadasAgora = await autorizadas(forcar);
  const k = prioridade?.match(/^(\d+)\/(\d+)$/) ? prioridade : undefined;
  if (!varredura && (forcar || !ultimaVarredura || Date.now() - ultimaVarredura.fim > SINAL_MS))
    iniciarVarredura(autorizadasAgora, k);
  else if (k) priorizarPon(autorizadasAgora, k);
  const onus = await montarOnus(autorizadasAgora, rx, wans);
  const iso = (n: number | undefined) => (n ? new Date(n).toISOString() : null);
  const slots = [...new Set(onus.map((o) => o.slot))].sort((a, b) => a - b).map((slot) => {
    const doSlot = onus.filter((o) => o.slot === slot);
    const pons = [...new Set(doSlot.map((o) => o.pon))].sort((a, b) => a - b).map((pon) => {
      const daPon = doSlot.filter((o) => o.pon === pon);
      return {
        pon,
        total: daPon.length,
        online: daPon.filter((o) => o.estado === "up").length,
        sinalEm: iso(sinalLidoEm.get(`${slot}/${pon}`)),
        clientesEm: iso(clientesLidosEm.get(`${slot}/${pon}`)),
      };
    });
    return { slot, pons };
  });
  return {
    atualizadoEm: new Date(lista?.em || Date.now()).toISOString(),
    sinal: {
      lendo: !!varredura,
      ponsLidas: varredura?.ponsLidas ?? 0,
      ponsTotal: varredura?.ponsTotal ?? 0,
      lidoEm: iso(ultimaVarredura?.fim),
      erro: varredura ? null : ultimaVarredura?.erro ?? null,
    },
    slots,
    onus,
  };
}

/**
 * Identifica os clientes de uma PON: lê a WAN de cada ONU online e procura o
 * IP PPPoE nas sessões abertas do radacct. Devolve a lista inteira atualizada.
 */
export async function identificarClientesPon(slot: number, pon: number): Promise<ListaArealva> {
  const daPon = (await autorizadas(false)).filter((o) => o.slot === slot && o.pon === pon);
  if (daPon.length === 0) throw new Error(`Nenhuma ONU autorizada no slot ${slot} PON ${pon}.`);
  const k = `${slot}/${pon}`;
  if (!ponEmAndamento.has(k)) {
    const leitura = (async () => {
      const lidoEm = new Date().toISOString();
      const lidos = new Map<number, { ips: string[]; macs: string[] }>();
      // A placa EPON (slot 14) demora 10 s e falha no mac_list: depois da
      // primeira falha, a PON segue só com a WAN.
      let semMacList = false;
      await emParalelo(
        daPon.filter((o) => o.estado === "up"),
        async (sessao, o) => {
          await sessao.ir("onu");
          const alvo = `slot ${o.slot} pon ${o.pon} onu ${o.onu}`;
          const ips = parseWanIps(await sessao.exec(`show wan_info ${alvo}`));
          let macs: string[] = [];
          if (ips.length === 0 && !semMacList) {
            const saida = await sessao.exec(`show mac_list ${alvo} port 1`, 30_000);
            if (/ERR|failed/i.test(saida)) semMacList = true;
            else macs = parseMacList(saida);
          }
          lidos.set(o.onu, { ips, macs });
        },
      );
      const todos = [...lidos.values()];
      const [porIp, porMac] = await Promise.all([
        pppoePorIp(todos.flatMap((l) => l.ips)),
        pppoePorMac(todos.flatMap((l) => l.macs)),
      ]);
      for (const o of daPon) wans.delete(chaveOnu(o));
      for (const [onu, { ips, macs }] of lidos)
        wans.set(`${k}/${onu}`, {
          ip: ips[0] || null,
          macs,
          pppoe:
            ips.map((i) => porIp.get(i)).find(Boolean) ||
            macs.map((m) => porMac.get(m)).find(Boolean) ||
            null,
          lidoEm,
        });
      clientesLidosEm.set(k, Date.now());
    })().finally(() => ponEmAndamento.delete(k));
    ponEmAndamento.set(k, leitura);
  }
  await ponEmAndamento.get(k);
  return listarArealva(false);
}
