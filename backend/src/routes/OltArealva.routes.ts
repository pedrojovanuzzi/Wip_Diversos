import { Router } from "express";
import { protegido } from "../middleware/PermissionGuard";
import OltArealva from "../controller/OltArealva";

const router: Router = Router();

// Mesmo nível da tela de ONU (operador = 2).
const operador = protegido(2);

// Lista todas as ONUs da OLT Arealva (GPON Fiberhome, OLT_IP) com slot/PON/ONU,
// modelo, SN, estado, sinal (RX) e o cliente do MK-Auth (SN no tags do cadastro,
// slot/PON/ONU no porta_olt, WAN PPPoE já lida ou último visto). O sinal é lido em segundo plano (campo
// `sinal.lendo`: a tela consulta de novo). Só lê a OLT. `?atualizar=1` relê tudo;
// `?pon=slot/pon` passa essa PON para a frente da leitura do sinal.
router.get("/", operador, OltArealva.listar);

// Identifica os clientes de uma PON: lê a WAN de cada ONU online (ou, em
// bridge, o MAC do roteador atrás dela) e acha o login pela sessão PPPoE aberta
// no radacct (IP ou MAC) ou pelo MAC no cadastro. Devolve a lista inteira. Só lê a OLT.
router.get("/pon/:slot/:pon/clientes", operador, OltArealva.clientesPon);

export default router;
