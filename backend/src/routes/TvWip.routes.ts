import { Router, Request, Response, NextFunction } from "express";
import TvWip from "../controller/TvWip";
import TvWipApp from "../controller/TvWipApp";
import { protegido } from "../middleware/PermissionGuard";
import multer from "multer";

/**
 * A logo fica em memória: ela é repassada ao servidor do TV_WIP2 e não precisa
 * tocar o disco desta máquina. 4 MB é folga larga para uma logo de canal.
 */
const logo = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\//.test(file.mimetype)) cb(null, true);
    else cb(new Error("Envie um arquivo de imagem."));
  },
});

const router: Router = Router();

// Níveis iguais aos das telas no frontend (App.tsx): operador = 2, admin = 5.
const operador = protegido(2);

/**
 * A rota de autenticação é consumida pelo APLICATIVO da TV, que não tem login
 * no painel — por isso não passa pelo AuthGuard. Em troca exige uma chave
 * fixa: sem ela, qualquer um poderia testar login e senha dos clientes à
 * vontade contra este endpoint.
 */
function ChaveDoApp(req: Request, res: Response, next: NextFunction) {
  const esperada = process.env.TV_WIP_API_KEY;

  if (!esperada) {
    console.error(
      "[TvWip] TV_WIP_API_KEY não configurada: a rota de autenticação está " +
        "recusando tudo até a chave ser definida no .env.",
    );
    res.status(503).json({
      permitido: false,
      motivo: "NAO_CONFIGURADO",
      mensagem: "Serviço de autenticação indisponível.",
    });
    return;
  }

  const recebida =
    req.header("x-api-key") ||
    req.header("authorization")?.replace(/^Bearer\s+/i, "") ||
    "";

  if (recebida !== esperada) {
    res.status(401).json({
      permitido: false,
      motivo: "CHAVE_INVALIDA",
      mensagem: "Chave de aplicativo inválida.",
    });
    return;
  }

  next();
}

// A logo passa por aqui porque o servidor da TV só fala HTTP e o painel roda
// em HTTPS: sem esse desvio o navegador bloqueia a imagem (conteúdo misto).
// Pública porque <img> não manda cabeçalho de autorização.
router.get("/logo/:arquivo", TvWip.logoDoCanal);

// ---- Aplicativo da TV ----
// Verificação simples, sem sessão (mantida para quem já usa).
router.post("/auth", ChaveDoApp, TvWip.autenticar);

// API do aplicativo: login devolve token + grade; as demais exigem o token e
// reconferem, a cada chamada, se a conta continua ativa.
router.post("/app/login", ChaveDoApp, TvWipApp.login);
router.get("/app/canais", TvWipApp.sessao, TvWipApp.canais);
router.get("/app/perfil", TvWipApp.sessao, TvWipApp.perfil);
router.get("/app/playlist.m3u", TvWipApp.sessao, TvWipApp.playlist);
router.get("/app/epg", TvWipApp.sessao, TvWipApp.epg);
router.get("/app/notificacoes", TvWipApp.sessao, TvWipApp.notificacoes);
// Logins fixos do app (sem conta): só a chave, e só os avisos para todos.
router.get("/app/notificacoes/publicas", ChaveDoApp, TvWipApp.notificacoesPublicas);
// Classificação indicativa definida no painel, para os logins fixos (grade do
// XUI) mostrarem o selo e aplicarem o controle dos pais. Só a chave do app.
router.get("/app/classificacoes", ChaveDoApp, TvWipApp.classificacoes);

// ---- Painel interno ----
router.get("/", operador, TvWip.listar);
router.post("/avulso", operador, TvWip.criarAvulso);
router.delete("/avulso/:login", operador, TvWip.removerAvulso);
router.post("/desativar", operador, TvWip.desativar);
router.post("/reativar", operador, TvWip.reativar);
router.post("/sincronizar", operador, TvWip.sincronizar);

// ---- Canais e pacotes ----
router.get("/canais", operador, TvWip.listarCanais);
router.get("/canais/epg", operador, TvWip.epgDeVarios);
router.get("/canais/:idcanal/epg", operador, TvWip.epgDoCanal);
router.post("/canais", operador, logo.any(), TvWip.criarCanal);
router.post("/canais/:idcanal/logo", operador, logo.any(), TvWip.enviarLogo);
router.delete("/canais/:idcanal", operador, TvWip.removerCanal);
router.put("/canais/:idcanal", operador, TvWip.salvarCanal);
router.get("/pacotes", operador, TvWip.listarPacotes);
router.post("/pacotes", operador, TvWip.salvarPacote);
router.delete("/pacotes/:id", operador, TvWip.removerPacote);
router.post("/pacotes/atribuir", operador, TvWip.atribuirPacotes);
router.get("/conta/:login", operador, TvWip.detalhesDaConta);
router.post("/conta/:login/excecao", operador, TvWip.definirExcecao);

// ---- Notificações do app ----
router.get("/notificacoes", operador, TvWip.listarNotificacoes);
router.post("/notificacoes", operador, TvWip.criarNotificacao);
router.put("/notificacoes/:id/ativo", operador, TvWip.ativarNotificacao);
router.delete("/notificacoes/:id", operador, TvWip.removerNotificacao);

export default router;
