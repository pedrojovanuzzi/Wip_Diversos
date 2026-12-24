/**
 * Regras do xadrez e um adversário simples (minimax com poda alfa-beta).
 * Tudo roda no navegador; o backend só guarda a lista de lances.
 *
 * Casa = índice 0..63, 0 = a8 (topo à esquerda do lado branco), 63 = h1.
 * Peça = "wP", "bK"... (cor + tipo: P peão, N cavalo, B bispo, R torre, Q dama, K rei).
 */

export type Cor = "w" | "b";
export type Tipo = "P" | "N" | "B" | "R" | "Q" | "K";
export type Peca = `${Cor}${Tipo}`;

export interface Estado {
  casas: (Peca | null)[];
  vez: Cor;
  /** Roque ainda possível: K/Q brancas, k/q pretas. */
  roque: { K: boolean; Q: boolean; k: boolean; q: boolean };
  /** Casa que um peão pode capturar en passant, ou null. */
  enPassant: number | null;
  /** Lances desde a última captura ou movimento de peão (regra dos 50). */
  meioLances: number;
}

export interface Lance {
  de: number;
  para: number;
  promocao?: Tipo;
  captura?: boolean;
  enPassant?: boolean;
  roque?: "curto" | "longo";
}

const lin = (i: number) => Math.floor(i / 8);
const col = (i: number) => i % 8;
const dentro = (l: number, c: number) => l >= 0 && l < 8 && c >= 0 && c < 8;
const idx = (l: number, c: number) => l * 8 + c;
const corDe = (p: Peca) => p[0] as Cor;
const tipoDe = (p: Peca) => p[1] as Tipo;
const outra = (c: Cor): Cor => (c === "w" ? "b" : "w");

export const nomeCasa = (i: number) => "abcdefgh"[col(i)] + (8 - lin(i));

export function inicial(): Estado {
  const fila: Tipo[] = ["R", "N", "B", "Q", "K", "B", "N", "R"];
  const casas: (Peca | null)[] = Array(64).fill(null);
  for (let c = 0; c < 8; c++) {
    casas[idx(0, c)] = `b${fila[c]}`;
    casas[idx(1, c)] = "bP";
    casas[idx(6, c)] = "wP";
    casas[idx(7, c)] = `w${fila[c]}`;
  }
  return {
    casas,
    vez: "w",
    roque: { K: true, Q: true, k: true, q: true },
    enPassant: null,
    meioLances: 0,
  };
}

const CAVALO = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const REI = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const RETAS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

/** A casa `alvo` é atacada por alguma peça da cor `por`? */
export function atacada(e: Estado, alvo: number, por: Cor): boolean {
  const l = lin(alvo), c = col(alvo);
  // Peão: ataca na diagonal para a frente dele.
  const dirPeao = por === "w" ? 1 : -1; // o peão atacante está uma linha "atrás" do alvo
  for (const dc of [-1, 1]) {
    const ll = l + dirPeao, cc = c + dc;
    if (dentro(ll, cc) && e.casas[idx(ll, cc)] === `${por}P`) return true;
  }
  for (const [dl, dc] of CAVALO) {
    const ll = l + dl, cc = c + dc;
    if (dentro(ll, cc) && e.casas[idx(ll, cc)] === `${por}N`) return true;
  }
  for (const [dl, dc] of REI) {
    const ll = l + dl, cc = c + dc;
    if (dentro(ll, cc) && e.casas[idx(ll, cc)] === `${por}K`) return true;
  }
  const deslizar = (dirs: number[][], tipos: Tipo[]) => {
    for (const [dl, dc] of dirs) {
      let ll = l + dl, cc = c + dc;
      while (dentro(ll, cc)) {
        const p = e.casas[idx(ll, cc)];
        if (p) {
          if (corDe(p) === por && tipos.includes(tipoDe(p))) return true;
          break;
        }
        ll += dl; cc += dc;
      }
    }
    return false;
  };
  return deslizar(DIAG, ["B", "Q"]) || deslizar(RETAS, ["R", "Q"]);
}

export function emXeque(e: Estado, cor: Cor = e.vez): boolean {
  const rei = e.casas.indexOf(`${cor}K`);
  return rei >= 0 && atacada(e, rei, outra(cor));
}

/** Lances pseudo-legais (podem deixar o próprio rei em xeque). */
function pseudo(e: Estado): Lance[] {
  const out: Lance[] = [];
  const eu = e.vez;
  for (let i = 0; i < 64; i++) {
    const p = e.casas[i];
    if (!p || corDe(p) !== eu) continue;
    const l = lin(i), c = col(i), t = tipoDe(p);

    if (t === "P") {
      const dir = eu === "w" ? -1 : 1;
      const inicio = eu === "w" ? 6 : 1;
      const ultima = eu === "w" ? 0 : 7;
      const empurra = (para: number) => {
        if (lin(para) === ultima)
          for (const pr of ["Q", "R", "B", "N"] as Tipo[]) out.push({ de: i, para, promocao: pr });
        else out.push({ de: i, para });
      };
      if (dentro(l + dir, c) && !e.casas[idx(l + dir, c)]) {
        empurra(idx(l + dir, c));
        if (l === inicio && !e.casas[idx(l + 2 * dir, c)]) out.push({ de: i, para: idx(l + 2 * dir, c) });
      }
      for (const dc of [-1, 1]) {
        const ll = l + dir, cc = c + dc;
        if (!dentro(ll, cc)) continue;
        const alvo = idx(ll, cc);
        const q = e.casas[alvo];
        if (q && corDe(q) !== eu) {
          if (ll === ultima)
            for (const pr of ["Q", "R", "B", "N"] as Tipo[])
              out.push({ de: i, para: alvo, promocao: pr, captura: true });
          else out.push({ de: i, para: alvo, captura: true });
        } else if (alvo === e.enPassant) {
          out.push({ de: i, para: alvo, captura: true, enPassant: true });
        }
      }
      continue;
    }

    const salto = (dirs: number[][], desliza: boolean) => {
      for (const [dl, dc] of dirs) {
        let ll = l + dl, cc = c + dc;
        while (dentro(ll, cc)) {
          const q = e.casas[idx(ll, cc)];
          if (q) {
            if (corDe(q) !== eu) out.push({ de: i, para: idx(ll, cc), captura: true });
            break;
          }
          out.push({ de: i, para: idx(ll, cc) });
          if (!desliza) break;
          ll += dl; cc += dc;
        }
      }
    };
    if (t === "N") salto(CAVALO, false);
    else if (t === "B") salto(DIAG, true);
    else if (t === "R") salto(RETAS, true);
    else if (t === "Q") salto([...DIAG, ...RETAS], true);
    else if (t === "K") {
      salto(REI, false);
      // Roque: rei e torre no lugar, casas vazias, rei não passa por casa atacada.
      const base = eu === "w" ? 7 : 0;
      const inimigo = outra(eu);
      if (i === idx(base, 4) && !atacada(e, i, inimigo)) {
        const curto = eu === "w" ? e.roque.K : e.roque.k;
        const longo = eu === "w" ? e.roque.Q : e.roque.q;
        if (
          curto &&
          e.casas[idx(base, 7)] === `${eu}R` &&
          !e.casas[idx(base, 5)] && !e.casas[idx(base, 6)] &&
          !atacada(e, idx(base, 5), inimigo) && !atacada(e, idx(base, 6), inimigo)
        )
          out.push({ de: i, para: idx(base, 6), roque: "curto" });
        if (
          longo &&
          e.casas[idx(base, 0)] === `${eu}R` &&
          !e.casas[idx(base, 1)] && !e.casas[idx(base, 2)] && !e.casas[idx(base, 3)] &&
          !atacada(e, idx(base, 3), inimigo) && !atacada(e, idx(base, 2), inimigo)
        )
          out.push({ de: i, para: idx(base, 2), roque: "longo" });
      }
    }
  }
  return out;
}

export function jogar(e: Estado, m: Lance): Estado {
  const casas = e.casas.slice();
  const p = casas[m.de]!;
  const eu = corDe(p);
  const roque = { ...e.roque };
  casas[m.para] = m.promocao ? (`${eu}${m.promocao}` as Peca) : p;
  casas[m.de] = null;
  if (m.enPassant) casas[m.para + (eu === "w" ? 8 : -8)] = null;
  if (m.roque) {
    const base = eu === "w" ? 7 : 0;
    if (m.roque === "curto") { casas[idx(base, 5)] = casas[idx(base, 7)]; casas[idx(base, 7)] = null; }
    else { casas[idx(base, 3)] = casas[idx(base, 0)]; casas[idx(base, 0)] = null; }
  }
  if (p === "wK") { roque.K = false; roque.Q = false; }
  if (p === "bK") { roque.k = false; roque.q = false; }
  // Torre saiu ou foi capturada na casa de origem.
  for (const sq of [m.de, m.para]) {
    if (sq === 63) roque.K = false;
    if (sq === 56) roque.Q = false;
    if (sq === 7) roque.k = false;
    if (sq === 0) roque.q = false;
  }
  const duplo = tipoDe(p) === "P" && Math.abs(m.para - m.de) === 16;
  return {
    casas,
    vez: outra(e.vez),
    roque,
    enPassant: duplo ? (m.de + m.para) / 2 : null,
    meioLances: tipoDe(p) === "P" || m.captura ? 0 : e.meioLances + 1,
  };
}

export function lancesLegais(e: Estado): Lance[] {
  return pseudo(e).filter((m) => !emXeque(jogar(e, m), e.vez));
}

export type Fim =
  | { tipo: "xequemate"; vencedor: Cor }
  | { tipo: "afogamento" }
  | { tipo: "material" }
  | { tipo: "cinquenta" }
  | { tipo: "repeticao" };

function materialInsuficiente(e: Estado) {
  const resto = e.casas.filter((p) => p && tipoDe(p) !== "K") as Peca[];
  if (resto.length === 0) return true;
  return resto.length === 1 && ["N", "B"].includes(tipoDe(resto[0]));
}

/** Chave da posição para contar repetições. */
export const chave = (e: Estado) =>
  e.casas.map((p) => p ?? "--").join("") + e.vez + JSON.stringify(e.roque) + e.enPassant;

export function fimDeJogo(e: Estado, historico: string[] = []): Fim | null {
  if (lancesLegais(e).length === 0)
    return emXeque(e) ? { tipo: "xequemate", vencedor: outra(e.vez) } : { tipo: "afogamento" };
  if (materialInsuficiente(e)) return { tipo: "material" };
  if (e.meioLances >= 100) return { tipo: "cinquenta" };
  const k = chave(e);
  if (historico.filter((h) => h === k).length >= 3) return { tipo: "repeticao" };
  return null;
}

/** Notação algébrica curta (e4, Cxf3+, O-O, e8=D#), em português. */
const LETRA: Record<Tipo, string> = { P: "", N: "C", B: "B", R: "T", Q: "D", K: "R" };

export function notacao(e: Estado, m: Lance): string {
  let s: string;
  if (m.roque) s = m.roque === "curto" ? "O-O" : "O-O-O";
  else {
    const p = e.casas[m.de]!;
    const t = tipoDe(p);
    if (t === "P") {
      s = (m.captura ? "abcdefgh"[col(m.de)] + "x" : "") + nomeCasa(m.para);
      if (m.promocao) s += "=" + LETRA[m.promocao];
    } else {
      // Desambiguação quando duas peças iguais podem ir à mesma casa.
      const rivais = lancesLegais(e).filter(
        (o) => o.para === m.para && o.de !== m.de && e.casas[o.de] === p,
      );
      let dis = "";
      if (rivais.length) {
        if (rivais.every((o) => col(o.de) !== col(m.de))) dis = "abcdefgh"[col(m.de)];
        else if (rivais.every((o) => lin(o.de) !== lin(m.de))) dis = String(8 - lin(m.de));
        else dis = nomeCasa(m.de);
      }
      s = LETRA[t] + dis + (m.captura ? "x" : "") + nomeCasa(m.para);
    }
  }
  const depois = jogar(e, m);
  if (emXeque(depois)) s += lancesLegais(depois).length === 0 ? "#" : "+";
  return s;
}

// ---------- Partida salva ----------

export interface Jogada {
  antes: Estado;
  lance: Lance;
  san: string;
}

/** Lance como vai para o banco: "e2e4", ou "e7e8q" na promoção. */
export const codificar = (m: Lance) =>
  nomeCasa(m.de) + nomeCasa(m.para) + (m.promocao?.toLowerCase() ?? "");

/** Refaz a partida a partir dos lances salvos ("e2e4 e7e5"). Para no primeiro inválido. */
export function reproduzir(lances: string): { jogadas: Jogada[]; estado: Estado } {
  const jogadas: Jogada[] = [];
  let estado = inicial();
  for (const texto of lances ? lances.split(" ") : []) {
    const lance = lancesLegais(estado).find((m) => codificar(m) === texto);
    if (!lance) break;
    jogadas.push({ antes: estado, lance, san: notacao(estado, lance) });
    estado = jogar(estado, lance);
  }
  return { jogadas, estado };
}

// ---------- Adversário ----------

const VALOR: Record<Tipo, number> = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 0 };

// Bônus por casa, do ponto de vista das brancas (linha 0 = 8ª fileira).
const T_PEAO = [
  0, 0, 0, 0, 0, 0, 0, 0,
  50, 50, 50, 50, 50, 50, 50, 50,
  10, 10, 20, 30, 30, 20, 10, 10,
  5, 5, 10, 25, 25, 10, 5, 5,
  0, 0, 0, 20, 20, 0, 0, 0,
  5, -5, -10, 0, 0, -10, -5, 5,
  5, 10, 10, -20, -20, 10, 10, 5,
  0, 0, 0, 0, 0, 0, 0, 0,
];
const T_CAVALO = [
  -50, -40, -30, -30, -30, -30, -40, -50,
  -40, -20, 0, 0, 0, 0, -20, -40,
  -30, 0, 10, 15, 15, 10, 0, -30,
  -30, 5, 15, 20, 20, 15, 5, -30,
  -30, 0, 15, 20, 20, 15, 0, -30,
  -30, 5, 10, 15, 15, 10, 5, -30,
  -40, -20, 0, 5, 5, 0, -20, -40,
  -50, -40, -30, -30, -30, -30, -40, -50,
];
const T_BISPO = [
  -20, -10, -10, -10, -10, -10, -10, -20,
  -10, 0, 0, 0, 0, 0, 0, -10,
  -10, 0, 5, 10, 10, 5, 0, -10,
  -10, 5, 5, 10, 10, 5, 5, -10,
  -10, 0, 10, 10, 10, 10, 0, -10,
  -10, 10, 10, 10, 10, 10, 10, -10,
  -10, 5, 0, 0, 0, 0, 5, -10,
  -20, -10, -10, -10, -10, -10, -10, -20,
];
const T_REI = [
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -20, -30, -30, -40, -40, -30, -30, -20,
  -10, -20, -20, -20, -20, -20, -20, -10,
  20, 20, 0, 0, 0, 0, 20, 20,
  20, 30, 10, 0, 0, 10, 30, 20,
];
const TABELA: Partial<Record<Tipo, number[]>> = { P: T_PEAO, N: T_CAVALO, B: T_BISPO, K: T_REI };

/** Avaliação estática: positivo é bom para quem tem a vez. */
function avaliar(e: Estado): number {
  let s = 0;
  for (let i = 0; i < 64; i++) {
    const p = e.casas[i];
    if (!p) continue;
    const t = tipoDe(p);
    const tab = TABELA[t];
    const pos = tab ? tab[corDe(p) === "w" ? i : 63 - i] : 0;
    const v = VALOR[t] + pos;
    s += corDe(p) === "w" ? v : -v;
  }
  return e.vez === "w" ? s : -s;
}

const MATE = 100000;

function ordenar(e: Estado, lances: Lance[]) {
  const peso = (m: Lance) =>
    (m.captura ? 10 * VALOR[tipoDe(e.casas[m.para] ?? "wP")] - VALOR[tipoDe(e.casas[m.de]!)] : 0) +
    (m.promocao ? VALOR[m.promocao] : 0);
  return lances.sort((a, b) => peso(b) - peso(a));
}

function negamax(e: Estado, prof: number, alfa: number, beta: number, ply: number): number {
  const lances = lancesLegais(e);
  if (lances.length === 0) return emXeque(e) ? -MATE + ply : 0;
  if (prof === 0) return quiescencia(e, alfa, beta, 4);
  for (const m of ordenar(e, lances)) {
    const v = -negamax(jogar(e, m), prof - 1, -beta, -alfa, ply + 1);
    if (v >= beta) return beta;
    if (v > alfa) alfa = v;
  }
  return alfa;
}

/** Continua só com capturas, para não parar a conta no meio de uma troca. */
function quiescencia(e: Estado, alfa: number, beta: number, resta: number): number {
  const parado = avaliar(e);
  if (parado >= beta) return beta;
  if (parado > alfa) alfa = parado;
  if (resta === 0) return alfa;
  for (const m of ordenar(e, lancesLegais(e).filter((x) => x.captura || x.promocao))) {
    const v = -quiescencia(jogar(e, m), -beta, -alfa, resta - 1);
    if (v >= beta) return beta;
    if (v > alfa) alfa = v;
  }
  return alfa;
}

/** Nível 1 (fácil) a 3 (difícil). O fácil erra de propósito às vezes. */
export function melhorLance(e: Estado, nivel: 1 | 2 | 3): Lance | null {
  const lances = lancesLegais(e);
  if (!lances.length) return null;
  const prof = nivel === 1 ? 1 : nivel === 2 ? 2 : 3;
  const notas = ordenar(e, lances.slice()).map((m) => ({
    m,
    v: -negamax(jogar(e, m), prof - 1, -MATE - 1, MATE + 1, 1) + Math.random() * (nivel === 1 ? 120 : 15),
  }));
  notas.sort((a, b) => b.v - a.v);
  return notas[0].m;
}
