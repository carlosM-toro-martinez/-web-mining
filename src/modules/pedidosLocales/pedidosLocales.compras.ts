// Enlace entre pedidos locales y solicitudes de pago.
//
// Quien arma la solicitud elige qué parte de cada línea aprobada se compra con
// cada documento (factura o cotización) y cuánto cuesta. Una línea se puede
// partir entre varias solicitudes; nunca se compra más de lo aprobado. Las
// asignaciones de solicitudes anuladas no cuentan.
import { notificar } from "../notificaciones/notificaciones.service.js";
import { prisma } from "../../config/prisma.js";
import { Prisma } from "@prisma/client";
import { HttpError } from "../../errors/http.error.js";
import { PARA_CODIGO, codigoPedido } from "./pedidosLocales.codigo.js";

export interface AsignacionEntrada {
  pedidoLineaId: string;
  cantidad: number;
  montoBs: number;
}

export const asignacionVigente = {
  solicitudItem: { solicitud: { estado: { not: "ANULADA" as const } } },
} satisfies Prisma.SolicitudPagoAsignacionWhereInput;

// ¿Entre estas líneas de pedido hay algo físico que almacén deba recibir? Si todo es servicio, no.
export async function hayCosasParaAlmacen(lineaIds: string[]) {
  const ids = [...new Set(lineaIds)];
  if (ids.length === 0) return false;
  return (await prisma.pedidoLocalLinea.count({ where: { id: { in: ids }, esServicio: false } })) > 0;
}


// Valida las líneas de pedido que se van a pagar en una solicitud. Debe llamarse
// dentro de la transacción que guarda la solicitud: bloquea esas líneas para que
// dos solicitudes no compren a la vez lo mismo.
export async function validarAsignaciones(
  tx: Prisma.TransactionClient,
  opciones: { empresa: string; solicitudIdExcluir: string | null },
  items: Array<{ pedidos?: AsignacionEntrada[] | undefined }>,
) {
  const todas = items.flatMap((i) => i.pedidos ?? []);
  if (todas.length === 0) return new Map<string, { descripcion: string; unidad: string }>();

  items.forEach((item, indice) => {
    const ids = (item.pedidos ?? []).map((p) => p.pedidoLineaId);
    if (new Set(ids).size !== ids.length) throw new HttpError(`El ítem ${indice + 1} repite una línea de pedido`, 400);
  });

  const ids = [...new Set(todas.map((a) => a.pedidoLineaId))];
  await tx.$queryRaw`SELECT "id" FROM "PedidoLocalLinea" WHERE "id" IN (${Prisma.join(ids)}) FOR UPDATE`;
  const lineas = await tx.pedidoLocalLinea.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      descripcion: true,
      unidad: true,
      estado: true,
      cantidadAprobada: true,
      pedido: { select: { numero: true, canceladoAt: true, empresa: true, ...PARA_CODIGO } },
    },
  });
  const porId = new Map(lineas.map((l) => [l.id, l]));

  const previas = await tx.solicitudPagoAsignacion.groupBy({
    by: ["pedidoLineaId"],
    where: {
      pedidoLineaId: { in: ids },
      ...asignacionVigente,
      ...(opciones.solicitudIdExcluir ? { NOT: { solicitudItem: { solicitudId: opciones.solicitudIdExcluir } } } : {}),
    },
    _sum: { cantidad: true },
  });
  const yaAsignado = new Map(previas.map((p) => [p.pedidoLineaId, Number(p._sum.cantidad ?? 0)]));

  const pedidoAhora = new Map<string, number>();
  for (const a of todas) pedidoAhora.set(a.pedidoLineaId, (pedidoAhora.get(a.pedidoLineaId) ?? 0) + a.cantidad);

  for (const [id, cantidad] of pedidoAhora) {
    const linea = porId.get(id);
    if (!linea) throw new HttpError("Una línea de pedido ya no existe: vuelve a elegirla", 409);
    const nombre = `"${linea.descripcion}" (pedido ${codigoPedido(linea.pedido)})`;
    if (linea.pedido.canceladoAt) throw new HttpError(`${nombre}: el pedido fue cancelado`, 409);
    if (linea.pedido.empresa !== opciones.empresa) throw new HttpError(`${nombre}: es un pedido de ${linea.pedido.empresa}, y esta solicitud es de ${opciones.empresa}`, 409);
    if (linea.estado !== "APROBADA") throw new HttpError(`${nombre}: no está aprobada`, 409);
    const aprobada = Number(linea.cantidadAprobada ?? 0);
    const libre = Math.round((aprobada - (yaAsignado.get(id) ?? 0)) * 100) / 100;
    if (cantidad > libre + 0.0001) {
      throw new HttpError(
        libre <= 0
          ? `${nombre}: ya está todo comprado en otra solicitud`
          : `${nombre}: solo quedan ${libre} ${linea.unidad} por comprar (se aprobaron ${aprobada})`,
        409,
      );
    }
  }

  return new Map(lineas.map((l) => [l.id, { descripcion: l.descripcion, unidad: l.unidad }]));
}

// Descripción que se imprime para un documento armado con pedidos:
// los nombres separados por guiones, como en el formulario de papel
export function descripcionDocumento(nombres: string[]) {
  const unicos = [...new Set(nombres.map((n) => n.trim()).filter(Boolean))];
  return unicos.join(" - ").slice(0, 2000);
}

// Nº de ítem de un documento: sigue la numeración de la solicitud (1-9, 10-12, 13…)
export function referenciaDocumento(desde: number, cantidadLineas: number) {
  return cantidadLineas <= 1 ? String(desde) : `${desde}-${desde + cantidadLineas - 1}`;
}

// «Es todo lo que había»: si se compró menos de lo aprobado y el proveedor no tiene más,
// lo aprobado se deja en lo comprado y se le avisa a quien pidió.
export async function cerrarFaltantes(lineaIds: string[], userId: number) {
  const ids = [...new Set(lineaIds)];
  if (ids.length === 0) return;
  try {
    const avisos = new Map<string, { numero: string; userId: number; cosas: string[] }>();
    await prisma.$transaction(async (tx) => {
      for (const id of ids) {
        await tx.$queryRaw`SELECT id FROM "PedidoLocalLinea" WHERE id = ${id} FOR UPDATE`;
        const l = await tx.pedidoLocalLinea.findUnique({
          where: { id },
          include: { pedido: { select: { id: true, numero: true, solicitanteId: true, ...PARA_CODIGO } }, asignaciones: { where: asignacionVigente, select: { cantidad: true } } },
        });
        if (!l || l.estado !== "APROBADA") continue;
        const aprobada = Number(l.cantidadAprobada ?? 0);
        const comprado = Math.round(l.asignaciones.reduce((a, x) => a + Number(x.cantidad), 0) * 100) / 100;
        if (comprado <= 0 || comprado >= aprobada - 0.0001) continue;
        await tx.pedidoLocalLinea.update({
          where: { id },
          data: { cantidadAprobada: new Prisma.Decimal(comprado), motivo: `El proveedor no tenía más: se compra ${comprado} de ${aprobada}`, revisadoPorId: userId, revisadoAt: new Date() },
        });
        const previo = avisos.get(l.pedido.id) ?? { numero: codigoPedido(l.pedido), userId: l.pedido.solicitanteId, cosas: [] };
        previo.cosas.push(`"${l.descripcion}": solo se compra ${comprado} de ${aprobada} ${l.unidad}`);
        avisos.set(l.pedido.id, previo);
      }
    });
    await notificar(
      [...avisos.entries()].map(([pedidoId, a]) => ({
        userId: a.userId,
        tipo: "PEDIDO_LOCAL_CERRADO",
        titulo: `Pedido ${a.numero}: llegará incompleto`,
        mensaje: a.cosas.join(" · "),
        enlace: `/pedidos-locales/${pedidoId}`,
      })),
    );
  } catch (error) {
    console.error("No se pudo cerrar lo que faltaba", error);
  }
}
