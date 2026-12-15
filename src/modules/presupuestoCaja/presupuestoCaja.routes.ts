import { Router } from "express";
import { presupuestoCajaController } from "./presupuestoCaja.controller.js";
import { validate, validateQuery, validateParams } from "../../middleware/validate.middleware.js";
import {
  createPresupuestoCajaSchema,
  duplicarPresupuestoCajaSchema,
  importarPresupuestoCajaSchema,
  presupuestoCajaQuerySchema,
  updatePresupuestoCajaSchema,
} from "./presupuestoCaja.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";
import { z } from "zod";

const idSchema = z.object({ id: z.coerce.number().int().positive() });

const router = Router();

router.use(authenticate);

router.get("/", requireModulo("caja"), validateQuery(presupuestoCajaQuerySchema), presupuestoCajaController.getAll);
router.get("/:id", requireModulo("caja"), validateParams(idSchema), presupuestoCajaController.getById);

router.post(
  "/",
  requirePermiso("caja.presupuestos", "crear"),
  validate(createPresupuestoCajaSchema),
  presupuestoCajaController.create,
);

router.post(
  "/importar",
  requirePermiso("caja.presupuestos", "crear"),
  validate(importarPresupuestoCajaSchema),
  presupuestoCajaController.importar,
);

router.put(
  "/:id",
  requirePermiso("caja.presupuestos", "editar"),
  validateParams(idSchema),
  validate(updatePresupuestoCajaSchema),
  presupuestoCajaController.update,
);

router.delete(
  "/:id",
  requirePermiso("caja.presupuestos", "eliminar"),
  validateParams(idSchema),
  presupuestoCajaController.remove,
);

router.post(
  "/:id/duplicar",
  requirePermiso("caja.presupuestos", "crear"),
  validateParams(idSchema),
  validate(duplicarPresupuestoCajaSchema),
  presupuestoCajaController.duplicar,
);

export default router;
