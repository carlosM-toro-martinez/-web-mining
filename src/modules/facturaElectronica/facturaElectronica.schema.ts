import { z } from "zod";

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (AAAA-MM-DD)").optional();

export const facturaQuerySchema = z
  .object({
    nit: z.string().trim().min(1).optional(),
    compradorNit: z.string().trim().min(1).optional(),
    estado: z.enum(["VIGENTE", "ANULADA"]).optional(),
    desde: fecha,
    hasta: fecha,
    busqueda: z.string().trim().min(1).optional(),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
    sinPaginar: z.string().optional().transform((v) => v === "true"),
  })
  .strict();

export type FacturaQueryDTO = z.infer<typeof facturaQuerySchema>;

const nitDigitos = z.string().trim().regex(/^\d{5,15}$/, "NIT inválido");

export const simularQuerySchema = z.object({
  simular: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
});

export const vincularSchema = z
  .object({ nit: nitDigitos, proveedorId: z.coerce.number().int().positive(), actualizarNombre: z.boolean().optional() })
  .strict();

export const crearProveedorSchema = z.object({ nit: nitDigitos }).strict();
