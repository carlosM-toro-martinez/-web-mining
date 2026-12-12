import { z } from "zod";

export const estadoTareaValues = ["PENDIENTE", "EN_PROCESO", "COMPLETADA", "CANCELADA"] as const;
export const prioridadTareaValues = ["BAJA", "MEDIA", "ALTA"] as const;

const fechaDia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha debe tener el formato AAAA-MM-DD");
const hora = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "La hora debe tener el formato HH:MM")
  .nullable();
const idPositivo = z.coerce.number().int().positive();

export const contextoQuerySchema = z.object({});

export const parteQuerySchema = z.object({
  fecha: fechaDia,
  userId: idPositivo.optional(),
});

export const guardarParteSchema = z
  .object({
    fecha: fechaDia,
    userId: z.number().int().positive().optional(),
    sugerencias: z.string().max(4000).nullable().optional(),
    observaciones: z.string().max(4000).nullable().optional(),
    nota: z.string().max(4000).nullable().optional(),
  })
  .strict();

export const entregarParteSchema = z
  .object({
    fecha: fechaDia,
  })
  .strict();

export const revisarParteSchema = z
  .object({
    fecha: fechaDia,
    userId: z.number().int().positive(),
    // revisar = marcar como revisado; devolver = regresarlo a borrador para que corrija
    accion: z.enum(["revisar", "devolver"]),
    // Obligatorio al devolver (qué debe corregir); opcional al revisar
    comentario: z.string().max(2000).optional(),
  })
  .strict();

export const comentarParteSchema = z
  .object({
    fecha: fechaDia,
    userId: z.number().int().positive(),
    texto: z.string().trim().min(1, "Escriba un mensaje").max(2000),
  })
  .strict();

export const partesQuerySchema = z.object({
  ambito: z.enum(["mios", "equipo"]).default("mios"),
  desde: fechaDia,
  hasta: fechaDia,
  estado: z.enum(["BORRADOR", "ENTREGADO", "REVISADO", "DEVUELTO", "SIN_ENTREGAR"]).optional(),
  userId: idPositivo.optional(),
});

export const tareasQuerySchema = z.object({
  desde: fechaDia.optional(),
  hasta: fechaDia.optional(),
  userId: idPositivo.optional(),
  areaId: idPositivo.optional(),
  estado: z.enum(estadoTareaValues).optional(),
  // true = solo las que siguen abiertas (pendiente o en proceso)
  abiertas: z
    .string()
    .optional()
    .transform((v) => v === "true"),
});

export const crearTareaSchema = z
  .object({
    titulo: z.string().trim().min(1, "Escriba la tarea").max(300),
    descripcion: z.string().trim().max(2000).nullable().optional(),
    fecha: fechaDia,
    fechaLimite: fechaDia.nullable().optional(),
    avance: z.number().int().min(0).max(100).optional(),
    estado: z.enum(estadoTareaValues).optional(),
    prioridad: z.enum(prioridadTareaValues).default("MEDIA"),
    asignadoAId: z.number().int().positive().optional(),
    clienteId: z.string().trim().min(8).max(64).optional(),
  })
  .strict();

export const actualizarTareaSchema = z
  .object({
    titulo: z.string().trim().min(1).max(300).optional(),
    descripcion: z.string().trim().max(2000).nullable().optional(),
    fecha: fechaDia.optional(),
    fechaLimite: fechaDia.nullable().optional(),
    avance: z.number().int().min(0).max(100).optional(),
    estado: z.enum(estadoTareaValues).optional(),
    prioridad: z.enum(prioridadTareaValues).optional(),
    asignadoAId: z.number().int().positive().optional(),
  })
  .strict()
  .refine((d) => Object.keys(d).length > 0, { message: "Debe enviar al menos un campo" });

// Reporte de un día sobre una tarea (horas trabajadas, avance acumulado, nota)
export const reportarTareaSchema = z
  .object({
    fecha: fechaDia,
    horaInicio: hora.optional(),
    horaFin: hora.optional(),
    avance: z.number().int().min(0).max(100).optional(),
    estado: z.enum(estadoTareaValues).optional(),
    nota: z.string().max(1000).nullable().optional(),
  })
  .strict();

export const arrastrarTareasSchema = z
  .object({
    userId: z.number().int().positive().optional(),
    // Las tareas abiertas de días anteriores a esta fecha pasan a esta fecha
    fecha: fechaDia,
  })
  .strict();

export const resumenQuerySchema = z.object({
  desde: fechaDia,
  hasta: fechaDia,
  userId: idPositivo.optional(),
  areaId: idPositivo.optional(),
});

export const crearAreaSchema = z
  .object({
    nombre: z.string().trim().min(2, "Escriba el nombre del área").max(80),
    codigo: z.string().trim().min(1).max(6).optional(),
    jefeId: z.number().int().positive().nullable().optional(),
  })
  .strict();

export const actualizarAreaSchema = z
  .object({
    nombre: z.string().trim().min(2).max(80).optional(),
    codigo: z.string().trim().min(1).max(6).optional(),
    jefeId: z.number().int().positive().nullable().optional(),
    activo: z.boolean().optional(),
  })
  .strict()
  .refine((d) => Object.keys(d).length > 0, { message: "Debe enviar al menos un campo" });

export const miembrosAreaSchema = z
  .object({
    userIds: z.array(z.number().int().positive()),
  })
  .strict();

export const pedidoresAreaSchema = miembrosAreaSchema;

export const agregarSuperiorSchema = z
  .object({
    userIds: z.array(z.number().int().positive()).min(1, "Elija al menos un trabajador"),
    superiorId: z.number().int().positive(),
  })
  .strict();

export const quitarSuperiorSchema = z
  .object({
    userId: z.number().int().positive(),
    superiorId: z.number().int().positive(),
  })
  .strict();

export type CrearTareaInput = z.infer<typeof crearTareaSchema>;
export type ActualizarTareaInput = z.infer<typeof actualizarTareaSchema>;
export type TareasQuery = z.infer<typeof tareasQuerySchema>;
export type ResumenQuery = z.infer<typeof resumenQuerySchema>;
export type GuardarParteInput = z.infer<typeof guardarParteSchema>;
