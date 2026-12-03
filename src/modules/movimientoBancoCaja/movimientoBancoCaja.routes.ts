import { Router } from "express";
import { movimientoBancoCajaController } from "./movimientoBancoCaja.controller.js";
import { z } from "zod";
import { validate, validateParams, validateQuery } from "../../middleware/validate.middleware.js";
import {
  anularMovimientoBancoCajaSchema,
  createMovimientoBancoCajaSchema,
  remesaRapidaSchema,
  movimientoBancoCajaQuerySchema,
  vincularPresupuestoSchema,
} from "./movimientoBancoCaja.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";

const router = Router();

router.use(authenticate);

router.get("/", requireModulo("caja"), validateQuery(movimientoBancoCajaQuerySchema), movimientoBancoCajaController.getAll);

router.post(
  "/",
  requirePermiso("caja.saldos", "registrar"),
  validate(createMovimientoBancoCajaSchema),
  movimientoBancoCajaController.create,
);

router.patch(
  "/:id/presupuesto",
  requirePermiso("caja.saldos", "registrar"),
  validateParams(z.object({ id: z.string().uuid() })),
  validate(vincularPresupuestoSchema),
  movimientoBancoCajaController.vincularPresupuesto,
);

router.post(
  "/:id/remesa",
  requirePermiso("caja.saldos", "registrar"),
  validateParams(z.object({ id: z.string().uuid() })),
  validate(remesaRapidaSchema),
  movimientoBancoCajaController.crearRemesa,
);

router.post(
  "/:id/anular",
  requirePermiso("caja.saldos", "anular"),
  validateParams(z.object({ id: z.string().uuid() })),
  validate(anularMovimientoBancoCajaSchema),
  movimientoBancoCajaController.anular,
);

export default router;
