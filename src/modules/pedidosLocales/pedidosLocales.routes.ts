import { Router } from "express";
import type { Response } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/auth.middleware.js";
import type { AuthRequest } from "../../middleware/auth.middleware.js";
import { HttpError } from "../../errors/http.error.js";
import { requireAlgunPermiso } from "../../middleware/permiso.middleware.js";
import {
  cerrarLineaSchema,
  crearPedidoSchema,
  editarPedidoSchema,
  listaQuerySchema,
  revisionSchema,
} from "./pedidosLocales.schema.js";
import { pedidosLocalesService as s } from "./pedidosLocales.service.js";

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

// Quién puede qué lo decide el servicio: los jefes de área piden por ser jefes
// (sin permiso), y ver todo / aprobar dependen de Roles y permisos.
const router = Router();
router.use(authenticate);

const actor = (req: AuthRequest) => ({ id: req.user!.id, role: req.user!.role });

router.get("/contexto", (req: AuthRequest, res) => void responder(res, () => s.contexto(actor(req))));
router.get("/catalogo", (req: AuthRequest, res) => void responder(res, () => s.catalogo(actor(req))));

// Para armar solicitudes de pago: lo aprobado que falta comprar
router.get(
  "/por-comprar",
  requireAlgunPermiso(["pagos.solicitudes", "crear"], ["pagos.solicitudes", "editar"]),
  (req: AuthRequest, res) =>
    void responder(res, async () =>
      s.porComprar(z.object({ q: z.string().trim().max(100).optional(), excluirSolicitudId: z.string().max(80).optional() }).parse(req.query)),
    ),
);

// Proveedores para elegir al aprobar
router.get("/proveedores", (req: AuthRequest, res) =>
  void responder(res, async () => ({ proveedores: await s.buscarProveedores(actor(req), z.object({ q: z.string().trim().max(100).optional() }).parse(req.query).q) })),
);

router.get("/", (req: AuthRequest, res) =>
  void responder(res, async () => s.listar(actor(req), listaQuerySchema.parse(req.query))),
);
router.get("/:id", (req: AuthRequest, res) => void responder(res, () => s.obtener(actor(req), String(req.params.id))));

router.post("/", (req: AuthRequest, res) =>
  void responder(res, async () => s.crear(actor(req), crearPedidoSchema.parse(req.body))),
);
router.put("/:id", (req: AuthRequest, res) =>
  void responder(res, async () => s.editar(actor(req), String(req.params.id), editarPedidoSchema.parse(req.body))),
);
router.post("/:id/cancelar", (req: AuthRequest, res) => void responder(res, () => s.cancelar(actor(req), String(req.params.id))));

router.post("/:id/revision", (req: AuthRequest, res) =>
  void responder(res, async () => s.revisar(actor(req), String(req.params.id), revisionSchema.parse(req.body))),
);
router.post("/lineas/:lineaId/cerrar", (req: AuthRequest, res) =>
  void responder(res, async () => s.cerrarLinea(actor(req), String(req.params.lineaId), cerrarLineaSchema.parse(req.body).motivo)),
);

export default router;
