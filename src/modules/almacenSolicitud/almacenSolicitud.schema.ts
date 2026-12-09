import { z } from "zod";

export const listaQuerySchema = z.object({
  empresa: z.enum(["MARTE", "EMUSA"]).default("MARTE"),
  // "true" = también las que ya llegaron completas
  todas: z.string().optional().transform((v) => v === "true"),
});

export const recepcionSolicitudSchema = z
  .object({
    clienteId: z.string().min(8).max(80),
    nota: z.string().trim().max(500).optional().nullable(),
    // Día en que llegó (AAAA-MM-DD): define en qué mes entra al kardex
    fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha de llegada inválida").optional(),
    // Fórmula de IVA confirmada por quien recibe (solo Marte)
    tieneIva: z.boolean().default(true),
    esGasEspecial: z.boolean().default(false),
    lineas: z
      .array(
        z
          .object({
            solicitudItemId: z.string().min(1),
            productoId: z.number().int().positive().optional().nullable(),
            descripcion: z.string().trim().max(300).optional().nullable(),
            unidad: z.string().trim().max(40).optional().nullable(),
            cantidad: z.number().min(0).multipleOf(0.01, "La cantidad admite hasta 2 decimales").default(0),
            montoBs: z.number().min(0).multipleOf(0.01, "El monto admite hasta 2 decimales").default(0),
            completa: z.boolean().default(false),
            noIngresa: z.boolean().default(false),
          })
          .strict(),
      )
      .min(1, "No hay nada que recibir"),
  })
  .strict();

export type RecepcionSolicitudDTO = z.infer<typeof recepcionSolicitudSchema>;

// Llegada de lo comprado con pedidos locales: se recibe por línea de pedido
export const recepcionPedidosSchema = z
  .object({
    clienteId: z.string().min(8).max(80),
    nota: z.string().trim().max(500).optional().nullable(),
    fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha de llegada inválida").optional(),
    // false = solo se registra la llegada (no cambia el stock)
    sumarStock: z.boolean().default(false),
    tieneIva: z.boolean().default(true),
    esGasEspecial: z.boolean().default(false),
    lineas: z
      .array(
        z
          .object({
            asignacionId: z.string().min(1),
            cantidad: z.number().positive("La cantidad debe ser mayor a cero").multipleOf(0.01, "La cantidad admite hasta 2 decimales"),
            // Producto real del almacén (lo elige quien recibe)
            productoId: z.number().int().positive().optional().nullable(),
          })
          .strict(),
      )
      .min(1, "No hay nada que recibir"),
  })
  .strict();

export const recogidoSchema = z.object({ nota: z.string().trim().max(300).optional().nullable() }).strict();

export type RecepcionPedidosDTO = z.infer<typeof recepcionPedidosSchema>;
