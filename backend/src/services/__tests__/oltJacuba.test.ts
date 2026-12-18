import { describe, expect, it } from "vitest";
import {
  casarPorPorta,
  ponDaPorta,
  type ClienteDaPon,
  type OnuJacuba,
  enderecoOlt,
  classificarSinal,
  montarLeitura,
  normalizarMac,
  parseOnuInfo,
  parseOptica,
  parseTabelaMac,
} from "../oltJacuba";

// Trechos reais da OLT Jacuba, com paginação e alarme no meio.
const INFO = `show olt 6 all-onu-info\r
-----------------------------------------------------------------------------\r
  Port  ONU  MAC                State      Software-Ver  Template\r
 ----------------------------------------------------------------------------\r
  6     1    80-14-a8-53-1a-08  powerdown                0(system)\r
  6     17   80-14-a8-22-4c-18  online     C242          0(system)\r
Press any key to continue (Q to quit)\0\r                                         6     23   80-14-a8-63-85-40  powerdown                0(system)\r
  6     30   80-14-a8-4d-2d-f8  online     V1.8.2        0(system)\r
  6     55   80-14-a8-5a-b4-20  offline                  0(system)\r
02/18/00 05:15:31  [104] EVT_OAM_ALERT: onu-1-6-54 Dying Gasp Alarm raised\r
-----------------------------------------------------------------------------\r
  Total: 60, online 20.\r
\r
epon# `;

const OPTICA = `show olt 6 optical-online-onu
  PON  ONU  Voltage(V)  Tx-power(dBm)  Rx-power(dBm)  bias(mA)  Temperature(C)
  6    17   3.14        2.84           -24.20         11.02     56.04
Press any key to continue (Q to quit)                                         6    30   3.35        1.91           -27.49         20.19     52.75
epon# `;

const MACS = `============== SLOT 1 OLT 6 MAC Address Table ==============
 Index    MAC Address            ONU      VID     Aging(s)
 1        10:27:F5:B8:54:78      17       0       297
 4        10:27:F5:D4:D0:C3      30       0       300
 5        80:14:A8:4D:2D:F8      30       0       296
epon# `;

describe("OLT Jacuba: parsers", () => {
  it("normaliza MAC em qualquer formato", () => {
    expect(normalizarMac("80-14-a8-22-4c-18")).toBe("80:14:A8:22:4C:18");
    expect(normalizarMac("8014a8224c18")).toBe("80:14:A8:22:4C:18");
    expect(normalizarMac("lixo")).toBe("");
  });

  it("lê a lista de ONUs, inclusive a linha grudada na paginação", () => {
    const lista = parseOnuInfo(INFO);
    expect(lista.map((o) => o.onu)).toEqual([1, 17, 23, 30, 55]);
    expect(lista[1]).toEqual({
      pon: 6,
      onu: 17,
      mac: "80:14:A8:22:4C:18",
      estado: "online",
      versao: "C242",
    });
    expect(lista[0].versao).toBe("");
    expect(lista[4].estado).toBe("offline");
  });

  it("lê a potência óptica", () => {
    const lista = parseOptica(OPTICA);
    expect(lista).toHaveLength(2);
    expect(lista[1]).toMatchObject({ onu: 30, rx: -27.49, tx: 1.91 });
  });

  it("lê a tabela de MAC", () => {
    expect(parseTabelaMac(MACS, 6)).toEqual([
      { pon: 6, onu: 17, mac: "10:27:F5:B8:54:78" },
      { pon: 6, onu: 30, mac: "10:27:F5:D4:D0:C3" },
      { pon: 6, onu: 30, mac: "80:14:A8:4D:2D:F8" },
    ]);
  });

  it("classifica o sinal", () => {
    expect(classificarSinal(-20)).toBe("bom");
    expect(classificarSinal(-26)).toBe("atencao");
    expect(classificarSinal(-28.8)).toBe("critico");
    expect(classificarSinal(null)).toBeNull();
  });
});

describe("OLT Jacuba: montarLeitura", () => {
  const cli = (login: string) => ({ login, nome: login, bairro: "JACUBA", ativo: true, bloqueado: false });

  it("acha o cliente pelo MAC do roteador, ignora o MAC da própria ONU e usa o histórico", async () => {
    let gravado: any = null;
    const r = await montarLeitura(parseOnuInfo(INFO), parseOptica(OPTICA), parseTabelaMac(MACS, 6), {
      clientesPorMac: async (macs) => {
        expect(macs).toContain("10:27:F5:D4:D0:C3");
        return new Map([
          ["10:27:F5:B8:54:78", cli("IGORGODOY")],
          ["10:27:F5:D4:D0:C3", cli("HUGOALVES")],
        ]);
      },
      pppoePorMac: async () => new Map(),
      clientesPorLogin: async () => new Map([["ANTIGO", cli("ANTIGO")]]),
      lerHistorico: () => ({ "6/55|80:14:A8:5A:B4:20": { login: "ANTIGO", vistoEm: "2026-12-01T00:00:00Z" } }),
      gravarHistorico: (h) => (gravado = h),
    });

    const onu = (n: number) => r.onus.find((o) => o.onu === n)!;
    expect(onu(17)).toMatchObject({ cliente: { login: "IGORGODOY" }, clienteOrigem: "roteador", macRoteador: "10:27:F5:B8:54:78" });
    expect(onu(30).cliente?.login).toBe("HUGOALVES");
    expect(onu(30).macs).toEqual(["10:27:F5:D4:D0:C3"]);
    expect(onu(30).sinal).toBe("critico");
    expect(onu(55)).toMatchObject({ clienteOrigem: "historico", cliente: { login: "ANTIGO" } });
    expect(onu(1).cliente).toBeNull();
    expect(r.pons).toEqual([{ pon: 6, total: 5, online: 2 }]);
    expect(Object.keys(gravado)).toContain("6/17|80:14:A8:22:4C:18");
  });

  it("usa a sessão PPPoE aberta só quando o cadastro não tem o MAC da ONU nem do roteador", async () => {
    const r = await montarLeitura(parseOnuInfo(INFO), parseOptica(OPTICA), parseTabelaMac(MACS, 6), {
      // O MAC do roteador da ONU 30 está no cadastro: vale mais que a sessão PPPoE.
      clientesPorMac: async () => new Map([["10:27:F5:D4:D0:C3", cli("PELO_MAC")]]),
      pppoePorMac: async () =>
        new Map([
          ["10:27:F5:B8:54:78", "igorgodoy"],
          ["10:27:F5:D4:D0:C3", "hugoalves"],
          // MAC da própria ONU nunca conta, mesmo que apareça.
          ["80:14:A8:4D:2D:F8", "errado"],
        ]),
      clientesPorLogin: async (logins) =>
        new Map(logins.filter((l) => l !== "errado").map((l) => [l, cli(l)])),
      lerHistorico: () => ({}),
      gravarHistorico: () => {},
    });

    const onu = (n: number) => r.onus.find((o) => o.onu === n)!;
    expect(onu(17)).toMatchObject({ pppoe: "igorgodoy", cliente: { login: "igorgodoy" }, clienteOrigem: "agora" });
    expect(onu(30)).toMatchObject({ pppoe: "hugoalves", cliente: { login: "PELO_MAC" }, clienteOrigem: "roteador" });
    expect(onu(1).pppoe).toBeNull();
  });

  it("acha o cliente pelo MAC da própria ONU no cadastro, até com a ONU desligada", async () => {
    const r = await montarLeitura(parseOnuInfo(INFO), parseOptica(OPTICA), parseTabelaMac(MACS, 6), {
      clientesPorMac: async (macs) => {
        expect(macs).toContain("80:14:A8:53:1A:08"); // ONU 1, powerdown
        return new Map([
          ["80:14:A8:53:1A:08", cli("DESLIGADO")],
          ["10:27:F5:B8:54:78", cli("IGORGODOY")],
          ["80:14:A8:22:4C:18", cli("ONU_17_CADASTRO")],
        ]);
      },
      pppoePorMac: async () => new Map(),
      clientesPorLogin: async () => new Map(),
      lerHistorico: () => ({}),
      gravarHistorico: () => {},
    });

    const onu = (n: number) => r.onus.find((o) => o.onu === n)!;
    expect(onu(1)).toMatchObject({ cliente: { login: "DESLIGADO" }, clienteOrigem: "cadastro", clienteVistoEm: null });
    // O MAC da própria ONU no cadastro vem antes do MAC do roteador.
    expect(onu(17)).toMatchObject({ cliente: { login: "ONU_17_CADASTRO" }, clienteOrigem: "cadastro", macRoteador: null });
  });
});

describe("OLT Jacuba: enderecoOlt", () => {
  it("aceita host:porta no OLT_JACUBA_IP e usa 23 sem porta", () => {
    expect(enderecoOlt("143.255.135.49:836")).toEqual({ host: "143.255.135.49", porta: 836 });
    expect(enderecoOlt("192.168.22.2", "")).toEqual({ host: "192.168.22.2", porta: 23 });
    expect(enderecoOlt("192.168.22.2", "2323")).toEqual({ host: "192.168.22.2", porta: 2323 });
    expect(enderecoOlt("", "")).toEqual({ host: "192.168.22.2", porta: 23 });
  });
});

describe("OLT Jacuba: porta_olt, caixa e splitter", () => {
  it("lê a PON do porta_olt (\"30\" + PON) e ignora as outras OLTs", () => {
    expect(ponDaPorta("3002", "30")).toBe(2);
    expect(ponDaPorta(" 30 08 ", "30")).toBe(8);
    expect(ponDaPorta("1101", "30")).toBeNull(); // OLT Arealva
    expect(ponDaPorta("3009", "30")).toBeNull(); // não existe PON 9
    expect(ponDaPorta("30021", "30")).toBeNull();
    expect(ponDaPorta("", "30")).toBeNull();
  });

  it("liga o cliente da PON à ONU pelo MAC da sessão PPPoE e lista os que sobram com caixa/splitter", () => {
    const onu = (n: number, macs: string[], extra: Partial<OnuJacuba> = {}): OnuJacuba => ({
      pon: 2, onu: n, mac: `80:14:A8:00:00:0${n}`, estado: "online", versao: "", rx: -20, tx: 2, temperatura: 40,
      voltagem: 3.3, sinal: "bom", macs, pppoe: null, macRoteador: null, cliente: null, clienteOrigem: null, clienteVistoEm: null, ...extra,
    });
    const cli = (login: string, caixa: string, splitter: string, macsSessao: string[] = [], pon = 2): ClienteDaPon => ({
      login, nome: login.toUpperCase(), bairro: null, ativo: true, bloqueado: false, pon, caixa, splitter, macsSessao, onu: null,
    });
    const onus = [
      onu(1, ["AA:AA:AA:AA:AA:01"]),
      onu(2, ["BB:BB:BB:BB:BB:02"], {
        cliente: { login: "bia", nome: "BIA", bairro: null, ativo: true, bloqueado: false },
        clienteOrigem: "agora",
        pppoe: "bia",
      }),
      onu(3, []),
      // Como a ISILDA: a ONU está na PON 2, mas o cadastro diz Porta OLT 3004 (PON 4).
      onu(4, ["CC:CC:CC:CC:CC:04"], {
        cliente: { login: "isilda", nome: "ISILDA", bairro: null, ativo: true, bloqueado: false },
        clienteOrigem: "agora",
        pppoe: "isilda",
      }),
      // MAC da sessão de um cliente da PON 4 aprendido numa ONU da PON 2.
      onu(5, ["DD:DD:DD:DD:DD:05"]),
      // Achado pelo MAC do roteador no cadastro: fica, mesmo com Porta OLT da PON 4.
      onu(6, ["EE:EE:EE:EE:EE:06"], {
        cliente: { login: "eva", nome: "EVA", bairro: null, ativo: true, bloqueado: false },
        clienteOrigem: "roteador",
        macRoteador: "EE:EE:EE:EE:EE:06",
      }),
    ];
    const porPon = new Map([
      [2, [cli("zeca", "90", "02"), cli("ana", "85", "01", ["AA:AA:AA:AA:AA:01"]), cli("bia", "85", "03")]],
      [4, [cli("isilda", "87", "11", ["CC:CC:CC:CC:CC:04"], 4), cli("davi", "87", "12", ["DD:DD:DD:DD:DD:05"], 4), cli("eva", "87", "13", [], 4)]],
    ]);
    const cadastro = casarPorPorta(onus, porPon);

    expect(onus[0].cliente).toMatchObject({ login: "ana", caixa: "85", splitter: "01" });
    expect(onus[0].clienteOrigem).toBe("porta");
    expect(onus[0].pppoe).toBe("ana");
    expect(onus[1].cliente).toMatchObject({ login: "bia", caixa: "85", splitter: "03" });
    expect(onus[1].clienteOrigem).toBe("agora");
    expect(onus[2].cliente).toBeNull();
    // Vale só o cadastro: quem é da PON 4 não fica numa ONU da PON 2.
    expect(onus[3].cliente).toBeNull();
    expect(onus[3].pppoe).toBeNull();
    expect(onus[4].cliente).toBeNull();
    expect(onus[5].cliente).toMatchObject({ login: "eva", caixa: "87", splitter: "13", ponCadastro: 4 });
    // Ordenado por caixa e splitter; zeca sobrou para comparar à mão.
    expect(cadastro[2].map((c) => [c.login, c.onu])).toEqual([
      ["ana", "2/1"],
      ["bia", "2/2"],
      ["zeca", null],
    ]);
    expect(cadastro[4].map((c) => [c.login, c.onu])).toEqual([
      ["isilda", null],
      ["davi", null],
      ["eva", "2/6"],
    ]);
  });
});
