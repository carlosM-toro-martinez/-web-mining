import { Router } from "express";
import { centroCostoCajaController } from "./centroCostoCaja.controller.js";
import { validate, validateQuery, validateParams } from "../../middleware/validate.middleware.js";
import {
  createCentroCostoCajaSchema,
  updateCentroCostoCajaSchema,
  centroCostoCajaQuerySchema,
} from "./centroCostoCaja.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";
import { z } from "zod";

const idSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const router = Router();

router.use(authenticate);

router.get("/", requireModulo("caja"), validateQuery(centroCostoCajaQuerySchema), centroCostoCajaController.getAll);
router.get("/:id", requireModulo("caja"), validateParams(idSchema), centroCostoCajaController.getById);

router.post(
  "/",
  requirePermiso("caja.parametros", "crear"),
  validate(createCentroCostoCajaSchema),
  centroCostoCajaController.create,
);

router.put(
  "/:id",
  requirePermiso("caja.parametros", "editar"),
  validateParams(idSchema),
  validate(updateCentroCostoCajaSchema),
  centroCostoCajaController.update,
);

router.delete(
  "/:id",
  requirePermiso("caja.parametros", "eliminar"),
  validateParams(idSchema),
  centroCostoCajaController.remove,
);

export default router;
