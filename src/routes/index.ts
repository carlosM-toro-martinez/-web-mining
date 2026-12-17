import { Router } from "express";
import productoRoutes from "../modules/producto/producto.routes.js";
import authRoutes from "../modules/auth/auth.routes.js";
import categoriaInventarioRoutes from "../modules/categoriaInventario/categoriaInventario.routes.js";
import contabilidadRoutes from "../modules/contabilidad/contabilidad.routes.js";
import movimientoRoutes from "../modules/movimiento/movimiento.routes.js";
import valesRoutes from "../modules/vales/vales.routes.js";
import comprasRoutes from "../modules/compras/compras.routes.js";
import proveedoresRoutes from "../modules/proveedores/proveedores.routes.js";
import solicitudPagoRoutes from "../modules/solicitudPago/solicitudPago.routes.js";
import almacenSolicitudRoutes from "../modules/almacenSolicitud/almacenSolicitud.routes.js";
import facturaElectronicaRoutes from "../modules/facturaElectronica/facturaElectronica.routes.js";
import reportesRoutes from "../modules/reportes/reportes.routes.js";
import employeeRoutes from "../modules/employee/employee.routes.js";
import biometricRoutes from "../modules/biometric/biometric.routes.js";
// iclock routes are mounted at root level in app.ts (ADMS protocol, not under /api)
import pedidosRoutes from "../modules/pedidos/pedidos.routes.js";
import pedidosLocalesRoutes from "../modules/pedidosLocales/pedidosLocales.routes.js";
import inventarioImportRoutes from "../modules/inventarioImport/inventarioImport.routes.js";
import bitacoraAjustesRoutes from "../modules/bitacoraAjustes/bitacoraAjustes.routes.js";
import personalRoutes from "../modules/personal/personal.routes.js";
import rolesRoutes from "../modules/roles/roles.routes.js";
import eppRoutes from "../modules/epp/epp.routes.js";
import ambientalRoutes from "../modules/ambiental/ambiental.routes.js";
import backfillRoutes from "../modules/backfill/backfill.routes.js";
import enviosRoutes from "../modules/envios/envios.routes.js";
import tareasRoutes from "../modules/tareas/tareas.routes.js";
import notificacionesRoutes from "../modules/notificaciones/notificaciones.routes.js";
// Logística, Acopio y Liquidación Minera — Fase 1: catálogos parametrizables
import municipioOrigenRoutes from "../modules/municipioOrigen/municipioOrigen.routes.js";
import tipoMineralRoutes from "../modules/tipoMineral/tipoMineral.routes.js";
import ingenioRoutes from "../modules/ingenio/ingenio.routes.js";
import conceptoLiquidacionRoutes from "../modules/conceptoLiquidacion/conceptoLiquidacion.routes.js";
import alicuotaRegaliaRoutes from "../modules/alicuotaRegalia/alicuotaRegalia.routes.js";
import tarifaLiquidacionRoutes from "../modules/tarifaLiquidacion/tarifaLiquidacion.routes.js";
import precioCombustibleRoutes from "../modules/precioCombustible/precioCombustible.routes.js";
// Logística — Fase 2: transportista y flota
import transportistaRoutes from "../modules/transportista/transportista.routes.js";
import vehiculoRoutes from "../modules/vehiculo/vehiculo.routes.js";
import choferRoutes from "../modules/chofer/chofer.routes.js";
// Logística — Fase 3: núcleo de lotes de despacho
import loteDespachoRoutes from "../modules/loteDespacho/loteDespacho.routes.js";
import formulario101Routes from "../modules/formulario101/formulario101.routes.js";
// Logística — Fase 4: liquidaciones
import liquidacionRoutes from "../modules/liquidacion/liquidacion.routes.js";
// Logística — Fase 5: reportes y cierre mensual
import logisticaReportesRoutes from "../modules/logisticaReportes/logisticaReportes.routes.js";
// Logística — utilidad de desarrollo: reset total del módulo
import logisticaResetRoutes from "../modules/logisticaReset/logisticaReset.routes.js";
// Caja Chica / Rendición de Cuentas de Campamento — Fase 1: catálogos
import cajaChicaRoutes from "../modules/cajaChica/cajaChica.routes.js";
import centroCostoCajaRoutes from "../modules/centroCostoCaja/centroCostoCaja.routes.js";
import funcionGastoCajaRoutes from "../modules/funcionGastoCaja/funcionGastoCaja.routes.js";
import comprobanteGastoCajaRoutes from "../modules/comprobanteGastoCaja/comprobanteGastoCaja.routes.js";
import cuentaContableCajaRoutes from "../modules/cuentaContableCaja/cuentaContableCaja.routes.js";
import conceptoRetencionCajaRoutes from "../modules/conceptoRetencionCaja/conceptoRetencionCaja.routes.js";
// Caja Chica — Fase 2: núcleo
import gastoCajaRoutes from "../modules/gastoCaja/gastoCaja.routes.js";
import movimientoFondoCajaRoutes from "../modules/movimientoFondoCaja/movimientoFondoCaja.routes.js";
// Caja Chica — Fase 3: rendiciones
import rendicionCajaRoutes from "../modules/rendicionCaja/rendicionCaja.routes.js";
// Caja Chica — Fase 4: reportes
import reportesCajaChicaRoutes from "../modules/reportesCajaChica/reportesCajaChica.routes.js";
// Caja Chica — Fase 5: banco y presupuesto
import cuentaBancariaCajaRoutes from "../modules/cuentaBancariaCaja/cuentaBancariaCaja.routes.js";
import presupuestoCajaRoutes from "../modules/presupuestoCaja/presupuestoCaja.routes.js";
import partidaPresupuestoCajaRoutes from "../modules/partidaPresupuestoCaja/partidaPresupuestoCaja.routes.js";
import movimientoBancoCajaRoutes from "../modules/movimientoBancoCaja/movimientoBancoCaja.routes.js";
import cuadreSaldoRoutes from "../modules/cuadreSaldo/cuadreSaldo.routes.js";

const router = Router();

// Middleware para loggear que las rutas se están accediendo
router.use((req, res, next) => {
  console.log(`🛣️  Routes accessed: ${req.method} ${req.baseUrl}${req.path}`);
  next();
});

// Para que la app compruebe de verdad si hay internet (responde sin tocar la base)
router.get("/health", (_req, res) => {
  res.set("Cache-Control", "no-store").json({ ok: true });
});

router.use("/auth", authRoutes);
router.use("/categorias-inventario", categoriaInventarioRoutes);
router.use("/productos", productoRoutes);
router.use("/contabilidad", contabilidadRoutes);
router.use("/", contabilidadRoutes);
router.use("/movimientos", movimientoRoutes);
router.use("/vales", valesRoutes);
router.use("/compras", comprasRoutes);
router.use("/proveedores", proveedoresRoutes);
router.use("/solicitudes-pago", solicitudPagoRoutes);
router.use("/almacen-solicitudes", almacenSolicitudRoutes);
router.use("/facturas-electronicas", facturaElectronicaRoutes);
router.use("/reportes", reportesRoutes);
router.use("/employees", employeeRoutes);
router.use("/biometric", biometricRoutes);
router.use("/pedidos", pedidosRoutes);
router.use("/inventario-import", inventarioImportRoutes);
router.use("/personal", personalRoutes);
router.use("/roles", rolesRoutes);
router.use("/epp", eppRoutes);
router.use("/ambiental", ambientalRoutes);
router.use("/backfill", backfillRoutes);
router.use("/bitacora-ajustes", bitacoraAjustesRoutes);
router.use("/tareas", tareasRoutes);
router.use("/envios", enviosRoutes);
router.use("/notificaciones", notificacionesRoutes);
router.use("/pedidos-locales", pedidosLocalesRoutes);

// Logística, Acopio y Liquidación Minera — Fase 1
router.use("/municipios-origen", municipioOrigenRoutes);
router.use("/tipos-mineral", tipoMineralRoutes);
router.use("/ingenios", ingenioRoutes);
router.use("/conceptos-liquidacion", conceptoLiquidacionRoutes);
router.use("/alicuotas-regalia", alicuotaRegaliaRoutes);
router.use("/tarifas-liquidacion", tarifaLiquidacionRoutes);
router.use("/precios-combustible", precioCombustibleRoutes);

// Logística, Acopio y Liquidación Minera — Fase 2
router.use("/transportistas", transportistaRoutes);
router.use("/vehiculos", vehiculoRoutes);
router.use("/choferes", choferRoutes);

// Logística, Acopio y Liquidación Minera — Fase 3
router.use("/lotes-despacho", loteDespachoRoutes);
router.use("/formularios-101", formulario101Routes);

// Logística, Acopio y Liquidación Minera — Fase 4
router.use("/liquidaciones", liquidacionRoutes);

// Logística, Acopio y Liquidación Minera — Fase 5
router.use("/logistica-reportes", logisticaReportesRoutes);
router.use("/logistica-reset", logisticaResetRoutes);

// Caja Chica / Rendición de Cuentas de Campamento — Fase 1
router.use("/cajas-chicas", cajaChicaRoutes);
router.use("/centros-costo-caja", centroCostoCajaRoutes);
router.use("/funciones-gasto-caja", funcionGastoCajaRoutes);
router.use("/comprobantes-gasto-caja", comprobanteGastoCajaRoutes);
router.use("/cuentas-contables-caja", cuentaContableCajaRoutes);
router.use("/conceptos-retencion-caja", conceptoRetencionCajaRoutes);

// Caja Chica — Fase 2
router.use("/gastos-caja", gastoCajaRoutes);
router.use("/movimientos-fondo-caja", movimientoFondoCajaRoutes);

// Caja Chica — Fase 3
router.use("/rendiciones-caja", rendicionCajaRoutes);

// Caja Chica — Fase 4
router.use("/reportes-caja-chica", reportesCajaChicaRoutes);

// Caja Chica — Fase 5: banco y presupuesto
router.use("/cuentas-bancarias-caja", cuentaBancariaCajaRoutes);
router.use("/presupuestos-caja", presupuestoCajaRoutes);
router.use("/partidas-presupuesto-caja", partidaPresupuestoCajaRoutes);
router.use("/movimientos-banco-caja", movimientoBancoCajaRoutes);
router.use("/cuadres-saldo", cuadreSaldoRoutes);

export default router;
