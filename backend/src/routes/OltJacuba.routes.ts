import { Router } from "express";
import { protegido } from "../middleware/PermissionGuard";
import OltJacuba from "../controller/OltJacuba";

const router: Router = Router();

// Mesmo nível da tela de ONU (operador = 2).
const operador = protegido(2);

// Lista as ONUs da OLT Jacuba (EPON, 192.168.22.2) com estado, sinal óptico
// (RX/TX) e o cliente do MK-Auth: primeiro pelo MAC da ONU e depois pelo do
// roteador no cadastro (mac, tags, mac_serial ou onu_ont), depois pela sessão
// PPPoE aberta no radacct com o MAC do roteador, ou o cliente com Porta OLT
// "30" + PON cuja sessão PPPoE vem da ONU;
// devolve também o cadastro de cada PON com CTO e splitter. Só lê a OLT. A lista volta em segundos; o sinal e a tabela de MAC
// são lidos em segundo plano (campo `sinal.lendo`: a tela consulta de novo).
// `?atualizar=1` relê tudo; `?pon=6` passa essa PON para a frente da leitura.
router.get("/", operador, OltJacuba.listar);

export default router;
