import { Router } from "express";
import { funcionGastoCajaController } from "./funcionGastoCaja.controller.js";
import { validate, validateQuery, validateParams } from "../../middleware/validate.middleware.js";
import {
  createFuncionGastoCajaSchema,
  updateFuncionGastoCajaSchema,
  funcionGastoCajaQuerySchema,
} from "./funcionGastoCaja.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";
import { z } from "zod";

const idSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const router = Router();

router.use(authenticate);

router.get("/", requireModulo("caja"), validateQuery(funcionGastoCajaQuerySchema), funcionGastoCajaController.getAll);
router.get("/:id", requireModulo("caja"), validateParams(idSchema), funcionGastoCajaController.getById);

router.post(
  "/",
  requirePermiso("caja.parametros", "crear"),
  validate(createFuncionGastoCajaSchema),
  funcionGastoCajaController.create,
);

router.put(
  "/:id",
  requirePermiso("caja.parametros", "editar"),
  validateParams(idSchema),
  validate(updateFuncionGastoCajaSchema),
  funcionGastoCajaController.update,
);

router.delete(
  "/:id",
  requirePermiso("caja.parametros", "eliminar"),
  validateParams(idSchema),
  funcionGastoCajaController.remove,
);

export default router;
