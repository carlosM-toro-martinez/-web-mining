import type { Response } from "express";
import type { AuthRequest } from "../../middleware/auth.middleware.js";
import { z } from "zod";
import type { AusenciaTipo, TipoSobretiempo } from "@prisma/client";
import {
  crearHorario, listarHorarios, obtenerHorario, actualizarHorario, eliminarHorario,
  asignarHorario, horarioActualEmpleado, historialHorariosEmpleado, eliminarAsignacion,
  listarEstadoAsignaciones, asignarHorarioMasivo, eliminarHorariosMasivo, eliminarAsignacionesMasivo,
  crearAusencia, listarAusencias, actualizarAusencia, eliminarAusencia, crearAusenciasMasivas,
  generarReporte,
  registrarSobretiempos, listarSobretiempos, actualizarSobretiempo, eliminarSobretiempos,
} from "./personal.service.js";

// Elimina keys con valor undefined para satisfacer exactOptionalPropertyTypes
function strip<T extends object>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

// ─── Schemas de validación ────────────────────────────────────────────────────

const horarioSchema = z.object({
  nombre:       z.string().min(1),
  descripcion:  z.string().optional(),
  horaEntrada:  z.string().regex(/^\d{2}:\d{2}$/, "Formato HH:MM"),
  horaSalida:   z.string().regex(/^\d{2}:\d{2}$/, "Formato HH:MM"),
  tolerancia:   z.coerce.number().int().min(0).max(120).optional(),
  lunes:    z.boolean().optional(), martes:    z.boolean().optional(),
  miercoles:z.boolean().optional(), jueves:    z.boolean().optional(),
  viernes:  z.boolean().optional(), sabado:    z.boolean().optional(),
  domingo:  z.boolean().optional(),
});

const asignacionSchema = z.object({
  employeeId: z.coerce.number().int().positive(),
  horarioId:  z.coerce.number().int().positive(),
  desde:      z.coerce.date(),
});

const asignacionMasivaSchema = z.object({
  employeeIds: z.array(z.coerce.number().int().positive()).min(1, "Selecciona al menos un empleado").max(500),
  horarioId:   z.coerce.number().int().positive(),
  desde:       z.coerce.date(),
});

const horariosEliminarMasivoSchema = z.object({
  ids:              z.array(z.coerce.number().int().positive()).min(1, "Selecciona al menos un horario").max(200),
  incluirHistorial: z.boolean().optional(),
});

const asignacionesEliminarMasivoSchema = z.object({
  employeeIds:      z.array(z.coerce.number().int().positive()).min(1, "Selecciona al menos un trabajador").max(500),
  incluirHistorial: z.boolean().optional(),
});

const AUSENCIA_TIPOS = ["VACACION","DESCANSO","PERMISO","ENFERMEDAD","FERIADO","ABANDONO","OTRO"] as const;

const ausenciaSchema = z.object({
  employeeId: z.coerce.number().int().positive(),
  tipo:       z.enum(AUSENCIA_TIPOS),
  desde:      z.coerce.date(),
  hasta:      z.coerce.date(),
  motivo:     z.string().optional(),
  aprobado:   z.boolean().optional(),
  creadoPor:  z.string().optional(),
});

const ausenciaBulkSchema = z.object({
  tipo:        z.enum(AUSENCIA_TIPOS),
  desde:       z.coerce.date(),
  hasta:       z.coerce.date(),
  motivo:      z.string().optional(),
  aprobado:    z.boolean().optional(),
  creadoPor:   z.string().optional(),
  alcance:     z.enum(["TODOS", "OBRERO", "TECNICO_EMPLEADO", "INDIVIDUAL"]),
  employeeIds: z.array(z.coerce.number().int().positive()).optional(),
});

// ─── Sobretiempos ────────────────────────────────────────────────────────────

const fechaSobretiempo = z.coerce.date().refine((d) => d.getUTCFullYear() >= 2020 && d.getUTCFullYear() <= 2100, "Fecha fuera de rango");
const horasSobretiempo = z.coerce.number().positive("Las horas deben ser mayores a 0").max(24, "Máximo 24 horas").transform((h) => Math.round(h * 100) / 100);

const sobretiempoRegistroSchema = z.object({
  fecha:     fechaSobretiempo,
  tipo:      z.enum(["NORMAL", "NOCTURNO"]),
  motivo:    z.string().max(300).optional(),
  registros: z.array(z.object({
    employeeId: z.coerce.number().int().positive(),
    horas:      horasSobretiempo,
  })).min(1, "Selecciona al menos un trabajador").max(500),
});

const sobretiempoEditarSchema = z.object({
  horas:  horasSobretiempo.optional(),
  motivo: z.string().max(300).nullable().optional(),
});

const sobretiempoQuerySchema = z.object({
  empleadoId: z.coerce.number().int().positive().optional(),
  tipo:       z.enum(["NORMAL", "NOCTURNO"]).optional(),
  desde:      z.coerce.date().optional(),
  hasta:      z.coerce.date().optional(),
  page:       z.coerce.number().int().positive().default(1),
  limit:      z.coerce.number().int().min(1).max(500).default(100),
});

const sobretiempoEliminarSchema = z.object({
  ids: z.array(z.coerce.number().int().positive()).min(1, "Selecciona al menos un registro").max(1000),
});

// ─── Controller ───────────────────────────────────────────────────────────────

export const personalController = {

  // ── Horarios ──────────────────────────────────────────────────────────────

  async listarHorarios(_req: AuthRequest, res: Response) {
    res.json({ success: true, data: await listarHorarios() });
  },

  async obtenerHorario(req: AuthRequest, res: Response) {
    res.json({ success: true, data: await obtenerHorario(Number(req.params["id"])) });
  },

  async crearHorario(req: AuthRequest, res: Response) {
    const parsed = horarioSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const data = await crearHorario(strip(parsed.data));
    res.status(201).json({ success: true, data });
  },

  async actualizarHorario(req: AuthRequest, res: Response) {
    const parsed = horarioSchema.extend({ activo: z.boolean().optional() }).partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const data = await actualizarHorario(Number(req.params["id"]), strip(parsed.data));
    res.json({ success: true, data });
  },

  async eliminarHorariosMasivo(req: AuthRequest, res: Response) {
    const parsed = horariosEliminarMasivoSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const data = await eliminarHorariosMasivo(parsed.data.ids, parsed.data.incluirHistorial ?? false);
    res.json({ success: true, data });
  },

  async eliminarHorario(req: AuthRequest, res: Response) {
    await eliminarHorario(Number(req.params["id"]));
    res.json({ success: true });
  },

  // ── Asignaciones ──────────────────────────────────────────────────────────

  async asignarHorario(req: AuthRequest, res: Response) {
    const parsed = asignacionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const data = await asignarHorario(parsed.data.employeeId, parsed.data.horarioId, parsed.data.desde);
    res.status(201).json({ success: true, data });
  },

  async eliminarAsignacionesMasivo(req: AuthRequest, res: Response) {
    const parsed = asignacionesEliminarMasivoSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const data = await eliminarAsignacionesMasivo(parsed.data.employeeIds, parsed.data.incluirHistorial ?? false);
    res.json({ success: true, data });
  },

  async estadoAsignaciones(_req: AuthRequest, res: Response) {
    res.json({ success: true, data: await listarEstadoAsignaciones() });
  },

  async asignarHorarioMasivo(req: AuthRequest, res: Response) {
    const parsed = asignacionMasivaSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const data = await asignarHorarioMasivo(parsed.data.employeeIds, parsed.data.horarioId, parsed.data.desde);
    res.status(201).json({ success: true, data });
  },

  async horarioActualEmpleado(req: AuthRequest, res: Response) {
    res.json({ success: true, data: await horarioActualEmpleado(Number(req.params["id"])) ?? null });
  },

  async historialHorariosEmpleado(req: AuthRequest, res: Response) {
    res.json({ success: true, data: await historialHorariosEmpleado(Number(req.params["id"])) });
  },

  async eliminarAsignacion(req: AuthRequest, res: Response) {
    await eliminarAsignacion(Number(req.params["id"]));
    res.json({ success: true });
  },

  // ── Ausencias ─────────────────────────────────────────────────────────────

  async crearAusencia(req: AuthRequest, res: Response) {
    const parsed = ausenciaSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const { employeeId, tipo, desde, hasta, motivo, aprobado, creadoPor } = parsed.data;
    const data = await crearAusencia({
      employeeId, tipo: tipo as AusenciaTipo, desde, hasta,
      ...(motivo    !== undefined && { motivo }),
      ...(aprobado  !== undefined && { aprobado }),
      ...(creadoPor !== undefined && { creadoPor }),
    });
    res.status(201).json({ success: true, data });
  },

  async crearAusenciasMasivas(req: AuthRequest, res: Response) {
    const parsed = ausenciaBulkSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const { tipo, desde, hasta, motivo, aprobado, creadoPor, alcance, employeeIds } = parsed.data;
    const data = await crearAusenciasMasivas({
      tipo: tipo as AusenciaTipo, desde, hasta, alcance,
      ...(motivo      !== undefined && { motivo }),
      ...(aprobado    !== undefined && { aprobado }),
      ...(creadoPor   !== undefined && { creadoPor }),
      ...(employeeIds !== undefined && { employeeIds }),
    });
    res.status(201).json({ success: true, data });
  },

  async listarAusencias(req: AuthRequest, res: Response) {
    const q = req.query;
    const filtros: Parameters<typeof listarAusencias>[0] = {};
    if (q["empleadoId"]) filtros.employeeId = Number(q["empleadoId"]);
    if (q["tipo"])       filtros.tipo       = q["tipo"] as AusenciaTipo;
    if (q["desde"])      filtros.desde      = new Date(String(q["desde"]));
    if (q["hasta"])      filtros.hasta      = new Date(String(q["hasta"]));
    if (q["aprobado"] !== undefined) filtros.aprobado = q["aprobado"] === "true";
    if (q["page"])       filtros.page       = Number(q["page"]);
    if (q["limit"])      filtros.limit      = Number(q["limit"]);
    const result = await listarAusencias(filtros);
    res.json({ success: true, ...result });
  },

  async actualizarAusencia(req: AuthRequest, res: Response) {
    const parsed = ausenciaSchema.omit({ employeeId: true }).partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const { tipo, desde, hasta, motivo, aprobado, creadoPor } = parsed.data;
    const data = await actualizarAusencia(Number(req.params["id"]), {
      ...(tipo      !== undefined && { tipo: tipo as AusenciaTipo }),
      ...(desde     !== undefined && { desde }),
      ...(hasta     !== undefined && { hasta }),
      ...(motivo    !== undefined && { motivo }),
      ...(aprobado  !== undefined && { aprobado }),
      ...(creadoPor !== undefined && { creadoPor }),
    });
    res.json({ success: true, data });
  },

  async eliminarAusencia(req: AuthRequest, res: Response) {
    await eliminarAusencia(Number(req.params["id"]));
    res.json({ success: true });
  },

  // ── Sobretiempos ──────────────────────────────────────────────────────────

  async registrarSobretiempos(req: AuthRequest, res: Response) {
    const parsed = sobretiempoRegistroSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const { fecha, tipo, motivo, registros } = parsed.data;
    const data = await registrarSobretiempos({
      fecha, tipo: tipo as TipoSobretiempo, registros,
      ...(motivo !== undefined && { motivo }),
      ...(req.user?.id !== undefined && { creadoPorUserId: req.user.id }),
    });
    res.status(201).json({ success: true, data });
  },

  async listarSobretiempos(req: AuthRequest, res: Response) {
    const parsed = sobretiempoQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const q = parsed.data;
    const result = await listarSobretiempos({
      employeeId: q.empleadoId, tipo: q.tipo as TipoSobretiempo | undefined, desde: q.desde, hasta: q.hasta, page: q.page, limit: q.limit,
    });
    res.json({ success: true, ...result });
  },

  async actualizarSobretiempo(req: AuthRequest, res: Response) {
    const parsed = sobretiempoEditarSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const data = await actualizarSobretiempo(Number(req.params["id"]), parsed.data);
    res.json({ success: true, data });
  },

  async eliminarSobretiempos(req: AuthRequest, res: Response) {
    const parsed = sobretiempoEliminarSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const data = await eliminarSobretiempos(parsed.data.ids);
    res.json({ success: true, data });
  },

  async eliminarSobretiempo(req: AuthRequest, res: Response) {
    const id = Number(req.params["id"]);
    const data = await eliminarSobretiempos([id]);
    if (data.eliminados === 0) return res.status(404).json({ success: false, error: "Sobretiempo no encontrado" });
    res.json({ success: true });
  },

  // ── Reporte ───────────────────────────────────────────────────────────────

  async reporte(req: AuthRequest, res: Response) {
    const schema = z.object({
      desde:      z.coerce.date(),
      hasta:      z.coerce.date(),
      empleadoId: z.coerce.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.flatten() });
    const { desde, hasta, empleadoId } = parsed.data;
    if (desde > hasta) return res.status(400).json({ success: false, error: "'desde' debe ser anterior a 'hasta'" });
    const data = await generarReporte(desde, hasta, empleadoId);
    res.json({ success: true, data });
  },
};
