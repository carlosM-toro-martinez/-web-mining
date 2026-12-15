import type { z } from "zod";
import type {
  createPresupuestoCajaSchema,
  duplicarPresupuestoCajaSchema,
  importarPresupuestoCajaSchema,
  updatePresupuestoCajaSchema,
} from "./presupuestoCaja.schema.js";

export type CreatePresupuestoCajaDTO = z.infer<typeof createPresupuestoCajaSchema>;
export type UpdatePresupuestoCajaDTO = z.infer<typeof updatePresupuestoCajaSchema>;
export type DuplicarPresupuestoCajaDTO = z.infer<typeof duplicarPresupuestoCajaSchema>;
export type ImportarPresupuestoCajaDTO = z.infer<typeof importarPresupuestoCajaSchema>;
