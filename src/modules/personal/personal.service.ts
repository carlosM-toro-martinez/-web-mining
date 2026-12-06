import { prisma } from "../../config/prisma.js";
import { HttpError } from "../../errors/http.error.js";
import { Prisma, type AusenciaTipo, type TipoSobretiempo } from "@prisma/client";

// ─── Tipos internos ───────────────────────────────────────────────────────────

type DiasSemana = "lunes" | "martes" | "miercoles" | "jueves" | "viernes" | "sabado" | "domingo";

// ─── Helpers de tiempo ────────────────────────────────────────────────────────

// Convierte "HH:MM" a minutos desde medianoche
function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

// Valida formato "HH:MM"
function validarHora(h: string): boolean {
  return /^\d{2}:\d{2}$/.test(h) && toMinutes(h) < 24 * 60;
}

// Día de semana (0=domingo) → nombre en español
function diaSemana(date: Date): DiasSemana {
  const DIAS: DiasSemana[] = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];
  return DIAS[date.getUTCDay()]!;
}

// Verifica si el horario aplica al día dado
function esLaborable(horario: Record<string, unknown>, dia: DiasSemana): boolean {
  return Boolean(horario[dia]);
}

// Minutos de retraso respecto al horario (negativo = llegó antes)
function calcularRetraso(llegada: Date, horaEntrada: string, tolerancia: number): number {
  const llegadaMin = llegada.getUTCHours() * 60 + llegada.getUTCMinutes();
  const programadoMin = toMinutes(horaEntrada);
  return llegadaMin - programadoMin - tolerancia;
}

// Inicio del día UTC para una fecha
function inicioDelDia(fecha: Date): Date {
  const d = new Date(fecha);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

// Convierte minutos desde medianoche a "HH:MM", acotado a un día válido
function minutesToHHMM(min: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, min));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// ─── Salida estimada (sintética) ──────────────────────────────────────────────
// El biométrico no captura de forma confiable la marca de salida (el personal
// suele olvidar marcar al salir). Para el "Libro de Asistencia" se genera una
// hora de salida cercana a las 17:00 (5pm) — no al horaSalida del horario
// asignado, que puede variar por turno — en vez de usar la marca real.
// Es determinística (seed = empleado+fecha) para que reimprimir/reexportar el
// mismo período siempre arroje el mismo valor.

const SALIDA_ESTIMADA_BASE_MINUTOS = 17 * 60; // 17:00

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed;
  return function () {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Desvío en minutos respecto al horario asignado: casi siempre ±2 min,
// ocasionalmente ±3-4, y muy rara vez (~3%) hasta ±5.
function desvioSalidaMinutos(seedStr: string): number {
  const rand = mulberry32(hashSeed(seedStr));
  const roll = rand();
  const sign = rand() < 0.5 ? -1 : 1;
  if (roll < 0.85) return Math.round(rand() * 2) * sign;       // 0..2, muy común
  if (roll < 0.97) return (3 + Math.round(rand())) * sign;     // 3..4, ocasional
  return 5 * sign;                                              // 5, muy raro
}

function calcularSalidaEstimada(employeeId: number, diaStr: string): string {
  const offset = desvioSalidaMinutos(`${employeeId}-${diaStr}`);
  return minutesToHHMM(SALIDA_ESTIMADA_BASE_MINUTOS + offset);
}

// ─── HORARIOS — CRUD ──────────────────────────────────────────────────────────

export async function crearHorario(data: {
  nombre: string;
  descripcion?: string | undefined;
  horaEntrada: string;
  horaSalida: string;
  tolerancia?: number | undefined;
  lunes?: boolean | undefined; martes?: boolean | undefined; miercoles?: boolean | undefined;
  jueves?: boolean | undefined; viernes?: boolean | undefined;
  sabado?: boolean | undefined; domingo?: boolean | undefined;
}) {
  if (!validarHora(data.horaEntrada)) throw new HttpError("horaEntrada inválida (HH:MM)", 400);
  if (!validarHora(data.horaSalida))  throw new HttpError("horaSalida inválida (HH:MM)", 400);
  if (toMinutes(data.horaEntrada) >= toMinutes(data.horaSalida))
    throw new HttpError("horaEntrada debe ser anterior a horaSalida", 400);

  return prisma.horario.create({ data: {
    nombre:      data.nombre,
    descripcion: data.descripcion ?? null,
    horaEntrada: data.horaEntrada,
    horaSalida:  data.horaSalida,
    tolerancia:  data.tolerancia ?? 15,
    lunes:    data.lunes    ?? true,
    martes:   data.martes   ?? true,
    miercoles:data.miercoles?? true,
    jueves:   data.jueves   ?? true,
    viernes:  data.viernes  ?? true,
    sabado:   data.sabado   ?? false,
    domingo:  data.domingo  ?? false,
  }});
}

export async function listarHorarios() {
  const [horarios, totales] = await Promise.all([
    prisma.horario.findMany({
      orderBy: { nombre: "asc" },
      include: { _count: { select: { asignaciones: { where: { hasta: null } } } } },
    }),
    prisma.empleadoHorario.groupBy({ by: ["horarioId"], _count: { _all: true } }),
  ]);
  const totalPorHorario = new Map(totales.map((t) => [t.horarioId, t._count._all]));
  // _count.asignaciones = asignaciones vigentes (trabajadores que lo usan hoy);
  // totalAsignaciones = vigentes + historial (asignaciones ya cerradas).
  return horarios.map((h) => ({ ...h, totalAsignaciones: totalPorHorario.get(h.id) ?? 0 }));
}

export async function obtenerHorario(id: number) {
  const h = await prisma.horario.findUnique({ where: { id }, include: {
    asignaciones: {
      where: { hasta: null },
      include: { employee: { select: { id: true, nombre: true, cargo: true, tipoPersonal: true, documento: true } } },
      orderBy: { employee: { nombre: "asc" } },
    },
  }});
  if (!h) throw new HttpError("Horario no encontrado", 404);
  return h;
}

export async function actualizarHorario(id: number, data: {
  nombre?: string | undefined; descripcion?: string | undefined;
  horaEntrada?: string | undefined; horaSalida?: string | undefined;
  tolerancia?: number | undefined; lunes?: boolean | undefined;
  martes?: boolean | undefined; miercoles?: boolean | undefined;
  jueves?: boolean | undefined; viernes?: boolean | undefined;
  sabado?: boolean | undefined; domingo?: boolean | undefined;
  activo?: boolean | undefined;
}) {
  const existe = await prisma.horario.findUnique({ where: { id } });
  if (!existe) throw new HttpError("Horario no encontrado", 404);

  if (data.horaEntrada && !validarHora(data.horaEntrada))
    throw new HttpError("horaEntrada inválida (HH:MM)", 400);
  if (data.horaSalida && !validarHora(data.horaSalida))
    throw new HttpError("horaSalida inválida (HH:MM)", 400);

  const entrada = data.horaEntrada ?? existe.horaEntrada;
  const salida  = data.horaSalida  ?? existe.horaSalida;
  if (toMinutes(entrada) >= toMinutes(salida))
    throw new HttpError("horaEntrada debe ser anterior a horaSalida", 400);

  const payload: Record<string, unknown> = {};
  const fields = ["nombre","descripcion","horaEntrada","horaSalida","tolerancia",
                  "lunes","martes","miercoles","jueves","viernes","sabado","domingo","activo"] as const;
  for (const f of fields) {
    if (data[f] !== undefined) payload[f] = data[f];
  }
  return prisma.horario.update({ where: { id }, data: payload });
}

export async function eliminarHorario(id: number) {
  const existe = await prisma.horario.findUnique({ where: { id }, select: { id: true } });
  if (!existe) throw new HttpError("Horario no encontrado", 404);

  const [vigentes, total] = await Promise.all([
    prisma.empleadoHorario.count({ where: { horarioId: id, hasta: null } }),
    prisma.empleadoHorario.count({ where: { horarioId: id } }),
  ]);
  if (vigentes > 0)
    throw new HttpError(
      `No se puede eliminar: ${vigentes} trabajador(es) usan este horario actualmente. Quítales o cámbiales el horario primero.`,
      409,
    );
  if (total > 0)
    throw new HttpError(
      `No se puede eliminar: tiene ${total} asignación(es) antigua(s) en el historial de trabajadores que ya cambiaron de horario. Elimínalo con la opción de incluir el historial.`,
      409,
    );
  await prisma.horario.delete({ where: { id } });
}

// Elimina varios horarios a la vez. Un horario con trabajadores asignados HOY
// nunca se elimina (hay que reasignarlos o quitarles el horario antes). Uno que
// solo conserva historial (asignaciones cerradas) se elimina únicamente si
// incluirHistorial = true, y en ese caso se borran también esas asignaciones.
// Devuelve qué se eliminó y qué no (con el motivo), sin fallar por completo
// cuando solo algunos están bloqueados.
export async function eliminarHorariosMasivo(ids: number[], incluirHistorial: boolean) {
  const unicos = [...new Set(ids)];
  const [horarios, totales, vigentes] = await Promise.all([
    prisma.horario.findMany({ where: { id: { in: unicos } }, select: { id: true, nombre: true, horaEntrada: true, horaSalida: true } }),
    prisma.empleadoHorario.groupBy({ by: ["horarioId"], where: { horarioId: { in: unicos } }, _count: { _all: true } }),
    prisma.empleadoHorario.groupBy({ by: ["horarioId"], where: { horarioId: { in: unicos }, hasta: null }, _count: { _all: true } }),
  ]);
  const totalDe = new Map(totales.map((t) => [t.horarioId, t._count._all]));
  const vigentesDe = new Map(vigentes.map((t) => [t.horarioId, t._count._all]));

  const eliminables: typeof horarios = [];
  const bloqueados: Array<{ id: number; nombre: string; vigentes: number; historial: number; motivo: string }> = [];

  for (const h of horarios) {
    const v = vigentesDe.get(h.id) ?? 0;
    const historial = (totalDe.get(h.id) ?? 0) - v;
    if (v > 0) {
      bloqueados.push({
        id: h.id, nombre: h.nombre, vigentes: v, historial,
        motivo: `${v} trabajador(es) lo usan actualmente: quítales o cámbiales el horario primero`,
      });
    } else if (historial > 0 && !incluirHistorial) {
      bloqueados.push({
        id: h.id, nombre: h.nombre, vigentes: 0, historial,
        motivo: `tiene ${historial} asignación(es) antigua(s) en el historial: usa la opción de incluir el historial`,
      });
    } else {
      eliminables.push(h);
    }
  }

  const noEncontrados = unicos.filter((id) => !horarios.some((h) => h.id === id));

  let asignacionesHistorialEliminadas = 0;
  if (eliminables.length > 0) {
    const idsEliminables = eliminables.map((h) => h.id);
    try {
      const [borradas] = await prisma.$transaction([
        // Los eliminables no tienen asignaciones vigentes: todo lo que cuelga de
        // ellos es historial (y solo llega aquí con incluirHistorial = true).
        prisma.empleadoHorario.deleteMany({ where: { horarioId: { in: idsEliminables } } }),
        prisma.horario.deleteMany({ where: { id: { in: idsEliminables } } }),
      ]);
      asignacionesHistorialEliminadas = borradas.count;
    } catch (error) {
      // Carrera: alguien asignó un horario entre la comprobación y el borrado
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
        throw new HttpError("Se asignó un trabajador a uno de los horarios mientras se eliminaba. Vuelve a intentarlo.", 409);
      }
      throw error;
    }
  }

  return {
    eliminados: eliminables.map((h) => ({ id: h.id, nombre: h.nombre })),
    bloqueados,
    noEncontrados,
    asignacionesHistorialEliminadas,
  };
}

// ─── ASIGNACIONES — ligar empleado a horario ──────────────────────────────────

export async function asignarHorario(employeeId: number, horarioId: number, desde: Date) {
  const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!emp) throw new HttpError(`Empleado no encontrado (id=${employeeId}). Usa GET /api/employees para obtener los IDs correctos.`, 404);

  const hor = await prisma.horario.findUnique({ where: { id: horarioId } });
  if (!hor) throw new HttpError("Horario no encontrado", 404);

  // Cerrar asignación vigente anterior
  await prisma.empleadoHorario.updateMany({
    where: { employeeId, hasta: null },
    data:  { hasta: desde },
  });

  return prisma.empleadoHorario.create({
    data: { employeeId, horarioId, desde },
    include: { horario: true },
  });
}

export async function horarioActualEmpleado(employeeId: number) {
  const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!emp) throw new HttpError("Empleado no encontrado", 404);

  return prisma.empleadoHorario.findFirst({
    where:   { employeeId, hasta: null },
    include: { horario: true },
    orderBy: { desde: "desc" },
  });
}

export async function historialHorariosEmpleado(employeeId: number) {
  const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!emp) throw new HttpError("Empleado no encontrado", 404);

  return prisma.empleadoHorario.findMany({
    where:   { employeeId },
    include: { horario: true },
    orderBy: { desde: "desc" },
  });
}

export async function eliminarAsignacion(id: number) {
  const a = await prisma.empleadoHorario.findUnique({ where: { id } });
  if (!a) throw new HttpError("Asignación no encontrada", 404);
  await prisma.empleadoHorario.delete({ where: { id } });
}

// ─── AUSENCIAS ────────────────────────────────────────────────────────────────

export async function crearAusencia(data: {
  employeeId: number;
  tipo: AusenciaTipo;
  desde: Date;
  hasta: Date;
  motivo?: string;
  aprobado?: boolean;
  creadoPor?: string;
}) {
  const emp = await prisma.employee.findUnique({ where: { id: data.employeeId } });
  if (!emp) throw new HttpError("Empleado no encontrado", 404);
  if (data.desde > data.hasta) throw new HttpError("'desde' debe ser anterior o igual a 'hasta'", 400);

  return prisma.ausenciaEmpleado.create({
    data: {
      employeeId: data.employeeId,
      tipo:       data.tipo,
      desde:      inicioDelDia(data.desde),
      hasta:      inicioDelDia(data.hasta),
      motivo:     data.motivo    ?? null,
      aprobado:   data.aprobado  ?? false,
      creadoPor:  data.creadoPor ?? null,
    },
    include: { employee: { select: { id: true, nombre: true, cargo: true } } },
  });
}

// Registra la misma ausencia (ej. descanso compensatorio) para varios
// empleados a la vez: todo el personal activo, solo un tipoPersonal, o una
// lista explícita de IDs. Evita tener que repetir el alta uno por uno.
export async function crearAusenciasMasivas(data: {
  tipo: AusenciaTipo;
  desde: Date;
  hasta: Date;
  motivo?: string;
  aprobado?: boolean;
  creadoPor?: string;
  alcance: "TODOS" | "OBRERO" | "TECNICO_EMPLEADO" | "INDIVIDUAL";
  employeeIds?: number[];
}) {
  if (data.desde > data.hasta) throw new HttpError("'desde' debe ser anterior o igual a 'hasta'", 400);

  let employeeIds: number[];

  if (data.alcance === "INDIVIDUAL") {
    if (!data.employeeIds || data.employeeIds.length === 0)
      throw new HttpError("Debes indicar al menos un empleado para alcance INDIVIDUAL", 400);
    const existentes = await prisma.employee.findMany({
      where: { id: { in: data.employeeIds }, activo: true },
      select: { id: true },
    });
    employeeIds = existentes.map((e) => e.id);
    if (employeeIds.length === 0)
      throw new HttpError("Ninguno de los empleados indicados existe o está activo", 404);
  } else {
    const where: Record<string, unknown> = { activo: true };
    if (data.alcance !== "TODOS") where["tipoPersonal"] = data.alcance;
    const empleados = await prisma.employee.findMany({ where, select: { id: true } });
    employeeIds = empleados.map((e) => e.id);
    if (employeeIds.length === 0)
      throw new HttpError("No hay empleados activos que coincidan con el alcance elegido", 404);
  }

  const desde = inicioDelDia(data.desde);
  const hasta = inicioDelDia(data.hasta);

  await prisma.ausenciaEmpleado.createMany({
    data: employeeIds.map((employeeId) => ({
      employeeId,
      tipo:      data.tipo,
      desde,
      hasta,
      motivo:    data.motivo    ?? null,
      aprobado:  data.aprobado  ?? false,
      creadoPor: data.creadoPor ?? null,
    })),
  });

  return { creadas: employeeIds.length, employeeIds };
}

export async function listarAusencias(filtros: {
  employeeId?: number;
  tipo?: AusenciaTipo;
  desde?: Date;
  hasta?: Date;
  aprobado?: boolean;
  page?: number;
  limit?: number;
}) {
  const page  = filtros.page  ?? 1;
  const limit = filtros.limit ?? 50;

  const where: Record<string, unknown> = {};
  if (filtros.employeeId !== undefined) where["employeeId"] = filtros.employeeId;
  if (filtros.tipo)     where["tipo"]     = filtros.tipo;
  if (filtros.aprobado !== undefined) where["aprobado"] = filtros.aprobado;
  if (filtros.desde || filtros.hasta) {
    where["OR"] = [
      { desde: { lte: filtros.hasta ?? new Date("2099-12-31") }, hasta: { gte: filtros.desde ?? new Date("2000-01-01") } },
    ];
  }

  const [data, total] = await Promise.all([
    prisma.ausenciaEmpleado.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { desde: "desc" },
      include: { employee: { select: { id: true, nombre: true, cargo: true } } },
    }),
    prisma.ausenciaEmpleado.count({ where }),
  ]);

  return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
}

export async function actualizarAusencia(id: number, data: {
  tipo?: AusenciaTipo | undefined;
  desde?: Date | undefined;
  hasta?: Date | undefined;
  motivo?: string | undefined;
  aprobado?: boolean | undefined;
  creadoPor?: string | undefined;
}) {
  const existe = await prisma.ausenciaEmpleado.findUnique({ where: { id } });
  if (!existe) throw new HttpError("Ausencia no encontrada", 404);

  const desde = data.desde ? inicioDelDia(data.desde) : undefined;
  const hasta  = data.hasta  ? inicioDelDia(data.hasta)  : undefined;
  if (desde && hasta && desde > hasta) throw new HttpError("'desde' debe ser anterior o igual a 'hasta'", 400);

  const updatePayload: Record<string, unknown> = {};
  if (data.tipo      !== undefined) updatePayload["tipo"]      = data.tipo;
  if (data.motivo    !== undefined) updatePayload["motivo"]    = data.motivo;
  if (data.aprobado  !== undefined) updatePayload["aprobado"]  = data.aprobado;
  if (data.creadoPor !== undefined) updatePayload["creadoPor"] = data.creadoPor;
  if (desde) updatePayload["desde"] = desde;
  if (hasta)  updatePayload["hasta"]  = hasta;

  return prisma.ausenciaEmpleado.update({
    where: { id },
    data:  updatePayload,
    include: { employee: { select: { id: true, nombre: true, cargo: true } } },
  });
}

export async function eliminarAusencia(id: number) {
  const existe = await prisma.ausenciaEmpleado.findUnique({ where: { id } });
  if (!existe) throw new HttpError("Ausencia no encontrada", 404);
  await prisma.ausenciaEmpleado.delete({ where: { id } });
}

// ─── REPORTE DE ASISTENCIA ────────────────────────────────────────────────────

// Elimina marcas consecutivas del mismo tipo dentro de una ventana de tiempo.
// Evita contar doble-escaneos accidentales del biométrico en el reporte.
// Los datos originales en AsistenciaLog NO se modifican.
function dedupMarks(marks: Date[], windowMs = 5 * 60 * 1000): Date[] {
  const sorted = [...marks].sort((a, b) => a.getTime() - b.getTime());
  const result: Date[] = [];
  for (const mark of sorted) {
    const last = result[result.length - 1];
    if (!last || mark.getTime() - last.getTime() > windowMs) {
      result.push(mark);
    }
  }
  return result;
}

// Clasifica las marcas del día en entrada y salida usando lógica de tiempo.
// Ignora el tipo que manda el dispositivo (siempre manda ENTRADA=0 en este setup).
// Reglas:
//   1. Dedup ventana 5 min → eliminar doble-escaneos
//   2. Si 3+ marcas → solo tomar la primera (más temprana) y la última (más tardía)
//   3. Si 2 marcas → primera = entrada, última = salida
//   4. Si 1 marca + horario → por proximidad: más cerca de horaEntrada → entrada, más cerca de horaSalida → salida
//   5. Si 1 marca + sin horario → entrada
function clasificarMarcasDia(
  todas: Date[],
  horario: { horaEntrada: string; horaSalida: string } | null,
): { entrada: Date | null; salida: Date | null } {
  if (todas.length === 0) return { entrada: null, salida: null };

  const unicas  = dedupMarks(todas);
  const sorted  = [...unicas].sort((a, b) => a.getTime() - b.getTime());

  // Con 3+ marcas: solo extremos
  const relevantes = sorted.length >= 3
    ? [sorted[0]!, sorted[sorted.length - 1]!]
    : sorted;

  // Una sola marca → siempre es entrada. No hay suficiente contexto para asumir salida.
  if (relevantes.length === 1) {
    return { entrada: relevantes[0]!, salida: null };
  }

  // 2 marcas → primera entrada, última salida
  return { entrada: relevantes[0]!, salida: relevantes[1]! };
}

type EstadoDia =
  | "PUNTUAL" | "TARDE" | "AUSENTE" | "SIN_HORARIO"
  | "NO_LABORAL" | "VACACION" | "DESCANSO"
  | "PERMISO" | "ENFERMEDAD" | "FERIADO" | "ABANDONO" | "OTRO";

export async function generarReporte(desde: Date, hasta: Date, employeeId?: number) {
  const desdeInicio = inicioDelDia(desde);
  const hastaFin    = new Date(inicioDelDia(hasta).getTime() + 86399999);

  // 1. Empleados con sus asignaciones de horario para el período
  const empleados = await prisma.employee.findMany({
    where: { activo: true, ...(employeeId ? { id: employeeId } : {}) },
    orderBy: { nombre: "asc" },
    include: {
      horarios: {
        where: {
          desde: { lte: hastaFin },
          OR: [{ hasta: null }, { hasta: { gte: desdeInicio } }],
        },
        include: { horario: true },
        orderBy: { desde: "desc" },
      },
    },
  });

  // 2. Marcas del período
  const logs = await prisma.asistenciaLog.findMany({
    where: {
      fecha: { gte: desdeInicio, lte: hastaFin },
      ...(employeeId ? { employeeId } : { employeeId: { not: null } }),
    },
    orderBy: { fecha: "asc" },
  });

  // 3. Ausencias del período
  const ausencias = await prisma.ausenciaEmpleado.findMany({
    where: {
      desde: { lte: hastaFin },
      hasta: { gte: desdeInicio },
      ...(employeeId ? { employeeId } : {}),
    },
  });

  // Agrupar todas las marcas por employeeId → fecha (YYYY-MM-DD)
  // El tipo del dispositivo se ignora: la clasificación entrada/salida
  // se hace por proximidad al horario, no por lo que manda el biométrico.
  const logsByEmp = new Map<number, Map<string, Date[]>>();
  for (const log of logs) {
    if (!log.employeeId) continue;
    if (!logsByEmp.has(log.employeeId)) logsByEmp.set(log.employeeId, new Map());
    const byDate = logsByEmp.get(log.employeeId)!;
    const key = log.fecha.toISOString().slice(0, 10);
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key)!.push(log.fecha);
  }

  // Sobretiempos del período, por empleado y día (horas normales y nocturnas)
  const sobretiempos = await prisma.sobretiempo.findMany({
    where: {
      fecha: { gte: desdeInicio, lte: hastaFin },
      ...(employeeId ? { employeeId } : {}),
    },
    select: { employeeId: true, fecha: true, tipo: true, horas: true },
  });
  const sobreByEmp = new Map<number, Map<string, { normal: number; nocturno: number }>>();
  for (const s of sobretiempos) {
    if (!sobreByEmp.has(s.employeeId)) sobreByEmp.set(s.employeeId, new Map());
    const porDia = sobreByEmp.get(s.employeeId)!;
    const key = s.fecha.toISOString().slice(0, 10);
    const acc = porDia.get(key) ?? { normal: 0, nocturno: 0 };
    acc[s.tipo === "NOCTURNO" ? "nocturno" : "normal"] += Number(s.horas);
    porDia.set(key, acc);
  }

  // Agrupar ausencias por employeeId
  const ausenciasByEmp = new Map<number, typeof ausencias>();
  for (const a of ausencias) {
    if (!ausenciasByEmp.has(a.employeeId)) ausenciasByEmp.set(a.employeeId, []);
    ausenciasByEmp.get(a.employeeId)!.push(a);
  }

  // 4. Iterar días del período
  const resultados = [];

  for (const emp of empleados) {
    const dias = [];
    const resumen: Record<string, number> = {
      puntual: 0, tarde: 0, ausente: 0,
      vacacion: 0, descanso: 0, permiso: 0, enfermedad: 0, feriado: 0, abandono: 0, otro: 0,
      noLaboral: 0, sinHorario: 0,
    };

    const empLogs    = logsByEmp.get(emp.id)    ?? new Map();
    const empAusencias = ausenciasByEmp.get(emp.id) ?? [];
    const empSobre = sobreByEmp.get(emp.id) ?? new Map<string, { normal: number; nocturno: number }>();

    // Horario vigente para cada día (último asignado antes de ese día)
    function horarioParaDia(dia: Date) {
      for (const asig of emp.horarios) {
        const desde = asig.desde;
        const hasta  = asig.hasta;
        if (desde <= dia && (hasta === null || hasta >= dia)) return asig.horario;
      }
      return null;
    }

    // Ausencia que cubre un día dado
    function ausenciaDelDia(dia: Date) {
      const diaStr = dia.toISOString().slice(0, 10);
      return empAusencias.find((a) => {
        const d = a.desde.toISOString().slice(0, 10);
        const h = a.hasta.toISOString().slice(0, 10);
        return d <= diaStr && diaStr <= h;
      }) ?? null;
    }

    // Iterar día a día
    const cursor = new Date(desdeInicio);
    while (cursor <= hastaFin) {
      const diaStr  = cursor.toISOString().slice(0, 10);
      const horario = horarioParaDia(new Date(cursor));
      const dia     = diaSemana(cursor);

      let estado: EstadoDia;
      let minutosRetraso = 0;
      let entradaReal: string | null = null;
      let salidaReal:  string | null = null;
      let ausencia: { tipo: AusenciaTipo; motivo: string | null; aprobado: boolean } | null = null;

      if (!horario) {
        estado = "SIN_HORARIO";
        resumen["sinHorario"]!++;
      } else if (!esLaborable(horario as Record<string, unknown>, dia)) {
        estado = "NO_LABORAL";
        resumen["noLaboral"]!++;
      } else {
        const aus = ausenciaDelDia(cursor);
        if (aus) {
          estado = aus.tipo.toLowerCase() as EstadoDia;
          ausencia = { tipo: aus.tipo, motivo: aus.motivo, aprobado: aus.aprobado };
          const key = aus.tipo.toLowerCase();
          resumen[key] = (resumen[key] ?? 0) + 1;
        } else {
          const todasLasMarcas = empLogs.get(diaStr) ?? [];
          if (todasLasMarcas.length === 0) {
            estado = "AUSENTE";
            resumen["ausente"]!++;
          } else {
            const hh = (d: Date) =>
              `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;

            const { entrada, salida } = clasificarMarcasDia(todasLasMarcas, horario);

            entradaReal = entrada ? hh(entrada) : null;
            salidaReal  = salida  ? hh(salida)  : null;

            if (!entrada) {
              // Solo salida registrada, sin entrada → ausente a efectos prácticos
              estado = "AUSENTE";
              resumen["ausente"]!++;
            } else {
              const retraso = calcularRetraso(entrada, horario.horaEntrada, horario.tolerancia);
              minutosRetraso = Math.max(0, retraso);

              if (retraso > 0) {
                estado = "TARDE";
                resumen["tarde"]!++;
              } else {
                estado = "PUNTUAL";
                resumen["puntual"]!++;
              }
            }
          }
        }
      }

      // Hora de salida sintética para el Libro de Asistencia: solo si el
      // empleado sí asistió ese día (PUNTUAL/TARDE). No se basa en la marca
      // real del biométrico ni en el horario asignado, sino en 17:00 ± un
      // desvío aleatorio.
      const salidaEstimada = (estado === "PUNTUAL" || estado === "TARDE")
        ? calcularSalidaEstimada(emp.id, diaStr)
        : null;

      dias.push({
        fecha: diaStr,
        diaSemana: dia,
        estado,
        programado: horario ? { entrada: horario.horaEntrada, salida: horario.horaSalida } : null,
        real: (entradaReal || salidaReal) ? { entrada: entradaReal, salida: salidaReal } : null,
        minutosRetraso,
        ausencia,
        salidaEstimada,
        // Horas extra de ese día (cualquier día, también no laborable); null si no hay
        sobretiempo: empSobre.get(diaStr) ?? null,
      });

      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    resultados.push({
      empleado: { id: emp.id, nombre: emp.nombre, documento: emp.documento ?? null, cargo: emp.cargo ?? null, tipoPersonal: (emp as any).tipoPersonal ?? "OBRERO", contratacion: emp.contratacion },
      horarioActual: emp.horarios[0]?.horario
        ? { nombre: emp.horarios[0].horario.nombre, entrada: emp.horarios[0].horario.horaEntrada, salida: emp.horarios[0].horario.horaSalida }
        : null,
      dias,
      resumen,
    });
  }

  return {
    periodo: {
      desde: desdeInicio.toISOString().slice(0, 10),
      hasta: hastaFin.toISOString().slice(0, 10),
    },
    empleados: resultados,
  };
}

// ─── ASIGNACIÓN DE HORARIOS EN LOTE ───────────────────────────────────────────

// Todos los empleados activos con su horario vigente (o null). Alimenta la
// pantalla de asignación en lote: filtrar "sin horario" y asignar varios a la vez.
export async function listarEstadoAsignaciones() {
  const empleados = await prisma.employee.findMany({
    where: { activo: true },
    orderBy: { nombre: "asc" },
    select: {
      id: true,
      nombre: true,
      documento: true,
      cargo: true,
      tipoPersonal: true,
      _count: { select: { horarios: true } },
      horarios: {
        where: { hasta: null },
        orderBy: { desde: "desc" },
        take: 1,
        select: {
          id: true,
          desde: true,
          horario: { select: { id: true, nombre: true, horaEntrada: true, horaSalida: true } },
        },
      },
    },
  });

  return empleados.map((e) => {
    const vigente = e.horarios[0];
    return {
      id: e.id,
      nombre: e.nombre,
      documento: e.documento,
      cargo: e.cargo,
      tipoPersonal: e.tipoPersonal,
      totalAsignaciones: e._count.horarios,
      horarioActual: vigente
        ? {
            asignacionId: vigente.id,
            horarioId: vigente.horario.id,
            nombre: vigente.horario.nombre,
            horaEntrada: vigente.horario.horaEntrada,
            horaSalida: vigente.horario.horaSalida,
            desde: vigente.desde,
          }
        : null,
    };
  });
}

// Asigna el mismo horario a varios empleados a la vez. Misma regla que
// asignarHorario (cierra la asignación vigente con hasta = desde), pero todo en
// una transacción y sin tocar a quien no corresponde: se omiten (y se informan)
// los que ya tienen ese horario vigente o tienen una asignación que empieza
// después de la fecha indicada (cerrarla dejaría un rango invertido).
export async function asignarHorarioMasivo(employeeIds: number[], horarioId: number, desde: Date) {
  const horario = await prisma.horario.findUnique({ where: { id: horarioId } });
  if (!horario) throw new HttpError("Horario no encontrado", 404);
  if (!horario.activo) throw new HttpError("El horario está inactivo", 400);

  const ids = [...new Set(employeeIds)];
  const empleados = await prisma.employee.findMany({
    where: { id: { in: ids }, activo: true },
    select: {
      id: true,
      nombre: true,
      horarios: { where: { hasta: null }, select: { horarioId: true, desde: true } },
    },
  });
  const porId = new Map(empleados.map((e) => [e.id, e]));

  const omitidos: Array<{ employeeId: number; nombre: string | null; motivo: string }> = [];
  const aAsignar: number[] = [];

  for (const id of ids) {
    const emp = porId.get(id);
    if (!emp) {
      omitidos.push({ employeeId: id, nombre: null, motivo: "No existe o está inactivo" });
    } else if (emp.horarios.some((h) => h.horarioId === horarioId)) {
      omitidos.push({ employeeId: id, nombre: emp.nombre, motivo: "Ya tiene este horario vigente" });
    } else if (emp.horarios.some((h) => h.desde > desde)) {
      omitidos.push({ employeeId: id, nombre: emp.nombre, motivo: "Tiene una asignación vigente que empieza después de la fecha indicada" });
    } else {
      aAsignar.push(id);
    }
  }

  if (aAsignar.length > 0) {
    await prisma.$transaction([
      prisma.empleadoHorario.updateMany({
        where: { employeeId: { in: aAsignar }, hasta: null },
        data: { hasta: desde },
      }),
      prisma.empleadoHorario.createMany({
        data: aAsignar.map((employeeId) => ({ employeeId, horarioId, desde })),
      }),
    ]);
  }

  return {
    horario: { id: horario.id, nombre: horario.nombre },
    asignados: aAsignar.length,
    omitidos,
  };
}

// Elimina asignaciones de varios trabajadores a la vez. Por defecto solo la
// vigente (los deja "sin horario"); con incluirHistorial también las anteriores.
// Borrar no es "terminar": los reportes de los días que cubrían esas
// asignaciones pasan a mostrar "sin horario".
export async function eliminarAsignacionesMasivo(employeeIds: number[], incluirHistorial: boolean) {
  const ids = [...new Set(employeeIds)];
  const where = incluirHistorial
    ? { employeeId: { in: ids } }
    : { employeeId: { in: ids }, hasta: null };

  const afectados = await prisma.empleadoHorario.groupBy({ by: ["employeeId"], where, _count: { _all: true } });
  const { count } = await prisma.empleadoHorario.deleteMany({ where });

  return {
    asignacionesEliminadas: count,
    trabajadoresAfectados: afectados.length,
    trabajadoresSinAsignacion: ids.length - afectados.length,
  };
}

// ─── SOBRETIEMPOS ─────────────────────────────────────────────────────────────

const empleadoSobreSelect = { select: { id: true, nombre: true, cargo: true, tipoPersonal: true, contratacion: true } } as const;

// Registra horas extra de un día para uno o varios trabajadores (cada uno con sus
// horas). Es "todo o nada" y no duplica: si el trabajador ya tenía sobretiempo de
// ese tipo ese día, se reemplazan las horas.
export async function registrarSobretiempos(data: {
  fecha: Date;
  tipo: TipoSobretiempo;
  motivo?: string | undefined;
  creadoPorUserId?: number | undefined;
  registros: Array<{ employeeId: number; horas: number }>;
}) {
  const fecha = inicioDelDia(data.fecha);

  // Si un trabajador viene repetido, vale el último
  const horasPorEmpleado = new Map<number, number>();
  for (const r of data.registros) horasPorEmpleado.set(r.employeeId, r.horas);
  const ids = [...horasPorEmpleado.keys()];

  const activos = await prisma.employee.findMany({ where: { id: { in: ids }, activo: true }, select: { id: true } });
  const validos = activos.map((e) => e.id);
  const omitidos = ids.filter((id) => !validos.includes(id)).map((employeeId) => ({ employeeId, motivo: "No existe o está inactivo" }));
  if (validos.length === 0) throw new HttpError("Ninguno de los trabajadores existe o está activo", 404, { omitidos });

  const creadoPor = data.creadoPorUserId
    ? (await prisma.user.findUnique({ where: { id: data.creadoPorUserId }, select: { nombre: true } }))?.nombre ?? null
    : null;
  const motivo = data.motivo?.trim() || null;

  const existentes = await prisma.sobretiempo.findMany({
    where: { fecha, tipo: data.tipo, employeeId: { in: validos } },
    select: { employeeId: true },
  });

  await prisma.$transaction(
    validos.map((employeeId) =>
      prisma.sobretiempo.upsert({
        where: { employeeId_fecha_tipo: { employeeId, fecha, tipo: data.tipo } },
        create: { employeeId, fecha, tipo: data.tipo, horas: horasPorEmpleado.get(employeeId)!, motivo, creadoPor },
        update: { horas: horasPorEmpleado.get(employeeId)!, motivo, creadoPor },
      }),
    ),
  );

  return { creados: validos.length - existentes.length, actualizados: existentes.length, omitidos };
}

export async function listarSobretiempos(filtros: {
  employeeId?: number | undefined;
  tipo?: TipoSobretiempo | undefined;
  desde?: Date | undefined;
  hasta?: Date | undefined;
  page: number;
  limit: number;
}) {
  const where: Prisma.SobretiempoWhereInput = {
    ...(filtros.employeeId !== undefined ? { employeeId: filtros.employeeId } : {}),
    ...(filtros.tipo ? { tipo: filtros.tipo } : {}),
    ...(filtros.desde || filtros.hasta
      ? { fecha: { ...(filtros.desde ? { gte: inicioDelDia(filtros.desde) } : {}), ...(filtros.hasta ? { lte: inicioDelDia(filtros.hasta) } : {}) } }
      : {}),
  };

  const [filas, total, sumas] = await Promise.all([
    prisma.sobretiempo.findMany({
      where,
      skip: (filtros.page - 1) * filtros.limit,
      take: filtros.limit,
      orderBy: [{ fecha: "desc" }, { employee: { nombre: "asc" } }],
      include: { employee: empleadoSobreSelect },
    }),
    prisma.sobretiempo.count({ where }),
    prisma.sobretiempo.groupBy({ by: ["tipo"], where, _sum: { horas: true } }),
  ]);

  const suma = (tipo: TipoSobretiempo) => Number(sumas.find((s) => s.tipo === tipo)?._sum.horas ?? 0);

  return {
    data: filas.map((f) => ({ ...f, horas: Number(f.horas) })),
    meta: { total, page: filtros.page, limit: filtros.limit, totalPages: Math.ceil(total / filtros.limit) },
    // Totales de TODO el filtro (no solo de la página)
    totales: { normal: suma("NORMAL"), nocturno: suma("NOCTURNO") },
  };
}

export async function actualizarSobretiempo(id: number, data: { horas?: number | undefined; motivo?: string | null | undefined }) {
  const existe = await prisma.sobretiempo.findUnique({ where: { id }, select: { id: true } });
  if (!existe) throw new HttpError("Sobretiempo no encontrado", 404);
  const actualizado = await prisma.sobretiempo.update({
    where: { id },
    data: {
      ...(data.horas !== undefined && { horas: data.horas }),
      ...(data.motivo !== undefined && { motivo: data.motivo?.trim() || null }),
    },
    include: { employee: empleadoSobreSelect },
  });
  return { ...actualizado, horas: Number(actualizado.horas) };
}

export async function eliminarSobretiempos(ids: number[]) {
  const unicos = [...new Set(ids)];
  const { count } = await prisma.sobretiempo.deleteMany({ where: { id: { in: unicos } } });
  return { eliminados: count, noEncontrados: unicos.length - count };
}
