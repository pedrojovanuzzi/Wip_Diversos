import path from "path";
import { Application, Request, Response } from "express";
import swaggerUi from "swagger-ui-express";
import { gerarOpenApi } from "./openapi";

/**
 * Swagger UI em /api/docs e a especificação em /api/docs/openapi.json.
 *
 * Só sobe com API_DOCS=true no .env (máquina de desenvolvimento ou
 * homologação). Em produção fica desligado: a página do Swagger não tem como
 * mandar o token do painel ao abrir, então ficaria pública, e ela é um mapa
 * de todas as rotas. Para consultar sem ligar, use docs/openapi.json.
 *
 * A especificação é gerada do código (src/routes) uma vez, na subida.
 */
export function montarDocumentacao(app: Application) {
  // Funciona rodando de src/ (tsx) e de dist/: o código-fonte fica em backend/src.
  const raizSrc = path.resolve(__dirname, "..", "..", "src");
  const { spec, avisos } = gerarOpenApi(raizSrc, require(path.resolve(raizSrc, "..", "package.json")).version);
  avisos.forEach((a) => console.warn("[API docs]", a));

  app.get("/api/docs/openapi.json", (_req: Request, res: Response) => {
    res.json(spec);
  });
  app.use(
    "/api/docs",
    swaggerUi.serve,
    swaggerUi.setup(spec, {
      customSiteTitle: "API Wip Diversos",
      swaggerOptions: { persistAuthorization: true, docExpansion: "none", filter: true },
    }),
  );
  console.log("[API docs] Swagger UI em /api/docs");
}
