import { Router } from "express";
import Whatsapp from "../controller/Whatsapp";
import AuthGuard from "../middleware/AuthGuard";
import { protegido } from "../middleware/PermissionGuard";
import { semAuditoria } from "../utils/auditoria";

const router: Router = Router();

//Routes
router.get("/conversations", AuthGuard, Whatsapp.receiveUsers);
router.post("/conversations", AuthGuard, Whatsapp.changeName);

router.post("/conversation", AuthGuard, Whatsapp.receiveUser);
router.get("/Lastconversation", AuthGuard, Whatsapp.getLastMessages);
router.post("/sendMsg", AuthGuard, Whatsapp.sendMessage);
// Modelos de template prontos (nome na Meta, texto e variáveis), para a tela de
// disparo. Os modelos ficam em services/whatsappModelos.ts.
router.get("/modelos", protegido(5), Whatsapp.listarModelos);
// Assuntos que têm chamado em aberto no MK-Auth, para o filtro da tela de disparo.
router.get("/assuntos", protegido(5), Whatsapp.listarAssuntos);
// Disparo em massa (nível 5, conferido no controller): texto livre ou template,
// para os clientes escolhidos ou uma PON inteira. Modelo ligado a um assunto de
// chamado só vai para quem tem o chamado em aberto e ainda não foi avisado.
router.post("/broadcast", AuthGuard, Whatsapp.sendBroadcast);
// Busca clientes para o disparo (nível 5, conferido no controller) por cadastro, PON ou
// `assunto`: só quem tem chamado em aberto com ele.
router.post("/clients", AuthGuard, semAuditoria, Whatsapp.searchClients);

export default router;
