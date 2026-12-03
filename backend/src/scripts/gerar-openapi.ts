/**
 * Grava docs/openapi.json (raiz do repositório) a partir do código das rotas.
 *
 *   npm run docs:openapi          gera de novo
 *   npm run docs:openapi:check    falha se o arquivo estiver desatualizado
 *
 * O arquivo serve para importar no Postman/Insomnia ou abrir em qualquer
 * visualizador de OpenAPI. Com API_DOCS=true o backend também mostra o
 * Swagger UI em /api/docs.
 */
import fs from "fs";
import path from "path";
import { gerarOpenApi } from "../docs/openapi";

const raizSrc = path.resolve(__dirname, "..");
const destino = path.resolve(raizSrc, "..", "..", "docs", "openapi.json");
const versao = require(path.resolve(raizSrc, "..", "package.json")).version;

const { spec, avisos } = gerarOpenApi(raizSrc, versao);
const json = JSON.stringify(spec, null, 2) + "\n";

const total = Object.values(spec.paths).reduce((s, p) => s + Object.keys(p).length, 0);
avisos.forEach((a) => console.warn("aviso:", a));

if (process.argv.includes("--check")) {
  const atual = fs.existsSync(destino) ? fs.readFileSync(destino, "utf8").replace(/\r\n/g, "\n") : "";
  if (atual !== json) {
    console.error("docs/openapi.json está desatualizado. Rode: npm run docs:openapi");
    process.exit(1);
  }
  console.log(`docs/openapi.json em dia (${total} endpoints).`);
} else {
  fs.writeFileSync(destino, json);
  console.log(`docs/openapi.json gravado: ${total} endpoints em ${spec.tags.length} arquivos de rota.`);
}
