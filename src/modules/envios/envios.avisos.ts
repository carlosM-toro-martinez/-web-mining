// Avisos de la campanita para los envíos.
import { prisma } from "../../config/prisma.js";
import { notificar } from "../notificaciones/notificaciones.service.js";

export const RECURSO_ENVIOS = "pedidosLocales.envios";

// Personas cuyo rol tiene esa acción (sin contar al administrador, para no llenarlo de avisos)
export async function usuariosCon(accion: string, excepto: number) {
  const usuarios = await prisma.user.findMany({
    where: { activo: true, id: { not: excepto }, role: { in: await rolesCon(accion) } },
    select: { id: true },
  });
  return usuarios.map((u) => u.id);
}

async function rolesCon(accion: string) {
  const filas = await prisma.rolPermiso.findMany({
    where: { recurso: RECURSO_ENVIOS, accion, rol: { activo: true } },
    select: { rol: { select: { codigo: true } } },
  });
  return filas.map((f) => f.rol.codigo);
}

export async function avisarPorEnviar(codigo: string, area: string, cosas: number, actorId: number) {
  try {
    const destinos = await usuariosCon("enviar", actorId);
    await notificar(
      destinos.map((userId) => ({
        userId,
        tipo: "ENVIO_PENDIENTE",
        titulo: `Pedido ${codigo} aprobado: hay que enviarlo`,
        mensaje: `${area}: ${cosas} ${cosas === 1 ? "cosa aprobada" : "cosas aprobadas"}.`,
        enlace: "/envios",
      })),
    );
  } catch (error) {
    console.error("No se pudo avisar a quien envía", error);
  }
}
