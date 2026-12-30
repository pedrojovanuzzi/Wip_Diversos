import { beforeEach, describe, expect, it, vi } from "vitest";

const local = vi.hoisted(() => vi.fn());
const mk = vi.hoisted(() => vi.fn());
const enviarTemplate = vi.hoisted(() => vi.fn());
const buscaClientes = vi.hoisted(() => vi.fn());
vi.mock("../../database/DataSource", () => ({ default: { query: local } }));
vi.mock("../../database/MkauthSource", () => ({
  default: {
    query: mk,
    manager: { query: mk },
    getRepository: () => ({
      find: async (opcoes: any) => (buscaClientes(opcoes), [
        { id: 1, login: "com.chamado", nome: "Maria", celular: "14999998888" },
        { id: 2, login: "sem.chamado", nome: "João", celular: "14999997777" },
      ]),
    }),
  },
}));
vi.mock("../../database/API_MK", () => ({ default: {} }));
vi.mock("axios", () => ({ default: { post: enviarTemplate } }));

import { atualizarSituacoes, enviarComRegistro } from "../chamadoAvisos";
import { modeloDoAssunto, montarTexto, numeroWhatsapp } from "../whatsappModelos";
import Whatsapp from "../../controller/Whatsapp";

const resposta = () => {
  const res: any = {};
  res.status = vi.fn(() => res);
  res.json = vi.fn(() => res);
  return res;
};
const aviso = { chamado_id: 7, modelo: "x", numero: "5514999998888", texto: "oi", por: "admin" };

beforeEach(() => {
  vi.resetAllMocks();
  local.mockResolvedValue({ insertId: 9 });
});

describe("modelos", () => {
  it("acha o modelo pelo assunto, sem ligar para caixa e espaços", () => {
    expect(modeloDoAssunto(" cancelamento  pela empresa ")?.nome).toBe("cancelamento_pela_empresa");
    expect(modeloDoAssunto("CANCELAMENTO")).toBeUndefined();
    expect(modeloDoAssunto("")).toBeUndefined();
  });
  it("tem um valor para cada variável do texto", () => {
    const m = modeloDoAssunto("CANCELAMENTO PELA EMPRESA")!;
    expect(montarTexto(m.corpo!, m.parametros)).not.toContain("{{");
  });
  it("monta o número, inclusive com DDD 55", () => {
    expect(numeroWhatsapp("(14) 99999-8888")).toBe("5514999998888");
    expect(numeroWhatsapp("(55) 99999-8888")).toBe("5555999998888");
    expect(numeroWhatsapp("5514999998888")).toBe("5514999998888");
    expect(numeroWhatsapp("", "1433334444")).toBe("551433334444");
    expect(numeroWhatsapp("123", null)).toBeNull();
  });
});

describe("registro", () => {
  it("grava antes de mandar e depois anota o id da Meta", async () => {
    await enviarComRegistro(aviso, async () => {
      expect(local).toHaveBeenCalledTimes(1);
      return { messages: [{ id: "wamid.1" }] };
    });
    expect(local.mock.calls[1][0]).toContain("'enviado'");
    expect(local.mock.calls[1][1]).toEqual([expect.any(String), "wamid.1", 9]);
  });
  it("anota a falha e repassa o erro", async () => {
    await expect(
      enviarComRegistro(aviso, async () => {
        throw new Error("recusado");
      }),
    ).rejects.toThrow("recusado");
    expect(local.mock.calls[1][0]).toContain("'falhou'");
  });
  it("não manda se o registro falhar", async () => {
    local.mockRejectedValue(new Error("banco fora"));
    const enviar = vi.fn();
    await expect(enviarComRegistro(aviso, enviar)).rejects.toThrow("banco fora");
    expect(enviar).not.toHaveBeenCalled();
  });
  it("grava as situações da Meta e nunca lança", async () => {
    await atualizarSituacoes([{ id: "wamid.1", status: "read" }, { status: "outro" }]);
    expect(local).toHaveBeenCalledTimes(1);
    expect(local.mock.calls[0][1]).toEqual(["lido", expect.any(String), "wamid.1", "lido"]);
    local.mockRejectedValue(new Error("banco fora"));
    await expect(atualizarSituacoes([{ id: "a", status: "failed" }])).resolves.toBeUndefined();
  });
});

describe("disparo em massa com o modelo de cancelamento", () => {
  const req: any = {
    user: { permission: 5, login: "admin" },
    body: {
      clientIds: [1, 2],
      templateName: "cancelamento_pela_empresa",
      templateParams: ["{nome}", "{chamado}", "{login}", "{abertura}"],
    },
  };
  const chamado = { id: 7, chamado: "3010", login: "Com.Chamado", abertura: "30/10/2026" };

  it("só manda para quem tem o chamado, com os dados dele", async () => {
    mk.mockResolvedValue([chamado]);
    local.mockImplementation(async (sql: string) => (sql.includes("SELECT") ? [] : { insertId: 9 }));
    enviarTemplate.mockResolvedValue({ data: { messages: [{ id: "wamid.1" }] } });
    const res = resposta();
    await Whatsapp.sendBroadcast(req, res);
    expect(res.json.mock.calls[0][0]).toMatchObject({ successCount: 1, failureCount: 1 });
    expect(enviarTemplate).toHaveBeenCalledTimes(1);
    const valores = enviarTemplate.mock.calls[0][1].template.components[0].parameters;
    expect(valores.map((v: any) => v.text)).toEqual(["Maria", "3010", "com.chamado", "30/10/2026"]);
  });
  it("não repete para quem já foi avisado", async () => {
    mk.mockResolvedValue([chamado]);
    local.mockResolvedValue([{ chamado_id: 7, situacao: "entregue" }]);
    const res = resposta();
    await Whatsapp.sendBroadcast(req, res);
    expect(res.json.mock.calls[0][0]).toMatchObject({ successCount: 0, failureCount: 2 });
    expect(enviarTemplate).not.toHaveBeenCalled();
  });
});

describe("aviso pela fila de chamados", () => {
  const chamado = {
    id: 7,
    chamado: "3010",
    assunto: "CANCELAMENTO PELA EMPRESA",
    login: "maria",
    nome: "Maria",
    abertura: "30/10/2026",
  };
  const preparar = (c: any, ultimo: any[] = [], cliente: any = { nome: "Maria  Silva", celular: "(14) 99999-8888" }) => {
    mk.mockImplementation(async (sql: string) =>
      sql.includes("sis_suporte") ? (c ? [c] : []) : sql.includes("sis_cliente") ? [cliente] : {},
    );
    local.mockImplementation(async (sql: string) => (sql.includes("SELECT") ? ultimo : { insertId: 9 }));
    enviarTemplate.mockResolvedValue({ data: { messages: [{ id: "wamid.1" }] } });
  };
  const avisar = async (body: any = {}) => {
    const { default: Chamados } = await import("../../controller/Chamados");
    const res = resposta();
    await Chamados.avisarFila({ params: { id: "7" }, body, user: { login: "admin" } } as any, res);
    return res.status.mock.calls[0][0];
  };

  it("manda com os dados do chamado", async () => {
    preparar(chamado);
    expect(await avisar()).toBe(201);
    const corpo = enviarTemplate.mock.calls[0][1];
    expect(corpo.to).toBe("5514999998888");
    expect(corpo.template.name).toBe("cancelamento_pela_empresa");
    expect(corpo.template.components[0].parameters.map((p: any) => p.text)).toEqual([
      "Maria Silva", "3010", "maria", "30/10/2026",
    ]);
  });
  it("só repete com reenviar", async () => {
    preparar(chamado, [{ chamado_id: 7, situacao: "lido", por: "admin" }]);
    expect(await avisar()).toBe(409);
    expect(enviarTemplate).not.toHaveBeenCalled();
    expect(await avisar({ reenviar: true })).toBe(201);
  });
  it("recusa outro assunto, chamado fechado e cliente sem celular", async () => {
    preparar({ ...chamado, assunto: "SEM CONEXAO" });
    expect(await avisar()).toBe(400);
    preparar(null);
    expect(await avisar()).toBe(400);
    preparar(chamado, [], { nome: "Maria", celular: "" });
    expect(await avisar()).toBe(400);
    expect(enviarTemplate).not.toHaveBeenCalled();
  });
  it("mostra o erro da Meta", async () => {
    preparar(chamado);
    enviarTemplate.mockRejectedValue({ response: { data: { error: { message: "template não existe" } } } });
    expect(await avisar()).toBe(502);
  });
});

describe("filtro por assunto do chamado", () => {
  const buscar = async (body: any) => {
    const res = resposta();
    await Whatsapp.searchClients({ user: { permission: 5 }, body } as any, res);
    return res;
  };
  it("busca só os logins com chamado do assunto", async () => {
    mk.mockResolvedValue([{ login: "maria" }]);
    await buscar({ assunto: "cancelamento pela empresa", status: "s" });
    expect(mk.mock.calls[0][1]).toEqual(["CANCELAMENTO PELA EMPRESA"]);
    expect(buscaClientes.mock.calls[0][0].where).toMatchObject({
      cli_ativado: "s",
      login: { _value: ["maria"] },
    });
  });
  it("não devolve todo mundo quando ninguém tem o chamado", async () => {
    mk.mockResolvedValue([]);
    const res = await buscar({ assunto: "INEXISTENTE" });
    expect(res.json).toHaveBeenCalledWith([]);
    expect(buscaClientes).not.toHaveBeenCalled();
  });
  it("sem assunto, não consulta os chamados", async () => {
    await buscar({ nome: "maria" });
    expect(mk).not.toHaveBeenCalled();
    expect(buscaClientes).toHaveBeenCalledTimes(1);
  });
});
