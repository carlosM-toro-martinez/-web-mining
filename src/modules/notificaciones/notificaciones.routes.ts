import { Router } from "express";
import type { Response } from "express";
import { authenticate } from "../../middleware/auth.middleware.js";
import type { AuthRequest } from "../../middleware/auth.middleware.js";
import { listarNotificaciones, marcarLeida, marcarTodasLeidas } from "./notificaciones.service.js";

const router = Router();
router.use(authenticate);

const falla = (e: unknown, res: Response) => {
  console.error(e);
  res.status(500).json({ success: false, error: "Error interno del servidor" });
};

router.get("/", async (req: AuthRequest, res) => {
  try {
    res.json({ success: true, data: await listarNotificaciones(req.user!.id) });
  } catch (e) { falla(e, res); }
});

router.post("/leer-todas", async (req: AuthRequest, res) => {
  try {
    await marcarTodasLeidas(req.user!.id);
    res.json({ success: true, data: { ok: true } });
  } catch (e) { falla(e, res); }
});

router.post("/:id/leer", async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params["id"]);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ success: false, error: "Identificador inválido" });
    await marcarLeida(req.user!.id, id);
    res.json({ success: true, data: { ok: true } });
  } catch (e) { falla(e, res); }
});

export default router;
