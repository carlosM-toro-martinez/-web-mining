// Bitácora de ajustes de inventario: consulta y registro de por qué se ajustó algo.
// Usa la tabla Log. NO modifica stock, saldos ni precios.
import { Router, type Response } from "express";
import { z } from "zod";
import { authenticate, type AuthRequest } from "../../middleware/auth.middleware.js";
import { requirePermiso } from "../../middleware/permiso.middleware.js";
import { bitacoraAjustesService } from "./bitacoraAjustes.service.js";

const RECURSO = "inventario.bitacora_ajustes";

const querySchema = z.object({
  tipo: z.enum(["registrados", "todos"]).default("registrados"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const crearSchema = z.object({
  anio: z.coerce.number().int().min(2025).max(2100),
  mes: z.coerce.number().int().min(1).max(12),
  productoCodigo: z.string().trim().max(30).optional(),
  motivo: z.string().trim().min(3, "Escribe el motivo").max(200),
  detalle: z.string().trim().max(2000).optional(),
});

const router = Router();
router.use(authenticate);

router.get("/", requirePermiso(RECURSO, "ver"), async (req: AuthRequest, res: Response) => {
  const query = querySchema.safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, error: "Filtros inválidos" });
  return res.json({ success: true, data: await bitacoraAjustesService.listar(query.data) });
});

router.post("/", requirePermiso(RECURSO, "registrar"), async (req: AuthRequest, res: Response) => {
  const body = crearSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: body.error.issues[0]?.message ?? "Datos inválidos" });
  return res.status(201).json({ success: true, data: await bitacoraAjustesService.registrar(body.data, req.user!.id) });
});

export default router;
