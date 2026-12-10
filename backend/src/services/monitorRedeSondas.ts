import { execFile } from "child_process";
import net from "net";
import type { TipoSonda } from "../entities/MonitorRedeHost";

/** Resultado de um teste de um equipamento. */
export type ResultadoSonda = {
  ok: boolean;
  latencia_ms: number | null;
  mensagem: string;
};

/**
 * IP (v4 ou v6) ou nome de máquina. Nunca começa com "-", para o endereço não
 * virar opção do comando `ping`.
 */
const HOST_VALIDO = /^(?!-)[A-Za-z0-9._:-]{1,253}$/;

export function hostValido(host: string): boolean {
  return HOST_VALIDO.test(host);
}

export function urlValida(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Argumentos do `ping` do sistema para um único pacote. */
export function argumentosPing(
  host: string,
  timeoutMs: number,
  plataforma: NodeJS.Platform = process.platform,
): string[] {
  if (plataforma === "win32") {
    return ["-n", "1", "-w", String(timeoutMs), host];
  }
  // Linux (iputils/busybox): -W em segundos, inteiro
  const segundos = Math.max(1, Math.ceil(timeoutMs / 1000));
  return ["-n", "-c", "1", "-W", String(segundos), host];
}

/**
 * Lê a saída do `ping` (Linux ou Windows, em português ou inglês).
 * No Windows o código de saída é 0 até com "Host de destino inacessível"
 * vindo do roteador, então só conta como resposta se tiver TTL.
 */
export function lerSaidaPing(
  saida: string,
): { respondeu: boolean; latencia_ms: number | null } {
  const temTtl = /ttl[=:]\s*\d+/i.test(saida);
  const tempo = /(?:time|tempo)\s*([=<])\s*([\d.,]+)\s*ms/i.exec(saida);
  let latencia: number | null = null;
  if (tempo) {
    const n = Number(tempo[2].replace(",", "."));
    if (Number.isFinite(n)) latencia = tempo[1] === "<" ? 0 : Math.round(n);
  }
  return { respondeu: temTtl, latencia_ms: temTtl ? latencia : null };
}

function ping(host: string, timeoutMs: number): Promise<ResultadoSonda> {
  if (!hostValido(host)) {
    return Promise.resolve({ ok: false, latencia_ms: null, mensagem: "Endereço inválido" });
  }
  const inicio = Date.now();
  return new Promise((resolve) => {
    execFile(
      "ping",
      argumentosPing(host, timeoutMs),
      { timeout: timeoutMs + 3000, windowsHide: true },
      (erro, stdout) => {
        const { respondeu, latencia_ms } = lerSaidaPing(String(stdout || ""));
        if (respondeu) {
          const ms = latencia_ms ?? Date.now() - inicio;
          resolve({ ok: true, latencia_ms: ms, mensagem: `Respondeu em ${ms} ms` });
          return;
        }
        const semComando = (erro as NodeJS.ErrnoException | null)?.code === "ENOENT";
        resolve({
          ok: false,
          latencia_ms: null,
          mensagem: semComando ? "Comando ping não encontrado no servidor" : "Sem resposta ao ping",
        });
      },
    );
  });
}

function tcp(host: string, porta: number, timeoutMs: number): Promise<ResultadoSonda> {
  if (!hostValido(host)) {
    return Promise.resolve({ ok: false, latencia_ms: null, mensagem: "Endereço inválido" });
  }
  const inicio = Date.now();
  return new Promise((resolve) => {
    const socket = net.connect({ host, port: porta });
    let terminou = false;
    const fim = (r: ResultadoSonda) => {
      if (terminou) return;
      terminou = true;
      socket.destroy();
      resolve(r);
    };
    socket.setTimeout(timeoutMs, () =>
      fim({ ok: false, latencia_ms: null, mensagem: `Porta ${porta} não respondeu a tempo` }),
    );
    socket.once("connect", () => {
      const ms = Date.now() - inicio;
      fim({ ok: true, latencia_ms: ms, mensagem: `Porta ${porta} aberta (${ms} ms)` });
    });
    socket.once("error", (e: NodeJS.ErrnoException) =>
      fim({
        ok: false,
        latencia_ms: null,
        mensagem:
          e.code === "ECONNREFUSED"
            ? `Porta ${porta} recusou a conexão`
            : `Falha na porta ${porta}: ${e.code || e.message}`,
      }),
    );
  });
}

async function http(url: string, timeoutMs: number): Promise<ResultadoSonda> {
  if (!urlValida(url)) {
    return { ok: false, latencia_ms: null, mensagem: "URL inválida" };
  }
  const inicio = Date.now();
  try {
    const resposta = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "User-Agent": "WipMonitorRede/1.0" },
    });
    const ms = Date.now() - inicio;
    // Não precisamos do corpo; libera a conexão.
    resposta.body?.cancel().catch(() => undefined);
    const ok = resposta.status < 400;
    return {
      ok,
      latencia_ms: ok ? ms : null,
      mensagem: `HTTP ${resposta.status} (${ms} ms)`,
    };
  } catch (e: any) {
    const tempoEsgotado = e?.name === "TimeoutError" || e?.name === "AbortError";
    return {
      ok: false,
      latencia_ms: null,
      mensagem: tempoEsgotado
        ? "Não respondeu a tempo"
        : `Falha: ${e?.cause?.code || e?.message || "erro desconhecido"}`,
    };
  }
}

/** Testa um equipamento uma vez, conforme o tipo de sonda. */
export function testar(alvo: {
  tipo: TipoSonda;
  endereco: string;
  porta: number | null;
  timeout_ms: number;
}): Promise<ResultadoSonda> {
  const timeout = Math.min(Math.max(alvo.timeout_ms || 2000, 200), 15000);
  if (alvo.tipo === "tcp") return tcp(alvo.endereco, alvo.porta || 80, timeout);
  if (alvo.tipo === "http") return http(alvo.endereco, timeout);
  return ping(alvo.endereco, timeout);
}
