import { Router } from "express";
import { cuentaContableCajaController } from "./cuentaContableCaja.controller.js";
import { validate, validateQuery, validateParams } from "../../middleware/validate.middleware.js";
import {
  createCuentaContableCajaSchema,
  updateCuentaContableCajaSchema,
  cuentaContableCajaQuerySchema,
} from "./cuentaContableCaja.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";
import { z } from "zod";

const idSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const router = Router();

router.use(authenticate);

router.get("/", requireModulo("caja"), validateQuery(cuentaContableCajaQuerySchema), cuentaContableCajaController.getAll);
router.get("/:id", requireModulo("caja"), validateParams(idSchema), cuentaContableCajaController.getById);

router.post(
  "/",
  requirePermiso("caja.parametros", "crear"),
  validate(createCuentaContableCajaSchema),
  cuentaContableCajaController.create,
);

router.put(
  "/:id",
  requirePermiso("caja.parametros", "editar"),
  validateParams(idSchema),
  validate(updateCuentaContableCajaSchema),
  cuentaContableCajaController.update,
);

router.delete(
  "/:id",
  requirePermiso("caja.parametros", "eliminar"),
  validateParams(idSchema),
  cuentaContableCajaController.remove,
);

export default router;
