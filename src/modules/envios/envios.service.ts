// Envíos al campamento: quien manda los pedidos confirma qué sale y cuánto, y
// almacén confirma lo que llegó. No muestra precios ni mueve inventario.
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { HttpError } from "../../errors/http.error.js";
import { notificar } from "../notificaciones/notificaciones.service.js";
import { asignacionVigente } from "../pedidosLocales/pedidosLocales.compras.js";
import { codigoPedido } from "../pedidosLocales/pedidosLocales.codigo.js";
import { usuariosCon } from "./envios.avisos.js";
import type { CrearEnvioDTO, LlegadaEnvioDTO } from "./envios.schema.js";

const r2 = (n: number) => Math.round(n * 100) / 100;
const dia = (d: Date) => d.toISOString().slice(0, 10);
const hoyBolivia = () => dia(new Date(Date.now() - 4 * 3600_000));

const incluirLinea = {
  envios: { where: { envio: { anuladoAt: null } }, include: { envio: { select: { numero: true, fecha: true, chofer: true, llegadaAt: true } } } },
  asignaciones: {
    where: asignacionVigente,
    include: {
      solicitudItem: { select: { solicitud: { select: { numero: true, estado: true } } } },
      recepciones: {
        where: { recepcion: { OR: [{ compraId: null }, { compra: { estado: { not: "ANULADA" } } }] } },
        select: { cantidad: true, recogidoAt: true },
      },
    },
  },
  cotizaciones: { include: { cotizacion: { select: { numero: true, anio: true, aprobadaAt: true, proveedor: { select: { nombre: true } } } } } },
  proveedor: { select: { nombre: true } },
} satisfies Prisma.PedidoLocalLineaInclude;

type Linea = Prisma.PedidoLocalLineaGetPayload<{ include: typeof incluirLinea }>;

// Cuánto se mandó, cuánto llegó y cuánto falta mandar de una línea aprobada
function cuentas(l: Linea) {
  const aprobada = l.estado === "APROBADA" ? Number(l.cantidadAprobada ?? 0) : 0;
  let enCamino = 0;
  let llegoEnvios = 0;
  for (const e of l.envios) {
    if (e.envio.llegadaAt) llegoEnvios += Number(e.cantidadRecibida ?? 0);
    else enCamino += Number(e.cantidad);
  }
  // Lo registrado por el camino de siempre (Recepción de solicitudes) también cuenta, sin sumarlo dos veces
  const recepciones = l.asignaciones.flatMap((a) => a.recepciones);
  const recibido = r2(recepciones.reduce((s, x) => s + Number(x.cantidad), 0));
  const llego = r2(Math.max(llegoEnvios, recibido));
  const recogido = r2(recepciones.filter((x) => x.recogidoAt).reduce((s, x) => s + Number(x.cantidad), 0));
  const porEnviar = l.esServicio ? 0 : r2(Math.max(0, aprobada - llego - enCamino));
  return { aprobada, enCamino: r2(enCamino), llego, recogido, porEnviar };
}

function estadoLinea(l: Linea) {
  const c = cuentas(l);
  const pago = l.asignaciones.map((a) => a.solicitudItem.solicitud);
  const cotizacion = l.cotizaciones.map((x) => x.cotizacion).sort((a, b) => Number(!!b.aprobadaAt) - Number(!!a.aprobadaAt))[0];
  let paso: string;
  if (l.estado === "PENDIENTE") paso = "ESPERA_APROBACION";
  else if (l.estado === "RECHAZADA") paso = "RECHAZADO";
  else if (l.estado === "CERRADA") paso = "NO_SE_COMPRA";
  else if (l.esServicio) paso = "SERVICIO";
  else if (c.recogido >= c.aprobada && c.aprobada > 0) paso = "RECOGIDO";
  else if (c.porEnviar <= 0 && c.enCamino <= 0) paso = "LLEGO";
  else if (c.enCamino > 0) paso = "EN_CAMINO";
  else paso = "POR_ENVIAR";
  return {
    ...c,
    paso,
    motivo: l.motivo,
    proveedor: l.proveedor?.nombre ?? cotizacion?.proveedor.nombre ?? l.proveedorSugerido ?? null,
    cotizacion: cotizacion ? { codigo: `COT-${String(cotizacion.numero).padStart(4, "0")}/${cotizacion.anio}`, aprobada: !!cotizacion.aprobadaAt } : null,
    pago: pago.map((s) => ({ numero: s.numero, pagada: s.estado === "PAGADA" })),
  };
}

export async function resumen() {
  const [pedidos, envios] = await Promise.all([
    prisma.pedidoLocal.findMany({
      where: { empresa: "MARTE", canceladoAt: null },
      orderBy: { creadoEn: "desc" },
      take: 200,
      include: {
        area: { select: { nombre: true, codigo: true } },
        solicitante: { select: { nombre: true } },
        lineas: { orderBy: { orden: "asc" }, include: incluirLinea },
      },
    }),
    prisma.envio.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { lineas: { include: { pedidoLinea: { select: { pedido: { select: { numeroArea: true, creadoEn: true, area: { select: { codigo: true, nombre: true } } } } } } } } },
    }),
  ]);
  const ids = [...new Set(envios.flatMap((e) => [e.usuarioId, e.llegadaPorId]).filter((x): x is number => x != null))];
  const usuarios = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } });
  const nombre = new Map(usuarios.map((u) => [u.id, u.nombre]));

  return {
    pedidos: pedidos.map((p) => ({
      id: p.id,
      codigo: codigoPedido(p),
      area: p.area.nombre,
      solicitante: p.solicitante.nombre,
      fecha: dia(new Date(p.creadoEn.getTime() - 4 * 3600_000)),
      paraQue: p.nota,
      lineas: p.lineas.map((l) => ({ id: l.id, descripcion: l.descripcion, unidad: l.unidad, pedida: Number(l.cantidad), ...estadoLinea(l) })),
    })),
    envios: envios.map((e) => ({
      id: e.id,
      numero: e.numero,
      fecha: dia(e.fecha),
      chofer: e.chofer,
      placa: e.placa,
      nota: e.nota,
      enviadoPor: nombre.get(e.usuarioId) ?? "",
      anulado: !!e.anuladoAt,
      llegada: e.llegadaAt ? { fecha: e.llegadaAt.toISOString(), por: nombre.get(e.llegadaPorId!) ?? "", nota: e.llegadaNota } : null,
      lineas: e.lineas.map((l) => ({
        id: l.id,
        descripcion: l.descripcion,
        unidad: l.unidad,
        cantidad: Number(l.cantidad),
        recibida: l.cantidadRecibida == null ? null : Number(l.cantidadRecibida),
        pedido: l.pedidoLinea ? codigoPedido(l.pedidoLinea.pedido) : null,
        area: l.pedidoLinea?.pedido.area.nombre ?? null,
      })),
    })),
  };
}

export async function buscarProductos(q: string) {
  const palabras = q.trim().split(/\s+/).filter(Boolean).slice(0, 5);
  if (q.trim().length < 2) return [];
  return prisma.producto.findMany({
    where: { AND: palabras.map((p) => ({ nombre: { contains: p, mode: "insensitive" as const } })) },
    select: { id: true, nombre: true, unidad: true },
    orderBy: { nombre: "asc" },
    take: 8,
  });
}

// Un envío a la vez: dos personas no pueden mandar lo mismo
const bloquear = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('envios'))`;

export async function crear(dto: CrearEnvioDTO, userId: number) {
  if (dto.fecha > hoyBolivia()) throw new HttpError("La fecha de salida no puede ser futura", 400);
  const resultado = await prisma.$transaction(async (tx) => {
    await bloquear(tx);
    const ya = await tx.envio.findUnique({ where: { clienteId: dto.clienteId }, select: { id: true } });
    if (ya) return { id: ya.id, repetido: true as const, solicitantes: [] as number[], numero: 0 };

    const idsPedido = dto.lineas.map((l) => l.pedidoLineaId).filter((x): x is string => !!x);
    if (new Set(idsPedido).size !== idsPedido.length) throw new HttpError("Hay una línea repetida", 400);
    const lineasPedido = await tx.pedidoLocalLinea.findMany({
      where: { id: { in: idsPedido }, pedido: { canceladoAt: null, empresa: "MARTE" } },
      include: { ...incluirLinea, pedido: { select: { solicitanteId: true } } },
    });
    const porId = new Map(lineasPedido.map((l) => [l.id, l]));

    const lineas = dto.lineas.map((l) => {
      const cantidad = new Prisma.Decimal(l.cantidad.toFixed(2));
      if (l.pedidoLineaId) {
        const p = porId.get(l.pedidoLineaId);
        if (!p) throw new HttpError("Una de las cosas ya no está disponible: actualiza la pantalla", 409);
        const falta = cuentas(p).porEnviar;
        if (l.cantidad > falta + 0.0001) throw new HttpError(`De "${p.descripcion}" solo falta mandar ${falta} ${p.unidad}. Lo que va de más agrégalo como «otra cosa».`, 409);
        return { pedidoLineaId: p.id, productoId: p.productoId, descripcion: p.descripcion, unidad: p.unidad, cantidad };
      }
      const descripcion = l.descripcion?.trim();
      if (!descripcion) throw new HttpError("Escribe qué es la otra cosa que mandas", 400);
      return { pedidoLineaId: null, productoId: l.productoId ?? null, descripcion, unidad: l.unidad?.trim() || "UNIDAD", cantidad };
    });

    const envio = await tx.envio.create({
      data: {
        clienteId: dto.clienteId,
        fecha: new Date(`${dto.fecha}T00:00:00Z`),
        chofer: dto.chofer,
        placa: dto.placa?.trim().toUpperCase() || null,
        nota: dto.nota?.trim() || null,
        usuarioId: userId,
        lineas: { create: lineas },
      },
    });
    return { id: envio.id, numero: envio.numero, repetido: false as const, solicitantes: [...new Set(lineasPedido.map((l) => l.pedido.solicitanteId))] };
  });

  if (!resultado.repetido) {
    const reciben = await usuariosCon("recibir", userId);
    await notificar([
      ...reciben.map((u) => ({ userId: u, tipo: "ENVIO_EN_CAMINO", titulo: `Envío ${resultado.numero} en camino`, mensaje: `Lo lleva ${dto.chofer}. Confirma cuando llegue.`, enlace: "/envios" })),
      ...resultado.solicitantes
        .filter((u) => u !== userId && !reciben.includes(u))
        .map((u) => ({ userId: u, tipo: "ENVIO_EN_CAMINO", titulo: "Tu pedido va en camino", mensaje: `Envío ${resultado.numero}: lo lleva ${dto.chofer}.`, enlace: "/pedidos-locales" })),
    ]);
  }
  return { id: resultado.id };
}

export async function confirmarLlegada(id: string, dto: LlegadaEnvioDTO, userId: number) {
  const envio = await prisma.$transaction(async (tx) => {
    await bloquear(tx);
    const e = await tx.envio.findUnique({ where: { id }, include: { lineas: true } });
    if (!e) throw new HttpError("No existe ese envío", 404);
    if (e.anuladoAt) throw new HttpError("Ese envío fue anulado", 409);
    if (e.llegadaAt) throw new HttpError("La llegada de este envío ya estaba confirmada", 409);
    const recibidas = new Map(dto.lineas.map((l) => [l.id, l.cantidad]));
    if (e.lineas.some((l) => !recibidas.has(l.id))) throw new HttpError("Falta decir cuánto llegó de alguna línea", 400);
    const diferencias: string[] = [];
    for (const l of e.lineas) {
      const llego = recibidas.get(l.id)!;
      if (Math.abs(llego - Number(l.cantidad)) > 0.0001) diferencias.push(`${l.descripcion}: se mandó ${Number(l.cantidad)}, llegó ${llego}`);
      await tx.envioLinea.update({ where: { id: l.id }, data: { cantidadRecibida: new Prisma.Decimal(llego.toFixed(2)) } });
    }
    await tx.envio.update({ where: { id }, data: { llegadaAt: new Date(), llegadaPorId: userId, llegadaNota: dto.nota?.trim() || null } });
    return { numero: e.numero, usuarioId: e.usuarioId, diferencias };
  });
  if (envio.usuarioId !== userId) {
    await notificar([
      {
        userId: envio.usuarioId,
        tipo: "ENVIO_LLEGO",
        titulo: `Envío ${envio.numero} ${envio.diferencias.length ? "llegó con diferencias" : "llegó completo"}`,
        mensaje: envio.diferencias.join(" · ") || "Almacén confirmó la llegada.",
        enlace: "/envios",
      },
    ]);
  }
  return { id };
}

export async function anular(id: string, userId: number) {
  return prisma.$transaction(async (tx) => {
    await bloquear(tx);
    const e = await tx.envio.findUnique({ where: { id }, select: { anuladoAt: true, llegadaAt: true } });
    if (!e) throw new HttpError("No existe ese envío", 404);
    if (e.anuladoAt) throw new HttpError("Ya estaba anulado", 409);
    if (e.llegadaAt) throw new HttpError("Almacén ya confirmó la llegada: no se puede anular", 409);
    await tx.envio.update({ where: { id }, data: { anuladoAt: new Date(), anuladoPorId: userId } });
    return { id };
  });
}
