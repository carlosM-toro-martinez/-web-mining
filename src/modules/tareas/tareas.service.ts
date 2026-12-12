import type { EstadoTarea, Prisma } from "@prisma/client";
import { siglaLibre } from "../pedidosLocales/pedidosLocales.codigo.js";
import { prisma } from "../../config/prisma.js";
import { HttpError } from "../../errors/http.error.js";
import { notificar } from "../notificaciones/notificaciones.service.js";
import { obtenerPermisosUsuario, tienePermiso } from "../roles/permisos.service.js";
import type {
  ActualizarTareaInput,
  CrearTareaInput,
  GuardarParteInput,
  ResumenQuery,
  TareasQuery,
} from "./tareas.schema.js";

// ── Fechas ───────────────────────────────────────────────────────────────────
// Las fechas del parte son días calendario ("AAAA-MM-DD"), guardados como DATE.
// El servidor corre en UTC; "hoy" se calcula con la hora de Bolivia (UTC-4).
const aFecha = (s: string) => new Date(`${s}T00:00:00.000Z`);
const deFecha = (d: Date) => d.toISOString().slice(0, 10);
export const hoyBolivia = () => deFecha(new Date(Date.now() - 4 * 60 * 60 * 1000));

const ABIERTAS: EstadoTarea[] = ["PENDIENTE", "EN_PROCESO"];

// ── Alcance del usuario ──────────────────────────────────────────────────────
// Quién puede ver / asignar qué:
//  - Todo trabajador ve y llena su propio parte.
//  - Quien tiene gente a su cargo en el organigrama (jefe de área, subjefe...) ve y
//    asigna a TODOS los que cuelgan de él, a cualquier nivel hacia abajo.
//  - ADMIN y quien tenga tareas.global ven todas las áreas (y asignan con
//    tareas.global:asignar).
export interface Alcance {
  userId: number;
  global: boolean;
  asignarGlobal: boolean;
  gestionaAreas: boolean;
  // Ids de todos los que están por debajo en el organigrama (sin incluirse)
  subordinados: Set<number>;
}

// Organigrama: una persona puede tener VARIOS superiores (vínculos elegidos). Si no
// tiene ninguno elegido, reporta al jefe de su área. El jefe de un área no tiene
// superior (reporta a la dirección).
export interface Jerarquia {
  // Superiores efectivos de cada persona
  superioresDe: Map<number, number[]>;
  // Solo los elegidos a mano (no el jefe de área implícito)
  explicitos: Map<number, number[]>;
  hijos: Map<number, number[]>;
}

export async function construirJerarquia(): Promise<Jerarquia> {
  const [usuarios, areas, vinculos] = await Promise.all([
    prisma.user.findMany({ where: { activo: true }, select: { id: true, areaTrabajoId: true } }),
    prisma.areaTrabajo.findMany({ where: { activo: true, jefeId: { not: null } }, select: { id: true, jefeId: true } }),
    prisma.usuarioSuperior.findMany({ select: { userId: true, superiorId: true } }),
  ]);
  const jefeDeArea = new Map(areas.map((a) => [a.id, a.jefeId as number]));
  const jefes = new Set(jefeDeArea.values());
  const activos = new Set(usuarios.map((u) => u.id));
  const explicitos = new Map<number, number[]>();
  for (const v of vinculos) {
    if (!activos.has(v.userId) || !activos.has(v.superiorId) || v.userId === v.superiorId || jefes.has(v.userId)) continue;
    explicitos.set(v.userId, [...(explicitos.get(v.userId) ?? []), v.superiorId]);
  }
  const superioresDe = new Map<number, number[]>();
  const hijos = new Map<number, number[]>();
  for (const u of usuarios) {
    let sups = explicitos.get(u.id) ?? [];
    if (sups.length === 0 && !jefes.has(u.id) && u.areaTrabajoId != null) {
      const jefe = jefeDeArea.get(u.areaTrabajoId);
      if (jefe != null && jefe !== u.id) sups = [jefe];
    }
    superioresDe.set(u.id, sups);
    for (const sup of sups) hijos.set(sup, [...(hijos.get(sup) ?? []), u.id]);
  }
  return { superioresDe, explicitos, hijos };
}

function descendientes(j: Jerarquia, id: number): Set<number> {
  const vistos = new Set<number>();
  const pila = [...(j.hijos.get(id) ?? [])];
  while (pila.length > 0) {
    const x = pila.pop()!;
    if (vistos.has(x) || x === id) continue;
    vistos.add(x);
    pila.push(...(j.hijos.get(x) ?? []));
  }
  return vistos;
}

export async function obtenerAlcance(user: { id: number; role: string }): Promise<Alcance> {
  const [permisos, jerarquia] = await Promise.all([obtenerPermisosUsuario(user.id), construirJerarquia()]);
  return {
    userId: user.id,
    global: tienePermiso(permisos, "tareas.global", "ver"),
    asignarGlobal: tienePermiso(permisos, "tareas.global", "asignar"),
    gestionaAreas: tienePermiso(permisos, "tareas.areas", "gestionar"),
    subordinados: descendientes(jerarquia, user.id),
  };
}

interface Objetivo {
  id: number;
  nombre: string;
  role: string;
  activo: boolean;
  areaTrabajoId: number | null;
  areaTrabajo: { id: number; nombre: string; jefe: { id: number; nombre: string } | null } | null;
}

const objetivoSelect = {
  id: true,
  nombre: true,
  role: true,
  activo: true,
  areaTrabajoId: true,
  areaTrabajo: { select: { id: true, nombre: true, jefe: { select: { id: true, nombre: true } } } },
} satisfies Prisma.UserSelect;

async function cargarObjetivo(id: number): Promise<Objetivo> {
  const u = await prisma.user.findUnique({ where: { id }, select: objetivoSelect });
  if (!u) throw new HttpError("Trabajador no encontrado", 404);
  return u;
}

const esJefeDe = (a: Alcance, t: { id: number }) => a.subordinados.has(t.id);

const puedeVer = (a: Alcance, t: { id: number; areaTrabajoId: number | null }) =>
  a.global || t.id === a.userId || esJefeDe(a, t);

const puedeAsignarA = (a: Alcance, t: { id: number; areaTrabajoId: number | null }) =>
  a.asignarGlobal || t.id === a.userId || esJefeDe(a, t);

// Revisar el parte de otro: su jefe de área o la cabeza. Nadie revisa el suyo.
const puedeRevisar = (a: Alcance, t: { id: number; areaTrabajoId: number | null }) =>
  t.id !== a.userId && (a.global || esJefeDe(a, t));

// Filtro de usuarios que el usuario actual puede ver.
// En las listas de personas (selectores, panel) no aparecen los de rol TRABAJADOR
// (salvo uno mismo): solo quienes están en el organigrama.
function whereUsuariosVisibles(a: Alcance): Prisma.UserWhereInput {
  const sinTrabajadores: Prisma.UserWhereInput = { OR: [{ id: a.userId }, { role: { not: "TRABAJADOR" } }] };
  if (a.global) return { activo: true, ...sinTrabajadores };
  return { activo: true, id: { in: [a.userId, ...a.subordinados] }, ...sinTrabajadores };
}

// ── Normalización estado ↔ avance ────────────────────────────────────────────
function normalizarEstadoAvance(
  entrada: { estado?: EstadoTarea | undefined; avance?: number | undefined },
  previo?: { estado: EstadoTarea; avance: number },
): { estado: EstadoTarea; avance: number } {
  let estado = entrada.estado ?? previo?.estado ?? "PENDIENTE";
  let avance = entrada.avance ?? previo?.avance ?? 0;

  if (entrada.estado !== undefined && entrada.avance === undefined) {
    // Cambió solo el estado: ajustar el % a lo que significa ese estado.
    if (estado === "COMPLETADA") avance = 100;
    else if (estado === "PENDIENTE") avance = 0;
    else if (estado === "EN_PROCESO" && (avance <= 0 || avance >= 100)) avance = 50;
  } else if (entrada.avance !== undefined) {
    // Cambió el % (solo o junto con el estado): el estado sigue al %.
    if (avance >= 100) estado = "COMPLETADA";
    else if (estado === "COMPLETADA") estado = avance > 0 ? "EN_PROCESO" : "PENDIENTE";
    else if (avance > 0 && estado === "PENDIENTE") estado = "EN_PROCESO";
    else if (avance === 0 && estado === "EN_PROCESO") estado = "PENDIENTE";
  }
  if (estado === "COMPLETADA") avance = 100;
  return { estado, avance };
}

// ── Serialización ────────────────────────────────────────────────────────────
const tareaInclude = {
  asignadoA: { select: { id: true, nombre: true, areaTrabajoId: true } },
  creadoPor: { select: { id: true, nombre: true } },
  area: { select: { id: true, nombre: true } },
  reportes: { orderBy: { fecha: "asc" as const } },
} satisfies Prisma.TareaInclude;

type TareaConRelaciones = Prisma.TareaGetPayload<{ include: typeof tareaInclude }>;

// `dia` = el día del parte que se está mostrando: de ahí salen las horas, la nota y el
// avance de ese día (si hubo reporte); sin `dia`, se muestra el avance actual.
function serializarTarea(t: TareaConRelaciones, a: Alcance, hoy: string, dia?: string) {
  const fecha = deFecha(t.fecha);
  const fechaLimite = t.fechaLimite ? deFecha(t.fechaLimite) : null;
  const reporteDia = dia ? t.reportes.find((r) => deFecha(r.fecha) === dia) : undefined;
  const puedeAdministrar = puedeAsignarA(a, t.asignadoA);
  const esCreador = t.creadoPorId === a.userId;
  // Autoridad sobre la tarea: la cabeza o el jefe del área del trabajador (nunca
  // sobre lo que a uno mismo le asignaron), o quien la creó mientras siga pudiendo asignarle.
  const mandaSobre = t.asignadoAId !== a.userId && (a.asignarGlobal || esJefeDe(a, t.asignadoA));
  const puedeEditarTodo = mandaSobre || (esCreador && puedeAdministrar);
  return {
    id: t.id,
    titulo: t.titulo,
    descripcion: t.descripcion,
    fecha,
    fechaLimite,
    // Del día mostrado: de qué hora a qué hora se trabajó, y la nota
    horaInicio: reporteDia?.horaInicio ?? null,
    horaFin: reporteDia?.horaFin ?? null,
    nota: reporteDia?.nota ?? null,
    avance: reporteDia?.avance ?? t.avance,
    avanceActual: t.avance,
    reportes: t.reportes.map((r) => ({
      fecha: deFecha(r.fecha),
      horaInicio: r.horaInicio,
      horaFin: r.horaFin,
      avance: r.avance,
      nota: r.nota,
    })),
    estado: t.estado,
    prioridad: t.prioridad,
    asignadoAId: t.asignadoAId,
    asignadoANombre: t.asignadoA.nombre,
    creadoPorId: t.creadoPorId,
    creadoPorNombre: t.creadoPor.nombre,
    areaId: t.areaId,
    areaNombre: t.area?.nombre ?? null,
    completadaAt: t.completadaAt,
    atrasada: ABIERTAS.includes(t.estado) && (fechaLimite ?? fecha) < hoy,
    // Qué puede hacer el usuario actual con esta tarea
    puedeActualizar: puedeAdministrar || t.asignadoAId === a.userId,
    puedeEditarTodo,
    puedeEliminar: puedeEditarTodo,
  };
}

// ── Contexto y equipo ────────────────────────────────────────────────────────
export async function obtenerContexto(user: { id: number; role: string }) {
  const [alcance, yo, areasJefe] = await Promise.all([
    obtenerAlcance(user),
    cargarObjetivo(user.id),
    prisma.areaTrabajo.findMany({ where: { jefeId: user.id, activo: true }, select: { id: true, nombre: true } }),
  ]);
  return {
    usuario: {
      id: yo.id,
      nombre: yo.nombre,
      role: yo.role,
      areaId: yo.areaTrabajoId,
      areaNombre: yo.areaTrabajo?.nombre ?? null,
    },
    global: alcance.global,
    asignarGlobal: alcance.asignarGlobal,
    gestionaAreas: alcance.gestionaAreas,
    esJefe: alcance.subordinados.size > 0,
    areasJefe,
    hoy: hoyBolivia(),
  };
}

// Trabajadores que el usuario puede ver (y a quienes puede asignar), con su área.
export async function listarEquipo(user: { id: number; role: string }) {
  const a = await obtenerAlcance(user);
  const usuarios = await prisma.user.findMany({
    where: whereUsuariosVisibles(a),
    orderBy: { nombre: "asc" },
    select: objetivoSelect,
  });
  const areas = await prisma.areaTrabajo.findMany({
    where: a.global ? { activo: true } : { activo: true, id: { in: usuarios.map((u) => u.areaTrabajoId).filter((x): x is number => x != null) } },
    orderBy: [{ orden: "asc" }, { nombre: "asc" }],
    select: { id: true, nombre: true },
  });
  return {
    usuarios: usuarios.map((u) => ({
      id: u.id,
      nombre: u.nombre,
      role: u.role,
      areaId: u.areaTrabajoId,
      areaNombre: u.areaTrabajo?.nombre ?? null,
      puedeAsignar: puedeAsignarA(a, u),
    })),
    areas,
  };
}

// ── Parte diario ─────────────────────────────────────────────────────────────
export async function obtenerParte(user: { id: number; role: string }, fecha: string, userId?: number) {
  const a = await obtenerAlcance(user);
  const objetivo = await cargarObjetivo(userId ?? user.id);
  if (!puedeVer(a, objetivo)) throw new HttpError("No tiene acceso al parte de este trabajador", 403);

  const hoy = hoyBolivia();
  const [tareas, parte, atrasadas] = await Promise.all([
    prisma.tarea.findMany({
      where: {
        asignadoAId: objetivo.id,
        // Las del día, las que se reportaron ese día y las de varios días que siguen abiertas
        OR: [
          { fecha: aFecha(fecha) },
          { reportes: { some: { fecha: aFecha(fecha) } } },
          { fecha: { lt: aFecha(fecha) }, fechaLimite: { gte: aFecha(fecha) }, estado: { in: ABIERTAS } },
        ],
      },
      include: tareaInclude,
      orderBy: { id: "asc" },
    }),
    prisma.parteDiario.findUnique({
      where: { userId_fecha: { userId: objetivo.id, fecha: aFecha(fecha) } },
      include: {
        revisadoPor: { select: { id: true, nombre: true } },
        comentarios: { orderBy: { createdAt: "asc" }, include: { autor: { select: { id: true, nombre: true } } } },
      },
    }),
    prisma.tarea.count({
      where: {
        asignadoAId: objetivo.id,
        fecha: { lt: aFecha(fecha) },
        estado: { in: ABIERTAS },
        OR: [{ fechaLimite: null }, { fechaLimite: { lt: aFecha(fecha) } }],
      },
    }),
  ]);
  // Orden del parte: por hora de inicio reportada ese día (las sin hora al final)
  const hora = (t: (typeof tareas)[number]) =>
    t.reportes.find((r) => deFecha(r.fecha) === fecha)?.horaInicio ?? "99:99";
  tareas.sort((x, y) => hora(x).localeCompare(hora(y)) || x.id - y.id);

  const activas = tareas.filter((t) => t.estado !== "CANCELADA");
  const estadoParte = parte?.estado ?? "BORRADOR";
  const esPropio = objetivo.id === a.userId;
  const jerarquia = await construirJerarquia();
  const superiores = await prisma.user.findMany({
    where: { id: { in: jerarquia.superioresDe.get(objetivo.id) ?? [] } },
    select: { id: true, nombre: true },
    orderBy: { nombre: "asc" },
  });
  const puedeComentar = esPropio || puedeRevisar(a, objetivo);
  return {
    fecha,
    usuario: {
      id: objetivo.id,
      nombre: objetivo.nombre,
      role: objetivo.role,
      areaId: objetivo.areaTrabajoId,
      areaNombre: objetivo.areaTrabajo?.nombre ?? null,
      jefeNombre: objetivo.areaTrabajo?.jefe?.nombre ?? null,
    },
    parte: {
      estado: estadoParte,
      sugerencias: parte?.sugerencias ?? "",
      observaciones: parte?.observaciones ?? "",
      nota: parte?.nota ?? "",
      entregadoAt: parte?.entregadoAt ?? null,
      revisadoAt: parte?.revisadoAt ?? null,
      revisadoPorNombre: parte?.revisadoPor?.nombre ?? null,
    },
    superiores,
    comentarios: (parte?.comentarios ?? []).map((c) => ({
      id: c.id,
      tipo: c.tipo,
      texto: c.texto,
      createdAt: c.createdAt.toISOString(),
      autorId: c.autor.id,
      autorNombre: c.autor.nombre,
      esMio: c.autor.id === a.userId,
    })),
    tareas: tareas.map((t) => serializarTarea(t, a, hoy, fecha)),
    resumen: {
      // (avance del día: el reportado ese día, o el actual)
      total: activas.length,
      completadas: activas.filter((t) => t.estado === "COMPLETADA").length,
      avance: activas.length
        ? Math.round(activas.reduce((s, t) => s + (t.reportes.find((r) => deFecha(r.fecha) === fecha)?.avance ?? t.avance), 0) / activas.length)
        : 0,
    },
    atrasadas,
    permisos: {
      puedeAsignar: puedeAsignarA(a, objetivo),
      puedeEditarParte: esPropio && estadoParte !== "REVISADO",
      puedeEntregar: esPropio && estadoParte === "BORRADOR",
      puedeRevisar: puedeRevisar(a, objetivo) && estadoParte === "ENTREGADO",
      puedeDevolver: puedeRevisar(a, objetivo) && estadoParte !== "BORRADOR",
      puedeComentar,
    },
  };
}

export async function guardarParte(user: { id: number; role: string }, input: GuardarParteInput) {
  const a = await obtenerAlcance(user);
  const objetivo = await cargarObjetivo(input.userId ?? user.id);
  const esPropio = objetivo.id === a.userId;
  // El parte lo llena solo su dueño; los jefes lo leen y lo revisan (aprobar / devolver con mensaje)
  if (!esPropio) throw new HttpError("El parte solo lo llena su dueño. Si hay que corregir algo, devuélvalo con un mensaje.", 403);

  const clave = { userId_fecha: { userId: objetivo.id, fecha: aFecha(input.fecha) } };
  const actual = await prisma.parteDiario.findUnique({ where: clave });
  if (esPropio && actual?.estado === "REVISADO") {
    throw new HttpError("El parte ya fue revisado; pida que lo devuelvan para corregirlo", 409);
  }
  const datos = {
    ...(input.sugerencias !== undefined && { sugerencias: input.sugerencias?.trim() || null }),
    ...(input.observaciones !== undefined && { observaciones: input.observaciones?.trim() || null }),
    ...(input.nota !== undefined && { nota: input.nota?.trim() || null }),
  };
  await prisma.parteDiario.upsert({
    where: clave,
    create: { userId: objetivo.id, fecha: aFecha(input.fecha), ...datos },
    update: datos,
  });
  return obtenerParte(user, input.fecha, objetivo.id);
}

export async function entregarParte(user: { id: number; role: string }, fecha: string) {
  const clave = { userId_fecha: { userId: user.id, fecha: aFecha(fecha) } };
  const actual = await prisma.parteDiario.findUnique({ where: clave });
  if (actual && actual.estado !== "BORRADOR") throw new HttpError("El parte ya fue entregado", 409);
  const total = await prisma.tarea.count({
    where: { asignadoAId: user.id, fecha: aFecha(fecha), estado: { not: "CANCELADA" } },
  });
  if (total === 0) throw new HttpError("Agregue al menos una tarea antes de entregar el parte", 400);
  await prisma.parteDiario.upsert({
    where: clave,
    create: { userId: user.id, fecha: aFecha(fecha), estado: "ENTREGADO", entregadoAt: new Date() },
    update: { estado: "ENTREGADO", entregadoAt: new Date(), revisadoAt: null, revisadoPorId: null },
  });
  const [yo, jerarquia] = await Promise.all([cargarObjetivo(user.id), construirJerarquia()]);
  await notificar(
    (jerarquia.superioresDe.get(user.id) ?? []).map((superiorId) => ({
      userId: superiorId,
      tipo: "PARTE_ENTREGADO",
      titulo: `${yo.nombre} entregó su parte del ${fechaLegible(fecha)}`,
      mensaje: "Está listo para que lo revises.",
      enlace: `/tareas/partes?tab=equipo`,
    })),
  );
  return obtenerParte(user, fecha);
}

export async function revisarParte(
  user: { id: number; role: string },
  fecha: string,
  userId: number,
  accion: "revisar" | "devolver",
  comentario?: string,
) {
  const a = await obtenerAlcance(user);
  const objetivo = await cargarObjetivo(userId);
  if (!puedeRevisar(a, objetivo)) throw new HttpError("No puede revisar el parte de este trabajador", 403);
  const texto = comentario?.trim() ?? "";
  if (accion === "devolver" && texto.length < 3) {
    throw new HttpError("Escriba qué debe corregir para devolver el parte", 400);
  }

  const clave = { userId_fecha: { userId, fecha: aFecha(fecha) } };
  const actual = await prisma.parteDiario.findUnique({ where: clave });
  let parteId: number;
  if (accion === "revisar") {
    if (actual?.estado !== "ENTREGADO") throw new HttpError("Solo se puede revisar un parte entregado", 409);
    await prisma.parteDiario.update({
      where: clave,
      data: { estado: "REVISADO", revisadoAt: new Date(), revisadoPorId: user.id },
    });
    parteId = actual.id;
  } else {
    if (!actual || actual.estado === "BORRADOR") throw new HttpError("El parte aún no fue entregado", 409);
    await prisma.parteDiario.update({
      where: clave,
      data: { estado: "BORRADOR", entregadoAt: null, revisadoAt: null, revisadoPorId: null },
    });
    parteId = actual.id;
  }
  if (texto) {
    await prisma.parteComentario.create({
      data: { parteId, autorId: user.id, tipo: accion === "revisar" ? "REVISION" : "DEVOLUCION", texto },
    });
  }
  const yo = await cargarObjetivo(user.id);
  await notificar([
    {
      userId,
      tipo: accion === "revisar" ? "PARTE_REVISADO" : "PARTE_DEVUELTO",
      titulo:
        accion === "revisar"
          ? `${yo.nombre} revisó tu parte del ${fechaLegible(fecha)}`
          : `${yo.nombre} te devolvió el parte del ${fechaLegible(fecha)}`,
      mensaje: texto || (accion === "revisar" ? "Quedó como revisado." : null),
      enlace: `/tareas?fecha=${fecha}`,
    },
  ]);
  return obtenerParte(user, fecha, userId);
}

// Mensaje dentro del parte: el dueño y cualquiera de sus superiores pueden escribir.
export async function comentarParte(
  user: { id: number; role: string },
  fecha: string,
  userId: number,
  texto: string,
) {
  const a = await obtenerAlcance(user);
  const objetivo = await cargarObjetivo(userId);
  const esPropio = objetivo.id === a.userId;
  if (!esPropio && !puedeRevisar(a, objetivo)) throw new HttpError("No puede escribir en el parte de este trabajador", 403);
  const limpio = texto.trim();
  if (!limpio) throw new HttpError("Escriba un mensaje", 400);

  const parte = await prisma.parteDiario.upsert({
    where: { userId_fecha: { userId, fecha: aFecha(fecha) } },
    create: { userId, fecha: aFecha(fecha) },
    update: {},
  });
  await prisma.parteComentario.create({ data: { parteId: parte.id, autorId: user.id, tipo: "COMENTARIO", texto: limpio } });

  const yo = await cargarObjetivo(user.id);
  let destinos: number[];
  if (esPropio) {
    // Responde el trabajador: avisa a sus superiores y a quienes ya escribieron en el parte
    const jerarquia = await construirJerarquia();
    const previos = await prisma.parteComentario.findMany({
      where: { parteId: parte.id, autorId: { not: user.id } },
      select: { autorId: true },
      distinct: ["autorId"],
    });
    destinos = [...new Set([...(jerarquia.superioresDe.get(userId) ?? []), ...previos.map((p) => p.autorId)])];
  } else {
    destinos = [userId];
  }
  await notificar(
    destinos
      .filter((id) => id !== user.id)
      .map((destino) => ({
        userId: destino,
        tipo: "PARTE_MENSAJE",
        titulo: esPropio
          ? `${yo.nombre} respondió en su parte del ${fechaLegible(fecha)}`
          : `${yo.nombre} te escribió en tu parte del ${fechaLegible(fecha)}`,
        mensaje: limpio,
        enlace: esPropio ? `/tareas?fecha=${fecha}&userId=${userId}` : `/tareas?fecha=${fecha}`,
      })),
  );
  return obtenerParte(user, fecha, userId);
}

export interface FilaParte {
  userId: number;
  fecha: string;
  nombre: string;
  area: string | null;
  estado: "BORRADOR" | "ENTREGADO" | "REVISADO";
  devuelto: boolean;
  tareas: number;
  completadas: number;
  avance: number;
  entregadoAt: string | null;
  revisadoPorNombre: string | null;
  comentarios: number;
  ultimoComentario: { autor: string; texto: string; tipo: string } | null;
}

// Tabla de partes: los míos o los de mi equipo, con su estado y cuánto avanzó cada día.
export async function listarPartes(
  user: { id: number; role: string },
  q: { ambito: "mios" | "equipo"; desde: string; hasta: string; estado?: string | undefined; userId?: number | undefined },
) {
  const a = await obtenerAlcance(user);
  let ids: number[];
  if (q.ambito === "mios") {
    ids = [a.userId];
  } else {
    const visibles = await prisma.user.findMany({
      where: a.global ? { activo: true } : { activo: true, id: { in: [...a.subordinados] } },
      select: { id: true },
    });
    ids = visibles.map((u) => u.id).filter((id) => id !== a.userId);
    if (q.userId) {
      if (!ids.includes(q.userId)) throw new HttpError("No tiene acceso a los partes de este trabajador", 403);
      ids = [q.userId];
    }
  }
  if (ids.length === 0) return { filas: [], resumen: { porRevisar: 0, devueltos: 0, revisados: 0, sinEntregar: 0 } };

  const desde = aFecha(q.desde);
  const hasta = aFecha(q.hasta);
  const [partes, tareas, reportes] = await Promise.all([
    prisma.parteDiario.findMany({
      where: { userId: { in: ids }, fecha: { gte: desde, lte: hasta } },
      include: {
        user: { select: { nombre: true, areaTrabajo: { select: { nombre: true } } } },
        revisadoPor: { select: { nombre: true } },
        comentarios: { orderBy: { createdAt: "desc" }, include: { autor: { select: { nombre: true } } } },
      },
    }),
    prisma.tarea.findMany({
      where: { asignadoAId: { in: ids }, fecha: { gte: desde, lte: hasta }, estado: { not: "CANCELADA" } },
      select: { asignadoAId: true, fecha: true, avance: true, estado: true },
    }),
    prisma.tareaReporte.findMany({
      where: { fecha: { gte: desde, lte: hasta }, tarea: { asignadoAId: { in: ids }, estado: { not: "CANCELADA" } } },
      select: { fecha: true, avance: true, tarea: { select: { asignadoAId: true, estado: true } } },
    }),
  ]);

  const nombres = new Map<number, { nombre: string; area: string | null }>();
  const filas = new Map<string, FilaParte>();
  const clave = (u: number, f: string) => `${u}|${f}`;
  const asegurar = (u: number, f: string): FilaParte => {
    const k = clave(u, f);
    let fila = filas.get(k);
    if (!fila) {
      fila = {
        userId: u, fecha: f, nombre: nombres.get(u)?.nombre ?? "", area: nombres.get(u)?.area ?? null,
        estado: "BORRADOR", devuelto: false, tareas: 0, completadas: 0, avance: 0, entregadoAt: null,
        revisadoPorNombre: null, comentarios: 0, ultimoComentario: null,
      };
      filas.set(k, fila);
    }
    return fila;
  };
  for (const p of partes) nombres.set(p.userId, { nombre: p.user.nombre, area: p.user.areaTrabajo?.nombre ?? null });
  const faltantes = ids.filter((id) => !nombres.has(id));
  if (faltantes.length) {
    const us = await prisma.user.findMany({ where: { id: { in: faltantes } }, select: { id: true, nombre: true, areaTrabajo: { select: { nombre: true } } } });
    for (const u of us) nombres.set(u.id, { nombre: u.nombre, area: u.areaTrabajo?.nombre ?? null });
  }
  const sumas = new Map<string, { suma: number; n: number }>();
  const acumular = (u: number, f: string, avance: number, completada: boolean, cuentaTarea: boolean) => {
    const fila = asegurar(u, f);
    if (cuentaTarea) { fila.tareas += 1; if (completada) fila.completadas += 1; }
    const s2 = sumas.get(clave(u, f)) ?? { suma: 0, n: 0 };
    s2.suma += avance; s2.n += 1; sumas.set(clave(u, f), s2);
  };
  for (const t of tareas) acumular(t.asignadoAId, deFecha(t.fecha), t.avance, t.estado === "COMPLETADA", true);
  for (const r of reportes) acumular(r.tarea.asignadoAId, deFecha(r.fecha), r.avance, false, false);
  for (const p of partes) {
    const f = asegurar(p.userId, deFecha(p.fecha));
    f.estado = p.estado;
    f.entregadoAt = p.entregadoAt?.toISOString() ?? null;
    f.revisadoPorNombre = p.revisadoPor?.nombre ?? null;
    f.comentarios = p.comentarios.length;
    const ult = p.comentarios[0];
    f.ultimoComentario = ult ? { autor: ult.autor.nombre, texto: ult.texto, tipo: ult.tipo } : null;
    const decision = p.comentarios.find((c) => c.tipo !== "COMENTARIO");
    f.devuelto = p.estado === "BORRADOR" && decision?.tipo === "DEVOLUCION";
  }
  for (const [k, s2] of sumas) {
    const f = filas.get(k)!;
    f.avance = s2.n ? Math.round(s2.suma / s2.n) : 0;
  }
  // Un día con solo un parte vacío (sin tareas ni mensajes) no aporta nada a la tabla
  let lista = [...filas.values()].filter((f) => f.tareas > 0 || f.estado !== "BORRADOR" || f.comentarios > 0);
  const resumen = {
    porRevisar: lista.filter((f) => f.estado === "ENTREGADO").length,
    devueltos: lista.filter((f) => f.devuelto).length,
    revisados: lista.filter((f) => f.estado === "REVISADO").length,
    sinEntregar: lista.filter((f) => f.estado === "BORRADOR" && !f.devuelto).length,
  };
  if (q.estado === "DEVUELTO") lista = lista.filter((f) => f.devuelto);
  else if (q.estado === "SIN_ENTREGAR") lista = lista.filter((f) => f.estado === "BORRADOR" && !f.devuelto);
  else if (q.estado) lista = lista.filter((f) => f.estado === q.estado);
  lista.sort((x, y) => (x.fecha < y.fecha ? 1 : x.fecha > y.fecha ? -1 : x.nombre.localeCompare(y.nombre)));
  return { filas: lista, resumen };
}

function fechaLegible(fecha: string) {
  const [y, m, d] = fecha.split("-");
  return `${d}/${m}/${y}`;
}

// ── Tareas ───────────────────────────────────────────────────────────────────
// Filtro de tareas según lo que el usuario puede ver (y los filtros pedidos).
async function whereTareasVisibles(
  a: Alcance,
  filtros: { userId?: number | undefined; areaId?: number | undefined },
): Promise<Prisma.TareaWhereInput> {
  if (filtros.userId) {
    const objetivo = await cargarObjetivo(filtros.userId);
    if (!puedeVer(a, objetivo)) throw new HttpError("No tiene acceso a las tareas de este trabajador", 403);
    return { asignadoAId: objetivo.id };
  }
  if (filtros.areaId) {
    return a.global
      ? { asignadoA: { areaTrabajoId: filtros.areaId } }
      : { asignadoA: { areaTrabajoId: filtros.areaId }, asignadoAId: { in: [a.userId, ...a.subordinados] } };
  }
  if (a.global) return {};
  return { asignadoAId: { in: [a.userId, ...a.subordinados] } };
}

export async function listarTareas(user: { id: number; role: string }, q: TareasQuery) {
  const a = await obtenerAlcance(user);
  const hoy = hoyBolivia();
  const base = await whereTareasVisibles(a, { userId: q.userId, areaId: q.areaId });
  const where: Prisma.TareaWhereInput = {
    AND: [
      base,
      ...(q.desde || q.hasta
        ? [{ fecha: { ...(q.desde && { gte: aFecha(q.desde) }), ...(q.hasta && { lte: aFecha(q.hasta) }) } }]
        : []),
      ...(q.estado ? [{ estado: q.estado }] : []),
      ...(q.abiertas ? [{ estado: { in: ABIERTAS } }] : []),
    ],
  };
  const tareas = await prisma.tarea.findMany({
    where,
    include: tareaInclude,
    orderBy: [{ fecha: "asc" }, { id: "asc" }],
    take: 2000,
  });
  return tareas.map((t) => serializarTarea(t, a, hoy));
}

export async function crearTarea(user: { id: number; role: string }, input: CrearTareaInput) {
  const a = await obtenerAlcance(user);
  // Reenvío de una tarea creada sin internet: si ya llegó, se devuelve la misma
  if (input.clienteId) {
    const ya = await prisma.tarea.findUnique({
      where: { creadoPorId_clienteId: { creadoPorId: user.id, clienteId: input.clienteId } },
      include: tareaInclude,
    });
    if (ya) return serializarTarea(ya, a, hoyBolivia());
  }
  const objetivo = await cargarObjetivo(input.asignadoAId ?? user.id);
  if (!objetivo.activo) throw new HttpError("El trabajador está inactivo", 400);
  if (!puedeAsignarA(a, objetivo)) throw new HttpError("No puede asignar tareas a este trabajador", 403);

  if (input.fechaLimite && input.fechaLimite < input.fecha) {
    throw new HttpError("La fecha límite no puede ser anterior al día de inicio", 400);
  }
  const { estado, avance } = normalizarEstadoAvance({ estado: input.estado, avance: input.avance });
  const creada = await prisma.tarea.create({
    data: {
      titulo: input.titulo,
      descripcion: input.descripcion || null,
      fecha: aFecha(input.fecha),
      fechaLimite: input.fechaLimite ? aFecha(input.fechaLimite) : null,
      avance,
      estado,
      prioridad: input.prioridad,
      asignadoAId: objetivo.id,
      creadoPorId: user.id,
      clienteId: input.clienteId ?? null,
      areaId: objetivo.areaTrabajoId,
      completadaAt: estado === "COMPLETADA" ? new Date() : null,
    },
    include: tareaInclude,
  });
  if (objetivo.id !== user.id) {
    const yo = await cargarObjetivo(user.id);
    await notificar([
      {
        userId: objetivo.id,
        tipo: "TAREA_ASIGNADA",
        titulo: `${yo.nombre} te asignó una tarea`,
        mensaje: creada.titulo,
        enlace: `/tareas?fecha=${input.fecha}`,
      },
    ]);
  }
  return serializarTarea(creada, a, hoyBolivia());
}

export async function actualizarTarea(user: { id: number; role: string }, id: number, input: ActualizarTareaInput) {
  const a = await obtenerAlcance(user);
  const tarea = await prisma.tarea.findUnique({ where: { id }, include: tareaInclude });
  if (!tarea) throw new HttpError("Tarea no encontrada", 404);

  const hoy = hoyBolivia();
  const actual = serializarTarea(tarea, a, hoy);
  if (!actual.puedeActualizar) throw new HttpError("No puede modificar esta tarea", 403);

  // Quien solo recibió la tarea puede reportar avance, horas y reprogramar el día;
  // el título, la prioridad y a quién se asigna los decide quien la asignó.
  const camposDeFondo: Array<keyof ActualizarTareaInput> = ["titulo", "descripcion", "prioridad", "asignadoAId", "fechaLimite"];
  if (!actual.puedeEditarTodo && camposDeFondo.some((c) => input[c] !== undefined)) {
    throw new HttpError("Esta tarea la asignó otra persona: solo puede reportar avance, horas o cambiar el día", 403);
  }

  const data: Prisma.TareaUncheckedUpdateInput = {};
  if (input.titulo !== undefined) data.titulo = input.titulo;
  if (input.descripcion !== undefined) data.descripcion = input.descripcion || null;
  if (input.fecha !== undefined) data.fecha = aFecha(input.fecha);
  if (input.fechaLimite !== undefined) data.fechaLimite = input.fechaLimite ? aFecha(input.fechaLimite) : null;
  {
    const f = input.fecha ?? deFecha(tarea.fecha);
    const lim = input.fechaLimite !== undefined ? input.fechaLimite : tarea.fechaLimite ? deFecha(tarea.fechaLimite) : null;
    if (lim && lim < f) throw new HttpError("La fecha límite no puede ser anterior al día de inicio", 400);
  }
  if (input.prioridad !== undefined) data.prioridad = input.prioridad;

  if (input.asignadoAId !== undefined && input.asignadoAId !== tarea.asignadoAId) {
    const nuevo = await cargarObjetivo(input.asignadoAId);
    if (!nuevo.activo) throw new HttpError("El trabajador está inactivo", 400);
    if (!puedeAsignarA(a, nuevo)) throw new HttpError("No puede asignar tareas a este trabajador", 403);
    data.asignadoAId = nuevo.id;
    data.areaId = nuevo.areaTrabajoId;
  }

  if (input.estado !== undefined || input.avance !== undefined) {
    const n = normalizarEstadoAvance(
      { estado: input.estado, avance: input.avance },
      { estado: tarea.estado, avance: tarea.avance },
    );
    data.estado = n.estado;
    data.avance = n.avance;
    if (n.estado === "COMPLETADA" && tarea.estado !== "COMPLETADA") data.completadaAt = new Date();
    if (n.estado !== "COMPLETADA") data.completadaAt = null;
  }

  const actualizada = await prisma.tarea.update({ where: { id }, data, include: tareaInclude });
  return serializarTarea(actualizada, a, hoy);
}

export async function eliminarTarea(user: { id: number; role: string }, id: number) {
  const a = await obtenerAlcance(user);
  const tarea = await prisma.tarea.findUnique({ where: { id }, include: tareaInclude });
  if (!tarea) throw new HttpError("Tarea no encontrada", 404);
  if (!serializarTarea(tarea, a, hoyBolivia()).puedeEliminar) {
    throw new HttpError("No puede eliminar esta tarea; si ya no aplica, márquela como cancelada", 403);
  }
  await prisma.tarea.delete({ where: { id } });
}

// Reporte del día sobre una tarea: horas trabajadas, avance acumulado y nota.
export async function reportarDia(
  user: { id: number; role: string },
  id: number,
  input: { fecha: string; horaInicio?: string | null | undefined; horaFin?: string | null | undefined; avance?: number | undefined; estado?: EstadoTarea | undefined; nota?: string | null | undefined },
) {
  const a = await obtenerAlcance(user);
  const tarea = await prisma.tarea.findUnique({ where: { id }, include: tareaInclude });
  if (!tarea) throw new HttpError("Tarea no encontrada", 404);
  const hoy = hoyBolivia();
  if (!serializarTarea(tarea, a, hoy).puedeActualizar) throw new HttpError("No puede reportar avance en esta tarea", 403);
  if (tarea.asignadoAId !== user.id) {
    throw new HttpError("Las horas y el avance los reporta quien tiene asignada la tarea. Si hay que corregir algo, devuelva el parte con un mensaje.", 403);
  }
  if (input.fecha < deFecha(tarea.fecha)) throw new HttpError("No se puede reportar un día anterior al inicio de la tarea", 400);

  const previo = tarea.reportes.find((r) => deFecha(r.fecha) === input.fecha);
  const inicio = input.horaInicio !== undefined ? input.horaInicio : (previo?.horaInicio ?? null);
  const fin = input.horaFin !== undefined ? input.horaFin : (previo?.horaFin ?? null);
  if (inicio && fin && fin <= inicio) throw new HttpError("La hora final debe ser posterior a la hora de inicio", 400);

  const cambiaAvance = input.avance !== undefined || input.estado !== undefined;
  const base = { estado: previo ? tarea.estado : tarea.estado, avance: previo?.avance ?? tarea.avance };
  const n = cambiaAvance ? normalizarEstadoAvance({ estado: input.estado, avance: input.avance }, base) : null;

  await prisma.tareaReporte.upsert({
    where: { tareaId_fecha: { tareaId: id, fecha: aFecha(input.fecha) } },
    create: {
      tareaId: id,
      fecha: aFecha(input.fecha),
      horaInicio: inicio,
      horaFin: fin,
      avance: n?.avance ?? tarea.avance,
      nota: input.nota?.trim() || null,
    },
    update: {
      horaInicio: inicio,
      horaFin: fin,
      ...(n && { avance: n.avance }),
      ...(input.nota !== undefined && { nota: input.nota?.trim() || null }),
    },
  });

  // La tarea refleja el último día reportado: corregir un día viejo no cambia el avance actual.
  const ultimo = tarea.reportes.reduce((m, r) => (deFecha(r.fecha) > m ? deFecha(r.fecha) : m), "");
  if (n && input.fecha >= ultimo) {
    await prisma.tarea.update({
      where: { id },
      data: {
        estado: n.estado,
        avance: n.avance,
        completadaAt: n.estado === "COMPLETADA" ? (tarea.completadaAt ?? new Date()) : null,
      },
    });
  }
  const actualizada = await prisma.tarea.findUniqueOrThrow({ where: { id }, include: tareaInclude });
  return serializarTarea(actualizada, a, hoy, input.fecha);
}

// Pasa a una fecha (normalmente hoy) las tareas abiertas de días anteriores.
export async function arrastrarTareas(user: { id: number; role: string }, fecha: string, userId?: number) {
  const a = await obtenerAlcance(user);
  const objetivo = await cargarObjetivo(userId ?? user.id);
  if (!puedeAsignarA(a, objetivo)) throw new HttpError("No puede mover las tareas de este trabajador", 403);
  const r = await prisma.tarea.updateMany({
    where: {
      asignadoAId: objetivo.id,
      fecha: { lt: aFecha(fecha) },
      estado: { in: ABIERTAS },
      OR: [{ fechaLimite: null }, { fechaLimite: { lt: aFecha(fecha) } }],
    },
    data: { fecha: aFecha(fecha), fechaLimite: null },
  });
  return { movidas: r.count };
}

// ── Resumen / dashboard ──────────────────────────────────────────────────────
const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : 0);

function diasEntre(desde: string, hasta: string): string[] {
  const dias: string[] = [];
  const fin = aFecha(hasta).getTime();
  for (let t = aFecha(desde).getTime(); t <= fin && dias.length < 93; t += 86_400_000) {
    dias.push(deFecha(new Date(t)));
  }
  return dias;
}

export async function obtenerResumen(user: { id: number; role: string }, q: ResumenQuery) {
  if (q.desde > q.hasta) throw new HttpError("La fecha inicial no puede ser mayor a la final", 400);
  const a = await obtenerAlcance(user);
  const hoy = hoyBolivia();
  const base = await whereTareasVisibles(a, { userId: q.userId, areaId: q.areaId });

  // Trabajadores incluidos (aparecen aunque no tengan tareas, para ver quién no reporta)
  const userWhere: Prisma.UserWhereInput = {
    AND: [
      whereUsuariosVisibles(a),
      q.userId ? { id: q.userId } : {},
      q.areaId ? { areaTrabajoId: q.areaId } : {},
    ],
  };

  const [tareas, usuarios, partes, areasDb] = await Promise.all([
    prisma.tarea.findMany({
      where: { AND: [base, { fecha: { gte: aFecha(q.desde), lte: aFecha(q.hasta) } }] },
      select: {
        fecha: true,
        fechaLimite: true,
        estado: true,
        prioridad: true,
        avance: true,
        asignadoAId: true,
        asignadoA: { select: { areaTrabajoId: true } },
      },
    }),
    prisma.user.findMany({
      where: userWhere,
      orderBy: { nombre: "asc" },
      select: { id: true, nombre: true, areaTrabajoId: true, areaTrabajo: { select: { nombre: true } } },
    }),
    prisma.parteDiario.findMany({
      where: {
        fecha: { gte: aFecha(q.desde), lte: aFecha(q.hasta) },
        user: { is: userWhere },
      },
      select: { userId: true, estado: true },
    }),
    prisma.areaTrabajo.findMany({ where: { activo: true }, orderBy: [{ orden: "asc" }, { nombre: "asc" }], select: { id: true, nombre: true } }),
  ]);

  const noCanceladas = tareas.filter((t) => t.estado !== "CANCELADA");
  const cuenta = (e: EstadoTarea) => tareas.filter((t) => t.estado === e).length;
  const completadas = cuenta("COMPLETADA");
  const atrasadas = tareas.filter((t) => ABIERTAS.includes(t.estado) && deFecha(t.fechaLimite ?? t.fecha) < hoy).length;
  const avancePromedio = noCanceladas.length
    ? Math.round(noCanceladas.reduce((s, t) => s + t.avance, 0) / noCanceladas.length)
    : 0;

  const agrupar = <T extends { avance: number; estado: EstadoTarea }>(items: T[]) => ({
    total: items.length,
    completadas: items.filter((t) => t.estado === "COMPLETADA").length,
    enProceso: items.filter((t) => t.estado === "EN_PROCESO").length,
    pendientes: items.filter((t) => t.estado === "PENDIENTE").length,
    avance: items.length ? Math.round(items.reduce((s, t) => s + t.avance, 0) / items.length) : 0,
  });

  const porDia = diasEntre(q.desde, q.hasta).map((fecha) => {
    const delDia = noCanceladas.filter((t) => deFecha(t.fecha) === fecha);
    const g = agrupar(delDia);
    return { fecha, total: g.total, completadas: g.completadas, avance: g.avance };
  });

  const porArea = areasDb
    .map((ar) => {
      const delArea = noCanceladas.filter((t) => t.asignadoA.areaTrabajoId === ar.id);
      const g = agrupar(delArea);
      return { areaId: ar.id, nombre: ar.nombre, ...g, cumplimiento: pct(g.completadas, g.total) };
    })
    .filter((x) => x.total > 0);
  const sinArea = noCanceladas.filter((t) => t.asignadoA.areaTrabajoId == null);
  if (sinArea.length > 0) {
    const g = agrupar(sinArea);
    porArea.push({ areaId: 0, nombre: "Sin área", ...g, cumplimiento: pct(g.completadas, g.total) });
  }

  const porPersona = usuarios
    .map((u) => {
      const suyas = tareas.filter((t) => t.asignadoAId === u.id);
      const activas = suyas.filter((t) => t.estado !== "CANCELADA");
      const g = agrupar(activas);
      const susPartes = partes.filter((p) => p.userId === u.id);
      return {
        userId: u.id,
        nombre: u.nombre,
        areaNombre: u.areaTrabajo?.nombre ?? null,
        ...g,
        atrasadas: suyas.filter((t) => ABIERTAS.includes(t.estado) && deFecha(t.fechaLimite ?? t.fecha) < hoy).length,
        cumplimiento: pct(g.completadas, g.total),
        partesEntregados: susPartes.filter((p) => p.estado !== "BORRADOR").length,
        partesRevisados: susPartes.filter((p) => p.estado === "REVISADO").length,
      };
    })
    .sort((x, y) => y.total - x.total || x.nombre.localeCompare(y.nombre));

  return {
    desde: q.desde,
    hasta: q.hasta,
    hoy,
    kpis: {
      total: tareas.length,
      completadas,
      enProceso: cuenta("EN_PROCESO"),
      pendientes: cuenta("PENDIENTE"),
      canceladas: cuenta("CANCELADA"),
      atrasadas,
      avancePromedio,
      cumplimiento: pct(completadas, noCanceladas.length),
      partesEntregados: partes.filter((p) => p.estado !== "BORRADOR").length,
      partesRevisados: partes.filter((p) => p.estado === "REVISADO").length,
      partesPorRevisar: partes.filter((p) => p.estado === "ENTREGADO").length,
    },
    porEstado: [
      { estado: "COMPLETADA", cantidad: completadas },
      { estado: "EN_PROCESO", cantidad: cuenta("EN_PROCESO") },
      { estado: "PENDIENTE", cantidad: cuenta("PENDIENTE") },
      { estado: "CANCELADA", cantidad: cuenta("CANCELADA") },
    ],
    porPrioridad: (["ALTA", "MEDIA", "BAJA"] as const).map((p) => ({
      prioridad: p,
      cantidad: noCanceladas.filter((t) => t.prioridad === p).length,
    })),
    porDia,
    porArea,
    porPersona,
    areas: a.global ? areasDb : areasDb.filter((x) => usuarios.some((u) => u.areaTrabajoId === x.id)),
  };
}

// ── Áreas ────────────────────────────────────────────────────────────────────
const areaInclude = {
  jefe: { select: { id: true, nombre: true, email: true } },
  miembros: { where: { activo: true }, select: { id: true, nombre: true, role: true }, orderBy: { nombre: "asc" as const } },
  pedidores: { where: { user: { activo: true } }, select: { user: { select: { id: true, nombre: true, role: true } } } },
};

export async function listarAreas() {
  const areas = await prisma.areaTrabajo.findMany({
    orderBy: [{ orden: "asc" }, { nombre: "asc" }],
    include: areaInclude,
  });
  return areas.map((ar) => ({
    id: ar.id,
    nombre: ar.nombre,
    codigo: ar.codigo,
    activo: ar.activo,
    jefe: ar.jefe,
    miembros: ar.miembros,
    pedidores: ar.pedidores.map((p) => p.user).sort((a, b) => a.nombre.localeCompare(b.nombre)),
  }));
}

export async function listarUsuariosParaAreas() {
  const usuarios = await prisma.user.findMany({
    where: { activo: true },
    orderBy: { nombre: "asc" },
    select: { id: true, nombre: true, role: true, areaTrabajoId: true },
  });
  return usuarios.map((u) => ({ id: u.id, nombre: u.nombre, role: u.role, areaId: u.areaTrabajoId }));
}

async function validarJefe(jefeId: number | null | undefined) {
  if (jefeId == null) return;
  const u = await prisma.user.findUnique({ where: { id: jefeId }, select: { activo: true } });
  if (!u || !u.activo) throw new HttpError("El jefe elegido no existe o está inactivo", 400);
}

export async function crearArea(data: { nombre: string; codigo?: string | undefined; jefeId?: number | null | undefined }) {
  await validarJefe(data.jefeId);
  const existe = await prisma.areaTrabajo.findUnique({ where: { nombre: data.nombre }, select: { id: true } });
  if (existe) throw new HttpError(`Ya existe un área llamada "${data.nombre}"`, 409);
  const max = await prisma.areaTrabajo.aggregate({ _max: { orden: true } });
  const area = await prisma.areaTrabajo.create({
    data: { nombre: data.nombre, codigo: await siglaLibre(prisma, data.nombre, data.codigo).catch((e: Error) => { throw new HttpError(e.message, 409); }), jefeId: data.jefeId ?? null, orden: (max._max.orden ?? 0) + 1 },
  });
  if (area.jefeId) await ubicarJefeEnArea(area.jefeId, area.id);
  return area;
}

// El jefe de un área pertenece a ella (si aún no estaba en otra).
async function ubicarJefeEnArea(jefeId: number, areaId: number) {
  await prisma.user.updateMany({ where: { id: jefeId, areaTrabajoId: null }, data: { areaTrabajoId: areaId } });
  // El jefe de un área reporta a la dirección, no a otro trabajador
  await prisma.usuarioSuperior.deleteMany({ where: { userId: jefeId } });
}

export async function actualizarArea(
  id: number,
  data: { nombre?: string | undefined; codigo?: string | undefined; jefeId?: number | null | undefined; activo?: boolean | undefined },
) {
  const area = await prisma.areaTrabajo.findUnique({ where: { id } });
  if (!area) throw new HttpError("Área no encontrada", 404);
  if (data.jefeId !== undefined) await validarJefe(data.jefeId);
  if (data.nombre && data.nombre !== area.nombre) {
    const existe = await prisma.areaTrabajo.findUnique({ where: { nombre: data.nombre }, select: { id: true } });
    if (existe) throw new HttpError(`Ya existe un área llamada "${data.nombre}"`, 409);
  }
  const actualizada = await prisma.areaTrabajo.update({
    where: { id },
    data: {
      ...(data.nombre !== undefined && { nombre: data.nombre }),
      ...(data.codigo !== undefined && { codigo: await siglaLibre(prisma, area.nombre, data.codigo, id).catch((e: Error) => { throw new HttpError(e.message, 409); }) }),
      ...(data.jefeId !== undefined && { jefeId: data.jefeId }),
      ...(data.activo !== undefined && { activo: data.activo }),
    },
  });
  if (data.jefeId) await ubicarJefeEnArea(data.jefeId, id);
  return actualizada;
}

export async function eliminarArea(id: number) {
  const area = await prisma.areaTrabajo.findUnique({ where: { id }, select: { id: true, _count: { select: { miembros: true, tareas: true } } } });
  if (!area) throw new HttpError("Área no encontrada", 404);
  if (area._count.miembros > 0) {
    throw new HttpError("El área tiene trabajadores: muévalos a otra área antes de eliminarla (o desactívela)", 409);
  }
  await prisma.areaTrabajo.delete({ where: { id } });
}

// Deja exactamente `userIds` como miembros del área (los demás salen de ella).
export async function definirMiembrosArea(id: number, userIds: number[]) {
  const area = await prisma.areaTrabajo.findUnique({ where: { id }, select: { id: true } });
  if (!area) throw new HttpError("Área no encontrada", 404);
  const unicos = [...new Set(userIds)];
  await prisma.$transaction([
    prisma.user.updateMany({ where: { areaTrabajoId: id, id: { notIn: unicos } }, data: { areaTrabajoId: null } }),
    prisma.user.updateMany({ where: { id: { in: unicos } }, data: { areaTrabajoId: id } }),
  ]);
}

// Deja exactamente `userIds` como personas que pueden hacer pedidos de esta área (además del jefe).
export async function definirPedidoresArea(id: number, userIds: number[]) {
  const area = await prisma.areaTrabajo.findUnique({ where: { id }, select: { id: true } });
  if (!area) throw new HttpError("Área no encontrada", 404);
  const unicos = [...new Set(userIds)];
  const validos = await prisma.user.count({ where: { id: { in: unicos }, activo: true } });
  if (validos !== unicos.length) throw new HttpError("Una de las personas elegidas no existe o está inactiva", 400);
  await prisma.$transaction([
    prisma.areaPedidor.deleteMany({ where: { areaId: id, userId: { notIn: unicos } } }),
    prisma.areaPedidor.createMany({ data: unicos.map((userId) => ({ areaId: id, userId })), skipDuplicates: true }),
  ]);
}

// ── Organigrama ──────────────────────────────────────────────────────────────
// Los usuarios de rol TRABAJADOR no forman parte del organigrama.
const ROL_FUERA_ORGANIGRAMA = "TRABAJADOR";

export async function obtenerOrganigrama() {
  const [jerarquia, usuarios, areas] = await Promise.all([
    construirJerarquia(),
    prisma.user.findMany({
      // Solo quienes pertenecen a un área, más la dirección: el resto no pinta nada en el organigrama
      where: {
        activo: true,
        role: { not: ROL_FUERA_ORGANIGRAMA },
        OR: [{ areaTrabajoId: { not: null } }, { role: { in: ["ADMIN", "SUPERINTENDENTE"] } }],
      },
      orderBy: { nombre: "asc" },
      select: { id: true, nombre: true, role: true, areaTrabajoId: true },
    }),
    prisma.areaTrabajo.findMany({
      where: { activo: true },
      orderBy: [{ orden: "asc" }, { nombre: "asc" }],
      select: { id: true, nombre: true, jefeId: true },
    }),
  ]);
  const visibles = new Set(usuarios.map((u) => u.id));
  return {
    areas,
    usuarios: usuarios.map((u) => ({
      id: u.id,
      nombre: u.nombre,
      role: u.role,
      areaId: u.areaTrabajoId,
      // Todos sus superiores (los elegidos o, si no hay, el jefe de su área)
      superiorIds: (jerarquia.superioresDe.get(u.id) ?? []).filter((x) => visibles.has(x)),
      // Cuáles de esos se eligieron a mano (los únicos que se pueden quitar)
      superiorIdsElegidos: (jerarquia.explicitos.get(u.id) ?? []).filter((x) => visibles.has(x)),
    })),
  };
}

// Agrega a `superiorId` como jefe de cada uno de `userIds` (se suma a los que ya tengan).
export async function agregarSuperior(userIds: number[], superiorId: number) {
  const superior = await prisma.user.findFirst({
    where: { id: superiorId, activo: true, role: { not: ROL_FUERA_ORGANIGRAMA } },
    select: { id: true, nombre: true },
  });
  if (!superior) throw new HttpError("El jefe elegido no existe, está inactivo o no forma parte del organigrama", 400);

  for (const id of [...new Set(userIds)]) {
    const u = await prisma.user.findFirst({
      where: { id, activo: true, role: { not: ROL_FUERA_ORGANIGRAMA } },
      select: { id: true, nombre: true },
    });
    if (!u) throw new HttpError("Un trabajador elegido no existe, está inactivo o no forma parte del organigrama", 400);
    if (id === superiorId) throw new HttpError(`${u.nombre} no puede estar a cargo de sí mismo`, 400);

    const jefeDeArea = await prisma.areaTrabajo.findFirst({ where: { jefeId: id, activo: true }, select: { id: true } });
    if (jefeDeArea) throw new HttpError(`${u.nombre} es jefe de un área: no se le asigna superior, reporta a la dirección`, 400);

    const jerarquia = await construirJerarquia();
    if (descendientes(jerarquia, id).has(superiorId)) {
      throw new HttpError(`${superior.nombre} ya está por debajo de ${u.nombre}: no se puede invertir la jerarquía`, 400);
    }
    await prisma.usuarioSuperior.upsert({
      where: { userId_superiorId: { userId: id, superiorId } },
      create: { userId: id, superiorId },
      update: {},
    });
  }
}

// Quita un vínculo elegido a mano. Si la persona se queda sin ninguno, vuelve a reportar al jefe de su área.
export async function quitarSuperior(userId: number, superiorId: number) {
  await prisma.usuarioSuperior.deleteMany({ where: { userId, superiorId } });
}
