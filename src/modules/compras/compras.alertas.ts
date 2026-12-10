import { prisma } from "../../config/prisma.js";
import { emitirAUsuarios } from "../../config/socket.js";
import { logger } from "../../config/logger.js";
import { notificar } from "../notificaciones/notificaciones.service.js";
import { ROL_SUPERADMIN } from "../roles/permisos.catalogo.js";

export const RECURSO_ALERTA_INCOMPLETOS: [string, string] = ["inventario.recepcion", "alerta_incompletos"];

// Quiénes reciben el aviso de un pedido incompleto: ADMIN y los roles que tengan este permiso
// (se reparte en Roles y permisos → Recepción de compras).
export async function destinatariosAlertaIncompletos(excepto: number) {
  const roles = await prisma.rolPermiso.findMany({
    where: { recurso: RECURSO_ALERTA_INCOMPLETOS[0], accion: RECURSO_ALERTA_INCOMPLETOS[1], rol: { activo: true } },
    select: { rol: { select: { codigo: true } } },
  });
  const codigos = [ROL_SUPERADMIN, ...roles.map((r) => r.rol.codigo)];
  const usuarios = await prisma.user.findMany({
    where: { activo: true, role: { in: codigos }, id: { not: excepto } },
    select: { id: true },
  });
  return usuarios.map((u) => u.id);
}

interface CompraParaAlerta {
  id: string;
  proveedor: { nombre: string } | null;
  items: Array<{ cantidadPedida: unknown; cantidadRecibida: unknown; producto: { nombre: string; unidad?: string | null } }>;
}

const n = (v: unknown) => Number(v ?? 0);
const cant = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));

// Avisa al instante (campanita + pantalla abierta por websocket) que un pedido quedó incompleto.
// Nunca debe romper la recepción que lo origina.
export async function avisarCompraIncompleta(compra: CompraParaAlerta, recibioUserId: number, recibioNombre: string | null) {
  try {
    const faltan = compra.items
      .map((i) => ({ nombre: i.producto.nombre, falta: n(i.cantidadPedida) - n(i.cantidadRecibida), pedida: n(i.cantidadPedida), llego: n(i.cantidadRecibida) }))
      .filter((i) => i.falta > 0.000001);
    if (faltan.length === 0) return;
    const destinos = await destinatariosAlertaIncompletos(recibioUserId);
    if (destinos.length === 0) return;

    const proveedor = compra.proveedor?.nombre ?? "Proveedor";
    const resumen = faltan
      .slice(0, 3)
      .map((i) => `${i.nombre}: llegó ${cant(i.llego)} de ${cant(i.pedida)}`)
      .join(" · ");
    const mas = faltan.length > 3 ? ` y ${faltan.length - 3} más` : "";
    await notificar(
      destinos.map((userId) => ({
        userId,
        tipo: "COMPRA_INCOMPLETA",
        titulo: `Pedido incompleto de ${proveedor}`,
        mensaje: `${recibioNombre ?? "Almacén"} lo recibió y faltan ${faltan.length} ${faltan.length === 1 ? "cosa" : "cosas"}. ${resumen}${mas}.`,
        enlace: `/inventario/recepcion?pedido=${compra.id}`,
      })),
    );
    // Aviso inmediato en pantalla (además de la campanita)
    emitirAUsuarios(destinos, "compra:incompleta", { compraId: compra.id, proveedor, faltan: faltan.length });
  } catch (error) {
    logger.error({ error, compraId: compra.id }, "No se pudo avisar del pedido incompleto");
  }
}
