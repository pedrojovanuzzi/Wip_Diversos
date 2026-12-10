import { describe, it, expect, vi } from "vitest";

// Só as regras: nada de WhatsApp de verdade.
vi.mock("axios", () => ({ default: { post: vi.fn() } }));
vi.mock("../../controller/whatsapp/config", () => ({ url: "https://x/messages", token: "t" }));

import {
  contarAfetados,
  enviarParaTodos,
  escolherQuedas,
  escolherVoltas,
  limparVariavel,
  montarVariaveis,
  normalizarNumeros,
} from "../monitorRedeAvisos";

const MIN = 60_000;
const agora = 1_000 * MIN;

const regras = {
  whatsapp_ativo: true,
  numeros: "5511999998888",
  espera_minutos: 3,
  repetir_minutos: 30,
  avisar_volta: true,
};

function host(p: Partial<Parameters<typeof escolherQuedas>[0][number]> = {}) {
  return {
    id: 1,
    nome: "Torre Centro",
    endereco: "10.0.1.1",
    tipo: "ping" as const,
    porta: null,
    ativo: true,
    avisar: true,
    situacao: "caido" as const,
    situacao_desde: new Date(agora - 5 * MIN),
    ultima_mensagem: "Sem resposta ao ping",
    pai_id: null,
    alerta_queda_em: null,
    ultimo_alerta_em: null,
    ...p,
  };
}

describe("normalizarNumeros", () => {
  it("põe 55 em número só com DDD, tira símbolos e repetidos", () => {
    expect(normalizarNumeros("(11) 99999-8888, 5511999998888\n+55 21 3333-4444")).toEqual([
      "5511999998888",
      "552133334444",
    ]);
  });

  it("ignora o que não é telefone", () => {
    expect(normalizarNumeros("abc 123 9999")).toEqual([]);
  });
});

describe("escolherQuedas (proteção contra falso positivo)", () => {
  it("caído há mais que a espera: avisa", () => {
    expect(escolherQuedas([host()], regras, agora)).toHaveLength(1);
  });

  it("caído há menos que a espera: ainda não", () => {
    expect(
      escolherQuedas([host({ situacao_desde: new Date(agora - 1 * MIN) })], regras, agora),
    ).toHaveLength(0);
  });

  it("falhando, inalcançável, pausado ou com aviso desligado: não avisa", () => {
    const lista = [
      host({ id: 1, situacao: "alerta" as any }),
      host({ id: 2, situacao: "inalcancavel" as any }),
      host({ id: 3, ativo: false }),
      host({ id: 4, avisar: false }),
    ];
    expect(escolherQuedas(lista, regras, agora)).toHaveLength(0);
  });

  it("queda já avisada não avisa de novo", () => {
    expect(
      escolherQuedas([host({ alerta_queda_em: new Date(agora - MIN) })], regras, agora),
    ).toHaveLength(0);
  });

  it("caiu de novo logo depois de um aviso: espera o intervalo de repetição", () => {
    const recente = host({ ultimo_alerta_em: new Date(agora - 10 * MIN) });
    expect(escolherQuedas([recente], regras, agora)).toHaveLength(0);
    const antigo = host({ ultimo_alerta_em: new Date(agora - 40 * MIN) });
    expect(escolherQuedas([antigo], regras, agora)).toHaveLength(1);
  });
});

describe("escolherVoltas", () => {
  const avisado = { alerta_queda_em: new Date(agora - 20 * MIN) };

  it("no ar há mais que a espera e com queda avisada: avisa a volta", () => {
    const h = host({ ...avisado, situacao: "ok" as any, situacao_desde: new Date(agora - 4 * MIN) });
    expect(escolherVoltas([h], regras, agora)).toHaveLength(1);
  });

  it("acabou de voltar: espera para não avisar volta e queda em sequência", () => {
    const h = host({ ...avisado, situacao: "ok" as any, situacao_desde: new Date(agora - MIN) });
    expect(escolherVoltas([h], regras, agora)).toHaveLength(0);
  });

  it("queda que não foi avisada não gera aviso de volta", () => {
    const h = host({ situacao: "ok" as any, situacao_desde: new Date(agora - 10 * MIN) });
    expect(escolherVoltas([h], regras, agora)).toHaveLength(0);
  });
});

describe("montarVariaveis", () => {
  it("um equipamento: nome, endereço, situação, data e detalhe", () => {
    const [equip, situacao, desde, detalhe] = montarVariaveis("queda", [host()], [host()], agora);
    expect(equip).toBe("Torre Centro (10.0.1.1)");
    expect(situacao).toBe("FORA DO AR");
    expect(desde).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    expect(detalhe).toBe("Sem resposta ao ping");
  });

  it("vários no mesmo momento viram uma mensagem só", () => {
    const a = host({ id: 1, nome: "A" });
    const b = host({ id: 2, nome: "B" });
    expect(montarVariaveis("queda", [a, b], [a, b], agora)[0]).toBe("2 equipamentos: A, B");
  });

  it("conta os equipamentos atrás que ficaram inalcançáveis", () => {
    const pai = host({ id: 1 });
    const filho = host({ id: 2, pai_id: 1, situacao: "inalcancavel" as any });
    const neto = host({ id: 3, pai_id: 2, situacao: "inalcancavel" as any });
    expect(contarAfetados(pai, [pai, filho, neto])).toBe(2);
    expect(montarVariaveis("queda", [pai], [pai, filho, neto], agora)[3]).toContain(
      "2 equipamentos ligados atrás também sem resposta",
    );
  });

  it("quase tudo fora ao mesmo tempo: sugere conferir o próprio servidor", () => {
    const todos = [1, 2, 3, 4].map((id) => host({ id }));
    expect(montarVariaveis("queda", [todos[0]], todos, agora)[3]).toContain(
      "4 de 4 sem resposta ao mesmo tempo",
    );
  });

  it("na volta diz quanto tempo ficou fora", () => {
    const h = host({ situacao: "ok" as any, situacao_desde: new Date(agora - 4 * MIN) });
    const v = montarVariaveis("volta", [h], [h], agora, { 1: agora - 79 * MIN });
    expect(v[1]).toBe("DE VOLTA AO AR");
    expect(v[3]).toBe("Voltou a responder. Ficou fora por 1 h 15 min");
  });

  it("variável sem quebra de linha e nunca vazia (a Meta recusa)", () => {
    expect(limparVariavel("a\n\tb    c", "-")).toBe("a b c");
    expect(limparVariavel("   ", "-")).toBe("-");
  });
});

describe("enviarParaTodos", () => {
  it("conta os enviados e guarda o erro de cada número", async () => {
    const enviar = vi.fn(async (n: string) => (n === "2" ? "Template não encontrado" : null));
    const r = await enviarParaTodos(["1", "2", "3"], ["a", "b", "c", "d"], enviar);
    expect(r.enviados).toBe(2);
    expect(r.erros).toEqual([{ numero: "2", erro: "Template não encontrado" }]);
    expect(enviar).toHaveBeenCalledTimes(3);
  });
});
