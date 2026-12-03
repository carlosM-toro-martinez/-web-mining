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
router.get("/conciliacion", requirePermiso(RECURSO, "ver"), facturaElectronicaController.conciliacion);
router.post("/conciliacion/obvios", requirePermiso(RECURSO, "proveedores"), facturaElectronicaController.aplicarObvios);
router.post("/conciliacion/vincular", requirePermiso(RECURSO, "proveedores"), facturaElectronicaController.vincular);
router.post("/conciliacion/crear", requirePermiso(RECURSO, "proveedores"), facturaElectronicaController.crearProveedor);
router.post("/conciliacion/crear-sin-parecido", requirePermiso(RECURSO, "proveedores"), facturaElectronicaController.crearSinParecido);
router.get("/", requirePermiso(RECURSO, "ver"), facturaElectronicaController.listar);
router.get("/:id/pdf", requirePermiso(RECURSO, "ver"), facturaElectronicaController.pdf);

export default router;
