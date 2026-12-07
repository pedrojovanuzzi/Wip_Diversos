import plugin from "tailwindcss/plugin";
import colors from "tailwindcss/colors";
import fs from "fs";
import path from "path";

/**
 * Tema escuro sem precisar escrever `dark:` em cada tela.
 *
 * As telas foram feitas para fundo claro (bg-white, bg-gray-50, text-gray-700,
 * border-gray-300, selos bg-green-100 text-green-800...). Com a classe `dark`
 * no <html>, este plugin troca essas classes pelos equivalentes escuros:
 *
 * - fundos claros neutros (white e 50–300 de gray/slate/zinc/neutral/stone)
 *   viram superfícies escuras;
 * - textos escuros neutros (600–900, black) viram claros;
 * - bordas e divisórias claras viram escuras;
 * - selos e avisos coloridos claros (bg-*-50/100/200) viram um tom
 *   transparente da cor, e o texto deles (text-*-600…900) clareia.
 *
 * - cores fixas em hexadecimal (text-[#363636], bg-[#f5f6f8]...) são achadas
 *   lendo os arquivos das telas no build e trocadas pela claridade: fundo
 *   claro vira superfície escura, texto escuro vira claro, e as coloridas
 *   mantêm o tom. (No `next dev`, cor hex nova só entra ao reiniciar.)
 *
 * Cor forte (bg-indigo-600 text-white, bg-red-500...) e o que já é escuro
 * (menu, bg-slate-900) ficam como estão.
 *
 * Fica de fora tudo dentro de `.tema-claro`: documento que vai para PDF ou
 * impressão (NFS-e, por exemplo) continua branco com letra preta.
 * E o elemento com `.cor-fixa` (só ele, não os filhos) fica com as cores de
 * sempre: serve para selo de fundo forte claro com letra escura (amarelo).
 *
 * Uma tela nova pode usar `dark:` normalmente se quiser ajustar algo
 * (darkMode: "class" no tailwind.config.ts).
 */

const NEUTRAS = ["gray", "slate", "zinc", "neutral", "stone"] as const;
const CORES = [
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
] as const;

/** Superfícies do tema escuro. */
const FUNDO = {
  pagina: "#12161c",
  white: "#1f2630",
  50: "#171c23",
  100: "#12161c",
  200: "#2a3340",
  300: "#3a4453",
};

const TEXTO = {
  black: "#f3f4f6",
  900: "#f3f4f6",
  800: "#e5e7eb",
  700: "#d1d5db",
  600: "#b8bec8",
  500: "#9aa3af",
};

const BORDA = {
  padrao: "#2a3340",
  100: "#2a3340",
  200: "#2a3340",
  300: "#3a4453",
  400: "#4b5563",
};

const paleta = colors as unknown as Record<string, Record<string, string>>;

function rgb(hex: string, alfa: number) {
  const h = hex.replace("#", "");
  const n = parseInt(h, 16);
  return `rgb(${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255} / ${alfa})`;
}

/**
 * Fora do que estiver dentro de .tema-claro (e do próprio .tema-claro).
 *
 * Dentro de :where() para não somar especificidade: `.dark .bg-white` fica
 * com o mesmo peso de um `dark:bg-...` escrito na tela, e este (que vem
 * depois, nas utilities) ganha. Assim dá para ajustar uma tela à mão.
 */
const FORA = ":where(:not(.tema-claro, .tema-claro *, .cor-fixa))";

/** Seletor de uma classe do Tailwind, com ou sem variante (hover:...). */
function sel(classe: string, variante?: "hover" | "focus") {
  const nome = variante ? `${variante}\\:${classe}` : classe;
  return `.dark .${nome}${variante ? `:${variante}` : ""}${FORA}`;
}

type Regras = Record<string, Record<string, string>>;

function gerar(): Regras {
  const r: Regras = {};
  const por = (classe: string, prop: string, valor: string) => {
    r[sel(classe)] = { [prop]: valor };
    r[sel(classe, "hover")] = { [prop]: valor };
  };

  // Fundos neutros claros.
  por("bg-white", "background-color", FUNDO.white);
  for (const f of NEUTRAS) {
    for (const t of [50, 100, 200, 300] as const) {
      por(`bg-${f}-${t}`, "background-color", FUNDO[t]);
    }
  }

  // Textos neutros escuros.
  por("text-black", "color", TEXTO.black);
  for (const f of NEUTRAS) {
    for (const t of [500, 600, 700, 800, 900] as const) {
      por(`text-${f}-${t}`, "color", TEXTO[t]);
    }
  }

  // Bordas e divisórias neutras claras.
  for (const f of NEUTRAS) {
    for (const t of [100, 200, 300, 400] as const) {
      por(`border-${f}-${t}`, "border-color", BORDA[t]);
      r[`.dark .divide-${f}-${t}${FORA} > :not([hidden]) ~ :not([hidden])`] = {
        "border-color": BORDA[t],
      };
    }
  }

  // Selos e avisos coloridos.
  for (const c of CORES) {
    const base = paleta[c]["500"];
    por(`bg-${c}-50`, "background-color", rgb(base, 0.1));
    por(`bg-${c}-100`, "background-color", rgb(base, 0.16));
    por(`bg-${c}-200`, "background-color", rgb(base, 0.26));
    por(`text-${c}-600`, "color", paleta[c]["400"]);
    for (const t of [700, 800, 900]) {
      por(`text-${c}-${t}`, "color", paleta[c]["300"]);
    }
    for (const t of [100, 200, 300]) {
      por(`border-${c}-${t}`, "border-color", rgb(base, 0.4));
    }
  }

  return r;
}

// ---------------------------------------------------------------------------
// Cores fixas em hexadecimal (bg-[#f5f6f8], text-[#363636]...)
// ---------------------------------------------------------------------------

const PASTAS = ["app", "components", "lib"];
const RE_HEX =
  /(?<![\w-])(hover:)?(bg|text|border|divide)-\[#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\]/g;

/** Lê as telas e devolve cada classe de cor hex usada (sem repetir). */
function classesHex() {
  const achadas = new Map<
    string,
    { variante: boolean; tipo: string; hex: string }
  >();
  const visitar = (dir: string) => {
    let itens: fs.Dirent[] = [];
    try {
      itens = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of itens) {
      const caminho = path.join(dir, item.name);
      if (item.isDirectory()) {
        if (item.name !== "node_modules" && !item.name.startsWith("."))
          visitar(caminho);
      } else if (/\.(tsx?|jsx?)$/.test(item.name)) {
        const texto = fs.readFileSync(caminho, "utf8");
        for (const m of texto.matchAll(RE_HEX)) {
          const chave = `${m[1] ?? ""}${m[2]}-${m[3]}`;
          achadas.set(chave, { variante: !!m[1], tipo: m[2], hex: m[3] });
        }
      }
    }
  };
  for (const pasta of PASTAS) visitar(path.join(__dirname, pasta));
  return [...achadas.values()];
}

/** Hex -> matiz (0–360), saturação e luminosidade (0–1). */
function hsl(hex: string) {
  const h6 = hex.length === 3 ? hex.replace(/./g, "$&$&") : hex;
  const n = parseInt(h6, 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let s = 0;
  let h = 0;
  if (d) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return { h: Math.round(h), s, l };
}

/** Valor escuro equivalente, ou null quando a cor já serve no escuro. */
function corEscura(tipo: string, hex: string): string | null {
  const { h, s, l } = hsl(hex);
  const colorida = s >= 0.25 && l > 0.08 && l < 0.97;

  if (tipo === "bg") {
    if (l < 0.85) return null; // fundo escuro ou cor forte: fica
    if (colorida) return `hsl(${h} 70% 50% / 0.16)`;
    if (l >= 0.99) return FUNDO.white;
    if (l >= 0.955) return FUNDO[50];
    if (l >= 0.92) return FUNDO[100];
    return FUNDO[200];
  }

  if (tipo === "text") {
    if (l > 0.62) return null; // texto claro: fica
    if (colorida) return `hsl(${h} ${Math.round(Math.min(s, 0.9) * 100)}% 72%)`;
    if (l < 0.25) return TEXTO[900];
    if (l < 0.4) return TEXTO[700];
    if (l < 0.5) return TEXTO[600];
    return TEXTO[500];
  }

  // border / divide
  if (l < 0.7) return null;
  if (colorida) return `hsl(${h} 70% 50% / 0.4)`;
  return l >= 0.88 ? BORDA[200] : BORDA[300];
}

function gerarHex(): Regras {
  const r: Regras = {};
  for (const { variante, tipo, hex } of classesHex()) {
    const valor = corEscura(tipo, hex);
    if (!valor) continue;
    // Classe escapada como no CSS do Tailwind: .text-\[\#363636\]
    const classe = String.raw`${tipo}-\[\#${hex}\]`;
    const prop =
      tipo === "bg"
        ? "background-color"
        : tipo === "text"
          ? "color"
          : "border-color";
    if (tipo === "divide") {
      r[`.dark .${classe}${FORA} > :not([hidden]) ~ :not([hidden])`] = {
        "border-color": valor,
      };
    } else if (variante) {
      r[String.raw`.dark .hover\:${classe}:hover` + FORA] = { [prop]: valor };
    } else {
      r[`.dark .${classe}${FORA}`] = { [prop]: valor };
    }
  }
  return r;
}

export const temaEscuro = plugin(({ addBase }) => {
  addBase({
    "html.dark": { "color-scheme": "dark" },
    "html.dark body": {
      "background-color": FUNDO.pagina,
      color: TEXTO[800],
    },
    // Borda sem cor definida (só "border"): o padrão do Tailwind é cinza claro.
    // :where() deixa especificidade zero, para não passar por cima de
    // border-red-500 e afins.
    ":where(html.dark *, html.dark ::before, html.dark ::after)": {
      "border-color": BORDA.padrao,
    },
    // Documento (PDF/impressão) fica claro mesmo no tema escuro.
    "html.dark .tema-claro": {
      "color-scheme": "light",
      color: "#111827",
      "background-color": "#ffffff",
    },
    ":where(html.dark .tema-claro *)": { "border-color": "#e5e7eb" },
  });
  addBase(gerar());
  addBase(gerarHex());
});
