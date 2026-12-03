import { Router } from "express";
import { conceptoRetencionCajaController } from "./conceptoRetencionCaja.controller.js";
import { validate, validateQuery, validateParams } from "../../middleware/validate.middleware.js";
import {
  createConceptoRetencionCajaSchema,
  updateConceptoRetencionCajaSchema,
  conceptoRetencionCajaQuerySchema,
} from "./conceptoRetencionCaja.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";
import { z } from "zod";

const idSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const router = Router();

router.use(authenticate);

router.get("/", requireModulo("caja"), validateQuery(conceptoRetencionCajaQuerySchema), conceptoRetencionCajaController.getAll);
router.get("/:id", requireModulo("caja"), validateParams(idSchema), conceptoRetencionCajaController.getById);

router.post(
  "/",
  requirePermiso("caja.parametros", "retenciones"),
  validate(createConceptoRetencionCajaSchema),
  conceptoRetencionCajaController.create,
);

router.put(
  "/:id",
  requirePermiso("caja.parametros", "retenciones"),
  validateParams(idSchema),
  validate(updateConceptoRetencionCajaSchema),
  conceptoRetencionCajaController.update,
);

export default router;
