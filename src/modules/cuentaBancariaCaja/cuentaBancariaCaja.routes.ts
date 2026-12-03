import { Router } from "express";
import { cuentaBancariaCajaController } from "./cuentaBancariaCaja.controller.js";
import { validate, validateQuery, validateParams } from "../../middleware/validate.middleware.js";
import {
  createCuentaBancariaCajaSchema,
  updateCuentaBancariaCajaSchema,
  cuentaBancariaCajaQuerySchema,
} from "./cuentaBancariaCaja.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";
import { z } from "zod";

const idSchema = z.object({ id: z.coerce.number().int().positive() });

const router = Router();

router.use(authenticate);

router.get("/", requireModulo("caja"), validateQuery(cuentaBancariaCajaQuerySchema), cuentaBancariaCajaController.getAll);
router.get("/:id", requireModulo("caja"), validateParams(idSchema), cuentaBancariaCajaController.getById);

router.post(
  "/",
  requirePermiso("caja.parametros", "crear"),
  validate(createCuentaBancariaCajaSchema),
  cuentaBancariaCajaController.create,
);

router.put(
  "/:id",
  requirePermiso("caja.parametros", "editar"),
  validateParams(idSchema),
  validate(updateCuentaBancariaCajaSchema),
  cuentaBancariaCajaController.update,
);

router.delete(
  "/:id",
  requirePermiso("caja.parametros", "eliminar"),
  validateParams(idSchema),
  cuentaBancariaCajaController.remove,
);

export default router;
