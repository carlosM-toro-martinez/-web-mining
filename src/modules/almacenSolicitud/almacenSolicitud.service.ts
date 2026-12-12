// Solicitudes de pago que recibe almacén.
//
// La solicitud describe lo comprado en texto libre. Quien recepciona identifica
// el producto; recién entonces (solo Marte) se crea la compra y se recibe con la
// lógica de siempre, así que stock, kardex y CPP no cambian de comportamiento.
// EMUSA queda registrada sin crear compra ni tocar stock.
import { Prisma } from "@prisma/client";
import { PARA_CODIGO, codigoPedido } from "../pedidosLocales/pedidosLocales.codigo.js";
import { prisma } from "../../config/prisma.js";
import { logger } from "../../config/logger.js";
import { HttpError } from "../../errors/http.error.js";
import { detectarPeriodo } from "../../utils/periodoRetroactivo.js";
import { comprasService } from "../compras/compras.service.js";
import { notificar } from "../notificaciones/notificaciones.service.js";
import type { RecepcionPedidosDTO, RecepcionSolicitudDTO } from "./almacenSolicitud.schema.js";

// Una llegada cuenta mientras su compra no se haya anulado
export const recepcionVigente = {
  OR: [{ compraId: null }, { compra: { estado: { not: "ANULADA" as const } } }],
} satisfies Prisma.RecepcionSolicitudWhereInput;

export async function tieneRecepciones(solicitudId: string) {
  return (await prisma.recepcionSolicitud.count({ where: { solicitudId, ...recepcionVigente } })) > 0;
}

const llegadaVigente = { recepcion: recepcionVigente } satisfies Prisma.RecepcionSolicitudLineaWhereInput;

const incluir = {
  proveedor: { select: { id: true, nombre: true } },
  items: {
    orderBy: { orden: "asc" },
    include: {
      asignaciones: {
        orderBy: [{ pedidoLinea: { pedido: { numero: "asc" } } }, { pedidoLinea: { orden: "asc" } }],
        include: {
          pedidoLinea: {
            select: {
              id: true,
              descripcion: true,
              unidad: true,
              producto: { select: { id: true, codigo: true, nombre: true, unidad: true } },
              pedido: { select: { id: true, numero: true, ...PARA_CODIGO, solicitante: { select: { nombre: true } } } },
            },
          },
          recepciones: { where: llegadaVigente, select: { cantidad: true, montoBs: true } },
        },
      },
    },
  },
  recepciones: {
    where: recepcionVigente,
    orderBy: { createdAt: "asc" },
    include: { lineas: { include: { producto: { select: { id: true, codigo: true, nombre: true, unidad: true } } } } },
  },
} satisfies Prisma.SolicitudPagoInclude;

type SolicitudAlmacen = Prisma.SolicitudPagoGetPayload<{ include: typeof incluir }>;

async function presentar(solicitudes: SolicitudAlmacen[]) {
  const usuarios = await prisma.user.findMany({
    where: {
      id: {
        in: [
          ...new Set([
            ...solicitudes.flatMap((s) => s.recepciones.map((r) => r.usuarioId)),
            ...solicitudes.flatMap((s) => s.recepciones.flatMap((r) => r.lineas.map((l) => l.recogidoPorId).filter((x): x is number => x != null))),
          ]),
        ],
      },
    },
    select: { id: true, nombre: true },
  });
  const nombre = new Map(usuarios.map((u) => [u.id, u.nombre]));
  // Productos cuyo código se anotó en la solicitud: se proponen al recibir
  const codigos = [...new Set(solicitudes.flatMap((s) => s.items.map((i) => i.referencia).filter((r): r is string => Boolean(r))))];
  const productos = codigos.length
    ? await prisma.producto.findMany({ where: { codigo: { in: codigos } }, select: { id: true, codigo: true, nombre: true, unidad: true } })
    : [];
  const porCodigo = new Map(productos.map((p) => [p.codigo, p]));

  return solicitudes.map((s) => {
    const lineas = s.recepciones.flatMap((r) => r.lineas);
    const items = s.items.map((item) => {
      const propias = lineas.filter((l) => l.solicitudItemId === item.id);
      return {
        id: item.id,
        orden: item.orden,
        descripcion: item.descripcion,
        cantidad: Number(item.cantidad),
        precioUnit: Number(item.precioUnit),
        total: Number(item.total),
        productoSugerido: (item.referencia && porCodigo.get(item.referencia)) || null,
        montoRecibido: Math.round(propias.reduce((a, l) => a + Number(l.montoBs), 0) * 100) / 100,
        completa: propias.some((l) => l.completa),
      };
    });
    // Solicitudes armadas con pedidos locales: se reciben por línea de pedido
    const lineasPedido = s.items.flatMap((item) =>
      item.asignaciones.map((a) => {
        const cantidad = Number(a.cantidad);
        const recibido = r2(a.recepciones.reduce((x, l) => x + Number(l.cantidad), 0));
        return {
          id: a.id,
          solicitudItemId: item.id,
          documento: item.documento,
          descripcion: a.pedidoLinea.descripcion,
          unidad: a.pedidoLinea.unidad,
          productoSugerido: a.pedidoLinea.producto,
          cantidad,
          montoBs: Number(a.montoBs),
          recibido,
          pendiente: r2(Math.max(0, cantidad - recibido)),
          pedido: { id: a.pedidoLinea.pedido.id, numero: a.pedidoLinea.pedido.numero, codigo: codigoPedido(a.pedidoLinea.pedido), area: a.pedidoLinea.pedido.area.nombre, solicitante: a.pedidoLinea.pedido.solicitante.nombre },
        };
      }),
    );
    const conPedidos = lineasPedido.length > 0;
    const llegadaPedidos = lineasPedido.every((l) => l.pendiente <= 0)
      ? ("COMPLETA" as const)
      : lineasPedido.some((l) => l.recibido > 0)
        ? ("PARCIAL" as const)
        : ("PENDIENTE" as const);
    // Lo que llegó de pedidos y el área todavía no se llevó
    const porRecoger = s.recepciones.flatMap((r) => r.lineas).filter((l) => l.asignacionId && !l.recogidoAt && Number(l.cantidad) > 0).length;
    return {
      conPedidos,
      lineasPedido,
      porRecoger,
      id: s.id,
      empresa: s.empresa,
      numero: s.numero,
      mes: s.mes,
      anio: s.anio,
      fecha: s.fecha,
      estado: s.estado,
      proveedor: s.proveedor?.nombre ?? s.beneficiarioNombre,
      total: Number(s.total),
      tipoDocumento: s.tipoDocumento,
      numeroFactura: s.numeroFactura,
      informeUso: s.informeUso,
      llegada: conPedidos
        ? llegadaPedidos
        : items.every((i) => i.completa) ? ("COMPLETA" as const) : items.some((i) => i.montoRecibido > 0 || i.completa) ? ("PARCIAL" as const) : ("PENDIENTE" as const),
      items,
      recepciones: s.recepciones.map((r) => ({
        id: r.id,
        fecha: r.fechaLlegada,
        yaCargado: r.yaCargado,
        compraId: r.compraId,
        usuario: nombre.get(r.usuarioId) ?? "",
        nota: r.nota,
        lineas: r.lineas.map((l) => ({
          id: l.id,
          asignacionId: l.asignacionId,
          recogidoAt: l.recogidoAt?.toISOString() ?? null,
          recogidoPor: l.recogidoPorId ? (nombre.get(l.recogidoPorId) ?? "") : null,
          recogidoNota: l.recogidoNota,
          solicitudItemId: l.solicitudItemId,
          codigo: l.producto?.codigo ?? null,
          descripcion: l.producto?.nombre ?? l.descripcion,
          unidad: l.producto?.unidad ?? l.unidad,
          cantidad: Number(l.cantidad),
          montoBs: Number(l.montoBs),
          noIngresa: l.noIngresa,
        })),
      })),
    };
  });
}

const r2 = (n: number) => Math.round(n * 100) / 100;

async function esConPedidos(tx: Prisma.TransactionClient, solicitudId: string) {
  return (await tx.solicitudPagoAsignacion.count({ where: { solicitudItem: { solicitudId } } })) > 0;
}

// Crea la compra de lo recibido y la recibe (stock, kardex y CPP como siempre).
// Si no se puede crear, se borra la recepción para poder reintentar.
async function ingresarAStock(
  solicitud: { id: string; numero: number; mes: number; anio: number; proveedorId: number | null; tipoDocumento: string | null; numeroFactura: string | null; estadoEntrega: "PENDIENTE" | "EN_EJECUCION" | "COMPLETADO" },
  recepcionId: string,
  compraItems: Array<{ productoId: number; cantidadPedida: number; precioUnit: number; totalBs: number }>,
  opciones: { fechaLlegada: Date; tieneIva: boolean; esGasEspecial: boolean },
  userId: number,
) {
  let compraId: string;
  let advertencia: string | null = null;
  try {
    const documento = solicitud.tipoDocumento as "FACTURA" | "RECIBO" | "SIN_DOCUMENTO" | null;
    const compra = await comprasService.createCompra(
      {
        proveedorId: solicitud.proveedorId!,
        items: compraItems,
        observacion: `Solicitud de pago Nº ${solicitud.numero} (${solicitud.mes}/${solicitud.anio})`,
        fechaOperacion: opciones.fechaLlegada,
        tieneIva: opciones.tieneIva,
        esGasEspecial: opciones.tieneIva ? opciones.esGasEspecial : null,
        ...(documento === "SIN_DOCUMENTO" ? { tipoDocumento: documento } : {}),
        ...(documento && documento !== "SIN_DOCUMENTO" && solicitud.numeroFactura ? { tipoDocumento: documento, numeroFactura: solicitud.numeroFactura } : {}),
      },
      userId,
    );
    compraId = compra.id;
    await prisma.recepcionSolicitud.update({ where: { id: recepcionId }, data: { compraId } });
  } catch (error) {
    await prisma.recepcionSolicitud.delete({ where: { id: recepcionId } });
    await prisma.solicitudPago.update({ where: { id: solicitud.id }, data: { estadoEntrega: solicitud.estadoEntrega } });
    throw error;
  }
  try {
    const creada = await prisma.compra.findUniqueOrThrow({ where: { id: compraId }, include: { items: true } });
    await comprasService.recibirCompra(
      compraId,
      { cantidadesRecibidas: Object.fromEntries(creada.items.map((i) => [i.id, Number(i.cantidadPedida)])) },
      userId,
    );
  } catch (error) {
    logger.error({ error, compraId, solicitudId: solicitud.id }, "La compra de la solicitud quedó sin recibir");
    advertencia = "La compra se creó pero no terminó de ingresar a stock. Complétala desde Recepción de compras (pestaña Por recibir).";
  }
  return { compraId, advertencia };
}

// Las ligadas a mano a un pedido existente ya se reciben por ese pedido
const deAlmacen = {
  paraAlmacen: true,
  estado: { not: "ANULADA" as const },
  compraId: null,
} satisfies Prisma.SolicitudPagoWhereInput;

export const almacenSolicitudService = {
  async listar(empresa: string, todas: boolean) {
    const solicitudes = await prisma.solicitudPago.findMany({
      where: { ...deAlmacen, empresa },
      orderBy: [{ fecha: "desc" }, { numero: "desc" }],
      include: incluir,
    });
    const lista = await presentar(solicitudes);
    return todas ? lista : lista.filter((s) => s.llegada !== "COMPLETA" || s.porRecoger > 0);
  },

  // Deshace una llegada que no creó compra (EMUSA, o líneas que no ingresan).
  // Las que sí crearon compra se revierten anulando esa compra, que devuelve el stock.
  async deshacer(recepcionId: string, userId: number) {
    const recepcion = await prisma.recepcionSolicitud.findUnique({ where: { id: recepcionId }, include: { lineas: true } });
    if (!recepcion) throw new HttpError("Recepción no encontrada", 404);
    if (recepcion.compraId) throw new HttpError("Esta llegada entró a stock: anula su compra en Recepción de compras", 409);
    if (recepcion.lineas.some((l) => l.recogidoAt)) throw new HttpError("Parte de esta llegada ya se marcó como recogida: quita primero esa marca", 409);
    await prisma.recepcionSolicitud.delete({ where: { id: recepcionId } });
    const quedan = await tieneRecepciones(recepcion.solicitudId);
    await prisma.solicitudPago.update({ where: { id: recepcion.solicitudId }, data: { estadoEntrega: quedan ? "EN_EJECUCION" : "PENDIENTE" } });
    await prisma.log.create({
      data: {
        usuarioId: userId,
        accion: "DESHACER_RECEPCION_SOLICITUD",
        data: {
          solicitudId: recepcion.solicitudId,
          lineas: recepcion.lineas.map((l) => ({ descripcion: l.descripcion, cantidad: Number(l.cantidad), montoBs: Number(l.montoBs) })),
        },
      },
    });
    return { id: recepcionId };
  },

  // La compra ya se había cargado en almacén (vales históricos, pedido directo…):
  // se cierra lo pendiente sin crear compra ni sumar stock.
  async marcarYaCargado(id: string, nota: string | null, userId: number) {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "SolicitudPago" WHERE "id" = ${id} FOR UPDATE`;
      const solicitud = await tx.solicitudPago.findFirst({
        where: { id, ...deAlmacen },
        include: { items: true, recepciones: { where: recepcionVigente, include: { lineas: true } } },
      });
      if (!solicitud) throw new HttpError("La solicitud no está disponible para almacén (puede estar anulada)", 404);
      if (await esConPedidos(tx, id)) throw new HttpError("Esta solicitud se armó con pedidos locales: registra la llegada de cada línea", 409);
      const completos = new Set(solicitud.recepciones.flatMap((r) => r.lineas).filter((l) => l.completa).map((l) => l.solicitudItemId));
      const pendientes = solicitud.items.filter((i) => !completos.has(i.id));
      if (pendientes.length === 0) throw new HttpError("Esta solicitud ya no tiene nada pendiente", 409);
      await tx.recepcionSolicitud.create({
        data: {
          clienteId: `ya-cargado-${id}-${Date.now()}`,
          solicitudId: id,
          usuarioId: userId,
          yaCargado: true,
          nota,
          lineas: { create: pendientes.map((i) => ({ solicitudItem: { connect: { id: i.id } }, descripcion: i.descripcion, completa: true })) },
        },
      });
      await tx.solicitudPago.update({ where: { id }, data: { estadoEntrega: "COMPLETADO" } });
    });
    await prisma.log.create({ data: { usuarioId: userId, accion: "SOLICITUD_YA_CARGADA_EN_ALMACEN", data: { solicitudId: id, nota } } });
    return { id };
  },

  async recibir(id: string, data: RecepcionSolicitudDTO, userId: number, puedeIngresarStock: boolean) {
    const repetida = await prisma.recepcionSolicitud.findUnique({ where: { clienteId: data.clienteId } });
    if (repetida) return { repetida: true, compraId: repetida.compraId, advertencia: null };

    // Se valida antes de registrar nada: ni fechas futuras ni meses ya cerrados
    const hoy = new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);
    if (data.fecha && data.fecha > hoy) throw new HttpError("La fecha de llegada no puede ser futura", 400);
    const fechaLlegada = new Date(`${data.fecha ?? hoy}T12:00:00.000Z`);

    const { solicitud, recepcionId, compraItems } = await prisma.$transaction(async (tx) => {
      // Una recepción a la vez por solicitud: dos personas no pueden recibir lo mismo a la par
      await tx.$queryRaw`SELECT "id" FROM "SolicitudPago" WHERE "id" = ${id} FOR UPDATE`;
      const solicitud = await tx.solicitudPago.findFirst({
        where: { id, ...deAlmacen },
        include: { items: true, recepciones: { where: recepcionVigente, include: { lineas: true } } },
      });
      if (!solicitud) throw new HttpError("La solicitud no está disponible para almacén (puede estar anulada)", 404);
      if (await esConPedidos(tx, id)) throw new HttpError("Esta solicitud se armó con pedidos locales: registra la llegada de cada línea", 409);
      const esMarte = solicitud.empresa === "MARTE";
      if (esMarte && !solicitud.proveedorId) throw new HttpError("La solicitud no tiene proveedor: complétala antes de recibir", 409);

      const previas = solicitud.recepciones.flatMap((r) => r.lineas);
      const ahora = new Map<string, number>();
      const compraItems: Array<{ productoId: number; cantidadPedida: number; precioUnit: number; totalBs: number }> = [];
      const lineas: Prisma.RecepcionSolicitudLineaCreateWithoutRecepcionInput[] = [];

      for (const linea of data.lineas) {
        const item = solicitud.items.find((i) => i.id === linea.solicitudItemId);
        if (!item) throw new HttpError("La solicitud cambió: vuelve a abrirla", 409);
        const anteriores = previas.filter((l) => l.solicitudItemId === item.id);
        if (anteriores.some((l) => l.completa)) throw new HttpError(`"${item.descripcion}" ya llegó completo`, 409);

        let producto: { id: number; nombre: string; unidad: string } | null = null;
        if (!linea.noIngresa) {
          if (linea.cantidad <= 0) throw new HttpError(`Falta la cantidad de "${item.descripcion}"`, 400);
          if (esMarte) {
            if (!linea.productoId) throw new HttpError(`Elige el producto de "${item.descripcion}"`, 400);
            producto = await tx.producto.findUnique({ where: { id: linea.productoId }, select: { id: true, nombre: true, unidad: true } });
            if (!producto) throw new HttpError("Producto no encontrado", 404);
            if (linea.montoBs <= 0) throw new HttpError(`Falta el monto en Bs de "${producto.nombre}"`, 400);
            compraItems.push({
              productoId: producto.id,
              cantidadPedida: linea.cantidad,
              precioUnit: Number((linea.montoBs / linea.cantidad).toFixed(6)),
              totalBs: linea.montoBs,
            });
          }
          const suma = anteriores.reduce((a, l) => a + Number(l.montoBs), 0) + (ahora.get(item.id) ?? 0) + linea.montoBs;
          if (suma > Number(item.total) + 0.01) {
            throw new HttpError(`Lo recibido de "${item.descripcion}" (Bs ${suma.toFixed(2)}) supera lo pedido (Bs ${Number(item.total).toFixed(2)})`, 409);
          }
          ahora.set(item.id, (ahora.get(item.id) ?? 0) + linea.montoBs);
        }

        lineas.push({
          solicitudItem: { connect: { id: item.id } },
          ...(producto ? { producto: { connect: { id: producto.id } } } : {}),
          descripcion: linea.descripcion?.trim() || producto?.nombre || item.descripcion,
          unidad: producto?.unidad ?? (linea.unidad?.trim() || null),
          cantidad: linea.noIngresa ? 0 : linea.cantidad,
          montoBs: linea.noIngresa ? 0 : linea.montoBs,
          completa: linea.noIngresa || linea.completa,
          noIngresa: linea.noIngresa,
        });
      }

      // "Llegó todo" vale para la línea de la solicitud aunque se haya dividido en varios productos
      const completos = new Set(data.lineas.filter((l) => l.completa || l.noIngresa).map((l) => l.solicitudItemId));
      if (esMarte && compraItems.length > 0) {
        if (!puedeIngresarStock) {
          throw new HttpError("Todavía no está habilitado ingresar a stock lo de solicitudes de pago (permiso en Roles y permisos)", 403);
        }
        await detectarPeriodo(fechaLlegada);
      }

      const recepcion = await tx.recepcionSolicitud.create({
        data: {
          fechaLlegada,
          clienteId: data.clienteId,
          solicitudId: id,
          usuarioId: userId,
          nota: data.nota?.trim() || null,
          lineas: { create: lineas },
        },
      });

      const todoLlego = solicitud.items.every((i) => completos.has(i.id) || previas.some((l) => l.solicitudItemId === i.id && l.completa));
      await tx.solicitudPago.update({ where: { id }, data: { estadoEntrega: todoLlego ? "COMPLETADO" : "EN_EJECUCION" } });
      return { solicitud, recepcionId: recepcion.id, compraItems };
    });

    let compraId: string | null = null;
    let advertencia: string | null = null;
    if (solicitud.empresa === "MARTE" && compraItems.length > 0) {
      ({ compraId, advertencia } = await ingresarAStock(solicitud, recepcionId, compraItems, { fechaLlegada, tieneIva: data.tieneIva, esGasEspecial: data.esGasEspecial }, userId));
    }

    await prisma.log.create({
      data: { usuarioId: userId, accion: "RECIBIR_SOLICITUD_PAGO", data: { solicitudId: id, recepcionId, compraId } },
    });
    return { repetida: false, compraId, advertencia };
  },

  // Llegada de lo comprado con pedidos locales, línea por línea. Por ahora es
  // informativa (no cambia el stock); con sumarStock y el permiso de ingresar
  // a stock crea la compra como cualquier otra recepción.
  async recibirPedidos(id: string, data: RecepcionPedidosDTO, userId: number, puedeIngresarStock: boolean) {
    const repetida = await prisma.recepcionSolicitud.findUnique({ where: { clienteId: data.clienteId } });
    if (repetida) return { repetida: true, compraId: repetida.compraId, advertencia: null };

    const hoy = new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);
    if (data.fecha && data.fecha > hoy) throw new HttpError("La fecha de llegada no puede ser futura", 400);
    const fechaLlegada = new Date(`${data.fecha ?? hoy}T12:00:00.000Z`);
    if (data.sumarStock && !puedeIngresarStock) {
      throw new HttpError("Todavía no está habilitado ingresar a stock lo de solicitudes de pago (permiso en Roles y permisos)", 403);
    }

    const { solicitud, recepcionId, compraItems, avisos } = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "SolicitudPago" WHERE "id" = ${id} FOR UPDATE`;
      const solicitud = await tx.solicitudPago.findFirst({
        where: { id, ...deAlmacen },
        include: {
          items: {
            include: {
              asignaciones: {
                include: {
                  pedidoLinea: { select: { descripcion: true, unidad: true, pedido: { select: { id: true, numero: true, solicitanteId: true, ...PARA_CODIGO } } } },
                  recepciones: { where: llegadaVigente, select: { cantidad: true, montoBs: true } },
                },
              },
            },
          },
        },
      });
      if (!solicitud) throw new HttpError("La solicitud no está disponible para almacén (puede estar anulada)", 404);
      const asignaciones = new Map(solicitud.items.flatMap((i) => i.asignaciones.map((a) => [a.id, a] as const)));
      if (asignaciones.size === 0) throw new HttpError("Esta solicitud no tiene líneas de pedidos locales", 409);
      if (data.sumarStock) {
        if (!solicitud.proveedorId) throw new HttpError("La solicitud no tiene proveedor: complétala antes de recibir", 409);
        await detectarPeriodo(fechaLlegada);
      }

      const vistos = new Set<string>();
      const lineas: Prisma.RecepcionSolicitudLineaCreateWithoutRecepcionInput[] = [];
      const compraItems: Array<{ productoId: number; cantidadPedida: number; precioUnit: number; totalBs: number }> = [];
      const avisos = new Map<string, { numero: string; userId: number; cosas: string[] }>();

      for (const l of data.lineas) {
        const a = asignaciones.get(l.asignacionId);
        if (!a) throw new HttpError("La solicitud cambió: vuelve a abrirla", 409);
        if (vistos.has(a.id)) throw new HttpError(`"${a.pedidoLinea.descripcion}" está repetida`, 400);
        vistos.add(a.id);
        const total = Number(a.cantidad);
        const previo = r2(a.recepciones.reduce((x, r) => x + Number(r.cantidad), 0));
        const pendiente = r2(total - previo);
        if (pendiente <= 0) throw new HttpError(`"${a.pedidoLinea.descripcion}" ya llegó completo`, 409);
        if (l.cantidad > pendiente + 0.0001) throw new HttpError(`"${a.pedidoLinea.descripcion}": solo faltan ${pendiente} ${a.pedidoLinea.unidad}`, 409);

        // El monto sale de lo que se pagó por esa línea; al completar, lo que quede
        const montoPrevio = r2(a.recepciones.reduce((x, r) => x + Number(r.montoBs), 0));
        const completa = l.cantidad >= pendiente - 0.0001;
        const montoBs = completa ? r2(Number(a.montoBs) - montoPrevio) : r2((Number(a.montoBs) * l.cantidad) / total);

        let producto: { id: number; nombre: string; unidad: string } | null = null;
        if (l.productoId) {
          producto = await tx.producto.findUnique({ where: { id: l.productoId }, select: { id: true, nombre: true, unidad: true } });
          if (!producto) throw new HttpError("Producto no encontrado", 404);
        }
        if (data.sumarStock) {
          if (!producto) throw new HttpError(`Elige el producto de "${a.pedidoLinea.descripcion}" para sumarlo al stock`, 400);
          if (montoBs <= 0) throw new HttpError(`"${a.pedidoLinea.descripcion}" no tiene monto: corrige la solicitud de pago`, 409);
          compraItems.push({ productoId: producto.id, cantidadPedida: l.cantidad, precioUnit: Number((montoBs / l.cantidad).toFixed(6)), totalBs: montoBs });
        }
        lineas.push({
          solicitudItem: { connect: { id: a.solicitudItemId } },
          asignacion: { connect: { id: a.id } },
          ...(producto ? { producto: { connect: { id: producto.id } } } : {}),
          descripcion: a.pedidoLinea.descripcion,
          unidad: a.pedidoLinea.unidad,
          cantidad: l.cantidad,
          montoBs,
          completa,
        });
        const p = a.pedidoLinea.pedido;
        const aviso = avisos.get(p.id) ?? { numero: codigoPedido(p), userId: p.solicitanteId, cosas: [] };
        aviso.cosas.push(`${l.cantidad} ${a.pedidoLinea.unidad} ${a.pedidoLinea.descripcion}`);
        avisos.set(p.id, aviso);
      }

      const recepcion = await tx.recepcionSolicitud.create({
        data: {
          fechaLlegada,
          clienteId: data.clienteId,
          solicitudId: id,
          usuarioId: userId,
          // Sin sumar stock = solo se registra la llegada
          yaCargado: !data.sumarStock,
          nota: data.nota?.trim() || null,
          lineas: { create: lineas },
        },
      });
      const todoLlego = [...asignaciones.values()].every((a) => {
        const ahora = data.lineas.find((l) => l.asignacionId === a.id)?.cantidad ?? 0;
        return r2(a.recepciones.reduce((x, r) => x + Number(r.cantidad), 0) + ahora) >= Number(a.cantidad) - 0.0001;
      });
      await tx.solicitudPago.update({ where: { id }, data: { estadoEntrega: todoLlego ? "COMPLETADO" : "EN_EJECUCION" } });
      return { solicitud, recepcionId: recepcion.id, compraItems, avisos };
    });

    let compraId: string | null = null;
    let advertencia: string | null = null;
    if (data.sumarStock && compraItems.length > 0) {
      ({ compraId, advertencia } = await ingresarAStock(solicitud, recepcionId, compraItems, { fechaLlegada, tieneIva: data.tieneIva, esGasEspecial: data.esGasEspecial }, userId));
    }

    await notificar(
      [...avisos.entries()].map(([pedidoId, a]) => ({
        userId: a.userId,
        tipo: "PEDIDO_LOCAL_EN_ALMACEN",
        titulo: `Pedido ${a.numero}: ya llegó a almacén, puedes recogerlo`,
        mensaje: a.cosas.slice(0, 5).join(", ") + (a.cosas.length > 5 ? ` y ${a.cosas.length - 5} más` : ""),
        enlace: `/pedidos-locales/${pedidoId}`,
      })),
    );
    await prisma.log.create({
      data: { usuarioId: userId, accion: "RECIBIR_PEDIDOS_SOLICITUD_PAGO", data: { solicitudId: id, recepcionId, compraId, sumarStock: data.sumarStock } },
    });
    return { repetida: false, compraId, advertencia };
  },

  // Quien recibió marca que el área ya se lo llevó
  async marcarRecogido(lineaId: string, nota: string | null, userId: number) {
    const linea = await prisma.recepcionSolicitudLinea.findUnique({
      where: { id: lineaId },
      select: { id: true, asignacionId: true, recogidoAt: true, descripcion: true, asignacion: { select: { pedidoLinea: { select: { pedido: { select: { id: true, numero: true, solicitanteId: true, ...PARA_CODIGO } } } } } } },
    });
    if (!linea || !linea.asignacionId) throw new HttpError("Llegada no encontrada", 404);
    if (linea.recogidoAt) throw new HttpError("Ya estaba marcado como recogido", 409);
    await prisma.recepcionSolicitudLinea.update({ where: { id: lineaId }, data: { recogidoAt: new Date(), recogidoPorId: userId, recogidoNota: nota } });
    const pedido = linea.asignacion?.pedidoLinea.pedido;
    await prisma.log.create({ data: { usuarioId: userId, accion: "PEDIDO_LOCAL_RECOGIDO", data: { lineaId, pedidoId: pedido?.id ?? null, nota } } });
    if (pedido && pedido.solicitanteId !== userId) {
      await notificar([
        {
          userId: pedido.solicitanteId,
          tipo: "PEDIDO_LOCAL_RECOGIDO",
          titulo: `Pedido ${codigoPedido(pedido)}: entregado`,
          mensaje: `Almacén registró que se recogió "${linea.descripcion}".`,
          enlace: `/pedidos-locales/${pedido.id}`,
        },
      ]);
    }
    return { id: lineaId };
  },

  async deshacerRecogido(lineaId: string, userId: number) {
    const linea = await prisma.recepcionSolicitudLinea.findUnique({ where: { id: lineaId }, select: { recogidoAt: true } });
    if (!linea?.recogidoAt) throw new HttpError("No estaba marcado como recogido", 409);
    await prisma.recepcionSolicitudLinea.update({ where: { id: lineaId }, data: { recogidoAt: null, recogidoPorId: null, recogidoNota: null } });
    await prisma.log.create({ data: { usuarioId: userId, accion: "PEDIDO_LOCAL_RECOGIDO_DESHECHO", data: { lineaId } } });
    return { id: lineaId };
  },
};
