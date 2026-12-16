import { Router } from "express";
import { protegido } from "../middleware/PermissionGuard";
import OltJacuba from "../controller/OltJacuba";

const router: Router = Router();

// Mesmo nível da tela de ONU (operador = 2).
const operador = protegido(2);

// Lista as ONUs da OLT Jacuba (EPON, 192.168.22.2) com estado, sinal óptico
// (RX/TX) e o cliente do MK-Auth: pela sessão PPPoE aberta no radacct com o MAC
// do roteador, ou pelo MAC do roteador/da ONU no cadastro. Só lê a OLT.
// `?atualizar=1` força uma nova leitura (senão usa o cache de 60 s).
router.get("/", operador, OltJacuba.listar);

export default router;
