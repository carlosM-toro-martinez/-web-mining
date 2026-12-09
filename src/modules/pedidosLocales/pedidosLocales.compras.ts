// Enlace entre pedidos locales y solicitudes de pago.
//
// Quien arma la solicitud elige qué parte de cada línea aprobada se compra con
// cada documento (factura o cotización) y cuánto cuesta. Una línea se puede
// partir entre varias solicitudes; nunca se compra más de lo aprobado. Las
// asignaciones de solicitudes anuladas no cuentan.
import { Prisma } from "@prisma/client";
import { HttpError } from "../../errors/http.error.js";

export interface AsignacionEntrada {
  pedidoLineaId: string;
  cantidad: number;
  montoBs: number;
}

export const asignacionVigente = {
  solicitudItem: { solicitud: { estado: { not: "ANULADA" as const } } },
} satisfies Prisma.SolicitudPagoAsignacionWhereInput;

const numeroPedido = (n: number) => `N° ${String(n).padStart(4, "0")}`;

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
  if (opciones.empresa !== "MARTE") throw new HttpError("Los pedidos locales son solo de Marte", 400);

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
      pedido: { select: { numero: true, canceladoAt: true } },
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
    const nombre = `"${linea.descripcion}" (pedido ${numeroPedido(linea.pedido.numero)})`;
    if (linea.pedido.canceladoAt) throw new HttpError(`${nombre}: el pedido fue cancelado`, 409);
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
