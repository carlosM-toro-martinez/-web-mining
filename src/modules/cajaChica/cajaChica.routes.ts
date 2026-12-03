import { Router } from "express";
import { cajaChicaController } from "./cajaChica.controller.js";
import { validate, validateQuery, validateParams } from "../../middleware/validate.middleware.js";
import { createCajaChicaSchema, updateCajaChicaSchema, cajaChicaQuerySchema } from "./cajaChica.schema.js";
import { authenticate, authorize } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";
import { z } from "zod";

const idSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const router = Router();

router.use(authenticate);

router.get("/", requireModulo("caja"), validateQuery(cajaChicaQuerySchema), cajaChicaController.getAll);
router.get("/:id", requireModulo("caja"), validateParams(idSchema), cajaChicaController.getById);

router.post(
  "/",
  requirePermiso("caja.parametros", "crear"),
  validate(createCajaChicaSchema),
  cajaChicaController.create,
);

router.put(
  "/:id",
  requirePermiso("caja.parametros", "editar"),
  validateParams(idSchema),
  validate(updateCajaChicaSchema),
  cajaChicaController.update,
);

router.delete(
  "/:id",
  requirePermiso("caja.parametros", "eliminar"),
  validateParams(idSchema),
  cajaChicaController.remove,
);

// Reinicia TODOS los registros transaccionales del módulo (todas las cajas):
// gastos, rendiciones, movimientos de fondo/banco, partidas de presupuesto.
// No toca cajas, cuentas bancarias ni catálogos. Es irreversible, por eso
// queda reservado solo a ADMIN (ni siquiera ADMINISTRADOR/SUPERINTENDENTE).
router.post("/reset-transaccional", authorize("ADMIN"), cajaChicaController.resetTransaccional);

export default router;
