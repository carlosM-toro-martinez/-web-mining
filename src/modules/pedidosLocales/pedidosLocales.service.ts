// Pedidos locales: lo que pide cada jefe de área.
//
// Quién pide: el jefe de un área (para esa área), quien tenga el permiso
// pedidosLocales.pedidos:crear (para su propia área) y quien aprueba (para
// cualquier área; su pedido queda aprobado directamente).
// Quién ve: cada uno lo suyo y lo de las áreas que jefatura; quien tenga
// pedidosLocales.pedidos:ver o aprueba, todo.
// El teléfono puede guardar el pedido sin internet y mandarlo después: el
// clienteId evita que un reenvío cree otro pedido.
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { HttpError } from "../../errors/http.error.js";
import { emitirAUsuarios } from "../../config/socket.js";
import { notificar } from "../notificaciones/notificaciones.service.js";
import { ROL_SUPERADMIN } from "../roles/permisos.catalogo.js";
import { obtenerPermisosUsuario, tienePermiso } from "../roles/permisos.service.js";
import type { CrearPedidoDTO, EditarPedidoDTO, ListaQuery, RevisionDTO } from "./pedidosLocales.schema.js";
import { asignacionVigente } from "./pedidosLocales.compras.js";
import { avisarPorEnviar } from "../envios/envios.avisos.js";
import { codigoPedido, siguienteNumeroArea } from "./pedidosLocales.codigo.js";

const PERMISO_VER: [string, string] = ["pedidosLocales.pedidos", "ver"];
const PERMISO_CREAR: [string, string] = ["pedidosLocales.pedidos", "crear"];
const PERMISO_APROBAR: [string, string] = ["pedidosLocales.aprobacion", "aprobar"];

// Hora de Bolivia (UTC-4, sin horario de verano)
const OFFSET_BOLIVIA_MS = 4 * 60 * 60 * 1000;

export interface Actor {
  id: number;
  role: string;
}

export interface ContextoPedidos {
  usuario: { id: number; nombre: string };
  // Áreas para las que puede pedir
  areas: { id: number; nombre: string }[];
  puedeAprobar: boolean;
  puedeVerTodo: boolean;
  puedeCotizar: boolean;
  // Elegir cuál cotización pasa a la solicitud de pago / borrar cotizaciones
  puedeAprobarCotizacion: boolean;
  puedeEliminarCotizacion: boolean;
  puedeUsar: boolean;
}

async function contextoInterno(actor: Actor) {
  const [usuario, permisos, jefaturas] = await Promise.all([
    prisma.user.findUnique({
      where: { id: actor.id },
      select: { id: true, nombre: true, activo: true, areaTrabajo: { select: { id: true, nombre: true, activo: true } } },
    }),
    obtenerPermisosUsuario(actor.id),
    // Jefe del área o persona que el administrador designó para pedir por ella
    prisma.areaTrabajo.findMany({
      where: { activo: true, OR: [{ jefeId: actor.id }, { pedidores: { some: { userId: actor.id } } }] },
      select: { id: true, nombre: true },
      orderBy: { orden: "asc" },
    }),
  ]);
  if (!usuario || !usuario.activo) throw new HttpError("Usuario inactivo", 403);

  const esAdmin = actor.role === ROL_SUPERADMIN;
  const puedeAprobar = esAdmin || tienePermiso(permisos, ...PERMISO_APROBAR);
  const puedeVerTodo = puedeAprobar || tienePermiso(permisos, ...PERMISO_VER);
  const puedeCrearPropia = tienePermiso(permisos, ...PERMISO_CREAR);
  // Cotiza quien aprueba, quien tenga el permiso de Cotizaciones y quien arma solicitudes de pago
  const puedeCotizar =
    puedeAprobar ||
    esAdmin ||
    tienePermiso(permisos, "pedidosLocales.cotizaciones", "ver") ||
    tienePermiso(permisos, "pedidosLocales.cotizaciones", "crear") ||
    tienePermiso(permisos, "pagos.solicitudes", "crear") ||
    tienePermiso(permisos, "pagos.solicitudes", "editar");

  const puedeAprobarCotizacion = puedeAprobar || tienePermiso(permisos, "pedidosLocales.cotizaciones", "aprobar");
  const puedeEliminarCotizacion = puedeAprobar || tienePermiso(permisos, "pedidosLocales.cotizaciones", "eliminar");

  let areas: { id: number; nombre: string }[];
  if (puedeAprobar) {
    areas = await prisma.areaTrabajo.findMany({ where: { activo: true }, select: { id: true, nombre: true }, orderBy: { orden: "asc" } });
  } else {
    const mapa = new Map(jefaturas.map((a) => [a.id, a]));
    if (puedeCrearPropia && usuario.areaTrabajo?.activo) mapa.set(usuario.areaTrabajo.id, { id: usuario.areaTrabajo.id, nombre: usuario.areaTrabajo.nombre });
    areas = [...mapa.values()];
  }

  return {
    usuario: { id: usuario.id, nombre: usuario.nombre },
    areas,
    jefaturas: jefaturas.map((a) => a.id),
    puedeAprobar,
    puedeVerTodo,
    puedeCotizar,
    puedeAprobarCotizacion,
    puedeEliminarCotizacion,
    puedeUsar: areas.length > 0 || puedeVerTodo || puedeCotizar,
  };
}

export async function contexto(actor: Actor): Promise<ContextoPedidos> {
  const c = await contextoInterno(actor);
  return { usuario: c.usuario, areas: c.areas, puedeAprobar: c.puedeAprobar, puedeVerTodo: c.puedeVerTodo, puedeCotizar: c.puedeCotizar, puedeAprobarCotizacion: c.puedeAprobarCotizacion, puedeEliminarCotizacion: c.puedeEliminarCotizacion, puedeUsar: c.puedeUsar };
}

async function exigirUso(actor: Actor) {
  const c = await contextoInterno(actor);
  if (!c.puedeUsar) throw new HttpError("No tienes acceso a pedidos locales", 403);
  return c;
}

// Catálogo liviano para buscar productos en el teléfono (también sin internet)
export async function catalogo(actor: Actor) {
  await exigirUso(actor);
  const productos = await prisma.producto.findMany({
    select: { id: true, codigo: true, nombre: true, unidad: true },
    orderBy: { nombre: "asc" },
  });
  return { productos, actualizado: new Date().toISOString() };
}

const incluir = {
  area: { select: { id: true, nombre: true, codigo: true } },
  solicitante: { select: { id: true, nombre: true } },
  lineas: {
    orderBy: { orden: "asc" },
    include: {
      producto: { select: { id: true, codigo: true, nombre: true, unidad: true } },
      revisadoPor: { select: { id: true, nombre: true } },
      proveedor: { select: { id: true, nombre: true } },
      asignaciones: {
        where: asignacionVigente,
        include: {
          solicitudItem: { select: { documento: true, solicitud: { select: { id: true, numero: true, mes: true, anio: true, estado: true, fechaPago: true } } } },
          recepciones: {
            where: { recepcion: { OR: [{ compraId: null }, { compra: { estado: { not: "ANULADA" } } }] } },
            select: { cantidad: true, recogidoAt: true, recepcion: { select: { fechaLlegada: true } } },
          },
        },
      },
    },
  },
} satisfies Prisma.PedidoLocalInclude;

type PedidoCompleto = Prisma.PedidoLocalGetPayload<{ include: typeof incluir }>;
type LineaCompleta = PedidoCompleto["lineas"][number];

// Etapas de una línea aprobada, en el orden en que avanza
export const ETAPAS = ["APROBADA", "EN_COMPRA", "EN_CAMINO", "EN_ALMACEN", "RECOGIDO"] as const;
export type Etapa = (typeof ETAPAS)[number];

const r2 = (n: number) => Math.round(n * 100) / 100;

// Dónde está cada línea: se calcula con las solicitudes de pago y lo que llegó a almacén
function seguimientoLinea(l: Pick<LineaCompleta, "cantidadAprobada" | "estado" | "asignaciones" | "esServicio">) {
  const aprobada = Number(l.cantidadAprobada ?? 0);
  const enCompra = r2(l.asignaciones.reduce((a, x) => a + Number(x.cantidad), 0));
  const pagado = r2(l.asignaciones.filter((x) => x.solicitudItem.solicitud.estado === "PAGADA").reduce((a, x) => a + Number(x.cantidad), 0));
  const llegadas = l.asignaciones.flatMap((x) => x.recepciones);
  const recibido = r2(llegadas.reduce((a, x) => a + Number(x.cantidad), 0));
  const recogido = r2(llegadas.filter((x) => x.recogidoAt).reduce((a, x) => a + Number(x.cantidad), 0));

  let etapa: Etapa | null = null;
  if (l.estado === "APROBADA") {
    // Un servicio no pasa por almacén: pagado todo, está completo
    if (l.esServicio) etapa = aprobada > 0 && pagado >= aprobada - 0.0001 ? "RECOGIDO" : enCompra > 0 ? "EN_COMPRA" : "APROBADA";
    else if (recibido - recogido > 0.0001) etapa = "EN_ALMACEN";
    else if (aprobada > 0 && recogido >= aprobada - 0.0001) etapa = "RECOGIDO";
    else if (pagado - recibido > 0.0001) etapa = "EN_CAMINO";
    else if (enCompra - recibido > 0.0001) etapa = "EN_COMPRA";
    else etapa = "APROBADA";
  }
  const solicitudes = new Map<string, { id: string; numero: number; mes: number; anio: number; estado: string; documentos: string[] }>();
  for (const x of l.asignaciones) {
    const s = x.solicitudItem.solicitud;
    const actual = solicitudes.get(s.id) ?? { id: s.id, numero: s.numero, mes: s.mes, anio: s.anio, estado: s.estado, documentos: [] };
    if (x.solicitudItem.documento && !actual.documentos.includes(x.solicitudItem.documento)) actual.documentos.push(x.solicitudItem.documento);
    solicitudes.set(s.id, actual);
  }
  const ultimaLlegada = llegadas.map((x) => x.recepcion.fechaLlegada.toISOString()).sort().pop() ?? null;
  return { etapa, enCompra, pagado, recibido, recogido, porComprar: l.estado === "APROBADA" ? r2(Math.max(0, aprobada - enCompra)) : 0, solicitudes: [...solicitudes.values()], ultimaLlegada };
}

function estadoPedido(p: PedidoCompleto) {
  if (p.canceladoAt) return "CANCELADO" as const;
  const pendientes = p.lineas.filter((l) => l.estado === "PENDIENTE").length;
  if (pendientes === p.lineas.length) return "ESPERANDO" as const;
  if (pendientes > 0) return "EN_REVISION" as const;
  const aprobadas = p.lineas.filter((l) => l.estado === "APROBADA" || l.estado === "CERRADA").length;
  if (aprobadas === 0) return "RECHAZADO" as const;
  return "REVISADO" as const;
}

function presentar(p: PedidoCompleto, actor: Actor) {
  const estado = estadoPedido(p);
  const seguimientos = new Map(p.lineas.map((l) => [l.id, seguimientoLinea(l)]));
  // Etapa del pedido = la de la línea aprobada más atrasada (lo que falta)
  const etapas = p.lineas
    .filter((l) => l.estado === "APROBADA" && Number(l.cantidadAprobada ?? 0) > 0)
    .map((l) => ETAPAS.indexOf(seguimientos.get(l.id)!.etapa!));
  const etapa = !p.canceladoAt && etapas.length ? ETAPAS[Math.min(...etapas)]! : null;
  const etapaMaxima = !p.canceladoAt && etapas.length ? ETAPAS[Math.max(...etapas)]! : null;
  return {
    id: p.id,
    numero: p.numero,
    codigo: codigoPedido(p),
    clienteId: p.clienteId,
    empresa: p.empresa,
    area: p.area,
    solicitante: p.solicitante,
    creadoEn: p.creadoEn.toISOString(),
    recibidoEn: p.recibidoEn.toISOString(),
    nota: p.nota,
    estado,
    // Solo quien lo hizo lo corrige o lo cancela, y solo mientras nadie lo revisó
    editable: estado === "ESPERANDO" && p.solicitanteId === actor.id,
    etapa,
    etapaMaxima,
    // Cosas listas para recoger en almacén
    paraRecoger: p.lineas.filter((l) => seguimientos.get(l.id)!.etapa === "EN_ALMACEN").length,
    lineas: p.lineas.map((l) => ({
      id: l.id,
      orden: l.orden,
      producto: l.producto,
      descripcion: l.descripcion,
      unidad: l.unidad,
      cantidad: Number(l.cantidad),
      estado: l.estado,
      cantidadAprobada: l.cantidadAprobada == null ? null : Number(l.cantidadAprobada),
      motivo: l.motivo,
      revisadoPor: l.revisadoPor,
      revisadoAt: l.revisadoAt?.toISOString() ?? null,
      proveedor: l.proveedor,
      esServicio: l.esServicio,
      proveedorSugerido: l.proveedorSugerido,
      precioSugerido: l.precioSugerido == null ? null : Number(l.precioSugerido),
      seguimiento: seguimientos.get(l.id)!,
    })),
  };
}


export type PedidoPresentado = ReturnType<typeof presentar>;

// Pedidos que el actor puede ver
function filtroVisibles(c: Awaited<ReturnType<typeof contextoInterno>>): Prisma.PedidoLocalWhereInput {
  if (c.puedeVerTodo) return {};
  return { OR: [{ solicitanteId: c.usuario.id }, { areaId: { in: c.jefaturas } }] };
}

async function validarLineas(lineas: CrearPedidoDTO["lineas"]) {
  const ids = [...new Set(lineas.map((l) => l.productoId).filter((id): id is number => id != null))];
  const productos = ids.length
    ? await prisma.producto.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } })
    : [];
  const porId = new Map(productos.map((p) => [p.id, p]));
  return lineas.map((l, i) => {
    const producto = l.productoId != null ? porId.get(l.productoId) : undefined;
    // Si el producto ya no existe se guarda igual como texto
    const descripcion = (l.descripcion || producto?.nombre || "").trim();
    if (!descripcion) throw new HttpError(`La línea ${i + 1} no dice qué se pide`);
    return {
      orden: i + 1,
      productoId: producto ? producto.id : null,
      descripcion,
      unidad: l.unidad,
      cantidad: new Prisma.Decimal(l.cantidad),
      proveedorId: l.proveedorId ?? null,
      esServicio: l.esServicio ?? false,
      proveedorSugerido: l.proveedorSugerido?.trim() || null,
      precioSugerido: l.precioSugerido != null && l.precioSugerido > 0 ? new Prisma.Decimal(l.precioSugerido) : null,
    };
  });
}

// Quiénes reciben el aviso de un pedido nuevo: ADMIN y los roles con permiso de aprobar
async function aprobadores(excepto: number) {
  const roles = await prisma.rolPermiso.findMany({
    where: { recurso: PERMISO_APROBAR[0], accion: PERMISO_APROBAR[1], rol: { activo: true } },
    select: { rol: { select: { codigo: true } } },
  });
  const codigos = [ROL_SUPERADMIN, ...roles.map((r) => r.rol.codigo)];
  const usuarios = await prisma.user.findMany({ where: { activo: true, role: { in: codigos }, id: { not: excepto } }, select: { id: true } });
  return usuarios.map((u) => u.id);
}

// Quienes arman solicitudes de pago (permiso Pagos → Solicitudes: Crear), sin contar al administrador:
// se les avisa una sola vez, con la campanita, cuando hay pedidos aprobados listos para comprar
async function compradores(excepto: number) {
  const roles = await prisma.rolPermiso.findMany({
    where: { recurso: "pagos.solicitudes", accion: "crear", rol: { activo: true } },
    select: { rol: { select: { codigo: true } } },
  });
  const codigos = roles.map((r) => r.rol.codigo).filter((c) => c !== ROL_SUPERADMIN);
  if (codigos.length === 0) return [];
  const usuarios = await prisma.user.findMany({ where: { activo: true, role: { in: codigos }, id: { not: excepto } }, select: { id: true } });
  return usuarios.map((u) => u.id);
}

async function avisarCompradores(pedido: PedidoCompleto, cosas: number, actorId: number) {
  try {
    if (cosas <= 0) return;
    await avisarPorEnviar(codigoPedido(pedido), pedido.area.nombre, cosas, actorId);
    const destinos = await compradores(actorId);
    await notificar(
      destinos.map((userId) => ({
        userId,
        tipo: "PEDIDO_LOCAL_APROBADO",
        titulo: `Pedido ${codigoPedido(pedido)} aprobado: listo para comprar`,
        mensaje: `${pedido.area.nombre} · ${pedido.solicitante.nombre}: ${cosas} ${cosas === 1 ? "cosa aprobada" : "cosas aprobadas"}.`,
        enlace: `/pedidos-locales/cotizaciones`,
      })),
    );
  } catch (error) {
    console.error("No se pudo avisar a quienes compran", error);
  }
}

export async function crear(actor: Actor, dto: CrearPedidoDTO) {
  // Reenvío desde el teléfono: devolver el que ya llegó
  const existente = await prisma.pedidoLocal.findUnique({ where: { clienteId: dto.clienteId }, include: incluir });
  if (existente) {
    if (existente.solicitanteId !== actor.id) throw new HttpError("Identificador de pedido repetido", 409);
    return { pedido: presentar(existente, actor), repetido: true };
  }

  const c = await exigirUso(actor);
  if (!c.areas.some((a) => a.id === dto.areaId)) throw new HttpError("No puedes pedir para esa área", 403);
  const lineas = await validarLineas(dto.lineas);

  // Si el reloj del teléfono está adelantado, vale la hora de llegada
  const ahora = new Date();
  let creadoEn = new Date(dto.creadoEn);
  if (creadoEn.getTime() > ahora.getTime() + 10 * 60_000) creadoEn = ahora;

  const aprobadoDirecto = c.puedeAprobar;
  // El proveedor sugerido solo vale si el pedido queda aprobado en el acto
  const idsProveedor = aprobadoDirecto ? [...new Set(lineas.map((l) => l.proveedorId).filter((id): id is number => id != null))] : [];
  if (idsProveedor.length && (await prisma.proveedor.count({ where: { id: { in: idsProveedor } } })) !== idsProveedor.length) {
    throw new HttpError("El proveedor elegido ya no existe", 400);
  }
  let pedido: PedidoCompleto;
  try {
    pedido = await prisma.$transaction(async (tx) => tx.pedidoLocal.create({
      data: {
        numeroArea: await siguienteNumeroArea(tx, dto.areaId),
        clienteId: dto.clienteId,
        empresa: dto.empresa,
        areaId: dto.areaId,
        solicitanteId: actor.id,
        creadoEn,
        nota: dto.nota || null,
        lineas: {
          create: lineas.map(({ proveedorId, ...l }) =>
            aprobadoDirecto
              ? { ...l, proveedorId, estado: "APROBADA" as const, cantidadAprobada: l.cantidad, revisadoPorId: actor.id, revisadoAt: ahora }
              : l,
          ),
        },
      },
      include: incluir,
    }));
  } catch (error) {
    // Dos envíos simultáneos del mismo pedido: gana el primero
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const ya = await prisma.pedidoLocal.findUnique({ where: { clienteId: dto.clienteId }, include: incluir });
      if (ya && ya.solicitanteId === actor.id) return { pedido: presentar(ya, actor), repetido: true };
    }
    throw error;
  }

  if (aprobadoDirecto) await avisarCompradores(pedido, pedido.lineas.length, actor.id);
  if (!aprobadoDirecto) {
    const destinos = await aprobadores(actor.id);
    await notificar(
      destinos.map((userId) => ({
        userId,
        tipo: "PEDIDO_LOCAL_NUEVO",
        titulo: `Pedido local ${codigoPedido(pedido)} por aprobar`,
        mensaje: `${pedido.solicitante.nombre} (${pedido.area.nombre}) pidió ${pedido.lineas.length} ${pedido.lineas.length === 1 ? "cosa" : "cosas"}.`,
        enlace: `/pedidos-locales/${pedido.id}`,
      })),
    );
  }

  return { pedido: presentar(pedido, actor), repetido: false };
}

function rangoFechas(desde?: string, hasta?: string): Prisma.DateTimeFilter | undefined {
  if (!desde && !hasta) return undefined;
  const filtro: Prisma.DateTimeFilter = {};
  // Días completos en hora de Bolivia
  if (desde) filtro.gte = new Date(new Date(`${desde}T00:00:00Z`).getTime() + OFFSET_BOLIVIA_MS);
  if (hasta) filtro.lt = new Date(new Date(`${hasta}T00:00:00Z`).getTime() + OFFSET_BOLIVIA_MS + 24 * 60 * 60 * 1000);
  return filtro;
}

export async function listar(actor: Actor, q: ListaQuery) {
  const c = await exigirUso(actor);
  const where: Prisma.PedidoLocalWhereInput[] = [];

  if (q.vista === "por_aprobar") {
    if (!c.puedeAprobar) throw new HttpError("No puedes aprobar pedidos", 403);
    where.push({ canceladoAt: null, lineas: { some: { estado: "PENDIENTE" } } });
  } else if (q.vista === "todos" && c.puedeVerTodo) {
    // todo
  } else {
    where.push({ OR: [{ solicitanteId: c.usuario.id }, { areaId: { in: c.jefaturas } }] });
  }
  if (q.areaId) where.push({ areaId: q.areaId });
  if (q.empresa) where.push({ empresa: q.empresa });
  const fechas = rangoFechas(q.desde, q.hasta);
  if (fechas) where.push({ creadoEn: fechas });
  if (q.q) {
    const texto = q.q;
    const numero = Number(texto.replace(/\D/g, ""));
    where.push({
      OR: [
        { lineas: { some: { descripcion: { contains: texto, mode: "insensitive" } } } },
        { solicitante: { nombre: { contains: texto, mode: "insensitive" } } },
        { area: { codigo: { contains: texto.split(/[\s/]/)[0] ?? texto, mode: "insensitive" } } },
        ...(Number.isInteger(numero) && numero > 0 && numero < 1_000_000 ? [{ numeroArea: numero }] : []),
      ],
    });
  }

  const pedidos = await prisma.pedidoLocal.findMany({
    where: { AND: where },
    include: incluir,
    // Por aprobar: primero el más antiguo (se atiende en orden de llegada)
    orderBy: q.vista === "por_aprobar" ? { creadoEn: "asc" } : { creadoEn: "desc" },
    take: 300,
  });
  return pedidos.map((p) => presentar(p, actor));
}

export async function obtener(actor: Actor, id: string) {
  const c = await exigirUso(actor);
  const pedido = await prisma.pedidoLocal.findFirst({ where: { AND: [{ id }, filtroVisibles(c)] }, include: incluir });
  if (!pedido) throw new HttpError("Pedido no encontrado", 404);
  return presentar(pedido, actor);
}

// Bloquea el pedido para que una corrección y una aprobación no se crucen
async function bloquear(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM "PedidoLocal" WHERE id = ${id} FOR UPDATE`;
  const pedido = await tx.pedidoLocal.findUnique({ where: { id }, include: incluir });
  if (!pedido) throw new HttpError("Pedido no encontrado", 404);
  return pedido;
}

function exigirEditable(pedido: PedidoCompleto, actor: Actor) {
  if (pedido.solicitanteId !== actor.id) throw new HttpError("Solo quien hizo el pedido puede cambiarlo", 403);
  if (pedido.canceladoAt) throw new HttpError("El pedido ya está cancelado", 409);
  if (pedido.lineas.some((l) => l.estado !== "PENDIENTE")) throw new HttpError("El pedido ya se está revisando: ya no se puede cambiar", 409);
}

export async function editar(actor: Actor, id: string, dto: EditarPedidoDTO) {
  const c = await exigirUso(actor);
  if (!c.areas.some((a) => a.id === dto.areaId)) throw new HttpError("No puedes pedir para esa área", 403);
  const lineas = await validarLineas(dto.lineas);
  const pedido = await prisma.$transaction(async (tx) => {
    const actual = await bloquear(tx, id);
    exigirEditable(actual, actor);
    await tx.pedidoLocalLinea.deleteMany({ where: { pedidoId: id } });
    // Si lo pasan a otra área, toma el siguiente número de esa área
    const numeroArea = actual.areaId === dto.areaId ? actual.numeroArea : await siguienteNumeroArea(tx, dto.areaId);
    return tx.pedidoLocal.update({
      where: { id },
      data: { areaId: dto.areaId, numeroArea, nota: dto.nota || null, lineas: { create: lineas.map(({ proveedorId: _p, ...l }) => l) } },
      include: incluir,
    });
  });
  return presentar(pedido, actor);
}

// El aviso «pedido por aprobar» deja de sonar cuando ya no hay nada por aprobar
// (se revisó todo o lo canceló quien lo hizo), aunque nadie lo haya abierto.
async function cerrarAvisosPorAprobar(pedidoId: string) {
  try {
    const avisos = await prisma.notificacion.findMany({ where: { tipo: "PEDIDO_LOCAL_NUEVO", enlace: `/pedidos-locales/${pedidoId}`, leida: false }, select: { userId: true } });
    if (avisos.length === 0) return;
    await prisma.notificacion.updateMany({ where: { tipo: "PEDIDO_LOCAL_NUEVO", enlace: `/pedidos-locales/${pedidoId}`, leida: false }, data: { leida: true } });
    emitirAUsuarios(avisos.map((a) => a.userId), "notificacion:nueva");
  } catch {
    // no es crítico
  }
}

export async function cancelar(actor: Actor, id: string) {
  await exigirUso(actor);
  const pedido = await prisma.$transaction(async (tx) => {
    const actual = await bloquear(tx, id);
    exigirEditable(actual, actor);
    return tx.pedidoLocal.update({ where: { id }, data: { canceladoAt: new Date() }, include: incluir });
  });
  await cerrarAvisosPorAprobar(id);
  return presentar(pedido, actor);
}

export async function revisar(actor: Actor, id: string, dto: RevisionDTO) {
  const c = await exigirUso(actor);
  if (!c.puedeAprobar) throw new HttpError("No puedes aprobar pedidos", 403);
  const ahora = new Date();

  const { pedido, aprobadas, rechazadas } = await prisma.$transaction(async (tx) => {
    const actual = await bloquear(tx, id);
    if (actual.canceladoAt) throw new HttpError("El pedido fue cancelado por quien lo hizo", 409);
    const porId = new Map(actual.lineas.map((l) => [l.id, l]));
    const idsProveedor = [...new Set(dto.lineas.filter((r) => r.accion === "APROBAR" && r.proveedorId).map((r) => r.proveedorId!))];
    if (idsProveedor.length) {
      const existen = await tx.proveedor.count({ where: { id: { in: idsProveedor } } });
      if (existen !== idsProveedor.length) throw new HttpError("El proveedor elegido ya no existe", 400);
    }
    let aprobadas = 0;
    let rechazadas = 0;
    for (const r of dto.lineas) {
      const linea = porId.get(r.id);
      if (!linea) throw new HttpError("Una línea no pertenece a este pedido", 400);
      if (linea.estado !== "PENDIENTE") throw new HttpError(`"${linea.descripcion}" ya fue revisada`, 409);
      if (r.accion === "APROBAR") {
        const cant = r.cantidad ?? Number(linea.cantidad);
        if (cant > Number(linea.cantidad)) throw new HttpError(`"${linea.descripcion}": no se puede aprobar más de lo pedido`);
        await tx.pedidoLocalLinea.update({
          where: { id: linea.id },
          data: { estado: "APROBADA", cantidadAprobada: new Prisma.Decimal(cant), motivo: r.motivo || null, proveedorId: r.proveedorId ?? null, revisadoPorId: actor.id, revisadoAt: ahora },
        });
        aprobadas++;
      } else {
        if (!r.motivo || r.motivo.length < 3) throw new HttpError(`"${linea.descripcion}": escribe el motivo del rechazo`);
        await tx.pedidoLocalLinea.update({
          where: { id: linea.id },
          data: { estado: "RECHAZADA", cantidadAprobada: null, motivo: r.motivo, revisadoPorId: actor.id, revisadoAt: ahora },
        });
        rechazadas++;
      }
    }
    const pedido = await tx.pedidoLocal.findUniqueOrThrow({ where: { id }, include: incluir });
    return { pedido, aprobadas, rechazadas };
  });

  if (pedido.lineas.every((l) => l.estado !== "PENDIENTE")) await cerrarAvisosPorAprobar(id);
  await avisarCompradores(pedido, aprobadas, actor.id);

  if (pedido.solicitanteId !== actor.id) {
    const partes = [aprobadas ? `${aprobadas} aprobada${aprobadas === 1 ? "" : "s"}` : "", rechazadas ? `${rechazadas} rechazada${rechazadas === 1 ? "" : "s"}` : ""].filter(Boolean);
    await notificar([
      {
        userId: pedido.solicitanteId,
        tipo: "PEDIDO_LOCAL_REVISADO",
        titulo: `Tu pedido ${codigoPedido(pedido)} fue revisado`,
        mensaje: `${partes.join(" y ")}.`,
        enlace: `/pedidos-locales/${pedido.id}`,
      },
    ]);
  }
  return presentar(pedido, actor);
}

export async function cerrarLinea(actor: Actor, lineaId: string, motivo: string) {
  const c = await exigirUso(actor);
  if (!c.puedeAprobar) throw new HttpError("No puedes aprobar pedidos", 403);
  motivo = motivo.trim();
  if (motivo.length < 3) throw new HttpError("Escribe por qué no se comprará");
  const linea = await prisma.pedidoLocalLinea.findUnique({ where: { id: lineaId }, select: { pedidoId: true } });
  if (!linea) throw new HttpError("Línea no encontrada", 404);

  const pedido = await prisma.$transaction(async (tx) => {
    const actual = await bloquear(tx, linea.pedidoId);
    await tx.$queryRaw`SELECT id FROM "PedidoLocalLinea" WHERE id = ${lineaId} FOR UPDATE`;
    const l = actual.lineas.find((x) => x.id === lineaId)!;
    if (l.estado !== "APROBADA") throw new HttpError("Solo se puede cerrar algo que estaba aprobado", 409);
    const comprado = r2(l.asignaciones.reduce((a, x) => a + Number(x.cantidad), 0));
    if (comprado <= 0) {
      await tx.pedidoLocalLinea.update({
        where: { id: lineaId },
        data: { estado: "CERRADA", motivo, revisadoPorId: actor.id, revisadoAt: new Date() },
      });
    } else {
      // Ya se compró una parte: lo que faltaba no se comprará (queda aprobado lo comprado)
      if (comprado >= Number(l.cantidadAprobada ?? 0) - 0.0001) throw new HttpError("Ya se compró todo lo aprobado: no hay nada que cerrar", 409);
      await tx.pedidoLocalLinea.update({
        where: { id: lineaId },
        data: { cantidadAprobada: new Prisma.Decimal(comprado), motivo: `Lo que faltaba no se comprará: ${motivo}`, revisadoPorId: actor.id, revisadoAt: new Date() },
      });
    }
    return tx.pedidoLocal.findUniqueOrThrow({ where: { id: linea.pedidoId }, include: incluir });
  });

  if (pedido.solicitanteId !== actor.id) {
    const l = pedido.lineas.find((x) => x.id === lineaId)!;
    await notificar([
      {
        userId: pedido.solicitanteId,
        tipo: "PEDIDO_LOCAL_CERRADO",
        titulo: `Pedido ${codigoPedido(pedido)}: algo no se comprará`,
        mensaje: `"${l.descripcion}": ${motivo}`,
        enlace: `/pedidos-locales/${pedido.id}`,
      },
    ]);
  }
  return presentar(pedido, actor);
}

// Anula lo aprobado que todavía no se compró (ej.: al cotizar salió muy caro o el proveedor no tiene stock).
// Sin "elegidas" anula todo lo que falta; con "elegidas", solo esas líneas y, si se indica, solo esa cantidad.
// Lo ya comprado o puesto en una solicitud de pago se respeta. Un solo aviso a quien pidió.
export async function cerrarPedido(actor: Actor, pedidoId: string, motivo: string, elegidas?: { lineaId: string; cantidad?: number | undefined }[]) {
  const c = await exigirUso(actor);
  if (!c.puedeAprobar) throw new HttpError("No puedes aprobar pedidos", 403);
  motivo = motivo.trim();
  if (motivo.length < 3) throw new HttpError("Escribe por qué no se comprará");

  const resumen: string[] = [];
  const pedido = await prisma.$transaction(async (tx) => {
    const actual = await bloquear(tx, pedidoId);
    if (actual.canceladoAt) throw new HttpError("El pedido ya está cancelado", 409);
    const ahora = new Date();
    const mapa = elegidas ? new Map(elegidas.map((e) => [e.lineaId, e.cantidad])) : null;
    if (mapa) {
      for (const id of mapa.keys()) if (!actual.lineas.some((l) => l.id === id)) throw new HttpError("Una de las líneas no es de este pedido", 400);
    }
    for (const l of actual.lineas) {
      if (mapa && !mapa.has(l.id)) continue;
      if (l.estado !== "APROBADA") {
        if (mapa) throw new HttpError(`"${l.descripcion}" ya no está aprobado: no se puede anular`, 409);
        continue;
      }
      const aprobada = Number(l.cantidadAprobada ?? 0);
      const asignado = r2(l.asignaciones.reduce((a, x) => a + Number(x.cantidad), 0));
      const falta = r2(Math.max(0, aprobada - asignado));
      if (falta <= 0) {
        if (mapa) throw new HttpError(`"${l.descripcion}": ya se compró todo lo aprobado, no hay nada que anular`, 409);
        continue;
      }
      const pedida = mapa?.get(l.id);
      const anular = pedida == null ? falta : r2(pedida);
      if (anular > falta + 0.0001) throw new HttpError(`"${l.descripcion}": solo se puede anular hasta ${falta} (lo demás ya se compró o está en una solicitud de pago)`, 409);
      const nueva = r2(aprobada - anular);
      if (nueva <= 0.0001) {
        await tx.pedidoLocalLinea.update({ where: { id: l.id }, data: { estado: "CERRADA", motivo, revisadoPorId: actor.id, revisadoAt: ahora } });
        resumen.push(`${l.descripcion} (todo)`);
      } else {
        await tx.pedidoLocalLinea.update({
          where: { id: l.id },
          data: { cantidadAprobada: new Prisma.Decimal(nueva), motivo: `Se anularon ${anular} de lo aprobado: ${motivo}`, revisadoPorId: actor.id, revisadoAt: ahora },
        });
        resumen.push(`${l.descripcion} (${anular} de ${aprobada})`);
      }
    }
    if (resumen.length === 0) throw new HttpError("No hay nada que anular: todo lo aprobado ya se compró o está en una solicitud de pago", 409);
    return tx.pedidoLocal.findUniqueOrThrow({ where: { id: pedidoId }, include: incluir });
  });

  if (pedido.solicitanteId !== actor.id) {
    await notificar([
      {
        userId: pedido.solicitanteId,
        tipo: "PEDIDO_LOCAL_CERRADO",
        titulo: `Pedido ${codigoPedido(pedido)}: algo no se comprará`,
        mensaje: `${resumen.join("; ")}. Motivo: ${motivo}`.slice(0, 480),
        enlace: `/pedidos-locales/${pedido.id}`,
      },
    ]);
  }
  return presentar(pedido, actor);
}

// Líneas aprobadas que todavía falta comprar: de aquí elige quien arma la solicitud
// de pago. Con excluirSolicitudId, lo ya puesto en esa solicitud vuelve a contar como libre.
// empresa: de cuál empresa (MARTE por defecto). paraCotizar: deja fuera lo que ya tiene una cotización aprobada.
export async function porComprar(q: { q?: string | undefined; excluirSolicitudId?: string | undefined; empresa?: string | undefined; paraCotizar?: boolean | undefined }) {
  const texto = q.q?.trim();
  const numero = texto ? Number(texto.replace(/\D/g, "")) : NaN;
  const lineas = await prisma.pedidoLocalLinea.findMany({
    where: {
      estado: "APROBADA",
      pedido: { canceladoAt: null, empresa: q.empresa === "EMUSA" ? "EMUSA" : "MARTE" },
      ...(q.paraCotizar ? { cotizaciones: { none: { cotizacion: { aprobadaAt: { not: null } } } } } : {}),
      ...(texto
        ? {
            OR: [
              { descripcion: { contains: texto, mode: "insensitive" } },
              { pedido: { area: { nombre: { contains: texto, mode: "insensitive" } } } },
              { pedido: { solicitante: { nombre: { contains: texto, mode: "insensitive" } } } },
              { proveedor: { nombre: { contains: texto, mode: "insensitive" } } },
              { pedido: { area: { codigo: { contains: texto.split(/[\s/]/)[0] ?? texto, mode: "insensitive" } } } },
              ...(Number.isInteger(numero) && numero > 0 && numero < 1_000_000 ? [{ pedido: { numeroArea: numero } }] : []),
            ],
          }
        : {}),
    },
    include: {
      producto: { select: { id: true, codigo: true, nombre: true, unidad: true } },
      proveedor: { select: { id: true, nombre: true } },
      pedido: { select: { id: true, numero: true, numeroArea: true, creadoEn: true, area: { select: { id: true, nombre: true, codigo: true } }, solicitante: { select: { id: true, nombre: true } } } },
      asignaciones: {
        where: { ...asignacionVigente, ...(q.excluirSolicitudId ? { NOT: { solicitudItem: { solicitudId: q.excluirSolicitudId } } } : {}) },
        select: { cantidad: true },
      },
      cotizaciones: { select: { cotizacion: { select: { numero: true, anio: true, proveedorId: true } } }, orderBy: { cotizacion: { createdAt: "asc" } } },
    },
    orderBy: [{ pedido: { creadoEn: "asc" } }, { orden: "asc" }],
    take: 500,
  });
  return lineas
    .map((l) => {
      const aprobada = Number(l.cantidadAprobada ?? 0);
      const comprado = r2(l.asignaciones.reduce((a, x) => a + Number(x.cantidad), 0));
      return {
        id: l.id,
        descripcion: l.descripcion,
        unidad: l.unidad,
        producto: l.producto,
        proveedor: l.proveedor,
        // Cotizaciones en las que ya se pidió esta línea (para no cotizar dos veces)
        cotizada: l.cotizaciones.map((c) => ({ numero: c.cotizacion.numero, anio: c.cotizacion.anio, proveedorId: c.cotizacion.proveedorId })),
        aprobada,
        comprado,
        libre: r2(aprobada - comprado),
        proveedorSugerido: l.proveedorSugerido,
        precioSugerido: l.precioSugerido == null ? null : Number(l.precioSugerido),
        pedido: { id: l.pedido.id, numero: l.pedido.numero, codigo: codigoPedido(l.pedido), creadoEn: l.pedido.creadoEn.toISOString(), area: l.pedido.area, solicitante: l.pedido.solicitante },
      };
    })
    .filter((l) => l.libre > 0);
}

// Proveedores para elegir al aprobar (no exige permisos de Logística: basta poder aprobar)
export async function buscarProveedores(actor: Actor, texto: string | undefined) {
  const c = await exigirUso(actor);
  if (!c.puedeAprobar && !c.puedeCotizar) throw new HttpError("No tienes permiso para esto", 403);
  const q = texto?.trim();
  return prisma.proveedor.findMany({
    where: q ? { OR: [{ nombre: { contains: q, mode: "insensitive" } }, { nit: { contains: q, mode: "insensitive" } }] } : {},
    select: { id: true, nombre: true, nit: true },
    orderBy: { nombre: "asc" },
    take: 30,
  });
}

// Proveedor nuevo desde la pantalla de aprobar (si ya existe uno igual, se usa ese)
export async function crearProveedor(actor: Actor, dto: { nombre: string; nit?: string | null | undefined }) {
  const c = await exigirUso(actor);
  if (!c.puedeAprobar && !c.puedeCotizar) throw new HttpError("No tienes permiso para esto", 403);
  const nombre = dto.nombre.trim().replace(/\s+/g, " ");
  if (nombre.length < 2) throw new HttpError("Escribe el nombre del proveedor");
  const nit = dto.nit?.trim() || null;
  const igual = await prisma.proveedor.findFirst({
    where: { OR: [{ nombre: { equals: nombre, mode: "insensitive" } }, ...(nit ? [{ nit }] : [])] },
    select: { id: true, nombre: true, nit: true },
  });
  if (igual) return { ...igual, yaExistia: true };
  const nuevo = await prisma.proveedor.create({ data: { nombre, nit }, select: { id: true, nombre: true, nit: true } });
  return { ...nuevo, yaExistia: false };
}

// ── Cotizaciones: lo aprobado que se le pide cotizar a un proveedor ─────────
const incluirCotizacion = {
  proveedor: { select: { id: true, nombre: true, nit: true, contacto: true, lugar: true } },
  creadoPor: { select: { id: true, nombre: true } },
  aprobadaPor: { select: { id: true, nombre: true } },
  lineas: { orderBy: { orden: "asc" as const } },
} satisfies Prisma.CotizacionPedidoLocalInclude;

function presentarCotizacion(c: Prisma.CotizacionPedidoLocalGetPayload<{ include: typeof incluirCotizacion }>) {
  return {
    id: c.id,
    anio: c.anio,
    numero: c.numero,
    creadoEn: c.createdAt.toISOString(),
    nota: c.nota,
    empresa: c.empresa,
    proveedor: c.proveedor,
    creadoPor: c.creadoPor,
    aprobada: c.aprobadaAt != null,
    aprobadaEn: c.aprobadaAt?.toISOString() ?? null,
    aprobadaPor: c.aprobadaPor,
    lineas: c.lineas.map((l) => ({ id: l.id, orden: l.orden, descripcion: l.descripcion, unidad: l.unidad, cantidad: Number(l.cantidad), precioUnit: l.precioUnit == null ? null : Number(l.precioUnit), pedidoLineaId: l.pedidoLineaId })),
  };
}

// Guarda lo que cobra el proveedor por unidad (a mano o leído de su proforma). Vacío = sin precio.
export async function guardarPreciosCotizacion(actor: Actor, id: string, precios: { lineaId: string; precioUnit: number | null }[]) {
  const c = await contextoInterno(actor);
  if (!c.puedeCotizar) throw new HttpError("No tienes permiso para cotizar", 403);
  const cot = await prisma.cotizacionPedidoLocal.findUnique({ where: { id }, include: { lineas: { select: { id: true } } } });
  if (!cot) throw new HttpError("Cotización no encontrada", 404);
  const propias = new Set(cot.lineas.map((l) => l.id));
  if (precios.some((p) => !propias.has(p.lineaId))) throw new HttpError("Una de las líneas no es de esta cotización", 400);
  await prisma.$transaction(
    precios.map((p) =>
      prisma.cotizacionPedidoLocalLinea.update({ where: { id: p.lineaId }, data: { precioUnit: p.precioUnit == null ? null : new Prisma.Decimal(p.precioUnit) } }),
    ),
  );
  return obtenerCotizacion(id);
}

export async function crearCotizacion(actor: Actor, dto: { proveedorId: number; lineaIds: string[]; nota?: string | null | undefined }) {
  const proveedor = await prisma.proveedor.findUnique({ where: { id: dto.proveedorId }, select: { id: true } });
  if (!proveedor) throw new HttpError("Proveedor no encontrado", 404);
  const ids = [...new Set(dto.lineaIds)];
  const lineas = await prisma.pedidoLocalLinea.findMany({
    where: { id: { in: ids } },
    include: {
      pedido: { select: { numero: true, canceladoAt: true, empresa: true } },
      asignaciones: { where: asignacionVigente, select: { cantidad: true } },
      cotizaciones: { where: { cotizacion: { aprobadaAt: { not: null } } }, select: { cotizacion: { select: { numero: true, anio: true } } } },
    },
  });
  if (lineas.length !== ids.length) throw new HttpError("Una de las cosas elegidas ya no existe", 400);
  const filas = lineas
    .sort((a, b) => a.pedido.numero - b.pedido.numero || a.orden - b.orden)
    .map((l) => {
      if (l.estado !== "APROBADA" || l.pedido.canceladoAt) throw new HttpError(`"${l.descripcion}" ya no está aprobado para comprar`, 409);
      const ya = l.cotizaciones[0]?.cotizacion;
      if (ya) throw new HttpError(`"${l.descripcion}" ya está en la cotización aprobada COT-${String(ya.numero).padStart(4, "0")}/${ya.anio}`, 409);
      const libre = r2(Number(l.cantidadAprobada ?? 0) - l.asignaciones.reduce((a, x) => a + Number(x.cantidad), 0));
      if (libre <= 0) throw new HttpError(`"${l.descripcion}" ya se compró completo`, 409);
      return { linea: l, libre };
    });
  if (filas.length === 0) throw new HttpError("Elige al menos una cosa para cotizar");
  const empresas = new Set(filas.map((f) => f.linea.pedido.empresa));
  if (empresas.size > 1) throw new HttpError("Una cotización no puede mezclar cosas de Marte y de EMUSA", 400);
  const empresa = filas[0]!.linea.pedido.empresa;

  const anio = new Date().getFullYear();
  for (let intento = 1; intento <= 5; intento += 1) {
    try {
      const creada = await prisma.$transaction(async (tx) => {
        // El primer número libre: el de una cotización eliminada se vuelve a usar
        const usados = new Set((await tx.cotizacionPedidoLocal.findMany({ where: { anio }, select: { numero: true } })).map((x) => x.numero));
        let numero = 1;
        while (usados.has(numero)) numero += 1;
        const cot = await tx.cotizacionPedidoLocal.create({
          data: {
            anio,
            numero,
            proveedorId: dto.proveedorId,
            empresa,
            creadoPorId: actor.id,
            nota: dto.nota?.trim() || null,
            lineas: { create: filas.map((f, i) => ({ orden: i + 1, pedidoLineaId: f.linea.id, descripcion: f.linea.descripcion, unidad: f.linea.unidad, cantidad: new Prisma.Decimal(f.libre) })) },
          },
          include: incluirCotizacion,
        });
        // Lo que no tenía proveedor queda a nombre de este (se ve como «Comprar a»)
        await tx.pedidoLocalLinea.updateMany({ where: { id: { in: filas.map((f) => f.linea.id) }, proveedorId: null }, data: { proveedorId: dto.proveedorId } });
        return cot;
      });
      return presentarCotizacion(creada);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && intento < 5) continue;
      throw error;
    }
  }
  throw new HttpError("No se pudo numerar la cotización, intenta de nuevo", 409);
}

export async function listarCotizaciones(q: { proveedorId?: number | undefined; empresa?: string | undefined }) {
  const lista = await prisma.cotizacionPedidoLocal.findMany({
    where: { ...(q.proveedorId ? { proveedorId: q.proveedorId } : {}), ...(q.empresa ? { empresa: q.empresa } : {}) },
    include: incluirCotizacion,
    orderBy: [{ anio: "desc" }, { numero: "desc" }],
    take: 100,
  });
  return lista.map(presentarCotizacion);
}

export async function obtenerCotizacion(id: string) {
  const c = await prisma.cotizacionPedidoLocal.findUnique({ where: { id }, include: incluirCotizacion });
  if (!c) throw new HttpError("Cotización no encontrada", 404);
  return presentarCotizacion(c);
}

// Cuánto de las líneas de una cotización ya está en solicitudes de pago vigentes
async function usoEnSolicitudes(pedidoLineaIds: string[]) {
  if (pedidoLineaIds.length === 0) return 0;
  return prisma.solicitudPagoAsignacion.count({ where: { pedidoLineaId: { in: pedidoLineaIds }, ...asignacionVigente } });
}

// Elige esta cotización entre las que se pidieron a varios proveedores: solo la aprobada pasa a la solicitud de pago
export async function aprobarCotizacion(actor: Actor, id: string) {
  const c = await contextoInterno(actor);
  if (!c.puedeAprobarCotizacion) throw new HttpError("No tienes permiso para aprobar cotizaciones", 403);
  const cot = await prisma.cotizacionPedidoLocal.findUnique({ where: { id }, include: incluirCotizacion });
  if (!cot) throw new HttpError("Cotización no encontrada", 404);
  if (cot.aprobadaAt) return presentarCotizacion(cot);
  const lineaIds = cot.lineas.flatMap((l) => (l.pedidoLineaId ? [l.pedidoLineaId] : []));
  const choque = await prisma.cotizacionPedidoLocalLinea.findFirst({
    where: { pedidoLineaId: { in: lineaIds }, cotizacion: { aprobadaAt: { not: null }, id: { not: id } } },
    select: { descripcion: true, cotizacion: { select: { numero: true, anio: true } } },
  });
  if (choque) {
    throw new HttpError(`"${choque.descripcion}" ya está en la cotización aprobada COT-${String(choque.cotizacion.numero).padStart(4, "0")}/${choque.cotizacion.anio}. Quítale la aprobación primero.`, 409);
  }
  const aprobada = await prisma.$transaction(async (tx) => {
    const r = await tx.cotizacionPedidoLocal.update({ where: { id }, data: { aprobadaAt: new Date(), aprobadaPorId: actor.id }, include: incluirCotizacion });
    // Lo que se va a comprar queda a nombre del proveedor aprobado
    await tx.pedidoLocalLinea.updateMany({ where: { id: { in: lineaIds } }, data: { proveedorId: cot.proveedorId } });
    return r;
  });
  return presentarCotizacion(aprobada);
}

export async function quitarAprobacionCotizacion(actor: Actor, id: string) {
  const c = await contextoInterno(actor);
  if (!c.puedeAprobarCotizacion) throw new HttpError("No tienes permiso para aprobar cotizaciones", 403);
  const cot = await prisma.cotizacionPedidoLocal.findUnique({ where: { id }, include: incluirCotizacion });
  if (!cot) throw new HttpError("Cotización no encontrada", 404);
  if (!cot.aprobadaAt) return presentarCotizacion(cot);
  if ((await usoEnSolicitudes(cot.lineas.flatMap((l) => (l.pedidoLineaId ? [l.pedidoLineaId] : [])))) > 0) {
    throw new HttpError("Ya se armó una solicitud de pago con esta cotización: anula primero esa solicitud", 409);
  }
  const r = await prisma.cotizacionPedidoLocal.update({ where: { id }, data: { aprobadaAt: null, aprobadaPorId: null }, include: incluirCotizacion });
  return presentarCotizacion(r);
}

export async function eliminarCotizacion(actor: Actor, id: string) {
  const c = await contextoInterno(actor);
  if (!c.puedeEliminarCotizacion) throw new HttpError("No tienes permiso para eliminar cotizaciones", 403);
  const cot = await prisma.cotizacionPedidoLocal.findUnique({ where: { id }, include: { lineas: { select: { pedidoLineaId: true } } } });
  if (!cot) throw new HttpError("Cotización no encontrada", 404);
  if (cot.aprobadaAt && (await usoEnSolicitudes(cot.lineas.flatMap((l) => (l.pedidoLineaId ? [l.pedidoLineaId] : [])))) > 0) {
    throw new HttpError("Ya se armó una solicitud de pago con esta cotización: anula primero esa solicitud", 409);
  }
  await prisma.cotizacionPedidoLocal.delete({ where: { id } });
  return { id };
}

export const pedidosLocalesService = { contexto, catalogo, crear, listar, obtener, editar, cancelar, revisar, cerrarLinea, cerrarPedido, porComprar, buscarProveedores, crearProveedor, crearCotizacion, listarCotizaciones, obtenerCotizacion, aprobarCotizacion, quitarAprobacionCotizacion, eliminarCotizacion, guardarPreciosCotizacion };


// Todo lo aprobado en pedidos locales, una fila por cosa, con dónde está (aprobado, en solicitud, pagado,
// llegó a almacén o ya recogido). Lo usan almacén y compras para seguir lo que va a llegar: no depende de
// si ya se pagó o no.
export async function seguimientoGeneral(q: {
  q?: string | undefined;
  etapa?: string | undefined;
  empresa?: string | undefined;
  desde?: string | undefined;
  hasta?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}) {
  const where: Prisma.PedidoLocalLineaWhereInput = {
    estado: "APROBADA",
    cantidadAprobada: { gt: 0 },
    pedido: {
      canceladoAt: null,
      ...(q.empresa ? { empresa: q.empresa } : {}),
      ...(q.desde || q.hasta
        ? { creadoEn: { ...(q.desde ? { gte: new Date(`${q.desde}T00:00:00-04:00`) } : {}), ...(q.hasta ? { lte: new Date(`${q.hasta}T23:59:59.999-04:00`) } : {}) } }
        : {}),
    },
  };
  const filas = await prisma.pedidoLocalLinea.findMany({
    where,
    orderBy: [{ pedido: { creadoEn: "desc" } }, { pedido: { numero: "desc" } }, { orden: "asc" }],
    include: {
      proveedor: { select: { id: true, nombre: true } },
      pedido: { select: { id: true, numero: true, numeroArea: true, empresa: true, creadoEn: true, area: { select: { nombre: true, codigo: true } }, solicitante: { select: { nombre: true } } } },
      asignaciones: {
        where: asignacionVigente,
        include: {
          solicitudItem: { select: { documento: true, solicitud: { select: { id: true, numero: true, mes: true, anio: true, estado: true, fechaPago: true, beneficiarioNombre: true, numeroFactura: true } } } },
          recepciones: {
            where: { recepcion: { OR: [{ compraId: null }, { compra: { estado: { not: "ANULADA" } } }] } },
            select: { cantidad: true, recogidoAt: true, recepcion: { select: { fechaLlegada: true } } },
          },
        },
      },
    },
  });

  const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const palabras = q.q ? norm(q.q.trim()).split(/\s+/).filter(Boolean) : [];
  let todas = filas.map((l) => {
    const seg = seguimientoLinea(l);
    const documentos = [...new Set(l.asignaciones.flatMap((a) => [a.solicitudItem.documento, a.solicitudItem.solicitud.numeroFactura]).flatMap((d) => (d ? d.split(",").map((x) => x.trim()) : [])).filter(Boolean))];
    const pagadoBeneficiario = l.asignaciones[0]?.solicitudItem.solicitud.beneficiarioNombre ?? null;
    return {
      lineaId: l.id,
      pedidoId: l.pedido.id,
      pedidoNumero: l.pedido.numero,
      pedidoCodigo: codigoPedido(l.pedido),
      proveedorSugerido: l.proveedorSugerido,
      precioSugerido: l.precioSugerido == null ? null : Number(l.precioSugerido),
      empresa: l.pedido.empresa,
      fecha: l.pedido.creadoEn.toISOString(),
      area: l.pedido.area.nombre,
      solicitante: l.pedido.solicitante.nombre,
      descripcion: l.descripcion,
      unidad: l.unidad,
      cantidad: Number(l.cantidadAprobada ?? 0),
      esServicio: l.esServicio,
      proveedor: l.proveedor?.nombre ?? pagadoBeneficiario,
      etapa: seg.etapa as Etapa,
      enCompra: seg.enCompra,
      pagado: seg.pagado,
      recibido: seg.recibido,
      recogido: seg.recogido,
      solicitudes: seg.solicitudes,
      documentos,
      ultimaLlegada: seg.ultimaLlegada,
    };
  });
  if (palabras.length) {
    todas = todas.filter((f) => {
      const texto = norm([f.descripcion, f.area, f.solicitante, f.proveedor ?? "", `n ${f.pedidoCodigo} ${f.pedidoNumero}`, f.proveedorSugerido ?? "", ...f.documentos, ...f.solicitudes.map((s) => `sol ${s.numero}`)].join(" "));
      return palabras.every((p) => texto.includes(p));
    });
  }
  const conteos: Record<Etapa, number> = { APROBADA: 0, EN_COMPRA: 0, EN_CAMINO: 0, EN_ALMACEN: 0, RECOGIDO: 0 };
  for (const f of todas) conteos[f.etapa] += 1;
  const total = todas.length;
  const visibles = q.etapa && (ETAPAS as readonly string[]).includes(q.etapa) ? todas.filter((f) => f.etapa === q.etapa) : todas;
  const limit = Math.min(200, Math.max(1, q.limit ?? 50));
  const page = Math.max(1, q.page ?? 1);
  return {
    data: visibles.slice((page - 1) * limit, page * limit),
    meta: { page, limit, total: visibles.length, totalPages: Math.max(1, Math.ceil(visibles.length / limit)) },
    conteos: { ...conteos, TODAS: total },
  };
}
