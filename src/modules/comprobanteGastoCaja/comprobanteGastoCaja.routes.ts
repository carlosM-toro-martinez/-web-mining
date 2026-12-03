import { Router } from "express";
import { comprobanteGastoCajaController } from "./comprobanteGastoCaja.controller.js";
import { validate, validateQuery, validateParams } from "../../middleware/validate.middleware.js";
import {
  createComprobanteGastoCajaSchema,
  updateComprobanteGastoCajaSchema,
  comprobanteGastoCajaQuerySchema,
} from "./comprobanteGastoCaja.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";
import { z } from "zod";

const idSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const router = Router();

router.use(authenticate);

router.get("/", requireModulo("caja"), validateQuery(comprobanteGastoCajaQuerySchema), comprobanteGastoCajaController.getAll);
router.get("/:id", requireModulo("caja"), validateParams(idSchema), comprobanteGastoCajaController.getById);

router.post(
  "/",
  requirePermiso("caja.parametros", "crear"),
  validate(createComprobanteGastoCajaSchema),
  comprobanteGastoCajaController.create,
);

router.put(
  "/:id",
  requirePermiso("caja.parametros", "editar"),
  validateParams(idSchema),
  validate(updateComprobanteGastoCajaSchema),
  comprobanteGastoCajaController.update,
);

router.delete(
  "/:id",
  requirePermiso("caja.parametros", "eliminar"),
  validateParams(idSchema),
  comprobanteGastoCajaController.remove,
);

export default router;
