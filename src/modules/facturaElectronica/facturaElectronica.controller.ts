import type { Response } from "express";
import type { AuthRequest } from "../../middleware/auth.middleware.js";
import { HttpError } from "../../errors/http.error.js";
import { iniciarSincronizacion, obtenerProgreso } from "./facturaElectronica.correo.js";
import { conciliacionProveedores } from "./facturaElectronica.proveedores.js";
import { facturaQuerySchema, simularQuerySchema, vincularSchema, crearProveedorSchema } from "./facturaElectronica.schema.js";
import { facturaElectronicaService } from "./facturaElectronica.service.js";

function responder<T>(res: Response, accion: () => Promise<T>) {
  return accion().then(
    (data) => res.json({ success: true, data }),
    (error: unknown) => {
      const status = error instanceof HttpError ? error.statusCode : 500;
      res.status(status).json({ success: false, error: (error as Error).message });
    },
  );
}

export const facturaElectronicaController = {
  // req.query es de solo lectura en Express 5: se interpreta aquí
  async listar(req: AuthRequest, res: Response) {
    try {
      const { facturas, meta } = await facturaElectronicaService.listar(facturaQuerySchema.parse(req.query));
      res.json({ success: true, data: facturas, meta });
    } catch (error) {
      const status = error instanceof HttpError ? error.statusCode : 400;
      res.status(status).json({ success: false, error: (error as Error).message });
    }
  },

  emisores: (req: AuthRequest, res: Response) =>
    responder(res, async () => facturaElectronicaService.resumenPorEmisor(facturaQuerySchema.pick({ desde: true, hasta: true, busqueda: true }).parse(req.query))),

  estado: (_req: AuthRequest, res: Response) => responder(res, async () => ({ ...(await facturaElectronicaService.estadoSync()), progreso: obtenerProgreso() })),

  sincronizar: (_req: AuthRequest, res: Response) => responder(res, async () => iniciarSincronizacion()),

  conciliacion: (_req: AuthRequest, res: Response) => responder(res, () => conciliacionProveedores.obtener()),

  aplicarObvios: (req: AuthRequest, res: Response) =>
    responder(res, async () => conciliacionProveedores.aplicarObvios(simularQuerySchema.parse(req.query).simular)),

  vincular: (req: AuthRequest, res: Response) =>
    responder(res, async () => {
      const { nit, proveedorId, actualizarNombre } = vincularSchema.parse(req.body);
      return conciliacionProveedores.vincular(nit, proveedorId, actualizarNombre ?? false);
    }),

  crearProveedor: (req: AuthRequest, res: Response) =>
    responder(res, async () => conciliacionProveedores.crear(crearProveedorSchema.parse(req.body).nit)),

  crearSinParecido: (_req: AuthRequest, res: Response) => responder(res, () => conciliacionProveedores.crearSinParecido()),

  async pdf(req: AuthRequest, res: Response) {
    try {
      const { pdf, nombre } = await facturaElectronicaService.obtenerPdf(String(req.params.id));
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${nombre}"`);
      res.send(pdf);
    } catch (error) {
      const status = error instanceof HttpError ? error.statusCode : 500;
      res.status(status).json({ success: false, error: (error as Error).message });
    }
  },
};
