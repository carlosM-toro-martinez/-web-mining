// Código con que se ve cada pedido: «SIS 1/11-12-2026» = sigla del área, número que corre por área y fecha del pedido (hora de Bolivia).
import type { Prisma } from "@prisma/client";

// Lo que hay que traer de la base para poder armar el código
export const PARA_CODIGO = { numeroArea: true, creadoEn: true, area: { select: { codigo: true, nombre: true } } } as const;

type ConArea = { numeroArea: number; creadoEn: Date; area: { codigo: string | null; nombre: string } };

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

// Si el área aún no tiene sigla, se arma con las tres primeras letras del nombre
export function siglaArea(area: { codigo: string | null; nombre: string }): string {
  if (area.codigo) return area.codigo;
  return sinTildes(area.nombre).replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase() || "PED";
}

export function fechaBolivia(d: Date): string {
  const [a, m, dia] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/La_Paz" }).format(d).split("-");
  return `${dia}-${m}-${a}`;
}

export function codigoPedido(p: ConArea): string {
  return `${siglaArea(p.area)} ${p.numeroArea}/${fechaBolivia(p.creadoEn)}`;
}

// Siguiente número del área; se llama dentro de una transacción con el área bloqueada
export async function siguienteNumeroArea(tx: Prisma.TransactionClient, areaId: number): Promise<number> {
  await tx.$queryRaw`SELECT id FROM "AreaTrabajo" WHERE id = ${areaId} FOR UPDATE`;
  const max = await tx.pedidoLocal.aggregate({ where: { areaId }, _max: { numeroArea: true } });
  return (max._max.numeroArea ?? 0) + 1;
}

// Sigla libre para un área: la pedida, o la que sale del nombre; si ya la usa otra área se le agrega un número
export async function siglaLibre(prisma: { areaTrabajo: { findFirst: (a: { where: object; select: { id: true } }) => Promise<{ id: number } | null> } }, nombre: string, pedida?: string | null, excepto?: number): Promise<string> {
  const base = (pedida?.trim() ? pedida : siglaArea({ codigo: null, nombre })).replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 6) || "AREA";
  for (let n = 1; n < 100; n += 1) {
    const prueba = n === 1 ? base : `${base}${n}`;
    const usada = await prisma.areaTrabajo.findFirst({ where: { codigo: prueba, ...(excepto ? { id: { not: excepto } } : {}) }, select: { id: true } });
    if (!usada) return prueba;
    if (pedida?.trim()) throw new Error(`La sigla ${prueba} ya la usa otra área`);
  }
  return base;
}
