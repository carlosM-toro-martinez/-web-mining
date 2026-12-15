import { z } from "zod";
import { fechaCajaSchema } from "../../utils/fechaCaja.js";

export const tipoDocumentoGastoSchema = z.enum(["FACTURA", "CONTRATO_RETENCION", "RECIBO", "RECIBO_DIRECTO", "PLANILLA"]);
export const categoriaRetencionGastoSchema = z.enum(["SERVICIO", "COMPRA"]);
export const monedaCajaSchema = z.enum(["BOB", "USD"]);
export const estadoGastoCajaSchema = z.enum(["REGISTRADO", "RENDIDO", "ANULADO"]);
// CAJA: el gasto sale de una caja chica física (el flujo normal). BANCO: el
// pago se hizo directo desde una cuenta bancaria, sin pasar por ninguna
// caja — ej. una transferencia directa a un proveedor.
export const origenGastoCajaSchema = z.enum(["CAJA", "BANCO"]);
// Categorías del reporte mensual impreso ("Caja Lipeña"): agrupan los gastos
// para armar subtotales en el reporte, distinto de FuncionGastoCaja/CentroCostoCaja.
export const categoriaRendicionGastoSchema = z.enum([
  "MATERIALES_SUMINISTROS",
  "TRANSPORTES",
  "ACTIVOS_FIJOS",
  "MANTENIMIENTO_SERVICIOS",
  "OBLIGACIONES_SOCIALES",
  "OBRAS_CONSTRUCCION",
  "GASTOS_ADMINISTRATIVOS",
  "OTROS_GASTOS_ADMINISTRATIVOS",
  "OTROS",
  "MEDIO_AMBIENTE",
]);

export const createGastoCajaSchema = z
  .object({
    origen: origenGastoCajaSchema.default("CAJA"),
    cajaId: z.number().int().positive().optional(),
    cuentaBancariaCajaId: z.number().int().positive().optional(),
    fecha: fechaCajaSchema,
    tipoDocumento: tipoDocumentoGastoSchema,
    comprobanteId: z.number().int().positive().optional(),
    categoriaRetencion: categoriaRetencionGastoSchema.optional(),
    esCombustible: z.boolean().optional(),
    esNoDeducible: z.boolean().optional(),
    categoriaRendicion: categoriaRendicionGastoSchema,
    proveedorNombre: z.string().min(1),
    proveedorNitCi: z.string().optional(),
    glosa: z.string().min(1),
    numeroRespaldo: z.string().optional(),
    montoTotal: z.number().positive(),
    moneda: monedaCajaSchema,
    // Ninguno de estos 4 es obligatorio: un gasto se puede registrar sin
    // clasificar del todo y completarse después con update() — se marca
    // como "información incompleta" mientras falte alguno.
    centroCostoCajaId: z.number().int().positive().optional(),
    funcionGastoCajaId: z.number().int().positive().optional(),
    cuentaContableCajaId: z.number().int().positive().optional(),
    partidaPresupuestoId: z.number().int().positive().optional(),
  })
  .strict()
  .refine((data) => data.tipoDocumento !== "CONTRATO_RETENCION" || Boolean(data.categoriaRetencion), {
    message: "categoriaRetencion es obligatoria cuando el tipo de documento es CONTRATO_RETENCION",
    path: ["categoriaRetencion"],
  })
  .refine((data) => data.origen !== "CAJA" || Boolean(data.cajaId), {
    message: "Debes elegir una caja cuando el gasto sale de una caja chica",
    path: ["cajaId"],
  })
  .refine((data) => data.origen !== "BANCO" || Boolean(data.cuentaBancariaCajaId), {
    message: "Debes elegir la cuenta bancaria cuando el gasto sale directo del banco",
    path: ["cuentaBancariaCajaId"],
  })
  // FACTURA y RECIBO son, por definición, "con respaldo" (el propio nombre
  // de RECIBO en el enum lo aclara: "con respaldo, un recibo/comprobante").
  // Sin el número no hay forma de conciliar después contra el papel físico.
  .refine(
    (data) =>
      !["FACTURA", "RECIBO"].includes(data.tipoDocumento) || Boolean(data.numeroRespaldo?.trim()),
    {
      message: "El número de factura/recibo es obligatorio para este tipo de documento",
      path: ["numeroRespaldo"],
    },
  );

// Edición posterior: todo opcional (solo se cambia lo que se envía), sin los
// refine de creación — si el tipoDocumento pasa a CONTRATO_RETENCION sin
// categoriaRetencion, o el origen sin su caja/cuenta, el service.update()
// lo valida contra el gasto ya existente (fusionando lo nuevo con lo viejo).
export const updateGastoCajaSchema = z
  .object({
    fecha: fechaCajaSchema.optional(),
    tipoDocumento: tipoDocumentoGastoSchema.optional(),
    comprobanteId: z.number().int().positive().optional(),
    categoriaRetencion: categoriaRetencionGastoSchema.nullable().optional(),
    esCombustible: z.boolean().optional(),
    esNoDeducible: z.boolean().optional(),
    categoriaRendicion: categoriaRendicionGastoSchema.optional(),
    proveedorNombre: z.string().min(1).optional(),
    proveedorNitCi: z.string().nullable().optional(),
    glosa: z.string().min(1).optional(),
    numeroRespaldo: z.string().nullable().optional(),
    montoTotal: z.number().positive().optional(),
    moneda: monedaCajaSchema.optional(),
    centroCostoCajaId: z.number().int().positive().nullable().optional(),
    funcionGastoCajaId: z.number().int().positive().nullable().optional(),
    cuentaContableCajaId: z.number().int().positive().nullable().optional(),
    partidaPresupuestoId: z.number().int().positive().nullable().optional(),
  })
  .strict();

export const gastoCajaQuerySchema = z
  .object({
    page: z.coerce.number().optional(),
    limit: z.coerce.number().optional(),
    cajaId: z.coerce.number().int().positive().optional(),
    cuentaBancariaCajaId: z.coerce.number().int().positive().optional(),
    origen: origenGastoCajaSchema.optional(),
    estado: estadoGastoCajaSchema.optional(),
    fechaInicio: z.coerce.date().optional(),
    fechaFin: z.coerce.date().optional(),
    search: z.string().trim().max(120).optional(),
    categoriaRendicion: categoriaRendicionGastoSchema.optional(),
    tipoDocumento: tipoDocumentoGastoSchema.optional(),
    comprobanteId: z.coerce.number().int().positive().optional(),
    montoMin: z.coerce.number().nonnegative().optional(),
    montoMax: z.coerce.number().nonnegative().optional(),
    informacionIncompleta: z.enum(["true", "false"]).optional(),
    sinPartida: z.enum(["true", "false"]).optional(),
    posiblesRepetidos: z.enum(["true", "false"]).optional(),
    sinRespaldo: z.enum(["true", "false"]).optional(),
    orden: z.enum(["fecha_desc", "fecha_asc", "monto_desc", "monto_asc"]).optional(),
  })
  .strict();

export const anularGastoCajaSchema = z
  .object({
    motivo: z.string().trim().min(1),
  })
  .strict();

// Clasificación de varios gastos a la vez (cuenta contable, centro de costo,
// función de gasto, partida y/o categoría): solo se aplican los campos que
// vienen; null vacía el campo. Pensado para completar de una sola vez los
// gastos importados que quedaron sin clasificar.
export const clasificarGastosCajaSchema = z
  .object({
    ids: z.array(z.string().uuid()).min(1).max(500),
    cuentaContableCajaId: z.number().int().positive().nullable().optional(),
    centroCostoCajaId: z.number().int().positive().nullable().optional(),
    funcionGastoCajaId: z.number().int().positive().nullable().optional(),
    partidaPresupuestoId: z.number().int().positive().nullable().optional(),
    categoriaRendicion: categoriaRendicionGastoSchema.optional(),
  })
  .strict();
