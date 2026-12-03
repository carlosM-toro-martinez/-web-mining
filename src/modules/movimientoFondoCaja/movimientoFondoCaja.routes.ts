import { Router } from "express";
import { movimientoFondoCajaController } from "./movimientoFondoCaja.controller.js";
import { validate, validateQuery } from "../../middleware/validate.middleware.js";
import {
  createMovimientoFondoCajaSchema,
  movimientoFondoCajaQuerySchema,
} from "./movimientoFondoCaja.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";

const router = Router();

router.use(authenticate);

router.get("/", requireModulo("caja"), validateQuery(movimientoFondoCajaQuerySchema), movimientoFondoCajaController.getAll);

router.post(
  "/",
  requirePermiso("caja.saldos", "registrar"),
  validate(createMovimientoFondoCajaSchema),
  movimientoFondoCajaController.create,
);

export default router;
