import { z } from "zod";

export const EMPRESAS_PEDIDO = ["MARTE", "EMUSA"] as const;

const cantidad = z
  .number({ message: "Cantidad inválida" })
  .positive("La cantidad debe ser mayor a cero")
  .max(9_999_999, "Cantidad demasiado grande")
  .multipleOf(0.01, "La cantidad admite hasta 2 decimales");

const lineaSchema = z
  .object({
    productoId: z.number().int().positive().optional().nullable(),
    descripcion: z.string().trim().max(300, "Descripción demasiado larga").default(""),
    unidad: z.string().trim().min(1, "Falta la unidad").max(30, "Unidad demasiado larga"),
    cantidad,
    // Proveedor sugerido: solo vale cuando quien pide también aprueba (su pedido queda aprobado)
    proveedorId: z.number().int().positive().optional().nullable(),
    // Un servicio no llega a almacén: se completa al pagarse
    esServicio: z.boolean().optional(),
    // Lo que quien pide ya sabe: a quién comprarle y cuánto cuesta cada unidad (solo de referencia)
    proveedorSugerido: z.string().trim().max(120).optional().nullable(),
    precioSugerido: z.number().positive().max(99_999_999).optional().nullable(),
  })
  .strict();

// Todo pedido se justifica: para qué se necesita
const notaObligatoria = z.string({ error: "Escribe para qué se necesita el pedido" }).trim().min(5, "Escribe para qué se necesita el pedido").max(500);

const lineasSchema = z.array(lineaSchema).min(1, "Agrega al menos una cosa al pedido").max(60, "Máximo 60 líneas por pedido");

export const crearPedidoSchema = z
  .object({
    // Generado en el teléfono: si llega dos veces, no se crea otro pedido
    clienteId: z.string().min(8).max(80),
    areaId: z.number().int().positive(),
    empresa: z.enum(EMPRESAS_PEDIDO).default("MARTE"),
    // Fecha y hora en que se hizo en el teléfono
    creadoEn: z.string().datetime({ offset: true, message: "Fecha y hora inválidas" }),
    nota: notaObligatoria,
    lineas: lineasSchema,
  })
  .strict();

export const editarPedidoSchema = z
  .object({
    areaId: z.number().int().positive(),
    nota: notaObligatoria,
    lineas: lineasSchema,
  })
  .strict();

export const revisionSchema = z
  .object({
    lineas: z
      .array(
        z
          .object({
            id: z.string().min(1),
            accion: z.enum(["APROBAR", "RECHAZAR"]),
            // Cantidad aprobada (si no viene, se aprueba lo pedido)
            cantidad: cantidad.optional(),
            motivo: z.string().trim().max(300).optional().nullable(),
            // A quién se comprará (solo al aprobar; opcional)
            proveedorId: z.number().int().positive().optional().nullable(),
          })
          .strict(),
      )
      .min(1, "No hay nada que revisar"),
  })
  .strict();

// Anular parte de un pedido: sin "lineas" se anula todo lo que falta; con "lineas", solo esas (y la cantidad indicada, o todo lo que falta si no se da)
export const cerrarPedidoSchema = z
  .object({
    motivo: z.string().trim().min(3, "Escribe por qué no se comprará").max(300),
    lineas: z.array(z.object({ lineaId: z.string().min(1), cantidad: z.number().positive().optional() }).strict()).min(1).max(200).optional(),
  })
  .strict();

export const cerrarLineaSchema = z
  .object({ motivo: z.string().trim().min(3, "Escribe por qué no se comprará").max(300) })
  .strict();

export const listaQuerySchema = z.object({
  vista: z.enum(["mios", "todos", "por_aprobar"]).default("mios"),
  areaId: z.coerce.number().int().positive().optional(),
  empresa: z.enum(EMPRESAS_PEDIDO).optional(),
  q: z.string().trim().max(100).optional(),
  desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export type CrearPedidoDTO = z.infer<typeof crearPedidoSchema>;
export type EditarPedidoDTO = z.infer<typeof editarPedidoSchema>;
export type RevisionDTO = z.infer<typeof revisionSchema>;
export type ListaQuery = z.infer<typeof listaQuerySchema>;
