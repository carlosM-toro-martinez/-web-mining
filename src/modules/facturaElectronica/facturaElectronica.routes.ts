import { Router } from "express";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requirePermiso } from "../../middleware/permiso.middleware.js";
import { facturaElectronicaController } from "./facturaElectronica.controller.js";

const RECURSO = "pagos.facturas";

const router = Router();
router.use(authenticate);

router.get("/estado", requirePermiso(RECURSO, "ver"), facturaElectronicaController.estado);
router.get("/emisores", requirePermiso(RECURSO, "ver"), facturaElectronicaController.emisores);
router.post("/sincronizar", requirePermiso(RECURSO, "sincronizar"), facturaElectronicaController.sincronizar);
router.get("/", requirePermiso(RECURSO, "ver"), facturaElectronicaController.listar);
router.get("/:id/pdf", requirePermiso(RECURSO, "ver"), facturaElectronicaController.pdf);

export default router;
