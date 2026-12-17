import { z } from "zod";

const texto = (max: number) => z.string().trim().max(max);
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");

const lineaEnvio = z.object({
  // Con pedidoLineaId es algo pedido en la app; sin él, algo aparte
  pedidoLineaId: z.string().min(1).optional(),
  productoId: z.number().int().positive().optional().nullable(),
  descripcion: texto(200).optional(),
  unidad: texto(30).optional(),
  cantidad: z.number({ error: "Falta la cantidad" }).positive("La cantidad debe ser mayor a cero").max(1_000_000),
});

export const crearEnvioSchema = z.object({
  clienteId: z.string().min(8).max(80),
  fecha,
  chofer: z.string({ error: "Escribe quién lo lleva" }).trim().min(2, "Escribe quién lo lleva").max(120),
  placa: texto(20).optional().nullable(),
  nota: texto(500).optional().nullable(),
  lineas: z.array(lineaEnvio).min(1, "No marcaste nada para enviar").max(200),
});

export const llegadaEnvioSchema = z.object({
  nota: texto(500).optional().nullable(),
  lineas: z.array(z.object({ id: z.string().min(1), cantidad: z.number().min(0).max(1_000_000) })).min(1).max(200),
});

export type CrearEnvioDTO = z.infer<typeof crearEnvioSchema>;
export type LlegadaEnvioDTO = z.infer<typeof llegadaEnvioSchema>;
