import { describe, expect, it } from "vitest";
import {
  classificarSinal,
  comandoSeguro,
  enderecoArealva,
  chaveSn,
  montarOnus,
  parseAutorizacao,
  parseMacList,
  parsePortaOlt,
  parseOpticaOnu,
  parseOpticaPon,
  parseWanIps,
} from "../oltArealva";

// Trechos reais da OLT Arealva (Fiberhome), com a paginação no meio da linha.
const AUTORIZACAO = `show authorization slot all pon all\r
-----  ONU Auth Table, Total ITEM = 2488 -----\r
\r
-----  ONU Auth Table, SLOT = 11, PON = 1, ITEM = 74 -----\r
Slot Pon Onu OnuType        ST Lic OST PhyId        PhyPwd     LogicId                  LogicPwd     \r
---- --- --- -------------- -- --- --- ------------ ---------- ------------------------ ------------\r
11   1   1   HG6145E        A  1   up  FHTTfe02b1b2                                                  \r
11   1   16  5506-04-CC     A  1   up  DGST21418c09                                                  \r
 --Press any key to continue Ctrl+c to stop--\b\b\b\b                                               11   1   17  5506-02-B      A  1   dn  FHTT101eeb38                                                  \r
Command execute success. \r
Admin\\onu# `;

const OPTICA = `show optic_module_para slot 11 pon 1\r
-----  PON OPTIC MODULE PAR INFO  -----\r
NAME          VALUE\tUNIT\r
---------------------------------------\r
TYPE         : 20\t(KM)\r
TEMPERATURE  : 38.08\t('C)\r
SEND POWER   :  4.60\t(Dbm)\r
\r
ONU_NO\tRECV_POWER , ITEM=74\r
1\t-21.01\t(Dbm)\r
2\t-20.51\t(Dbm)\r
 --Press any key to continue Ctrl+c to stop--                                               14\t-21.09\t(Dbm)\r
83\t-31.55\t(Dbm)\r
Admin\\card# `;

const WAN = `show wan_info slot 11 pon 1 onu 1\r
----- HG WAN CONNECT INF STATIST 11.1.1 ,ITEM=2-----\r
WAN CONNECT INDEX   : 1\r
GET IP MODE TYPE    : dhcp\r
STATIC IPADDR       : 0.0.0.0\r
WAN CONNECT INDEX   : 2\r
WPS CONNECT NAME    : 1_INTERNET_R_VID_1101\r
GET IP MODE TYPE    : pppoe\r
STATIC IPADDR       : 100.64.65.170\r
Admin\\onu# `;

describe("OLT Arealva: parsers", () => {
  it("lê a tabela de autorização, inclusive a linha grudada na paginação", () => {
    expect(parseAutorizacao(AUTORIZACAO)).toEqual([
      { slot: 11, pon: 1, onu: 1, tipo: "HG6145E", estado: "up", sn: "FHTTFE02B1B2" },
      { slot: 11, pon: 1, onu: 16, tipo: "5506-04-CC", estado: "up", sn: "DGST21418C09" },
      { slot: 11, pon: 1, onu: 17, tipo: "5506-02-B", estado: "dn", sn: "FHTT101EEB38" },
    ]);
  });

  it("lê o RX de todas as ONUs da PON e ignora os dados do módulo da PON", () => {
    expect([...parseOpticaPon(OPTICA)]).toEqual([
      [1, -21.01],
      [2, -20.51],
      [14, -21.09],
      [83, -31.55],
    ]);
  });

  it("lê o RX de uma ONU sem confundir com o OLT RECV POWER, e o erro -19 da placa", () => {
    const porOnu = `show optic_module slot 11 pon 1 onu 1\r
SEND POWER   :  2.32\t(Dbm)\r
RECV POWER   : -21.31\t(Dbm)\r
OLT RECV POWER : -18.99\t(Dbm)\r
Admin\\onu# `;
    expect(parseOpticaOnu(porOnu)).toBe(-21.31);
    expect(parseOpticaOnu("Admin\\onu# ")).toBeNull();
    const erro = `show optic_module_para slot 14 pon 1\r
The error code [ -19 ] is not defined!\r
Command executes failed.\r
Admin\\card# `;
    expect(parseOpticaPon(erro).size).toBe(0);
  });

  it("lê o MAC do roteador atrás da ONU em bridge", () => {
    const saida = `show mac_list slot 11 pon 1 onu 2 port 1\r
SLOT=11 PON=1 ONU=2,PORT=1\r
----------MAC LIST, ITEM = 1----------\r
001\tBC-0F-9A-C2-77-83\t Vid:0\r
----------------------------\r
Admin\\onu# `;
    expect(parseMacList(saida)).toEqual(["BC:0F:9A:C2:77:83"]);
    expect(parseMacList("[ ERR -21 ] linecard no return!\r\nCommand executes failed.")).toEqual([]);
  });

  it("lê slot/PON/ONU do porta_olt do cadastro", () => {
    expect(parsePortaOlt("131405")).toBe("13/14/5");
    expect(parsePortaOlt("1314005")).toBe("13/14/5");
    expect(parsePortaOlt("110112")).toBe("11/1/12");
    expect(parsePortaOlt("13/14/5")).toBe("13/14/5");
    expect(parsePortaOlt(" 13-14-05 ")).toBe("13/14/5");
    expect(parsePortaOlt("1314")).toBeNull(); // só slot e PON
    expect(parsePortaOlt("")).toBeNull();
    expect(parsePortaOlt(null)).toBeNull();
  });

  it("compara SN e MAC sem separadores", () => {
    expect(chaveSn("FHTTfe02b1b2")).toBe("FHTTFE02B1B2");
    expect(chaveSn("e0:67:b3:81:36:e0")).toBe(chaveSn("e067b38136e0"));
  });

  it("pega o IP da WAN PPPoE e ignora 0.0.0.0", () => {
    expect(parseWanIps(WAN)).toEqual(["100.64.65.170"]);
  });

  it("classifica o sinal", () => {
    expect(classificarSinal(-21.31)).toBe("bom");
    expect(classificarSinal(-26)).toBe("atencao");
    expect(classificarSinal(-28.5)).toBe("critico");
    expect(classificarSinal(undefined)).toBeNull();
  });
});

describe("OLT Arealva: só leitura", () => {
  it("deixa passar só cd onu e show", () => {
    for (const c of ["cd onu", "cd card", "cd .."]) expect(comandoSeguro(c)).toBe(true);
    expect(comandoSeguro("show optic_module slot 11 pon 1 onu 1")).toBe(true);
    for (const c of [
      "set whitelist phy_addr address X",
      "apply wancfg slot 11 1 1",
      "no whitelist slot 11 pon 1 onu 1",
      "reboot",
      "show onu; reboot",
      "cd lan",
      "save",
    ])
      expect(comandoSeguro(c)).toBe(false);
  });

  it("aceita host:porta no OLT_IP", () => {
    expect(enderecoArealva("172.16.255.2")).toEqual({ host: "172.16.255.2", porta: 23 });
    expect(enderecoArealva("1.2.3.4:2323")).toEqual({ host: "1.2.3.4", porta: 2323 });
  });
});

describe("OLT Arealva: montarOnus", () => {
  const cli = (login: string) => ({ login, nome: login, bairro: null, ativo: true, bloqueado: false });
  const onu = (n: number, sn: string, estado = "up") => ({ slot: 11, pon: 1, onu: n, tipo: "HG6145E", sn, estado });
  const lidoEm = "2026-12-17T10:00:00.000Z";

  it("PPPoE aberto > SN no cadastro > histórico, com RX e histórico gravado", async () => {
    let gravado: any = null;
    const onus = await montarOnus(
      [onu(1, "SN1"), onu(2, "SN2"), onu(3, "SN3", "dn"), onu(4, "SN4"), onu(5, "SN5"), onu(6, "SN6")],
      new Map([["11/1/1", -20], ["11/1/2", -28], ["11/1/4", -26]]),
      new Map([
        ["11/1/1", { ip: "100.64.0.1", macs: [], pppoe: "joao", lidoEm }],
        ["11/1/4", { ip: null, macs: [], pppoe: null, lidoEm }],
        ["11/1/5", { ip: null, macs: ["BC:0F:9A:C2:77:83"], pppoe: null, lidoEm }],
      ]),
      {
        clientesPorSn: async () =>
          new Map([["SN1", cli("antigo")], ["SN2", cli("maria")], ["BC0F9AC27783", cli("ana")]]),
        // A porta 11/1/1 perde para o PPPoE e a 11/1/2 para o SN; a 11/1/6 vale.
        clientesPorPorta: async () =>
          new Map([["11/1/1", cli("x")], ["11/1/2", cli("y")], ["11/1/6", cli("bia")]]),
        clientesPorLogin: async (l) => new Map(l.map((x) => [x, cli(x)])),
        lerHistorico: () => ({ "11/1/3|SN3": { login: "pedro", vistoEm: "2026-12-01T00:00:00.000Z" } }),
        gravarHistorico: (h) => (gravado = h),
      },
    );
    expect(onus.map((o) => [o.cliente?.login ?? null, o.clienteOrigem, o.rx, o.sinal])).toEqual([
      ["joao", "agora", -20, "bom"],
      ["maria", "cadastro", -28, "critico"],
      ["pedro", "historico", null, null],
      [null, null, -26, "atencao"],
      ["ana", "agora", null, null],
      ["bia", "porta", null, null],
    ]);
    expect(onus[0].pppoe).toBe("joao");
    expect(onus[4].macs).toEqual(["BC:0F:9A:C2:77:83"]);
    expect(gravado["11/1/1|SN1"]).toEqual({ login: "joao", vistoEm: lidoEm });
  });
});

describe("OLT Arealva: cadastro do MK-Auth", () => {
  it("acha pelo SN no tags (como o ClientAnalytics), com ou sem as letras do fabricante, e pela porta", async () => {
    const { default: MkauthSource } = await import("../../database/MkauthSource");
    const original = MkauthSource.query;
    const linhas = [
      { login: "velho", nome: "Velho", cli_ativado: "n", bloqueado: "nao", tags: "FHTTfe02b1b2", porta_olt: "1101" },
      { login: "joao", nome: "João", cli_ativado: "s", bloqueado: "nao", tags: " FHTTfe02b1b2 ", porta_olt: "1101" },
      { login: "maria", nome: "Maria", cli_ativado: "s", bloqueado: "sim", tags: "fe:02:b5:ab", porta_olt: "" },
      { login: "rose", nome: "Rose", cli_ativado: "s", bloqueado: "nao", tags: "", mac_serial: "DGST-2140-E0AF", porta_olt: "" },
      { login: "bia", nome: "Bia", cli_ativado: "s", bloqueado: "nao", tags: "", porta_olt: "110107" },
    ];
    (MkauthSource as any).query = async () => linhas;
    try {
      const mod = await import("../oltArealva");
      const porSn = await mod.clientesPorSn(["FHTTFE02B1B2", "FHTTFE02B5AB", "DGST2140E0AF", "FHTT00000000"]);
      expect(porSn.get("FHTTFE02B1B2")?.login).toBe("joao"); // ativo ganha do desativado
      expect(porSn.get("FHTTFE02B5AB")?.login).toBe("maria"); // só os dígitos hex
      expect(porSn.get("FHTTFE02B5AB")?.bloqueado).toBe(true);
      expect(porSn.get("DGST2140E0AF")?.login).toBe("rose");
      expect(porSn.has("FHTT00000000")).toBe(false);
      const porPorta = await mod.clientesPorPorta();
      expect(porPorta.get("11/1/7")?.login).toBe("bia");
      expect(porPorta.size).toBe(1); // "1101" é só slot e PON
    } finally {
      (MkauthSource as any).query = original;
    }
  });
});
