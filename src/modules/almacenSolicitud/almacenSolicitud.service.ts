// Solicitudes de pago que recibe almacén.
//
// La solicitud describe lo comprado en texto libre. Quien recepciona identifica
// el producto; recién entonces (solo Marte) se crea la compra y se recibe con la
// lógica de siempre, así que stock, kardex y CPP no cambian de comportamiento.
// EMUSA queda registrada sin crear compra ni tocar stock.
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { logger } from "../../config/logger.js";
import { HttpError } from "../../errors/http.error.js";
import { detectarPeriodo } from "../../utils/periodoRetroactivo.js";
import { comprasService } from "../compras/compras.service.js";
import type { RecepcionSolicitudDTO } from "./almacenSolicitud.schema.js";

// Una llegada cuenta mientras su compra no se haya anulado
export const recepcionVigente = {
  OR: [{ compraId: null }, { compra: { estado: { not: "ANULADA" as const } } }],
} satisfies Prisma.RecepcionSolicitudWhereInput;

export async function tieneRecepciones(solicitudId: string) {
  return (await prisma.recepcionSolicitud.count({ where: { solicitudId, ...recepcionVigente } })) > 0;
}

const incluir = {
  proveedor: { select: { id: true, nombre: true } },
  items: { orderBy: { orden: "asc" } },
  recepciones: {
    where: recepcionVigente,
    orderBy: { createdAt: "asc" },
    include: { lineas: { include: { producto: { select: { id: true, codigo: true, nombre: true, unidad: true } } } } },
  },
} satisfies Prisma.SolicitudPagoInclude;

type SolicitudAlmacen = Prisma.SolicitudPagoGetPayload<{ include: typeof incluir }>;

async function presentar(solicitudes: SolicitudAlmacen[]) {
  const usuarios = await prisma.user.findMany({
    where: { id: { in: [...new Set(solicitudes.flatMap((s) => s.recepciones.map((r) => r.usuarioId)))] } },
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
    return {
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
      llegada: items.every((i) => i.completa) ? ("COMPLETA" as const) : items.some((i) => i.montoRecibido > 0 || i.completa) ? ("PARCIAL" as const) : ("PENDIENTE" as const),
      items,
      recepciones: s.recepciones.map((r) => ({
        id: r.id,
        fecha: r.fechaLlegada,
        yaCargado: r.yaCargado,
        compraId: r.compraId,
        usuario: nombre.get(r.usuarioId) ?? "",
        nota: r.nota,
        lineas: r.lineas.map((l) => ({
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
    return todas ? lista : lista.filter((s) => s.llegada !== "COMPLETA");
  },

  // Deshace una llegada que no creó compra (EMUSA, o líneas que no ingresan).
  // Las que sí crearon compra se revierten anulando esa compra, que devuelve el stock.
  async deshacer(recepcionId: string, userId: number) {
    const recepcion = await prisma.recepcionSolicitud.findUnique({ where: { id: recepcionId }, include: { lineas: true } });
    if (!recepcion) throw new HttpError("Recepción no encontrada", 404);
    if (recepcion.compraId) throw new HttpError("Esta llegada entró a stock: anula su compra en Recepción de compras", 409);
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
      try {
        const documento = solicitud.tipoDocumento;
        const compra = await comprasService.createCompra(
          {
            proveedorId: solicitud.proveedorId!,
            items: compraItems,
            observacion: `Solicitud de pago Nº ${solicitud.numero} (${solicitud.mes}/${solicitud.anio})`,
            fechaOperacion: fechaLlegada,
            tieneIva: data.tieneIva,
            esGasEspecial: data.tieneIva ? data.esGasEspecial : null,
            ...(documento === "SIN_DOCUMENTO" ? { tipoDocumento: documento } : {}),
            ...(documento && documento !== "SIN_DOCUMENTO" && solicitud.numeroFactura ? { tipoDocumento: documento, numeroFactura: solicitud.numeroFactura } : {}),
          },
          userId,
        );
        compraId = compra.id;
        await prisma.recepcionSolicitud.update({ where: { id: recepcionId }, data: { compraId } });
      } catch (error) {
        // No se llegó a crear la compra: se deshace el registro para poder reintentar
        await prisma.recepcionSolicitud.delete({ where: { id: recepcionId } });
        await prisma.solicitudPago.update({ where: { id }, data: { estadoEntrega: solicitud.estadoEntrega } });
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
        logger.error({ error, compraId, solicitudId: id }, "La compra de la solicitud quedó sin recibir");
        advertencia = "La compra se creó pero no terminó de ingresar a stock. Complétala desde Recepción de compras (pestaña Por recibir).";
      }
    }

    await prisma.log.create({
      data: { usuarioId: userId, accion: "RECIBIR_SOLICITUD_PAGO", data: { solicitudId: id, recepcionId, compraId } },
    });
    return { repetida: false, compraId, advertencia };
  },
};
