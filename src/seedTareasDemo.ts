// Datos ficticios para probar y demostrar el parte diario / tareas / organigrama.
//
//   npx tsx src/seedTareasDemo.ts            -> crea (o recrea) los datos de demostración
//   npx tsx src/seedTareasDemo.ts --limpiar  -> borra todo lo que creó este script
//
// Todo lo de demostración se reconoce por el correo @demo.marte.local. Las áreas
// Minera y Geología (vacías de fábrica) se usan para la demo; al limpiar vuelven a
// quedar sin jefe ni trabajadores. Contraseña de todos los usuarios demo: Demo1234!
import bcrypt from "bcrypt";
import { prisma } from "./config/prisma.js";
import { hoyBolivia } from "./modules/tareas/tareas.service.js";

const DOMINIO = "@demo.marte.local";
const PASSWORD = "Demo1234!";
const DESDE = "2026-11-02";

const aFecha = (s: string) => new Date(`${s}T00:00:00.000Z`);
const sumar = (s: string, d: number) => new Date(aFecha(s).getTime() + d * 86_400_000).toISOString().slice(0, 10);
const esHabil = (s: string) => ![0, 6].includes(aFecha(s).getUTCDay());

// Aleatorio repetible: siempre los mismos datos
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(2026);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
const hh = (h: number) => `${String(Math.floor(h)).padStart(2, "0")}:${h % 1 ? "30" : "00"}`;

interface Persona {
  clave: string;
  nombre: string;
  role: string;
  area: "Minera" | "Geología" | null;
  // a quién reporta (claves); vacío = al jefe del área
  superiores?: string[];
  jefeDeArea?: boolean;
}

const PERSONAS: Persona[] = [
  { clave: "admin", nombre: "Demo Administrador", role: "ADMIN", area: null },
  { clave: "super", nombre: "Demo Superintendente", role: "SUPERINTENDENTE", area: null },
  // Minera
  { clave: "marcos", nombre: "Demo Marcos Villca", role: "SEGURIDAD", area: "Minera", jefeDeArea: true },
  { clave: "elena", nombre: "Demo Elena Choque", role: "SEGURIDAD", area: "Minera", superiores: ["marcos"] },
  { clave: "luis", nombre: "Demo Luis Mamani", role: "SEGURIDAD", area: "Minera", superiores: ["elena", "marcos"] },
  { clave: "pablo", nombre: "Demo Pablo Condori", role: "SEGURIDAD", area: "Minera", superiores: ["elena", "tomas"] },
  { clave: "rosa", nombre: "Demo Rosa Flores", role: "MEDIOAMBIENTE", area: "Minera", superiores: ["elena"] },
  // Geología
  { clave: "andrea", nombre: "Demo Andrea Salas", role: "GEOLOGOADMIN", area: "Geología", jefeDeArea: true },
  { clave: "tomas", nombre: "Demo Tomás Rojas", role: "GEOLOGO", area: "Geología", superiores: ["andrea"] },
  { clave: "carla", nombre: "Demo Carla Vega", role: "GEOLOGO", area: "Geología", superiores: ["tomas"] },
  { clave: "ivan", nombre: "Demo Iván Paz", role: "GEOLOGO", area: "Geología", superiores: ["tomas", "andrea"] },
];

const PLANTILLAS: Record<string, string[]> = {
  Minera: [
    "Inspección de frente de trabajo nivel 2", "Revisión de ventilación en galería principal", "Limpieza y desquinche de labor",
    "Carguío de mineral a volquetes", "Mantenimiento preventivo de perforadora", "Control de equipos de protección personal",
    "Perforación de taladros en frente", "Voladura controlada y verificación de tiros", "Sostenimiento con pernos de roca",
    "Traslado de mineral a cancha", "Registro de producción diaria", "Charla de seguridad de cinco minutos",
  ],
  Geología: [
    "Muestreo de canal en galería", "Mapeo geológico del nivel 3", "Logueo de testigos de sondaje", "Envío de muestras al laboratorio",
    "Actualización del plano geológico", "Cálculo de reservas del bloque B", "Revisión de resultados de ensayo",
    "Análisis de leyes por veta", "Levantamiento topográfico de labor", "Informe semanal de exploración",
  ],
};

const LARGAS: Record<string, Array<{ titulo: string; dias: number; empieza: string }>> = {
  Minera: [
    { titulo: "Construcción de rampa de acceso nivel 4", dias: 6, empieza: "2026-11-09" },
    { titulo: "Instalación de línea de agua industrial", dias: 4, empieza: "2026-11-23" },
    { titulo: "Reparación de vía férrea en galería sur", dias: 5, empieza: "2026-11-30" },
  ],
  Geología: [
    { titulo: "Campaña de muestreo superficial zona norte", dias: 5, empieza: "2026-11-10" },
    { titulo: "Informe geológico trimestral", dias: 6, empieza: "2026-11-24" },
    { titulo: "Modelo 3D del cuerpo mineralizado", dias: 5, empieza: "2026-11-30" },
  ],
};

const NOTAS = ["Sin novedades", "Se avanzó según lo previsto", "Falta material para continuar", "Se coordinó con el jefe", "Quedó pendiente la revisión final", "Equipo en mantenimiento parte del día"];
const SUGERENCIAS = ["Comprar más EPP para el turno noche", "Programar mantenimiento los domingos", "Mejorar la señalización en el nivel 2", "Capacitar al personal nuevo en voladura", ""];
const OBSERVACIONES = ["Se detectó filtración de agua en galería norte", "Retraso del proveedor de explosivos", "Todo normal durante la jornada", "Falla eléctrica de 40 minutos", ""];

async function limpiar() {
  const demo = await prisma.user.findMany({ where: { email: { endsWith: DOMINIO } }, select: { id: true } });
  const ids = demo.map((u) => u.id);
  if (ids.length === 0) return 0;
  await prisma.tarea.deleteMany({ where: { OR: [{ asignadoAId: { in: ids } }, { creadoPorId: { in: ids } }] } });
  await prisma.parteDiario.deleteMany({ where: { OR: [{ userId: { in: ids } }, { revisadoPorId: { in: ids } }] } });
  await prisma.areaTrabajo.updateMany({ where: { jefeId: { in: ids } }, data: { jefeId: null } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  return ids.length;
}

const DEVOLUCIONES = [
  "Falta detallar el horario trabajado en las tareas de campo.",
  "Las observaciones están incompletas: indica qué equipo falló y a qué hora.",
  "El avance de la tarea principal no coincide con lo reportado ayer, revísalo.",
  "Agrega la sugerencia de mejora que comentamos en la reunión.",
];
const APROBACIONES = ["Buen trabajo, gracias por el detalle.", "Todo conforme.", "Revisado. Sigue así con el avance diario.", "Ok, aprobado."];

async function main() {
  const soloLimpiar = process.argv.includes("--limpiar");
  const borrados = await limpiar();
  if (borrados) console.log(`Se borraron ${borrados} usuarios de demostración y sus datos.`);
  if (soloLimpiar) return;

  const hoy = hoyBolivia();
  const hash = await bcrypt.hash(PASSWORD, 10);
  const areas = new Map((await prisma.areaTrabajo.findMany()).map((a) => [a.nombre, a.id]));

  // Usuarios
  const ids = new Map<string, number>();
  for (const p of PERSONAS) {
    const u = await prisma.user.create({
      data: {
        nombre: p.nombre,
        email: `demo.${p.clave}${DOMINIO}`,
        password: hash,
        role: p.role,
        areaTrabajoId: p.area ? (areas.get(p.area) ?? null) : null,
      },
    });
    ids.set(p.clave, u.id);
  }
  // Jefes de área y vínculos del organigrama
  for (const p of PERSONAS) {
    if (p.jefeDeArea && p.area) await prisma.areaTrabajo.update({ where: { id: areas.get(p.area)! }, data: { jefeId: ids.get(p.clave)! } });
    for (const sup of p.superiores ?? []) {
      await prisma.usuarioSuperior.create({ data: { userId: ids.get(p.clave)!, superiorId: ids.get(sup)! } });
    }
  }

  // Días hábiles desde noviembre hasta hoy
  const dias: string[] = [];
  for (let d = DESDE; d <= hoy; d = sumar(d, 1)) if (esHabil(d)) dias.push(d);

  const jefeDe = (p: Persona) => (p.area ? PERSONAS.find((x) => x.area === p.area && x.jefeDeArea) : undefined);
  const quienAsigna = (p: Persona): string => {
    if (p.jefeDeArea) return rnd() < 0.5 ? "admin" : p.clave;
    const sups = p.superiores?.length ? p.superiores : [jefeDe(p)!.clave];
    return rnd() < 0.3 ? p.clave : pick(sups);
  };

  let nTareas = 0;
  let nReportes = 0;
  for (const p of PERSONAS.filter((x) => x.area)) {
    const area = p.area!;
    const uid = ids.get(p.clave)!;

    // Tareas de un día
    for (const d of dias) {
      const n = 2 + Math.floor(rnd() * 2);
      const usadas = new Set<string>();
      for (let i = 0; i < n; i++) {
        let titulo = pick(PLANTILLAS[area]!);
        while (usadas.has(titulo)) titulo = pick(PLANTILLAS[area]!);
        usadas.add(titulo);
        const r = rnd();
        const esHoy = d === hoy;
        let estado: "COMPLETADA" | "EN_PROCESO" | "PENDIENTE" | "CANCELADA";
        if (esHoy) estado = r < 0.35 ? "COMPLETADA" : r < 0.75 ? "EN_PROCESO" : "PENDIENTE";
        else estado = r < 0.8 ? "COMPLETADA" : r < 0.92 ? "EN_PROCESO" : r < 0.97 ? "CANCELADA" : "PENDIENTE";
        const avance = estado === "COMPLETADA" ? 100 : estado === "EN_PROCESO" ? 20 + Math.floor(rnd() * 60) : 0;
        const tarea = await prisma.tarea.create({
          data: {
            titulo,
            fecha: aFecha(d),
            avance,
            estado,
            prioridad: pick(["BAJA", "MEDIA", "MEDIA", "ALTA"] as const),
            asignadoAId: uid,
            creadoPorId: ids.get(quienAsigna(p))!,
            areaId: areas.get(area) ?? null,
            completadaAt: estado === "COMPLETADA" ? aFecha(d) : null,
          },
        });
        nTareas++;
        if (estado === "COMPLETADA" || estado === "EN_PROCESO") {
          const ini = 7 + Math.floor(rnd() * 8) * 0.5 + (i * 2);
          await prisma.tareaReporte.create({
            data: {
              tareaId: tarea.id,
              fecha: aFecha(d),
              ...(rnd() < 0.85
                ? { horaInicio: hh(ini), horaFin: hh(ini + 1 + Math.floor(rnd() * 3) * 0.5) }
                : { horaInicio: null, horaFin: null }),
              avance,
              nota: rnd() < 0.3 ? pick(NOTAS) : null,
            },
          });
          nReportes++;
        }
      }
    }

    // Tareas de varios días: un reporte por cada día trabajado
    for (const [k, g] of (LARGAS[area] ?? []).entries()) {
      if (g.empieza > hoy) continue;
      const habiles = dias.filter((d) => d >= g.empieza).slice(0, g.dias);
      const limite = habiles[habiles.length - 1]!;
      const terminada = limite < hoy && !(k === 2 && p.clave !== "rosa"); // una queda vencida a propósito
      const asignaA = ((p.clave.length + k) % 2 === 0) || p.jefeDeArea || p.clave === "tomas" || p.clave === "elena";
      if (!asignaA) continue;
      const trabajados = habiles.filter((d) => d <= hoy);
      const avanceFinal = terminada ? 100 : Math.min(95, Math.round((trabajados.length / habiles.length) * 100) - 5);
      const tarea = await prisma.tarea.create({
        data: {
          titulo: g.titulo,
          descripcion: "Trabajo de varios días: se reporta el avance y las horas de cada jornada.",
          fecha: aFecha(g.empieza),
          fechaLimite: aFecha(limite),
          avance: Math.max(avanceFinal, 0),
          estado: terminada ? "COMPLETADA" : avanceFinal > 0 ? "EN_PROCESO" : "PENDIENTE",
          prioridad: "ALTA",
          asignadoAId: uid,
          creadoPorId: ids.get(p.jefeDeArea ? "admin" : (p.superiores?.[0] ?? jefeDe(p)!.clave))!,
          areaId: areas.get(area) ?? null,
          completadaAt: terminada ? aFecha(limite) : null,
        },
      });
      nTareas++;
      for (const [j, d] of trabajados.entries()) {
        const av = terminada && j === trabajados.length - 1 ? 100 : Math.min(95, Math.round(((j + 1) / habiles.length) * 100) - 5);
        const ini = 8 + (j % 3) * 0.5;
        await prisma.tareaReporte.create({
          data: { tareaId: tarea.id, fecha: aFecha(d), horaInicio: hh(ini), horaFin: hh(ini + 3 + (j % 2)), avance: Math.max(av, 5), nota: pick(NOTAS) },
        });
        nReportes++;
      }
    }

    // Partes: entregados y revisados en el pasado, de ayer por revisar, el de hoy en borrador
    const revisor = p.jefeDeArea ? "admin" : (p.superiores?.[0] ?? jefeDe(p)!.clave);
    for (const d of dias) {
      const esHoy = d === hoy;
      const esAyer = d === dias[dias.length - 2];
      let estado: "BORRADOR" | "ENTREGADO" | "REVISADO" = esHoy ? "BORRADOR" : esAyer ? (rnd() < 0.6 ? "ENTREGADO" : "REVISADO") : rnd() < 0.88 ? "REVISADO" : "ENTREGADO";
      // Algunos días quedaron devueltos (borrador con mensaje de devolución)
      const devuelto = !esHoy && !esAyer && estado === "REVISADO" && rnd() < 0.05;
      if (devuelto) estado = "BORRADOR";
      const parteCreado = await prisma.parteDiario.create({
        data: {
          userId: uid,
          fecha: aFecha(d),
          sugerencias: rnd() < 0.35 ? pick(SUGERENCIAS) || null : null,
          observaciones: rnd() < 0.45 ? pick(OBSERVACIONES) || null : null,
          nota: null,
          estado,
          entregadoAt: estado === "BORRADOR" ? null : new Date(`${d}T22:00:00.000Z`),
          revisadoAt: estado === "REVISADO" ? new Date(`${sumar(d, 1)}T13:00:00.000Z`) : null,
          revisadoPorId: estado === "REVISADO" ? ids.get(revisor)! : null,
        },
      });
      const revisorId = ids.get(revisor)!;
      if (devuelto) {
        await prisma.parteComentario.create({
          data: { parteId: parteCreado.id, autorId: revisorId, tipo: "DEVOLUCION", texto: pick(DEVOLUCIONES), createdAt: new Date(`${sumar(d, 1)}T13:00:00.000Z`) },
        });
        if (rnd() < 0.6) {
          await prisma.parteComentario.create({
            data: { parteId: parteCreado.id, autorId: uid, tipo: "COMENTARIO", texto: "Entendido, lo corrijo y lo vuelvo a entregar hoy.", createdAt: new Date(`${sumar(d, 1)}T15:00:00.000Z`) },
          });
        }
      } else if (estado === "REVISADO" && rnd() < 0.3) {
        await prisma.parteComentario.create({
          data: { parteId: parteCreado.id, autorId: revisorId, tipo: "REVISION", texto: pick(APROBACIONES), createdAt: new Date(`${sumar(d, 1)}T13:00:00.000Z`) },
        });
      }
    }
  }

  // Avisos de la campanita: partes entregados que esperan revisión y devoluciones
  const pendientes = await prisma.parteDiario.findMany({
    where: { userId: { in: [...ids.values()] }, OR: [{ estado: "ENTREGADO" }, { estado: "BORRADOR", comentarios: { some: { tipo: "DEVOLUCION" } } }] },
    include: { user: { select: { nombre: true } }, comentarios: { where: { tipo: "DEVOLUCION" }, include: { autor: { select: { nombre: true } } }, take: 1 } },
    orderBy: { fecha: "desc" },
    take: 60,
  });
  const avisos: { userId: number; tipo: string; titulo: string; mensaje: string | null; enlace: string }[] = [];
  for (const pt of pendientes) {
    const f = pt.fecha.toISOString().slice(0, 10);
    const legible = `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;
    if (pt.estado === "ENTREGADO") {
      const persona = PERSONAS.find((x) => ids.get(x.clave) === pt.userId);
      const sup = persona?.jefeDeArea ? "admin" : (persona?.superiores?.[0] ?? (persona ? jefeDe(persona)?.clave : undefined));
      if (sup && ids.has(sup)) avisos.push({ userId: ids.get(sup)!, tipo: "PARTE_ENTREGADO", titulo: `${pt.user.nombre} entregó su parte del ${legible}`, mensaje: "Está listo para que lo revises.", enlace: "/tareas/partes?tab=equipo" });
    } else if (pt.comentarios[0]) {
      avisos.push({ userId: pt.userId, tipo: "PARTE_DEVUELTO", titulo: `${pt.comentarios[0].autor.nombre} te devolvió el parte del ${legible}`, mensaje: pt.comentarios[0].texto, enlace: `/tareas?fecha=${f}` });
    }
  }
  if (avisos.length) await prisma.notificacion.createMany({ data: avisos });

  console.log(`Demo creada: ${PERSONAS.length} usuarios, ${nTareas} tareas, ${nReportes} reportes diarios, ${dias.length} días hábiles (${DESDE} a ${hoy}).`);
  console.log(`Ingreso: demo.<clave>${DOMINIO} / ${PASSWORD}   (claves: ${PERSONAS.map((p) => p.clave).join(", ")})`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
