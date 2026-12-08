/**
 * Escapa texto que vai entrar numa string de HTML montada à mão (template
 * string), não pelo React. Use sempre que interpolar dado vindo do backend,
 * do usuário ou de outra pessoa dentro de HTML que será inserido via
 * innerHTML, Leaflet (divIcon/bindPopup), document.write, insertAdjacentHTML
 * etc. — senão um valor como `<img onerror=...>` vira código (XSS).
 *
 * Onde o React desenha ({valor} no JSX) isso já é feito automaticamente e não
 * é preciso chamar esta função.
 */
export function escaparHtml(valor: unknown): string {
  return String(valor ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c] as string,
  );
}
