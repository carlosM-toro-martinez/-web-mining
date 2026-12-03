import { Router } from "express";
import multer from "multer";
import { gastoCajaController } from "./gastoCaja.controller.js";
import { validate, validateQuery, validateParams } from "../../middleware/validate.middleware.js";
import {
  anularGastoCajaSchema,
  clasificarGastosCajaSchema,
  createGastoCajaSchema,
  gastoCajaQuerySchema,
  updateGastoCajaSchema,
} from "./gastoCaja.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";
import { z } from "zod";

const idSchema = z.object({ id: z.string().uuid() });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok =
      file.mimetype === "application/vnd.ms-excel" ||
      file.mimetype === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
      file.originalname.endsWith(".xls") ||
      file.originalname.endsWith(".xlsx");
    ok ? cb(null, true) : cb(new Error("Solo se aceptan archivos .xls o .xlsx"));
  },
});

const router = Router();

router.use(authenticate);

// POST /api/gastos-caja/importar-excel
// Carga masiva del reporte mensual "Caja Lipeña" (fondos recibidos +
// detalle de gastos) desde Excel (ver gastoCajaImport.parser.ts).
router.post(
  "/importar-excel",
  requirePermiso("caja.gastos", "crear"),
  upload.single("file"),
  gastoCajaController.importarDesdeExcel,
);

// POST /api/gastos-caja/clasificar — misma clasificación para varios gastos.
router.post(
  "/clasificar",
  requirePermiso("caja.gastos", "editar"),
  validate(clasificarGastosCajaSchema),
  gastoCajaController.clasificarVarios,
);

router.get("/proveedores", requireModulo("caja"), gastoCajaController.getProveedores);
router.get("/", requireModulo("caja"), validateQuery(gastoCajaQuerySchema), gastoCajaController.getAll);
router.get("/:id", requireModulo("caja"), validateParams(idSchema), gastoCajaController.getById);

router.post(
  "/",
  requirePermiso("caja.gastos", "crear"),
  validate(createGastoCajaSchema),
  gastoCajaController.create,
);

router.put(
  "/:id",
  requirePermiso("caja.gastos", "editar"),
  validateParams(idSchema),
  validate(updateGastoCajaSchema),
  gastoCajaController.update,
);

router.post(
  "/:id/anular",
  requirePermiso("caja.gastos", "anular"),
  validateParams(idSchema),
  validate(anularGastoCajaSchema),
  gastoCajaController.anular,
);

export default router;
