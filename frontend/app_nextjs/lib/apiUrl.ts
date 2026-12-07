import "server-only";

/**
 * Endereço do backend para as chamadas feitas PELO SERVIDOR do Next
 * (validar o login, apiFetch, Server Actions).
 *
 * O navegador precisa da URL pública (REACT_APP_URL), mas o servidor do Next
 * roda na mesma máquina do backend: usando a pública, cada página saía pela
 * internet, passava pelo Cloudflare e voltava, e ficava lenta ou caía em 522
 * quando esse caminho falhava. Em produção, defina no .env do Next:
 *
 *   API_URL_INTERNA="http://localhost:3000/api"
 *
 * Sem ela, cai na REACT_APP_URL (como era antes).
 */
export function apiUrlServidor(): string | undefined {
  const url = process.env.API_URL_INTERNA || process.env.REACT_APP_URL;
  avisarUmaVez(url);
  return url;
}

let avisado = false;

/**
 * Diz no log (pm2 logs nextjs), uma vez por processo, por onde o servidor do
 * Next fala com o backend. Sem a API_URL_INTERNA, cada página dá a volta pela
 * internet: é o primeiro suspeito quando toda página demora.
 */
function avisarUmaVez(url: string | undefined) {
  if (avisado) return;
  avisado = true;
  if (!url) return;
  const interna = !!process.env.API_URL_INTERNA;
  let host = url;
  try {
    host = new URL(url).host;
  } catch {}
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host);
  console.log(
    `[api] servidor do Next fala com o backend em ${host}` +
      (interna ? " (API_URL_INTERNA)" : " (REACT_APP_URL)"),
  );
  if (!local) {
    console.warn(
      `[api] ATENÇÃO: ${host} não é local. Cada página vai validar o login e buscar dados dando a volta pela internet (Cloudflare). ` +
        `Defina API_URL_INTERNA="http://localhost:3000/api" no .env do Next se o backend roda na mesma máquina.`,
    );
  }
}

/** Chamada ao backend que passou deste tempo aparece no log como lenta. */
export const LIMITE_LENTO_MS = 300;
