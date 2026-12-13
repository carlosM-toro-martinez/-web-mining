import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requirePermiso } from "../../middleware/permiso.middleware.js";
import { validate } from "../../middleware/validate.middleware.js";
import { contabilidadController } from "./contabilidad.controller.js";
import {
  createCentroCostoSchema,
  updateCentroCostoSchema,
  createFuncionGastoSchema,
  updateFuncionGastoSchema,
  createCuentaContableSchema,
  updateCuentaContableSchema,
  createSectorSchema,
  updateSectorSchema,
} from "./contabilidad.schema.js";

const idSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const validateParams = (schema: any) => (req: any, res: any, next: any) => {
  const result = schema.safeParse(req.params);
  if (!result.success) {
    return res
      .status(400)
      .json({ success: false, error: "Params validation error", details: result.error.flatten() });
  }
  next();
};

const router = Router();
router.use(authenticate);

router.get("/centros-costo", contabilidadController.getCentrosCosto);
router.get(
  "/centros-costo/:id",
  validateParams(idSchema),
  contabilidadController.getCentroCostoById,
);
router.post(
  "/centros-costo",
  requirePermiso("inventario.contabilidad", "editar"),
  validate(createCentroCostoSchema),
  contabilidadController.createCentroCosto,
);
router.put(
  "/centros-costo/:id",
  requirePermiso("inventario.contabilidad", "editar"),
  validateParams(idSchema),
  validate(updateCentroCostoSchema),
  contabilidadController.updateCentroCosto,
);
router.delete(
  "/centros-costo/:id",
  requirePermiso("inventario.contabilidad", "eliminar"),
  validateParams(idSchema),
  contabilidadController.deleteCentroCosto,
);

router.get("/funciones-gasto", contabilidadController.getFuncionesGasto);
router.get(
  "/funciones-gasto/:id",
  validateParams(idSchema),
  contabilidadController.getFuncionGastoById,
);
router.post(
  "/funciones-gasto",
  requirePermiso("inventario.contabilidad", "editar"),
  validate(createFuncionGastoSchema),
  contabilidadController.createFuncionGasto,
);
router.put(
  "/funciones-gasto/:id",
  requirePermiso("inventario.contabilidad", "editar"),
  validateParams(idSchema),
  validate(updateFuncionGastoSchema),
  contabilidadController.updateFuncionGasto,
);
router.delete(
  "/funciones-gasto/:id",
  requirePermiso("inventario.contabilidad", "eliminar"),
  validateParams(idSchema),
  contabilidadController.deleteFuncionGasto,
);

router.get("/sectores", contabilidadController.getSectores);
router.get("/sectores/:id", validateParams(idSchema), contabilidadController.getSectorById);
router.post(
  "/sectores",
  requirePermiso("inventario.contabilidad", "editar"),
  validate(createSectorSchema),
  contabilidadController.createSector,
);
router.put(
  "/sectores/:id",
  requirePermiso("inventario.contabilidad", "editar"),
  validateParams(idSchema),
  validate(updateSectorSchema),
  contabilidadController.updateSector,
);
router.delete(
  "/sectores/:id",
  requirePermiso("inventario.contabilidad", "eliminar"),
  validateParams(idSchema),
  contabilidadController.deleteSector,
);

router.get("/cuentas", contabilidadController.getCuentasContables);
router.get("/cuentas-contables", contabilidadController.getCuentasContables);
router.get("/cuentas/:id/movimientos", validateParams(idSchema), contabilidadController.getCuentaMovimientos);
router.get("/cuentas/:id", validateParams(idSchema), contabilidadController.getCuentaContableById);
router.get(
  "/cuentas-contables/:id",
  validateParams(idSchema),
  contabilidadController.getCuentaContableById,
);
router.post(
  "/cuentas",
  requirePermiso("inventario.contabilidad", "editar"),
  validate(createCuentaContableSchema),
  contabilidadController.createCuentaContable,
);
router.post(
  "/cuentas-contables",
  requirePermiso("inventario.contabilidad", "editar"),
  validate(createCuentaContableSchema),
  contabilidadController.createCuentaContable,
);
router.put(
  "/cuentas/:id",
  requirePermiso("inventario.contabilidad", "editar"),
  validateParams(idSchema),
  validate(updateCuentaContableSchema),
  contabilidadController.updateCuentaContable,
);
router.put(
  "/cuentas-contables/:id",
  requirePermiso("inventario.contabilidad", "editar"),
  validateParams(idSchema),
  validate(updateCuentaContableSchema),
  contabilidadController.updateCuentaContable,
);
router.delete(
  "/cuentas/:id",
  requirePermiso("inventario.contabilidad", "eliminar"),
  validateParams(idSchema),
  contabilidadController.deleteCuentaContable,
);
router.delete(
  "/cuentas-contables/:id",
  requirePermiso("inventario.contabilidad", "eliminar"),
  validateParams(idSchema),
  contabilidadController.deleteCuentaContable,
);

export default router;
