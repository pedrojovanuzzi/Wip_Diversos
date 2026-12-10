import { describe, it, expect, vi } from "vitest";

// Só as funções puras: nada de banco.
vi.mock("../../database/DataSource", () => ({ default: { isInitialized: false } }));
vi.mock("../../entities/MonitorRedeHost", () => ({ MonitorRedeHost: class {} }));
vi.mock("../../entities/MonitorRedeEvento", () => ({ MonitorRedeEvento: class {} }));
vi.mock("../../entities/MonitorRedeConfig", () => ({ MonitorRedeConfig: class {} }));
vi.mock("../../controller/whatsapp/config", () => ({ url: "https://x/messages", token: "t" }));

import {
  argumentosPing,
  hostValido,
  lerSaidaPing,
  urlValida,
} from "../monitorRedeSondas";
import { calcularDisponibilidade, proximaSituacao } from "../MonitorRedeService";

describe("monitorRedeSondas", () => {
  it("aceita IP e nome, recusa o que viraria opção do ping", () => {
    expect(hostValido("10.0.0.1")).toBe(true);
    expect(hostValido("olt-centro.wip.local")).toBe(true);
    expect(hostValido("2001:db8::1")).toBe(true);
    expect(hostValido("-f")).toBe(false);
    expect(hostValido("1.1.1.1; rm -rf /")).toBe(false);
    expect(hostValido("")).toBe(false);
  });

  it("só aceita URL http/https", () => {
    expect(urlValida("https://wip.com.br/status")).toBe(true);
    expect(urlValida("ftp://x")).toBe(false);
    expect(urlValida("wip.com.br")).toBe(false);
  });

  it("monta os argumentos do ping por sistema", () => {
    expect(argumentosPing("1.1.1.1", 2000, "linux")).toEqual(["-n", "-c", "1", "-W", "2", "1.1.1.1"]);
    expect(argumentosPing("1.1.1.1", 500, "linux")).toEqual(["-n", "-c", "1", "-W", "1", "1.1.1.1"]);
    expect(argumentosPing("1.1.1.1", 2000, "win32")).toEqual(["-n", "1", "-w", "2000", "1.1.1.1"]);
  });

  it("lê a saída do ping no Linux", () => {
    const saida = "64 bytes from 1.1.1.1: icmp_seq=1 ttl=57 time=12.4 ms";
    expect(lerSaidaPing(saida)).toEqual({ respondeu: true, latencia_ms: 12 });
  });

  it("lê a saída do ping no Windows em português", () => {
    expect(lerSaidaPing("Resposta de 10.0.0.1: bytes=32 tempo=3ms TTL=64")).toEqual({
      respondeu: true,
      latencia_ms: 3,
    });
    expect(lerSaidaPing("Resposta de 10.0.0.1: bytes=32 tempo<1ms TTL=64")).toEqual({
      respondeu: true,
      latencia_ms: 0,
    });
  });

  it("host inacessível no Windows não conta como resposta", () => {
    const saida = "Resposta de 10.0.0.254: Host de destino inacessível.";
    expect(lerSaidaPing(saida).respondeu).toBe(false);
  });
});

describe("proximaSituacao", () => {
  const base = { situacao: "ok" as const, falhas_seguidas: 0, falhas_para_cair: 2 };

  it("respondeu: fica ok e zera as falhas", () => {
    expect(
      proximaSituacao({ ...base, situacao: "caido", falhas_seguidas: 5 }, { ok: true }, false),
    ).toEqual({ situacao: "ok", falhas_seguidas: 0 });
  });

  it("primeira falha vira alerta, a segunda derruba", () => {
    const um = proximaSituacao(base, { ok: false }, false);
    expect(um).toEqual({ situacao: "alerta", falhas_seguidas: 1 });
    const dois = proximaSituacao({ ...base, ...um }, { ok: false }, false);
    expect(dois).toEqual({ situacao: "caido", falhas_seguidas: 2 });
  });

  it("com o pai fora do ar fica inalcançável em vez de caído", () => {
    expect(proximaSituacao({ ...base, falhas_seguidas: 1 }, { ok: false }, true)).toEqual({
      situacao: "inalcancavel",
      falhas_seguidas: 2,
    });
  });

  it("limite de 1 falha derruba na hora", () => {
    expect(proximaSituacao({ ...base, falhas_para_cair: 1 }, { ok: false }, false).situacao).toBe(
      "caido",
    );
  });
});

describe("calcularDisponibilidade", () => {
  const hora = 3600_000;
  const agora = 100 * hora;
  const inicio = agora - 24 * hora;

  it("sem eventos e ok o tempo todo: 100%", () => {
    expect(calcularDisponibilidade([], "ok", inicio, agora, 0)).toBe(100);
  });

  it("caiu por 6 das 24 horas: 75%", () => {
    const eventos = [
      { de: "ok", para: "caido", created_at: new Date(inicio + 10 * hora) },
      { de: "caido", para: "ok", created_at: new Date(inicio + 16 * hora) },
    ];
    expect(calcularDisponibilidade(eventos, "ok", inicio, agora, 0)).toBe(75);
  });

  it("cadastrado há 2 horas conta só a partir do cadastro", () => {
    const criado = agora - 2 * hora;
    const eventos = [{ de: "ok", para: "caido", created_at: new Date(agora - hora) }];
    expect(calcularDisponibilidade(eventos, "caido", inicio, agora, criado)).toBe(50);
  });

  it("o tempo em \"falhando\" não conta como no ar", () => {
    const eventos = [
      { de: "desconhecido", para: "alerta", created_at: new Date(inicio + 1 * hora) },
      { de: "alerta", para: "caido", created_at: new Date(inicio + 2 * hora) },
    ];
    expect(calcularDisponibilidade(eventos, "caido", inicio, agora, 0)).toBe(0);
  });

  it("só pausado/desconhecido: sem número", () => {
    expect(calcularDisponibilidade([], "pausado", inicio, agora, 0)).toBeNull();
  });
});
