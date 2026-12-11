/**
 * Validação do SQL que o assistente de IA quer rodar e limpeza do resultado.
 *
 * O assistente só pode LER. A garantia vem de três camadas, todas aqui no
 * código (não há usuário MySQL só-leitura):
 *
 *  1. `validarSql`: um único SELECT/WITH/SHOW/DESCRIBE/EXPLAIN, sem comentário,
 *     sem palavra de escrita ou de função perigosa (SLEEP, LOAD_FILE, INTO
 *     OUTFILE...), sem tabela bloqueada, sem outro schema e sem `SELECT *`.
 *     Sem `*` toda coluna aparece pelo nome, e o filtro de colunas secretas
 *     (senha, token, hash, cartão...) enxerga todas.
 *  2. `bancos.ts` roda dentro de `START TRANSACTION READ ONLY`, com tempo
 *     máximo e sempre com LIMIT.
 *  3. `limparLinhas`: mascara o que escapar (coluna secreta pelo nome, CPF/CNPJ
 *     e coordenadas para quem não é nível 5) antes de mandar ao modelo.
 *
 * Funções puras: os testes ficam em services/__tests__/AssistenteIASql.test.ts.
 */

/** Máximo de linhas que uma consulta devolve. */
export const LIMITE_LINHAS = 100;

/** Colunas com segredo: nunca podem ser citadas nem aparecer no resultado. */
const COLUNA_SECRETA =
  /\b\w*(senha|passw|pwd|token|secret|segredo|hash|cartao|cvv|apikey|api_key|key_onetime|pool_key|sessionsvrkey)\w*\b|\bpass\b/i;

/** Dados pessoais restritos ao nível 5 (regra das rotas: CPF e localização). */
const COLUNA_LOCALIZACAO = /\b\w*(latitude|longitude|coordenada)\w*\b|\b(lat|lng|lon)\b/i;
const COLUNA_DOCUMENTO = /cpf|cnpj|documento/i;

/**
 * Palavras de escrita, de sessão ou de função perigosa. (REPLACE fica de fora:
 * a consulta já tem que começar com SELECT/WITH, e REPLACE() é muito usado
 * para limpar CPF e telefone. WITH ... UPDATE/DELETE continua barrado.)
 */
const PALAVRA_PROIBIDA =
  /\b(insert|update|delete|merge|drop|alter|create|truncate|rename|grant|revoke|lock|unlock|call|do|handler|load|load_file|into|outfile|dumpfile|set|prepare|execute|deallocate|flush|kill|shutdown|install|uninstall|sleep|benchmark|get_lock|release_lock|is_free_lock|master_pos_wait|analyze|optimize|repair|checksum|purge|reset|xa|savepoint|rollback|commit|begin|start|use|processlist)\b/i;

/** Schemas do próprio servidor que nunca podem ser lidos. */
const SCHEMA_DO_SISTEMA = /\b(mysql|performance_schema|sys)\s*\./i;

/** Tabelas cuja coluna `chave` é segredo (licença, configuração, streaming). */
const TABELAS_COM_CHAVE_SECRETA = /\b(licencas|mensalidade_config|streaming_assinantes)\b/i;

export interface OpcoesValidacao {
  /** Tabelas que o assistente não pode consultar neste banco. */
  bloqueadas: readonly string[];
  /** Outros schemas do mesmo servidor (ficam proibidos). */
  outrosSchemas?: readonly string[];
  /** Permissão de quem pergunta: abaixo de 5 não vê CPF nem localização. */
  nivel: number;
}

export type ResultadoValidacao = { ok: true; sql: string } | { ok: false; erro: string };

/** Tira os textos entre aspas simples (o conteúdo não é SQL). */
function semTextos(sql: string): string {
  return sql.replace(/'(?:[^'\\]|\\.|'')*'/g, "''");
}

/** Escapa um nome para usar dentro de RegExp. */
function re(nome: string): string {
  return nome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Garante LIMIT de no máximo LIMITE_LINHAS no fim do SELECT. */
function comLimite(sql: string): string {
  const fim = /\blimit\s+(\d+)\s*(?:(,|offset)\s*(\d+))?\s*$/i.exec(sql);
  if (!fim) return `${sql} LIMIT ${LIMITE_LINHAS}`;
  const [, a, sep, b] = fim;
  const antes = sql.slice(0, fim.index);
  if (sep === ",") {
    return `${antes}LIMIT ${a}, ${Math.min(Number(b), LIMITE_LINHAS)}`;
  }
  const qtd = Math.min(Number(a), LIMITE_LINHAS);
  return sep ? `${antes}LIMIT ${qtd} OFFSET ${b}` : `${antes}LIMIT ${qtd}`;
}

export function validarSql(sqlBruto: string, op: OpcoesValidacao): ResultadoValidacao {
  const erro = (e: string): ResultadoValidacao => ({ ok: false, erro: e });

  let sql = String(sqlBruto ?? "").trim().replace(/;\s*$/, "").trim();
  if (!sql) return erro("SQL vazio.");
  if (sql.length > 4000) return erro("SQL muito longo (máximo 4000 caracteres).");

  // Texto para as checagens: sem literais, sem crases e sem aspas duplas (com
  // ANSI_QUOTES elas seriam nome de coluna, então o conteúdo continua sendo checado).
  const limpo = semTextos(sql).replace(/[`"]/g, " ");

  if (limpo.includes(";")) return erro("Só uma consulta por vez (sem ';' no meio).");
  if (/\/\*|--|#/.test(limpo)) return erro("Comentários não são permitidos no SQL.");

  const inicio = /^\s*(\w+)/.exec(limpo)?.[1]?.toLowerCase();
  if (!inicio || !["select", "with", "show", "describe", "desc", "explain"].includes(inicio)) {
    return erro("Só é permitido ler: SELECT, WITH, SHOW, DESCRIBE ou EXPLAIN.");
  }
  if (inicio === "show" && !/^\s*show\s+(full\s+)?(tables|columns|fields|index|indexes|keys)\b/i.test(limpo)) {
    return erro("SHOW só para TABLES, COLUMNS ou INDEX.");
  }

  const proibida = PALAVRA_PROIBIDA.exec(limpo);
  if (proibida) return erro(`Palavra não permitida no SQL: ${proibida[1].toUpperCase()}. O assistente só pode ler.`);
  if (/\bfor\s+update\b|\bshare\s+mode\b/i.test(limpo)) return erro("Consulta com trava não é permitida.");

  if (SCHEMA_DO_SISTEMA.test(limpo)) return erro("Os schemas internos do MySQL não podem ser lidos.");
  for (const schema of op.outrosSchemas ?? []) {
    if (new RegExp(`\\b${re(schema)}\\s*\\.`, "i").test(limpo)) {
      return erro(`Use só o banco escolhido (não pode citar o schema ${schema}).`);
    }
  }

  // SELECT * esconderia as colunas do filtro abaixo: exija os nomes.
  const semCount = limpo.replace(/\bcount\s*\(\s*(distinct\s+)?\*\s*\)/gi, "count(1)");
  if (/\bselect\s*(distinct\s*)?\*|(^|[\s,(.])\*\s*($|,|\bfrom\b|\))/i.test(semCount)) {
    return erro("Não use SELECT *: liste as colunas pelo nome (veja com ver_colunas).");
  }

  const secreta = COLUNA_SECRETA.exec(limpo);
  if (secreta) return erro(`A coluna "${secreta[0]}" guarda dado secreto e não pode ser lida.`);
  if (TABELAS_COM_CHAVE_SECRETA.test(limpo) && /\bchave\b/i.test(limpo)) {
    return erro('A coluna "chave" desta tabela é secreta e não pode ser lida.');
  }

  for (const tabela of op.bloqueadas) {
    if (new RegExp(`\\b${re(tabela)}\\b`, "i").test(limpo)) {
      return erro(`A tabela ${tabela} é bloqueada para o assistente.`);
    }
  }

  if (op.nivel < 5) {
    const local = COLUNA_LOCALIZACAO.exec(limpo);
    if (local) return erro("Localização só pode ser consultada por administrador (nível 5).");
  }

  if (inicio === "select" || inicio === "with") sql = comLimite(sql);
  return { ok: true, sql };
}

/** Diz se o nome de uma coluna do resultado é secreto (para a lista de colunas). */
export function colunaSecreta(nome: string): boolean {
  return COLUNA_SECRETA.test(nome);
}

/** Diz se a coluna não deve ser mostrada a quem tem esse nível. */
export function colunaRestrita(nome: string, nivel: number): boolean {
  return nivel < 5 && COLUNA_LOCALIZACAO.test(nome);
}

const CPF_FORMATADO = /(?<!\d)\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/g;
const CNPJ_FORMATADO = /(?<!\d)\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}(?!\d)/g;

/** Mantém só os 2 últimos dígitos: 123.456.789-01 → ***.***.***-01. */
function mascararDocumento(texto: string): string {
  return texto
    .replace(CPF_FORMATADO, (m) => `***.***.***-${m.slice(-2)}`)
    .replace(CNPJ_FORMATADO, (m) => `**.***.***/****-${m.slice(-2)}`);
}

const MAX_TEXTO_CELULA = 200;

/**
 * Prepara as linhas para o modelo: tira colunas secretas, mascara CPF/CNPJ e
 * localização para nível < 5, encurta textos longos e converte binário.
 */
export function limparLinhas(
  linhas: Record<string, unknown>[],
  nivel: number,
): Record<string, unknown>[] {
  return linhas.map((linha) => {
    const saida: Record<string, unknown> = {};
    for (const [coluna, valor] of Object.entries(linha)) {
      if (colunaSecreta(coluna)) {
        saida[coluna] = "[oculto]";
        continue;
      }
      if (colunaRestrita(coluna, nivel)) {
        saida[coluna] = "[restrito ao nível 5]";
        continue;
      }
      let v: unknown = valor;
      if (Buffer.isBuffer(v)) v = `[binário ${v.length} bytes]`;
      else if (v instanceof Date) v = v.toISOString();
      else if (typeof v === "bigint") v = v.toString();
      // SUM de DOUBLE chega como 1348.7000000000003: o modelo copiaria errado.
      else if (typeof v === "number" && !Number.isInteger(v)) v = Number(v.toFixed(6));
      if (typeof v === "string") {
        if (nivel < 5) {
          v = mascararDocumento(v);
          // Documento sem pontuação, só quando a coluna é de documento.
          if (COLUNA_DOCUMENTO.test(coluna) && /^\d{11}$|^\d{14}$/.test(v as string)) {
            v = `${"*".repeat((v as string).length - 2)}${(v as string).slice(-2)}`;
          }
        }
        if ((v as string).length > MAX_TEXTO_CELULA) {
          v = `${(v as string).slice(0, MAX_TEXTO_CELULA)}…`;
        }
      }
      saida[coluna] = v;
    }
    return saida;
  });
}
