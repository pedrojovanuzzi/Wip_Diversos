import mysql, { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import {
  colunaRestrita,
  colunaSecreta,
  limparLinhas,
  validarSql,
} from "./sqlSeguro";

/**
 * Bancos que o assistente de IA pode ler. Cada um tem um pool próprio e
 * pequeno (2 conexões), aberto só no primeiro uso: não divide conexão com os
 * DataSources do TypeORM e não pesa no boot quando ninguém usa o assistente.
 * Toda consulta passa por `validarSql` e roda em transação READ ONLY.
 */

export type NomeBanco = "diversos" | "mkauth" | "api_mk" | "painel" | "cams" | "canais";

interface DefBanco {
  /** Explicação que vai para o modelo escolher o banco certo. */
  descricao: string;
  conexao: () => { host?: string; port: number; user?: string; password?: string; database?: string };
  /** Tabelas com segredo: nem listar, nem descrever, nem consultar. */
  bloqueadas: string[];
  /** Tabelas só para nível 5 (localização). */
  soAdmin?: string[];
}

const E = process.env;
const MK_TESTE = E.MKAUTH_TESTE === "true";

export const BANCOS: Record<NomeBanco, DefBanco> = {
  diversos: {
    descricao:
      "Banco deste sistema (wip_diversos): notas NF-e de comodato (nfe), NFS-e (nfse), NFCom (nfcom), jobs em segundo plano (jobs), solicitações de serviço, fichas técnicas de chamado, licenças, mensalidades, monitor de rede, ponto dos funcionários (time_records, employees) e auditoria (audit_logs).",
    conexao: () => ({
      host: E.DATABASE_HOST,
      port: 3306,
      user: E.DATABASE_USERNAME,
      password: E.DATABASE_PASSWORD,
      database: E.DATABASE,
    }),
    bloqueadas: ["users", "sessions", "servidores_acesso", "powerdns_config", "mensalidade_config", "migrations"],
    soAdmin: ["phone_locations"],
  },
  mkauth: {
    descricao:
      "MK-Auth (mkradius, MariaDB): clientes do provedor (sis_cliente), faturas/títulos (sis_lanc), planos (sis_plano), chamados de suporte (sis_suporte), funcionários (sis_func), conexões PPPoE (radacct) e notas do MK.",
    conexao: () =>
      MK_TESTE
        ? {
            host: E.MKAUTH_TESTE_HOST || "127.0.0.1",
            port: Number(E.MKAUTH_TESTE_PORT || 3306),
            user: E.MKAUTH_TESTE_USER || "root",
            password: E.MKAUTH_TESTE_PASSWORD || "",
            database: E.MKAUTH_TESTE_DATABASE || "mkradius_teste",
          }
        : {
            host: E.DATABASE_HOST_API,
            port: 3306,
            user: E.DATABASE_USERNAME_API,
            password: E.DATABASE_PASSWORD_API,
            database: E.DATABASE_API,
          },
    bloqueadas: [
      "radcheck",
      "radreply",
      "radgroupcheck",
      "radgroupreply",
      "radpostauth",
      "sis_acesso",
      "sis_boleto",
      "sis_provedor",
      "sis_opcao",
      "nas",
    ],
  },
  api_mk: {
    descricao: "Banco auxiliar api_mk (conversas e mensagens do atendimento por WhatsApp).",
    conexao: () => ({
      host: E.DATABASE_HOST_API_MK,
      port: 3306,
      user: E.DATABASE_USERNAME_API_MK,
      password: E.DATABASE_PASSWORD_API_MK,
      database: E.DATABASE_API_MK,
    }),
    bloqueadas: ["sessions"],
  },
  painel: {
    descricao: "Banco do painel (wippainel).",
    conexao: () => ({
      host: E.DATABASE_HOST_PAINEL,
      port: 3306,
      user: E.DATABASE_USERNAME_PAINEL,
      password: E.DATABASE_PASSWORD_PAINEL,
      database: E.DATABASE_PAINEL,
    }),
    bloqueadas: ["users", "sessions"],
  },
  cams: {
    descricao: "Câmeras (wip_cams): câmeras, planos de armazenamento e clientes das câmeras.",
    conexao: () => ({
      host: E.DATABASE_HOST_CAMS,
      port: 3306,
      user: E.DATABASE_USERNAME_CAMS,
      password: E.DATABASE_PASSWORD_CAMS,
      database: E.DATABASE_CAMS,
    }),
    bloqueadas: [],
  },
  canais: {
    descricao: "TV (wip_canais): canais da TV WIP.",
    conexao: () => ({
      host: E.DATABASE_HOST_TVWIP,
      port: 3306,
      user: E.DATABASE_USERNAME_TVWIP,
      password: E.DATABASE_PASSWORD_TVWIP,
      database: E.DATABASE_TVWIP,
    }),
    bloqueadas: ["tb_senhas"],
  },
};

export const NOMES_BANCOS = Object.keys(BANCOS) as NomeBanco[];

export function bancoValido(nome: unknown): nome is NomeBanco {
  return typeof nome === "string" && nome in BANCOS;
}

/** Tempo máximo de uma consulta do assistente. */
const TEMPO_MAXIMO_MS = 10_000;

interface EstadoPool {
  pool: Pool;
  mariadb: boolean;
  outrosSchemas: string[];
}

const pools = new Map<NomeBanco, Promise<EstadoPool>>();

function abrirPool(nome: NomeBanco): Promise<EstadoPool> {
  let p = pools.get(nome);
  if (!p) {
    p = (async () => {
      const c = BANCOS[nome].conexao();
      if (!c.host || !c.database) throw new Error(`Banco ${nome} não configurado no .env.`);
      const pool = mysql.createPool({
        ...c,
        connectionLimit: 2,
        multipleStatements: false,
        connectTimeout: 10_000,
        dateStrings: true,
        supportBigNumbers: true,
        bigNumberStrings: true,
      });
      const [[versao]] = await pool.query<RowDataPacket[]>("SELECT VERSION() AS v");
      const [schemas] = await pool.query<RowDataPacket[]>(
        "SELECT schema_name AS s FROM information_schema.schemata",
      );
      return {
        pool,
        mariadb: /mariadb/i.test(String(versao.v)),
        outrosSchemas: schemas
          .map((r) => String(r.s))
          .filter((s) => s.toLowerCase() !== c.database!.toLowerCase() && s.toLowerCase() !== "information_schema"),
      };
    })();
    // Falhou (banco fora do ar): tenta de novo na próxima pergunta.
    p.catch(() => pools.delete(nome));
    pools.set(nome, p);
  }
  return p;
}

function bloqueadasPara(nome: NomeBanco, nivel: number): string[] {
  const b = BANCOS[nome];
  return nivel >= 5 ? b.bloqueadas : [...b.bloqueadas, ...(b.soAdmin ?? [])];
}

/** Roda uma consulta fixa nossa (lista de tabelas/colunas) com tempo máximo. */
async function consultaInterna(nome: NomeBanco, sql: string, params: unknown[]): Promise<RowDataPacket[]> {
  const { pool } = await abrirPool(nome);
  const [linhas] = await pool.query<RowDataPacket[]>({ sql, timeout: TEMPO_MAXIMO_MS }, params);
  return linhas;
}

export async function listarTabelas(nome: NomeBanco, nivel: number, filtro?: string) {
  const bloqueadas = new Set(bloqueadasPara(nome, nivel).map((t) => t.toLowerCase()));
  const linhas = await consultaInterna(
    nome,
    `SELECT table_name AS tabela, table_rows AS linhas_aprox, table_comment AS comentario
       FROM information_schema.tables
      WHERE table_schema = DATABASE() ${filtro ? "AND table_name LIKE ?" : ""}
      ORDER BY table_name
      LIMIT 400`,
    filtro ? [`%${filtro}%`] : [],
  );
  return linhas
    .filter((l) => !bloqueadas.has(String(l.tabela).toLowerCase()))
    .map((l) => ({
      tabela: l.tabela,
      linhas_aprox: Number(l.linhas_aprox ?? 0),
      ...(l.comentario ? { comentario: l.comentario } : {}),
    }));
}

export async function verColunas(nome: NomeBanco, nivel: number, tabela: string) {
  const bloqueadas = bloqueadasPara(nome, nivel).map((t) => t.toLowerCase());
  if (bloqueadas.includes(String(tabela).toLowerCase())) {
    throw new Error(`A tabela ${tabela} é bloqueada para o assistente.`);
  }
  const linhas = await consultaInterna(
    nome,
    `SELECT column_name AS coluna, column_type AS tipo, column_comment AS comentario
       FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = ?
      ORDER BY ordinal_position`,
    [tabela],
  );
  if (!linhas.length) throw new Error(`Tabela ${tabela} não existe no banco ${nome}.`);
  // Coluna secreta nem aparece: o modelo não tenta consultar o que vai ser recusado.
  return linhas
    .filter((l) => !colunaSecreta(String(l.coluna)) && !colunaRestrita(String(l.coluna), nivel))
    .map((l) => ({ coluna: l.coluna, tipo: l.tipo, ...(l.comentario ? { comentario: l.comentario } : {}) }));
}

export interface ResultadoConsulta {
  sql: string;
  linhas: Record<string, unknown>[];
  total: number;
}

/**
 * Valida e roda um SQL do assistente: transação READ ONLY, tempo máximo no
 * banco e no cliente, LIMIT já garantido pela validação. Lança com a
 * mensagem para o modelo corrigir a consulta.
 */
export async function consultar(nome: NomeBanco, sqlBruto: string, nivel: number): Promise<ResultadoConsulta> {
  const estado = await abrirPool(nome);
  const v = validarSql(sqlBruto, {
    bloqueadas: bloqueadasPara(nome, nivel),
    outrosSchemas: estado.outrosSchemas,
    nivel,
  });
  if (!v.ok) throw new Error(v.erro);

  const conn: PoolConnection = await estado.pool.getConnection();
  let destruir = false;
  try {
    await conn.query(
      estado.mariadb
        ? `SET SESSION max_statement_time = ${TEMPO_MAXIMO_MS / 1000}`
        : `SET SESSION max_execution_time = ${TEMPO_MAXIMO_MS}`,
    );
    await conn.query("START TRANSACTION READ ONLY");
    const [linhas] = await conn.query<RowDataPacket[]>({ sql: v.sql, timeout: TEMPO_MAXIMO_MS + 2_000 });
    const lista = Array.isArray(linhas) ? (linhas as Record<string, unknown>[]) : [];
    return { sql: v.sql, linhas: limparLinhas(lista, nivel), total: lista.length };
  } catch (e) {
    const err = e as { code?: string; message?: string };
    // Estourou o tempo do cliente: a conexão fica num estado incerto.
    if (err.code === "PROTOCOL_SEQUENCE_TIMEOUT") destruir = true;
    throw new Error(
      /max_statement_time|max_execution_time|interrupted|PROTOCOL_SEQUENCE_TIMEOUT/i.test(`${err.code} ${err.message}`)
        ? `A consulta passou de ${TEMPO_MAXIMO_MS / 1000}s e foi cancelada. Filtre mais (WHERE com índice, período menor).`
        : `Erro do banco: ${err.message ?? e}`,
    );
  } finally {
    if (destruir) conn.destroy();
    else {
      await conn.query("ROLLBACK").catch(() => undefined);
      conn.release();
    }
  }
}
