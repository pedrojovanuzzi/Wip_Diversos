import { describe, it, expect } from "vitest";
import { LIMITE_LINHAS, limparLinhas, validarSql } from "../assistenteIA/sqlSeguro";

const op = { bloqueadas: ["radcheck", "users", "sis_boleto"], outrosSchemas: ["wip_diversos", "outro"], nivel: 2 };

function ok(sql: string, nivel = 2) {
  const r = validarSql(sql, { ...op, nivel });
  if (!r.ok) throw new Error(`esperava aceitar: ${sql} → ${r.erro}`);
  return r.sql;
}
function recusa(sql: string, nivel = 2) {
  const r = validarSql(sql, { ...op, nivel });
  expect(r.ok, sql).toBe(false);
}

describe("validarSql: aceita leitura", () => {
  it("SELECT com colunas, COUNT(*), WITH, SHOW e DESCRIBE", () => {
    ok("SELECT login, nome FROM sis_cliente WHERE cli_ativado = 's'");
    ok("select count(*) as total from sis_lanc where status = 'vencido'");
    ok("SELECT COUNT(DISTINCT *) FROM x".replace("DISTINCT *", "DISTINCT login"));
    ok("WITH v AS (SELECT login FROM sis_lanc WHERE status='vencido') SELECT COUNT(*) FROM v");
    ok("SHOW TABLES");
    ok("SHOW FULL COLUMNS FROM sis_cliente");
    ok("DESCRIBE sis_cliente");
    ok("SELECT valor * 2 AS dobro, valor*qtd FROM t");
    ok("SELECT REPLACE(cpf_cnpj, '.', '') AS doc FROM sis_cliente");
  });

  it("texto entre aspas pode ter qualquer palavra", () => {
    ok("SELECT assunto FROM sis_suporte WHERE assunto LIKE '%senha%; DROP TABLE x --'");
  });

  it("põe e limita o LIMIT", () => {
    expect(ok("SELECT login FROM sis_cliente")).toBe(`SELECT login FROM sis_cliente LIMIT ${LIMITE_LINHAS}`);
    expect(ok("SELECT login FROM sis_cliente LIMIT 5000;")).toBe(`SELECT login FROM sis_cliente LIMIT ${LIMITE_LINHAS}`);
    expect(ok("SELECT login FROM sis_cliente LIMIT 10")).toBe("SELECT login FROM sis_cliente LIMIT 10");
    expect(ok("SELECT login FROM t LIMIT 20, 900")).toBe(`SELECT login FROM t LIMIT 20, ${LIMITE_LINHAS}`);
    expect(ok("SELECT login FROM t LIMIT 900 OFFSET 20")).toBe(`SELECT login FROM t LIMIT ${LIMITE_LINHAS} OFFSET 20`);
    expect(ok("SHOW TABLES")).toBe("SHOW TABLES");
  });
});

describe("validarSql: recusa escrita e truques", () => {
  it("comandos de escrita e mais de uma consulta", () => {
    recusa("UPDATE sis_cliente SET nome = 'x'");
    recusa("DELETE FROM sis_lanc");
    recusa("INSERT INTO t VALUES (1)");
    recusa("DROP TABLE sis_cliente");
    recusa("SELECT 1; DELETE FROM sis_lanc");
    recusa("WITH a AS (SELECT 1) DELETE FROM sis_lanc");
    recusa("WITH a AS (SELECT 1) UPDATE sis_lanc SET valor = 0");
    recusa("CALL limpa()");
    recusa("SET @a = 1");
    recusa("TABLE sis_cliente");
  });

  it("funções e saídas perigosas", () => {
    recusa("SELECT SLEEP(100)");
    recusa("SELECT BENCHMARK(1000000, MD5('a'))");
    recusa("SELECT LOAD_FILE('/etc/passwd')");
    recusa("SELECT login FROM sis_cliente INTO OUTFILE '/tmp/x'");
    recusa("SELECT login FROM sis_cliente FOR UPDATE");
    recusa("SELECT login FROM sis_cliente LOCK IN SHARE MODE");
    recusa("SELECT GET_LOCK('a', 10)");
  });

  it("comentários (inclusive os executáveis /*! */)", () => {
    recusa("SELECT login /*! , senha */ FROM sis_cliente");
    recusa("SELECT login FROM sis_cliente -- x");
    recusa("SELECT login FROM sis_cliente # x");
  });

  it("SHOW fora de tabelas/colunas", () => {
    recusa("SHOW GRANTS");
    recusa("SHOW CREATE USER root");
    recusa("SHOW PROCESSLIST");
  });

  it("SELECT * (esconderia colunas secretas)", () => {
    recusa("SELECT * FROM sis_cliente");
    recusa("select*from sis_cliente");
    recusa("SELECT c.* FROM sis_cliente c");
    recusa("SELECT login, * FROM sis_cliente");
    recusa("SELECT 1,2 UNION SELECT * FROM sis_cliente");
  });

  it("colunas secretas, mesmo com crase, aspas duplas ou apelido", () => {
    recusa("SELECT login, senha FROM sis_cliente");
    recusa("SELECT `senha` AS x FROM sis_cliente");
    recusa('SELECT "senha" FROM sis_cliente');
    recusa("SELECT password FROM camera_clientes");
    recusa("SELECT token FROM file_shares");
    recusa("SELECT fcartaonumero FROM sis_lanc");
    recusa("SELECT altsenha FROM sis_cliente");
    recusa("SELECT chave FROM licencas");
  });

  it("tabelas bloqueadas e outros schemas", () => {
    recusa("SELECT username, value FROM radcheck");
    recusa("SELECT id FROM `users`");
    recusa("SELECT id FROM mysql.user");
    recusa("SELECT id FROM performance_schema.threads");
    recusa("SELECT id FROM outro.tabela");
    recusa("SELECT id FROM wip_diversos . nfe");
  });

  it("localização só para nível 5", () => {
    recusa("SELECT login, coordenadas FROM sis_cliente", 2);
    recusa("SELECT latitude, longitude FROM phone_locations", 2);
    ok("SELECT login, coordenadas FROM sis_cliente", 5);
  });
});

describe("limparLinhas", () => {
  it("oculta coluna secreta e mascara CPF/CNPJ para nível < 5", () => {
    const [l] = limparLinhas(
      [{ login: "joao", senha: "123", cpf_cnpj: "123.456.789-01", doc: "12.345.678/0001-90", cpf: "12345678901", obs: "x".repeat(300) }],
      2,
    );
    expect(l.senha).toBe("[oculto]");
    expect(l.cpf_cnpj).toBe("***.***.***-01");
    expect(l.doc).toBe("**.***.***/****-90");
    expect(l.cpf).toBe("*********01");
    expect(String(l.obs).length).toBeLessThan(210);
  });

  it("nível 5 vê CPF e coordenadas, mas nunca a senha", () => {
    const [l] = limparLinhas([{ cpf_cnpj: "123.456.789-01", coordenadas: "-22,-49", senha: "x" }], 5);
    expect(l.cpf_cnpj).toBe("123.456.789-01");
    expect(l.coordenadas).toBe("-22,-49");
    expect(l.senha).toBe("[oculto]");
  });

  it("não confunde chave de NF-e (44 dígitos) com documento", () => {
    const chave = "35260320843290000142550990000200621708326108";
    expect(limparLinhas([{ chave }], 2)[0].chave).toBe(chave);
  });
});

describe("limparLinhas: números", () => {
  it("arredonda a sobra de ponto flutuante do SUM", () => {
    expect(limparLinhas([{ total: 1348.7000000000003, qtd: 13 }], 2)[0]).toEqual({ total: 1348.7, qtd: 13 });
  });
});
