import { Router } from "express";
import type { Response } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/auth.middleware.js";
import type { AuthRequest } from "../../middleware/auth.middleware.js";
import { requirePermiso } from "../../middleware/permiso.middleware.js";
import { HttpError } from "../../errors/http.error.js";
import { RECURSO_ENVIOS } from "./envios.avisos.js";
import { crearEnvioSchema, llegadaEnvioSchema } from "./envios.schema.js";
import * as s from "./envios.service.js";

function responder<T>(res: Response, accion: () => Promise<T>) {
  return accion().then(
    (data) => res.json({ success: true, data }),
    (error: unknown) => {
      const status = error instanceof z.ZodError ? 400 : error instanceof HttpError ? error.statusCode : 500;
      if (status === 500) console.error(error);
      const mensaje =
        error instanceof z.ZodError
          ? (error.issues[0]?.message ?? "Datos inválidos")
          : status === 500
            ? "Error interno del servidor"
            : (error as Error).message;
      res.status(status).json({ success: false, error: mensaje });
    },
  );
}

const router = Router();
router.use(authenticate);

const puede = (accion: string) => requirePermiso(RECURSO_ENVIOS, accion);
const yo = (req: AuthRequest) => req.user!.id;

router.get("/resumen", puede("ver"), (_req, res) => void responder(res, () => s.resumen()));
router.get("/productos", puede("enviar"), (req, res) => void responder(res, () => s.buscarProductos(String(req.query.q ?? ""))));
router.post("/", puede("enviar"), (req: AuthRequest, res) => void responder(res, async () => s.crear(crearEnvioSchema.parse(req.body), yo(req))));
router.post("/:id/llegada", puede("recibir"), (req: AuthRequest, res) => void responder(res, async () => s.confirmarLlegada(String(req.params.id), llegadaEnvioSchema.parse(req.body), yo(req))));
router.post("/:id/anular", puede("enviar"), (req: AuthRequest, res) => void responder(res, () => s.anular(String(req.params.id), yo(req))));

export default router;
