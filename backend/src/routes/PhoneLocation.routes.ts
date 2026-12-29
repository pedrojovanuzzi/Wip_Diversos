import { Router } from "express";
import PhoneLocationController from "../controller/PhoneLocation";
import AuthGuard from "../middleware/AuthGuard";
import { protegido } from "../middleware/PermissionGuard";

const router: Router = Router();

// Endpoint público (autenticado por device_token no corpo) usado pelo celular
router.post("/position", (req, res) =>
  PhoneLocationController.updatePosition(req, res),
);

// Endpoints administrativos (dashboard)
router.get("/", AuthGuard, (req, res) => PhoneLocationController.list(req, res));
router.post("/", AuthGuard, (req, res) =>
  PhoneLocationController.register(req, res),
);
// Muda o nome ou ativa/desativa um celular. Nível 5, porque desativar é o mesmo
// que remover; `active: true` traz de volta um celular removido.
router.put("/:id", protegido(5), PhoneLocationController.update);
// Remove um celular do rastreamento (nível 5): ele some do painel e as posições
// que o aparelho ainda mandar são ignoradas.
router.delete("/:id", protegido(5), PhoneLocationController.delete);

export default router;
