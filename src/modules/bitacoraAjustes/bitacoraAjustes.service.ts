import { randomUUID } from "node:crypto";
import { prisma } from "../../config/prisma.js";
import { HttpError } from "../../errors/http.error.js";

export const ACCION_AJUSTE = "AJUSTE_SALDO_MENSUAL";

export const bitacoraAjustesService = {
  async listar({ tipo, page, limit }: { tipo: "registrados" | "todos"; page: number; limit: number }) {
    // "todos" incluye también los ajustes automáticos antiguos (AJUSTE_CAMPOS_..., AJUSTE_TOTAL_...).
    const where = tipo === "todos" ? { accion: { startsWith: "AJUSTE_" } } : { accion: ACCION_AJUSTE };
    const [filas, total] = await Promise.all([
      prisma.log.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit }),
      prisma.log.count({ where }),
    ]);
    const ids = [...new Set(filas.map((f) => f.usuarioId).filter((id): id is number => id !== null))];
    const usuarios = new Map(
      (await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } })).map((u) => [u.id, u.nombre]),
    );
    return {
      items: filas.map((f) => ({
        id: f.id,
        fecha: f.createdAt,
        accion: f.accion,
        usuario: f.usuarioId !== null ? (usuarios.get(f.usuarioId) ?? null) : null,
        datos: f.data,
      })),
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  },

  async registrar(
    data: { anio: number; mes: number; productoCodigo?: string | undefined; motivo: string; detalle?: string | undefined },
    userId: number,
  ) {
    const usuario = await prisma.user.findUnique({ where: { id: userId }, select: { nombre: true } });
    if (data.productoCodigo) {
      const existe = await prisma.producto.findUnique({ where: { codigo: data.productoCodigo }, select: { id: true } });
      if (!existe) throw new HttpError(`No existe el producto ${data.productoCodigo}`, 404);
    }
    const fila = await prisma.log.create({
      data: {
        id: randomUUID(),
        usuarioId: userId,
        accion: ACCION_AJUSTE,
        data: {
          anio: data.anio,
          mes: data.mes,
          motivo: data.motivo,
          ...(data.productoCodigo ? { productoCodigo: data.productoCodigo } : {}),
          ...(data.detalle ? { detalle: data.detalle } : {}),
          realizadoPor: usuario?.nombre ?? null,
        },
      },
    });
    return { id: fila.id };
  },
};
