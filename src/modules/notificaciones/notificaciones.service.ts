import { prisma } from "../../config/prisma.js";
import { emitirAUsuarios } from "../../config/socket.js";

export interface NuevaNotificacion {
  userId: number;
  tipo: string;
  titulo: string;
  mensaje?: string | null;
  enlace?: string | null;
}

// Crea avisos para la campanita. Nunca debe romper la operación que los origina.
export async function notificar(items: NuevaNotificacion[]) {
  const validos = items.filter((n) => n.userId > 0);
  if (validos.length === 0) return;
  try {
    await prisma.notificacion.createMany({
      data: validos.map((n) => ({
        userId: n.userId,
        tipo: n.tipo,
        titulo: n.titulo.slice(0, 200),
        mensaje: n.mensaje?.slice(0, 1000) ?? null,
        enlace: n.enlace ?? null,
      })),
    });
    // La campanita y las pantallas abiertas se actualizan al instante
    emitirAUsuarios(validos.map((n) => n.userId), "notificacion:nueva", { tipos: [...new Set(validos.map((n) => n.tipo))] });
  } catch (error) {
    console.error("No se pudo crear la notificación", error);
  }
}

export async function listarNotificaciones(userId: number) {
  const [items, noLeidas] = await Promise.all([
    prisma.notificacion.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 40 }),
    prisma.notificacion.count({ where: { userId, leida: false } }),
  ]);
  return {
    noLeidas,
    items: items.map((n) => ({
      id: n.id,
      tipo: n.tipo,
      titulo: n.titulo,
      mensaje: n.mensaje,
      enlace: n.enlace,
      leida: n.leida,
      createdAt: n.createdAt.toISOString(),
    })),
  };
}

export async function marcarLeida(userId: number, id: number) {
  await prisma.notificacion.updateMany({ where: { id, userId }, data: { leida: true } });
}

export async function marcarTodasLeidas(userId: number) {
  await prisma.notificacion.updateMany({ where: { userId, leida: false }, data: { leida: true } });
}
