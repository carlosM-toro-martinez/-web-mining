import { Router } from "express";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";
import { validate, validateQuery } from "../../middleware/validate.middleware.js";
import { cuadreSaldoController } from "./cuadreSaldo.controller.js";
import { createCuadreSaldoSchema, previsualizarCuadreSchema } from "./cuadreSaldo.schema.js";

const router = Router();

router.use(authenticate);

router.get("/", requireModulo("caja"), cuadreSaldoController.getAll);
router.get("/previsualizar", requireModulo("caja"), validateQuery(previsualizarCuadreSchema), cuadreSaldoController.previsualizar);
router.post("/", requirePermiso("caja.saldos", "cuadre"), validate(createCuadreSaldoSchema), cuadreSaldoController.create);

export default router;
