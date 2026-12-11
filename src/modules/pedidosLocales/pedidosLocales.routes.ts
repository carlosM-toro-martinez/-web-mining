import { Router } from "express";
import type { Response } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/auth.middleware.js";
import type { AuthRequest } from "../../middleware/auth.middleware.js";
import { HttpError } from "../../errors/http.error.js";
import { requireAlgunPermiso } from "../../middleware/permiso.middleware.js";
import {
  EMPRESAS_PEDIDO,
  cerrarLineaSchema,
  cerrarPedidoSchema,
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
  requireAlgunPermiso(["pagos.solicitudes", "crear"], ["pagos.solicitudes", "editar"], ["pedidosLocales.cotizaciones", "ver"], ["pedidosLocales.cotizaciones", "crear"], ["pedidosLocales.aprobacion", "aprobar"]),
  (req: AuthRequest, res) =>
    void responder(res, async () =>
      s.porComprar(
        z
          .object({
            q: z.string().trim().max(100).optional(),
            excluirSolicitudId: z.string().max(80).optional(),
            empresa: z.enum(EMPRESAS_PEDIDO).optional(),
            paraCotizar: z.enum(["1", "0"]).optional().transform((v) => v === "1"),
          })
          .parse(req.query),
      ),
    ),
);

// Proveedores para elegir al aprobar
router.get("/proveedores", (req: AuthRequest, res) =>
  void responder(res, async () => ({ proveedores: await s.buscarProveedores(actor(req), z.object({ q: z.string().trim().max(100).optional() }).parse(req.query).q) })),
);

router.post("/proveedores", (req: AuthRequest, res) =>
  void responder(res, async () => s.crearProveedor(actor(req), z.object({ nombre: z.string().trim().min(2).max(160), nit: z.string().trim().max(40).optional().nullable() }).parse(req.body))),
);

// Cotizaciones para proveedores: quien aprueba o quien arma solicitudes de pago
const paraVerCotizaciones = requireAlgunPermiso(["pagos.solicitudes", "crear"], ["pagos.solicitudes", "editar"], ["pedidosLocales.cotizaciones", "ver"], ["pedidosLocales.cotizaciones", "crear"], ["pedidosLocales.aprobacion", "aprobar"]);
const paraCotizar = requireAlgunPermiso(["pagos.solicitudes", "crear"], ["pagos.solicitudes", "editar"], ["pedidosLocales.cotizaciones", "crear"], ["pedidosLocales.aprobacion", "aprobar"]);
router.get("/cotizaciones", paraVerCotizaciones, (req: AuthRequest, res) =>
  void responder(res, async () => ({ cotizaciones: await s.listarCotizaciones(z.object({ proveedorId: z.coerce.number().int().positive().optional(), empresa: z.enum(EMPRESAS_PEDIDO).optional() }).parse(req.query)) })),
);
router.get("/cotizaciones/:id", paraVerCotizaciones, (req: AuthRequest, res) => void responder(res, () => s.obtenerCotizacion(String(req.params.id))));
const paraAprobarCotizacion = requireAlgunPermiso(["pedidosLocales.cotizaciones", "aprobar"], ["pedidosLocales.aprobacion", "aprobar"]);
const paraEliminarCotizacion = requireAlgunPermiso(["pedidosLocales.cotizaciones", "eliminar"], ["pedidosLocales.aprobacion", "aprobar"]);
router.post("/cotizaciones/:id/aprobar", paraAprobarCotizacion, (req: AuthRequest, res) => void responder(res, () => s.aprobarCotizacion(actor(req), String(req.params.id))));
router.post("/cotizaciones/:id/quitar-aprobacion", paraAprobarCotizacion, (req: AuthRequest, res) => void responder(res, () => s.quitarAprobacionCotizacion(actor(req), String(req.params.id))));
router.delete("/cotizaciones/:id", paraEliminarCotizacion, (req: AuthRequest, res) => void responder(res, () => s.eliminarCotizacion(actor(req), String(req.params.id))));
router.put("/cotizaciones/:id/precios", paraCotizar, (req: AuthRequest, res) =>
  void responder(res, async () =>
    s.guardarPreciosCotizacion(
      actor(req),
      String(req.params.id),
      z.object({ precios: z.array(z.object({ lineaId: z.string().min(1), precioUnit: z.number().min(0).max(100000000).nullable() })).min(1).max(300) }).parse(req.body).precios,
    ),
  ),
);
router.post("/cotizaciones", paraCotizar, (req: AuthRequest, res) =>
  void responder(res, async () =>
    s.crearCotizacion(actor(req), z.object({ proveedorId: z.number().int().positive(), lineaIds: z.array(z.string().min(1)).min(1).max(200), nota: z.string().trim().max(500).optional().nullable() }).parse(req.body)),
  ),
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
router.post("/:id/cerrar", (req: AuthRequest, res) =>
  void responder(res, async () => {
    const b = cerrarPedidoSchema.parse(req.body);
    return s.cerrarPedido(actor(req), String(req.params.id), b.motivo, b.lineas);
  }),
);
router.post("/lineas/:lineaId/cerrar", (req: AuthRequest, res) =>
  void responder(res, async () => s.cerrarLinea(actor(req), String(req.params.lineaId), cerrarLineaSchema.parse(req.body).motivo)),
);

export default router;
