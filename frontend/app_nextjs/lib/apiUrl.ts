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
  return process.env.API_URL_INTERNA || process.env.REACT_APP_URL;
}
