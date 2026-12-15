import { z } from "zod";

export const createPresupuestoCajaSchema = z
  .object({
    cajaId: z.number().int().positive(),
    anio: z.number().int().min(2000).max(2100),
    mes: z.number().int().min(1).max(12),
    nombre: z.string().trim().min(1),
    activo: z.boolean().optional(),
  })
  .strict();

export const updatePresupuestoCajaSchema = z
  .object({
    nombre: z.string().trim().min(1).optional(),
    activo: z.boolean().optional(),
    saldoAnterior: z.number().min(0).optional(),
  })
  .strict();

export const presupuestoCajaQuerySchema = z
  .object({
    cajaId: z.coerce.number().int().positive().optional(),
    anio: z.coerce.number().int().optional(),
    mes: z.coerce.number().int().optional(),
    soloActivas: z.coerce.boolean().optional(),
  })
  .strict();

// nombre/cajaId opcionales: si no se pasan, se usa el mismo nombre y la
// misma caja de la remesa que se está usando como plantilla.
export const duplicarPresupuestoCajaSchema = z
  .object({
    anio: z.number().int().min(2000).max(2100),
    mes: z.number().int().min(1).max(12),
    nombre: z.string().trim().min(1).optional(),
    cajaId: z.number().int().positive().optional(),
  })
  .strict();

// Remesa creada a partir de la "solicitud de presupuesto" en Excel: cada fila
// del Excel es una partida (concepto, cantidad y precio).
export const importarPresupuestoCajaSchema = z
  .object({
    cajaId: z.number().int().positive(),
    anio: z.number().int().min(2000).max(2100),
    mes: z.number().int().min(1).max(12),
    nombre: z.string().trim().min(1),
    saldoAnterior: z.number().min(0).optional(),
    partidas: z
      .array(
        z
          .object({
            descripcion: z.string().trim().min(1),
            cantidad: z.string().trim().max(40).nullable().optional(),
            monto: z.number().positive(),
          })
          .strict(),
      )
      .min(1)
      .max(300),
  })
  .strict();
