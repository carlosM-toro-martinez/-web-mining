import { Router } from "express";
import { reportesCajaChicaController } from "./reportesCajaChica.controller.js";
import { validateQuery } from "../../middleware/validate.middleware.js";
import {
  estadoCuentaBancariaQuerySchema,
  estadoCuentaCajaQuerySchema,
  reporteCajaChicaQuerySchema,
  reportePrevioRendicionQuerySchema,
} from "./reportesCajaChica.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireModulo, requirePermiso } from "../../middleware/permiso.middleware.js";

const router = Router();

router.use(authenticate);

// Reportes que se usan desde Gastos, Saldos y Rendiciones: basta con tener algún permiso de Caja Chica.
const soloCaja = requireModulo("caja");
// Reportes analíticos (pantalla Reportes): exigen "Reportes → Ver".
const verReportes = requirePermiso("caja.reportes", "ver");

router.get("/retenciones", verReportes, validateQuery(reporteCajaChicaQuerySchema), reportesCajaChicaController.getRetenciones);
router.get(
  "/posibles-duplicados", verReportes,
  validateQuery(reporteCajaChicaQuerySchema),
  reportesCajaChicaController.getPosiblesDuplicados,
);
router.get("/impuestos", verReportes, validateQuery(reporteCajaChicaQuerySchema), reportesCajaChicaController.getImpuestos);
router.get("/no-deducibles", verReportes, validateQuery(reporteCajaChicaQuerySchema), reportesCajaChicaController.getNoDeducibles);
router.get("/desglose", verReportes, validateQuery(reporteCajaChicaQuerySchema), reportesCajaChicaController.getDesglose);
router.get(
  "/estado-cuenta", soloCaja,
  validateQuery(estadoCuentaCajaQuerySchema),
  reportesCajaChicaController.getEstadoCuenta,
);
router.get(
  "/estado-cuenta-bancaria", soloCaja,
  validateQuery(estadoCuentaBancariaQuerySchema),
  reportesCajaChicaController.getEstadoCuentaBancaria,
);
router.get(
  "/rendicion-previa", soloCaja,
  validateQuery(reportePrevioRendicionQuerySchema),
  reportesCajaChicaController.getReportePrevio,
);
router.get("/rendicion/:rendicionId", soloCaja, reportesCajaChicaController.getReporteRendicion);
router.get("/rendicion/:rendicionId/comprobante-diario", soloCaja, reportesCajaChicaController.getComprobanteDiario);
router.get("/gasto/:gastoId/comprobante-egreso", soloCaja, reportesCajaChicaController.getComprobanteEgresoGasto);

export default router;
