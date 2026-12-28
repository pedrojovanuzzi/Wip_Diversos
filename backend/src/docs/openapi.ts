/**
 * Gera a especificação OpenAPI 3 lendo o código das rotas, sem anotação
 * nenhuma: os prefixos saem do app.ts e cada endpoint de routes/*.ts, com a
 * portaria (AuthGuard, protegido(n), somenteAdmin, chave do app, assinatura da
 * Meta), os uploads (multer), os limites de tentativas e o comentário escrito
 * acima da rota, que vira a descrição.
 *
 * Usado pelo `npm run docs:openapi` (grava docs/openapi.json) e pelo Swagger
 * UI em /api/docs (só com API_DOCS=true no .env).
 *
 * Corpo e resposta de cada rota não são conhecidos: o código não declara
 * esquema. A especificação diz quem pode chamar e como, não o formato.
 */
import fs from "fs";
import path from "path";
import ts from "typescript";

type Portaria = {
  login: boolean;
  tokenNaUrl: boolean;
  opcional: boolean;
  nivel: number;
  chaveDoApp: boolean;
  sessaoTvWip: boolean;
  sessaoNotificacao: boolean;
  assinaturaMeta: boolean;
  limite: boolean;
  upload: { campos: string[]; varios: boolean } | null;
  outros: string[];
};

type Endpoint = {
  metodo: string;
  caminho: string;
  arquivo: string;
  linha: number;
  handler: string;
  comentario: string;
  portaria: Portaria;
};

const METODOS = new Set(["get", "post", "put", "patch", "delete"]);

/** Origem de cada middleware conhecido, pelo arquivo de onde é importado. */
function middlewareImportado(origem: string, nome: string): Partial<Portaria> | null {
  if (/middleware\/AuthGuard$/.test(origem)) {
    if (nome === "default") return { login: true };
    if (nome === "AuthGuardComTokenNaUrl") return { login: true, tokenNaUrl: true };
    if (nome === "AuthOpcional") return { opcional: true };
  }
  if (/middleware\/PermissionGuard$/.test(origem) && nome === "somenteAdmin") {
    return { login: true, nivel: 5 };
  }
  if (/middleware\/AssinaturaMeta$/.test(origem) && nome === "assinaturaMeta") {
    return { assinaturaMeta: true };
  }
  if (/middleware\/SessaoNotificacaoApp$/.test(origem) && nome === "sessaoNotificacaoApp") {
    return { sessaoNotificacao: true };
  }
  return null;
}

function texto(n: ts.Node, sf: ts.SourceFile) {
  return n.getText(sf);
}

function comentarioAcima(no: ts.Node, sf: ts.SourceFile): string {
  const fonte = sf.getFullText();
  const faixas = ts.getLeadingCommentRanges(fonte, no.getFullStart()) || [];
  const linhas: string[] = [];
  for (const f of faixas) {
    const bruto = fonte.slice(f.pos, f.end);
    const limpo = bruto
      .replace(/^\/\*\*?|\*\/$/g, "")
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*(\/\/|\*)\s?/, "").trimEnd());
    // Comentário de rota antiga desligada ou rótulo solto ("//Routes") não descreve nada.
    if (limpo.some((l) => /\b(router|Router)\.(get|post|put|patch|delete)\(/.test(l))) continue;
    if (limpo.join(" ").trim().match(/^(routes?|rotas?|import)$/i)) continue;
    linhas.push(...limpo);
  }
  return linhas.join("\n").trim();
}

function lerRotas(arquivo: string): Endpoint[] {
  const fonte = fs.readFileSync(arquivo, "utf8");
  const sf = ts.createSourceFile(arquivo, fonte, ts.ScriptTarget.Latest, true);
  const routers = new Set<string>();
  const importados = new Map<string, { origem: string; nome: string }>();
  const locais = new Map<string, ts.Node>();

  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      const origem = st.moduleSpecifier.text;
      const c = st.importClause;
      if (c?.name) importados.set(c.name.text, { origem, nome: "default" });
      if (c?.namedBindings && ts.isNamedImports(c.namedBindings)) {
        for (const e of c.namedBindings.elements) {
          importados.set(e.name.text, { origem, nome: (e.propertyName || e.name).text });
        }
      }
    }
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        locais.set(d.name.text, d.initializer);
        const ini = d.initializer;
        if (ts.isCallExpression(ini) && /(^|\.)Router$/.test(texto(ini.expression, sf))) {
          routers.add(d.name.text);
        }
      }
    }
    if (ts.isFunctionDeclaration(st) && st.name) locais.set(st.name.text, st);
  }

  const nivelDoCorpo = (n: ts.Node) => {
    const m = texto(n, sf).match(/permission[^<]{0,20}<\s*(\d)/);
    return m ? Number(m[1]) : 0;
  };

  function classificar(arg: ts.Node, p: Portaria, visto = new Set<string>()): void {
    if (ts.isAsExpression(arg) || ts.isParenthesizedExpression(arg)) {
      return classificar(arg.expression, p, visto);
    }
    if (ts.isArrayLiteralExpression(arg)) {
      arg.elements.forEach((e) => classificar(e, p, visto));
      return;
    }
    if (ts.isCallExpression(arg)) {
      const quem = texto(arg.expression, sf);
      const n = arg.arguments[0] && ts.isNumericLiteral(arg.arguments[0]) ? Number(arg.arguments[0].text) : 0;
      if (/^(protegido|exigirPermissao)$/.test(quem)) {
        p.login = true;
        p.nivel = Math.max(p.nivel, n);
        return;
      }
      if (quem === "rateLimit") {
        p.limite = true;
        return;
      }
      const up = quem.match(/^(\w+)\.(single|array|any|fields)$/);
      if (up && locais.has(up[1]) && /multer\s*\(/.test(texto(locais.get(up[1])!, sf))) {
        const campo = arg.arguments[0] && ts.isStringLiteral(arg.arguments[0]) ? arg.arguments[0].text : "";
        p.upload = { campos: campo ? [campo] : [], varios: up[2] !== "single" };
        return;
      }
      p.outros.push(quem);
      return;
    }
    if (ts.isIdentifier(arg)) {
      const nome = arg.text;
      if (visto.has(nome)) return;
      visto.add(nome);
      const imp = importados.get(nome);
      if (imp) {
        const r = middlewareImportado(imp.origem, imp.nome);
        if (r) {
          Object.assign(p, { ...r, nivel: Math.max(p.nivel, r.nivel || 0) });
          return;
        }
      }
      const local = locais.get(nome);
      if (local) {
        if (ts.isFunctionDeclaration(local) || ts.isArrowFunction(local) || ts.isFunctionExpression(local)) {
          const corpo = texto(local, sf);
          if (/x-api-key/i.test(corpo)) p.chaveDoApp = true;
          else if (nivelDoCorpo(local)) {
            p.login = true;
            p.nivel = Math.max(p.nivel, nivelDoCorpo(local));
          } else if (!/^semAuditoria$/.test(nome)) p.outros.push(nome);
          return;
        }
        return classificar(local, p, visto);
      }
      if (nome !== "semAuditoria") p.outros.push(nome);
      return;
    }
    // TvWipApp.sessao: token do cliente da TV WIP (login do app, não do painel).
    if (ts.isPropertyAccessExpression(arg)) {
      if (texto(arg, sf) === "TvWipApp.sessao") p.sessaoTvWip = true;
      else p.outros.push(texto(arg, sf));
    }
  }

  function nomeDoHandler(n: ts.Node): string {
    if (ts.isAsExpression(n) || ts.isParenthesizedExpression(n)) return nomeDoHandler(n.expression);
    if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) {
      let achado = "";
      const procurar = (x: ts.Node) => {
        if (achado) return;
        if (ts.isCallExpression(x)) achado = texto(x.expression, sf);
        else ts.forEachChild(x, procurar);
      };
      procurar(n.body);
      return achado || "função anônima";
    }
    if (ts.isCallExpression(n) && /\.bind$/.test(texto(n.expression, sf))) {
      return texto(n.expression, sf).replace(/\.bind$/, "");
    }
    return texto(n, sf);
  }

  const saida: Endpoint[] = [];
  const visitar = (no: ts.Node) => {
    if (
      ts.isExpressionStatement(no) &&
      ts.isCallExpression(no.expression) &&
      ts.isPropertyAccessExpression(no.expression.expression) &&
      ts.isIdentifier(no.expression.expression.expression) &&
      routers.has(no.expression.expression.expression.text) &&
      METODOS.has(no.expression.expression.name.text)
    ) {
      const chamada = no.expression;
      const [primeiro, ...resto] = chamada.arguments;
      if (primeiro && (ts.isStringLiteral(primeiro) || ts.isNoSubstitutionTemplateLiteral(primeiro)) && resto.length) {
        const p: Portaria = {
          login: false, tokenNaUrl: false, opcional: false, nivel: 0, chaveDoApp: false, sessaoTvWip: false,
          sessaoNotificacao: false,
          assinaturaMeta: false, limite: false, upload: null, outros: [],
        };
        resto.slice(0, -1).forEach((a) => classificar(a, p));
        saida.push({
          metodo: (no.expression.expression as ts.PropertyAccessExpression).name.text,
          caminho: primeiro.text,
          arquivo: path.basename(arquivo),
          linha: sf.getLineAndCharacterOfPosition(no.getStart(sf)).line + 1,
          handler: nomeDoHandler(resto[resto.length - 1]),
          comentario: comentarioAcima(no, sf),
          portaria: p,
        });
      }
    }
    ts.forEachChild(no, visitar);
  };
  visitar(sf);
  return saida;
}

/** Prefixo /api/... de cada arquivo de rota, tirado do app.ts. */
function prefixos(raiz: string): { prefixo: string; arquivo: string }[] {
  const appTs = path.join(raiz, "app.ts");
  const sf = ts.createSourceFile(appTs, fs.readFileSync(appTs, "utf8"), ts.ScriptTarget.Latest, true);
  const origem = new Map<string, string>();
  sf.statements.forEach((st) => {
    if (ts.isImportDeclaration(st) && st.importClause?.name && ts.isStringLiteral(st.moduleSpecifier)) {
      origem.set(st.importClause.name.text, st.moduleSpecifier.text);
    }
  });
  const lista: { prefixo: string; arquivo: string }[] = [];
  const visitar = (no: ts.Node) => {
    if (
      ts.isCallExpression(no) &&
      ts.isPropertyAccessExpression(no.expression) &&
      no.expression.name.text === "use" &&
      no.arguments.length === 2 &&
      ts.isStringLiteral(no.arguments[0]) &&
      ts.isIdentifier(no.arguments[1])
    ) {
      const mod = origem.get(no.arguments[1].text);
      if (mod && /^\.\/routes\//.test(mod)) {
        lista.push({ prefixo: no.arguments[0].text, arquivo: path.join(raiz, mod + ".ts") });
      }
    }
    ts.forEachChild(no, visitar);
  };
  visitar(sf);
  return lista;
}

function juntar(prefixo: string, caminho: string) {
  const p = (prefixo.replace(/\/$/, "") + (caminho === "/" ? "" : caminho)) || "/";
  // Express ":id" vira OpenAPI "{id}" (sem o padrão entre parênteses, se houver).
  return p.replace(/:(\w+)(\([^)]*\))?\??/g, "{$1}");
}

function descricaoDaPortaria(p: Portaria): string {
  const partes: string[] = [];
  if (p.assinaturaMeta) partes.push("pública, com assinatura X-Hub-Signature-256 da Meta");
  else if (p.chaveDoApp) partes.push("chave do app (x-api-key)");
  else if (p.sessaoTvWip) partes.push("token do cliente da TV WIP (POST /api/tv-wip/app/login)");
  else if (p.sessaoNotificacao) partes.push("token do aparelho do app de notificação (POST /api/notificacao-app/app/login)");
  else if (p.nivel) partes.push(`login, nível ${p.nivel} ou mais`);
  else if (p.login) partes.push(p.tokenNaUrl ? "login (token no cabeçalho ou em ?token=)" : "login, qualquer nível");
  else if (p.opcional) partes.push("pública; com login mostra mais dados");
  else partes.push("pública");
  if (p.limite) partes.push("com limite de tentativas");
  if (p.outros.length) partes.push("passa também por " + p.outros.join(", "));
  return partes.join("; ");
}

export function gerarOpenApi(raizSrc: string, versao = "1.0.0") {
  const paths: Record<string, Record<string, unknown>> = {};
  const tags: { name: string; description: string }[] = [];
  const avisos: string[] = [];
  const ids = new Set<string>();

  for (const { prefixo, arquivo } of prefixos(raizSrc)) {
    if (!fs.existsSync(arquivo)) {
      avisos.push(`arquivo de rota não encontrado: ${arquivo}`);
      continue;
    }
    const tag = path.basename(arquivo).replace(/\.(routes|Routes)\.ts$/, "").replace(/\.ts$/, "");
    tags.push({ name: tag, description: `${prefixo} · routes/${path.basename(arquivo)}` });

    for (const e of lerRotas(arquivo)) {
      const url = juntar(prefixo, e.caminho);
      const p = e.portaria;
      const params = [...url.matchAll(/\{(\w+)\}/g)].map((m) => ({
        name: m[1], in: "path", required: true, schema: { type: "string" },
      }));
      let opId = `${e.metodo}_${url.replace(/[{}]/g, "").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "")}`;
      while (ids.has(opId)) opId += "_";
      ids.add(opId);

      const security = p.assinaturaMeta
        ? [{ assinaturaMeta: [] }]
        : p.chaveDoApp
          ? [{ chaveDoApp: [] }]
          : p.sessaoTvWip
            ? [{ sessaoTvWip: [] }, { tokenNaUrl: [] }]
          : p.sessaoNotificacao
            ? [{ sessaoNotificacao: [] }]
          : p.login
            ? p.tokenNaUrl ? [{ bearerAuth: [] }, { tokenNaUrl: [] }] : [{ bearerAuth: [] }]
            : p.opcional
              ? [{}, { bearerAuth: [] }]
              : [];

      const responses: Record<string, { description: string }> = { "200": { description: "OK" } };
      if (p.login || p.chaveDoApp || p.sessaoTvWip || p.sessaoNotificacao || p.assinaturaMeta) responses["401"] = { description: "Sem credencial válida" };
      if (p.nivel > 1) responses["403"] = { description: `Permissão insuficiente (precisa de nível ${p.nivel})` };
      if (p.limite) responses["429"] = { description: "Muitas tentativas" };

      const op: Record<string, unknown> = {
        tags: [tag],
        summary: e.handler,
        operationId: opId,
        description: [
          e.comentario,
          `**Portaria:** ${descricaoDaPortaria(p)}.`,
          `**Código:** \`routes/${e.arquivo}:${e.linha}\` → \`${e.handler}\``,
        ].filter(Boolean).join("\n\n"),
        security,
        "x-portaria": descricaoDaPortaria(p),
        "x-nivel-minimo": p.nivel || (p.login ? 1 : 0),
        responses,
      };
      if (params.length) op.parameters = params;
      if (p.upload) {
        const campos = p.upload.campos.length ? p.upload.campos : ["file"];
        const props: Record<string, unknown> = {};
        campos.forEach((c) => {
          props[c] = p.upload!.varios
            ? { type: "array", items: { type: "string", format: "binary" } }
            : { type: "string", format: "binary" };
        });
        op.requestBody = {
          content: { "multipart/form-data": { schema: { type: "object", properties: props, additionalProperties: true } } },
        };
      } else if (e.metodo !== "get" && e.metodo !== "delete") {
        op.requestBody = {
          required: false,
          content: { "application/json": { schema: { type: "object", additionalProperties: true } } },
        };
      }

      paths[url] = paths[url] || {};
      if (paths[url][e.metodo]) avisos.push(`${e.metodo.toUpperCase()} ${url} aparece duas vezes (routes/${e.arquivo}:${e.linha})`);
      paths[url][e.metodo] = op;
    }
  }

  const ordenado = Object.fromEntries(Object.keys(paths).sort((a, b) => a.localeCompare(b)).map((k) => [k, paths[k]]));

  return {
    spec: {
      openapi: "3.0.3",
      info: {
        title: "API Wip Diversos",
        version: versao,
        description:
          "Gerada do código (backend/src/docs/openapi.ts): prefixos do app.ts e endpoints de routes/*.ts, com a portaria de cada um. " +
          "Os formatos de pedido e resposta não estão aqui: o código não declara esquema.\n\n" +
          "Níveis: 1 consulta, 2 operador, 5 administrador. Para testar, faça POST /api/auth/login e use o token em Authorize.",
      },
      servers: [{ url: "/" }],
      tags,
      paths: ordenado,
      components: {
        securitySchemes: {
          bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT", description: "Token do POST /api/auth/login (8 horas)." },
          tokenNaUrl: { type: "apiKey", in: "query", name: "token", description: "O mesmo token, na URL (só em <img> e downloads)." },
          sessaoTvWip: { type: "http", scheme: "bearer", bearerFormat: "JWT", description: "Token do cliente da TV WIP (POST /api/tv-wip/app/login). Também aceito em ?token=." },
          sessaoNotificacao: { type: "http", scheme: "bearer", description: "Token do aparelho do técnico (POST /api/notificacao-app/app/login)." },
          chaveDoApp: { type: "apiKey", in: "header", name: "x-api-key", description: "Chave fixa do app da TV WIP (TV_WIP_API_KEY)." },
          assinaturaMeta: { type: "apiKey", in: "header", name: "X-Hub-Signature-256", description: "HMAC-SHA256 do corpo com o App Secret da Meta." },
        },
      },
    },
    avisos,
  };
}
