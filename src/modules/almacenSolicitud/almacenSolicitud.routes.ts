import { Router } from "express";
import type { Response } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/auth.middleware.js";
import type { AuthRequest } from "../../middleware/auth.middleware.js";
import { requireAlgunPermiso, requirePermiso } from "../../middleware/permiso.middleware.js";
import { HttpError } from "../../errors/http.error.js";
import { ROL_SUPERADMIN } from "../roles/permisos.catalogo.js";
import { obtenerPermisosUsuario, tienePermiso } from "../roles/permisos.service.js";
import { listaQuerySchema, recepcionPedidosSchema, recepcionSolicitudSchema, recogidoSchema } from "./almacenSolicitud.schema.js";
import { almacenSolicitudService } from "./almacenSolicitud.service.js";
import { seguimientoGeneral } from "../pedidosLocales/pedidosLocales.service.js";

function responder<T>(res: Response, accion: () => Promise<T>) {
  return accion().then(
    (data) => res.json({ success: true, data }),
    (error: unknown) => {
      const status = error instanceof z.ZodError ? 400 : error instanceof HttpError ? error.statusCode : 500;
      const mensaje = error instanceof z.ZodError ? (error.issues[0]?.message ?? "Datos inválidos") : (error as Error).message;
      res.status(status).json({ success: false, error: mensaje });
    },
  );
}

const router = Router();

router.use(authenticate);

// Lo que falta que llegue: lo ven quienes ven Pedidos de compra o Recepción
router.get("/", requireAlgunPermiso(["inventario.compras", "ver"], ["inventario.recepcion", "ver"]), (req: AuthRequest, res) => {
  void responder(res, async () => {
    const { empresa, todas } = listaQuerySchema.parse(req.query);
    return almacenSolicitudService.listar(empresa, todas);
  });
});

// Todo lo aprobado en pedidos locales y dónde está (pagado o no): una fila por cosa
const seguimientoQuerySchema = z
  .object({
    q: z.string().trim().max(120).optional(),
    etapa: z.string().optional(),
    empresa: z.enum(["MARTE", "EMUSA"]).optional(),
    desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  })
  .strict();

router.get("/seguimiento", requireAlgunPermiso(["inventario.compras", "ver"], ["inventario.recepcion", "ver"]), (req: AuthRequest, res: Response) => {
  void (async () => {
    try {
      res.json({ success: true, ...(await seguimientoGeneral(seguimientoQuerySchema.parse(req.query))) });
    } catch (error) {
      res.status(error instanceof z.ZodError ? 400 : 500).json({ success: false, error: error instanceof z.ZodError ? (error.issues[0]?.message ?? "Datos inválidos") : (error as Error).message });
    }
  })();
});

router.post("/:id/recepciones", requirePermiso("inventario.recepcion", "recibir"), (req: AuthRequest, res) => {
  void responder(res, async () => {
    const puedeIngresarStock =
      req.user!.role === ROL_SUPERADMIN ||
      tienePermiso(await obtenerPermisosUsuario(req.user!.id), "inventario.recepcion", "recibir_solicitudes");
    return almacenSolicitudService.recibir(String(req.params.id), recepcionSolicitudSchema.parse(req.body), req.user!.id, puedeIngresarStock);
  });
});

router.post("/:id/ya-cargado", requirePermiso("inventario.recepcion", "recibir"), (req: AuthRequest, res) => {
  void responder(res, async () => {
    const { nota } = z.object({ nota: z.string().trim().max(500).optional() }).strict().parse(req.body ?? {});
    return almacenSolicitudService.marcarYaCargado(String(req.params.id), nota || null, req.user!.id);
  });
});

// Solicitudes armadas con pedidos locales: llegada por línea de pedido
router.post("/:id/llegadas-pedidos", requirePermiso("inventario.recepcion", "recibir"), (req: AuthRequest, res) => {
  void responder(res, async () => {
    const puedeIngresarStock =
      req.user!.role === ROL_SUPERADMIN ||
      tienePermiso(await obtenerPermisosUsuario(req.user!.id), "inventario.recepcion", "recibir_solicitudes");
    return almacenSolicitudService.recibirPedidos(String(req.params.id), recepcionPedidosSchema.parse(req.body), req.user!.id, puedeIngresarStock);
  });
});

// Quien recibió marca que el área ya se lo llevó (o lo corrige)
router.post("/recogidos/:lineaId", requirePermiso("inventario.recepcion", "recibir"), (req: AuthRequest, res) => {
  void responder(res, async () => almacenSolicitudService.marcarRecogido(String(req.params.lineaId), recogidoSchema.parse(req.body ?? {}).nota || null, req.user!.id));
});
router.delete("/recogidos/:lineaId", requirePermiso("inventario.recepcion", "recibir"), (req: AuthRequest, res) => {
  void responder(res, async () => almacenSolicitudService.deshacerRecogido(String(req.params.lineaId), req.user!.id));
});

router.delete("/recepciones/:recepcionId", requirePermiso("inventario.recepcion", "anular"), (req: AuthRequest, res) => {
  void responder(res, async () => almacenSolicitudService.deshacer(String(req.params.recepcionId), req.user!.id));
});

export default router;
