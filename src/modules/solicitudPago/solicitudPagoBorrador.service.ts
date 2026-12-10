import { prisma } from "../../config/prisma.js";
import { HttpError } from "../../errors/http.error.js";

const autor = { select: { id: true, nombre: true } } as const;

function presentar(b: { id: string; empresa: string; titulo: string | null; datos: unknown; updatedAt: Date; createdAt: Date; creadoPor: { id: number; nombre: string } }) {
  return { id: b.id, empresa: b.empresa, titulo: b.titulo, datos: b.datos, creadoEn: b.createdAt.toISOString(), actualizadoEn: b.updatedAt.toISOString(), creadoPor: b.creadoPor };
}

export const solicitudPagoBorradorService = {
  async listar(empresa: string) {
    const lista = await prisma.solicitudPagoBorrador.findMany({ where: { empresa }, orderBy: { updatedAt: "desc" }, take: 100, include: { creadoPor: autor } });
    return lista.map(presentar);
  },

  // Crea o actualiza: el formulario genera el id, así guardar dos veces no duplica el borrador
  async guardar(id: string, userId: number, dto: { empresa: string; titulo?: string | null; datos: Record<string, unknown> }) {
    const existente = await prisma.solicitudPagoBorrador.findUnique({ where: { id }, select: { empresa: true } });
    if (existente && existente.empresa !== dto.empresa) throw new HttpError("Ese borrador es de otra empresa", 409);
    const titulo = dto.titulo?.trim() || null;
    const datos = dto.datos as object;
    const guardado = existente
      ? await prisma.solicitudPagoBorrador.update({ where: { id }, data: { titulo, datos }, include: { creadoPor: autor } })
      : await prisma.solicitudPagoBorrador.create({ data: { id, empresa: dto.empresa, titulo, datos, creadoPorId: userId }, include: { creadoPor: autor } });
    return presentar(guardado);
  },

  async eliminar(id: string) {
    const existente = await prisma.solicitudPagoBorrador.findUnique({ where: { id }, select: { id: true } });
    if (!existente) return { id };
    await prisma.solicitudPagoBorrador.delete({ where: { id } });
    return { id };
  },
};
