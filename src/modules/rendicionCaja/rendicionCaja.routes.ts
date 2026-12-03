import { Router } from "express";
import { rendicionCajaController } from "./rendicionCaja.controller.js";
import { validate, validateQuery, validateParams } from "../../middleware/validate.middleware.js";
import {
  anularRendicionCajaSchema,
  createRendicionCajaSchema,
  previewRendicionCajaQuerySchema,
  rendicionCajaQuerySchema,
} from "./rendicionCaja.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";
import { z } from "zod";

const idSchema = z.object({ id: z.string().uuid() });

const router = Router();

router.use(authenticate);

// Antes de "/:id" para que Express no confunda "preview" con un id.
router.get("/preview", requireModulo("caja"), validateQuery(previewRendicionCajaQuerySchema), rendicionCajaController.preview);
router.get("/", requireModulo("caja"), validateQuery(rendicionCajaQuerySchema), rendicionCajaController.getAll);
router.get("/:id", requireModulo("caja"), validateParams(idSchema), rendicionCajaController.getById);

router.post(
  "/",
  requirePermiso("caja.rendiciones", "crear"),
  validate(createRendicionCajaSchema),
  rendicionCajaController.create,
);

// Cierre y anulación quedan reservados a ADMIN/ADMINISTRADOR/SUPERINTENDENTE:
// fijan el estado final de los gastos, igual que el cierre de liquidaciones
// en Logística.
router.post(
  "/:id/cerrar",
  requirePermiso("caja.rendiciones", "cerrar"),
  validateParams(idSchema),
  rendicionCajaController.cerrar,
);

router.post(
  "/:id/anular",
  requirePermiso("caja.rendiciones", "anular"),
  validateParams(idSchema),
  validate(anularRendicionCajaSchema),
  rendicionCajaController.anular,
);

router.delete(
  "/:id",
  requirePermiso("caja.rendiciones", "eliminar"),
  validateParams(idSchema),
  rendicionCajaController.eliminar,
);

export default router;
