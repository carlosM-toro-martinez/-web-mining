import type { Response } from "express";
import type { AuthRequest } from "../../middleware/auth.middleware.js";
import { HttpError } from "../../errors/http.error.js";
import { mensajeDeValidacion, validarConMensaje } from "../../utils/mensajeValidacion.js";
import * as svc from "./tareas.service.js";
import {
  actualizarAreaSchema,
  actualizarTareaSchema,
  arrastrarTareasSchema,
  crearAreaSchema,
  comentarParteSchema,
  partesQuerySchema,
  agregarSuperiorSchema,
  quitarSuperiorSchema,
  reportarTareaSchema,
  crearTareaSchema,
  entregarParteSchema,
  guardarParteSchema,
  miembrosAreaSchema,
  pedidoresAreaSchema,
  parteQuerySchema,
  resumenQuerySchema,
  revisarParteSchema,
  tareasQuerySchema,
} from "./tareas.schema.js";
import type { ZodTypeAny, z } from "zod";

function manejarError(error: unknown, res: Response) {
  if (error instanceof HttpError) return res.status(error.statusCode).json({ success: false, error: error.message });
  console.error(error);
  return res.status(500).json({ success: false, error: "Error interno del servidor" });
}

// Express 5: req.query es de solo lectura, así que se vuelve a parsear aquí.
function parsear<T extends ZodTypeAny>(schema: T, datos: unknown): z.infer<T> {
  const r = validarConMensaje(schema, datos);
  if (!r.success) throw new HttpError(mensajeDeValidacion(r.error), 400);
  return r.data;
}

const usuario = (req: AuthRequest) => req.user!;
const idParam = (req: AuthRequest) => {
  const id = Number(req.params["id"]);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError("Identificador inválido", 400);
  return id;
};

export const tareasController = {
  async contexto(req: AuthRequest, res: Response) {
    try {
      res.json({ success: true, data: await svc.obtenerContexto(usuario(req)) });
    } catch (e) { manejarError(e, res); }
  },

  async equipo(req: AuthRequest, res: Response) {
    try {
      res.json({ success: true, data: await svc.listarEquipo(usuario(req)) });
    } catch (e) { manejarError(e, res); }
  },

  async obtenerParte(req: AuthRequest, res: Response) {
    try {
      const q = parsear(parteQuerySchema, req.query);
      res.json({ success: true, data: await svc.obtenerParte(usuario(req), q.fecha, q.userId) });
    } catch (e) { manejarError(e, res); }
  },

  async guardarParte(req: AuthRequest, res: Response) {
    try {
      res.json({ success: true, data: await svc.guardarParte(usuario(req), parsear(guardarParteSchema, req.body)) });
    } catch (e) { manejarError(e, res); }
  },

  async entregarParte(req: AuthRequest, res: Response) {
    try {
      const b = parsear(entregarParteSchema, req.body);
      res.json({ success: true, data: await svc.entregarParte(usuario(req), b.fecha) });
    } catch (e) { manejarError(e, res); }
  },

  async revisarParte(req: AuthRequest, res: Response) {
    try {
      const b = parsear(revisarParteSchema, req.body);
      res.json({ success: true, data: await svc.revisarParte(usuario(req), b.fecha, b.userId, b.accion, b.comentario) });
    } catch (e) { manejarError(e, res); }
  },

  async comentarParte(req: AuthRequest, res: Response) {
    try {
      const b = parsear(comentarParteSchema, req.body);
      res.json({ success: true, data: await svc.comentarParte(usuario(req), b.fecha, b.userId, b.texto) });
    } catch (e) { manejarError(e, res); }
  },

  async listarPartes(req: AuthRequest, res: Response) {
    try {
      res.json({ success: true, data: await svc.listarPartes(usuario(req), parsear(partesQuerySchema, req.query)) });
    } catch (e) { manejarError(e, res); }
  },

  async listarTareas(req: AuthRequest, res: Response) {
    try {
      res.json({ success: true, data: await svc.listarTareas(usuario(req), parsear(tareasQuerySchema, req.query)) });
    } catch (e) { manejarError(e, res); }
  },

  async crearTarea(req: AuthRequest, res: Response) {
    try {
      const data = await svc.crearTarea(usuario(req), parsear(crearTareaSchema, req.body));
      res.status(201).json({ success: true, data });
    } catch (e) { manejarError(e, res); }
  },

  async actualizarTarea(req: AuthRequest, res: Response) {
    try {
      const data = await svc.actualizarTarea(usuario(req), idParam(req), parsear(actualizarTareaSchema, req.body));
      res.json({ success: true, data });
    } catch (e) { manejarError(e, res); }
  },

  async reportarDia(req: AuthRequest, res: Response) {
    try {
      const data = await svc.reportarDia(usuario(req), idParam(req), parsear(reportarTareaSchema, req.body));
      res.json({ success: true, data });
    } catch (e) { manejarError(e, res); }
  },

  async eliminarTarea(req: AuthRequest, res: Response) {
    try {
      await svc.eliminarTarea(usuario(req), idParam(req));
      res.json({ success: true, message: "Tarea eliminada" });
    } catch (e) { manejarError(e, res); }
  },

  async arrastrar(req: AuthRequest, res: Response) {
    try {
      const b = parsear(arrastrarTareasSchema, req.body);
      res.json({ success: true, data: await svc.arrastrarTareas(usuario(req), b.fecha, b.userId) });
    } catch (e) { manejarError(e, res); }
  },

  async resumen(req: AuthRequest, res: Response) {
    try {
      res.json({ success: true, data: await svc.obtenerResumen(usuario(req), parsear(resumenQuerySchema, req.query)) });
    } catch (e) { manejarError(e, res); }
  },

  // ── Áreas ──────────────────────────────────────────────────────────────────
  async listarAreas(_req: AuthRequest, res: Response) {
    try {
      res.json({ success: true, data: await svc.listarAreas() });
    } catch (e) { manejarError(e, res); }
  },

  async usuariosAreas(_req: AuthRequest, res: Response) {
    try {
      res.json({ success: true, data: await svc.listarUsuariosParaAreas() });
    } catch (e) { manejarError(e, res); }
  },

  async crearArea(req: AuthRequest, res: Response) {
    try {
      const data = await svc.crearArea(parsear(crearAreaSchema, req.body));
      res.status(201).json({ success: true, data });
    } catch (e) { manejarError(e, res); }
  },

  async actualizarArea(req: AuthRequest, res: Response) {
    try {
      const data = await svc.actualizarArea(idParam(req), parsear(actualizarAreaSchema, req.body));
      res.json({ success: true, data });
    } catch (e) { manejarError(e, res); }
  },

  async eliminarArea(req: AuthRequest, res: Response) {
    try {
      await svc.eliminarArea(idParam(req));
      res.json({ success: true, message: "Área eliminada" });
    } catch (e) { manejarError(e, res); }
  },

  async miembrosArea(req: AuthRequest, res: Response) {
    try {
      await svc.definirMiembrosArea(idParam(req), parsear(miembrosAreaSchema, req.body).userIds);
      res.json({ success: true, message: "Miembros actualizados" });
    } catch (e) { manejarError(e, res); }
  },

  async pedidoresArea(req: AuthRequest, res: Response) {
    try {
      await svc.definirPedidoresArea(idParam(req), parsear(pedidoresAreaSchema, req.body).userIds);
      res.json({ success: true, message: "Personas que pueden pedir actualizadas" });
    } catch (e) { manejarError(e, res); }
  },

  // ── Organigrama ────────────────────────────────────────────────────────────
  async organigrama(_req: AuthRequest, res: Response) {
    try {
      res.json({ success: true, data: await svc.obtenerOrganigrama() });
    } catch (e) { manejarError(e, res); }
  },

  async agregarSuperior(req: AuthRequest, res: Response) {
    try {
      const b = parsear(agregarSuperiorSchema, req.body);
      await svc.agregarSuperior(b.userIds, b.superiorId);
      res.json({ success: true, data: await svc.obtenerOrganigrama() });
    } catch (e) { manejarError(e, res); }
  },

  async quitarSuperior(req: AuthRequest, res: Response) {
    try {
      const b = parsear(quitarSuperiorSchema, req.body);
      await svc.quitarSuperior(b.userId, b.superiorId);
      res.json({ success: true, data: await svc.obtenerOrganigrama() });
    } catch (e) { manejarError(e, res); }
  },
};
