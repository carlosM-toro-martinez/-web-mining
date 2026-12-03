import { Router } from "express";
import { partidaPresupuestoCajaController } from "./partidaPresupuestoCaja.controller.js";
import { validate, validateQuery, validateParams } from "../../middleware/validate.middleware.js";
import {
  createPartidaPresupuestoCajaSchema,
  updatePartidaPresupuestoCajaSchema,
  partidaPresupuestoCajaQuerySchema,
} from "./partidaPresupuestoCaja.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";
import { z } from "zod";

const idSchema = z.object({ id: z.coerce.number().int().positive() });

const router = Router();

router.use(authenticate);

router.get("/", requireModulo("caja"), validateQuery(partidaPresupuestoCajaQuerySchema), partidaPresupuestoCajaController.getAll);
router.get("/:id", requireModulo("caja"), validateParams(idSchema), partidaPresupuestoCajaController.getById);

router.post(
  "/",
  requirePermiso("caja.parametros", "crear"),
  validate(createPartidaPresupuestoCajaSchema),
  partidaPresupuestoCajaController.create,
);

router.put(
  "/:id",
  requirePermiso("caja.parametros", "editar"),
  validateParams(idSchema),
  validate(updatePartidaPresupuestoCajaSchema),
  partidaPresupuestoCajaController.update,
);

router.delete(
  "/:id",
  requirePermiso("caja.parametros", "eliminar"),
  validateParams(idSchema),
  partidaPresupuestoCajaController.remove,
);

export default router;
