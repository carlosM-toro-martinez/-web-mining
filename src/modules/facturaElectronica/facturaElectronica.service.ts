import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { HttpError } from "../../errors/http.error.js";
import { leerFacturaXml } from "./facturaElectronica.parser.js";
import type { FacturaQueryDTO } from "./facturaElectronica.schema.js";

const soloDigitos = (nit: string | null | undefined) => (nit ?? "").replace(/\D/g, "");

// Campos que se devuelven en los listados (el XML y el PDF pesan: se piden aparte)
const seleccion = {
  id: true,
  cuf: true,
  nitEmisor: true,
  razonSocialEmisor: true,
  numeroFactura: true,
  fechaEmision: true,
  nitComprador: true,
  razonSocialComprador: true,
  montoTotal: true,
  codigoDocumentoSector: true,
  estado: true,
  anuladaAt: true,
  detalle: true,
  proveedorId: true,
  correoRecibidoAt: true,
  proveedor: { select: { id: true, nombre: true } },
} satisfies Prisma.FacturaElectronicaSelect;

// Inicio y fin de un día en hora de Bolivia (UTC-4)
const inicioDia = (iso: string) => new Date(`${iso}T00:00:00.000-04:00`);
const finDia = (iso: string) => new Date(`${iso}T23:59:59.999-04:00`);

async function proveedorPorNit(nit: string) {
  const digitos = soloDigitos(nit);
  if (!digitos) return null;
  const candidatos = await prisma.proveedor.findMany({ where: { nit: { contains: digitos } }, select: { id: true, nit: true } });
  return candidatos.find((p) => soloDigitos(p.nit) === digitos)?.id ?? null;
}

export const facturaElectronicaService = {
  // Guarda una factura leída del correo. Si ya estaba (mismo CUF) no hace nada.
  async registrarFactura(xml: string, pdf: Buffer | null, recibidoAt: Date | null) {
    const factura = leerFacturaXml(xml);
    const existente = await prisma.facturaElectronica.findUnique({ where: { cuf: factura.cuf }, select: { id: true } });
    if (existente) return { creada: false as const, cuf: factura.cuf };
    const anulacion = await prisma.facturaElectronicaAnulacion.findUnique({ where: { cuf: factura.cuf } });
    await prisma.facturaElectronica.create({
      data: {
        cuf: factura.cuf,
        nitEmisor: factura.nitEmisor,
        razonSocialEmisor: factura.razonSocialEmisor,
        numeroFactura: factura.numeroFactura,
        fechaEmision: factura.fechaEmision,
        nitComprador: factura.nitComprador,
        razonSocialComprador: factura.razonSocialComprador,
        montoTotal: factura.montoTotal,
        codigoDocumentoSector: factura.codigoDocumentoSector,
        detalle: factura.detalle as unknown as Prisma.InputJsonValue,
        xml,
        pdf: pdf ? new Uint8Array(pdf) : null,
        proveedorId: await proveedorPorNit(factura.nitEmisor),
        correoRecibidoAt: recibidoAt,
        ...(anulacion ? { estado: "ANULADA" as const, anuladaAt: anulacion.anuladaAt } : {}),
      },
    });
    return { creada: true as const, cuf: factura.cuf };
  },

  // Marca como anulada la factura con ese CUF; si todavía no llegó, deja el aviso guardado
  async registrarAnulacion(cuf: string, numeroFactura: number | null, fecha: Date) {
    await prisma.facturaElectronicaAnulacion.upsert({
      where: { cuf },
      create: { cuf, numeroFactura, anuladaAt: fecha },
      update: {},
    });
    const { count } = await prisma.facturaElectronica.updateMany({
      where: { cuf, estado: "VIGENTE" },
      data: { estado: "ANULADA", anuladaAt: fecha },
    });
    return { actualizadas: count };
  },

  // Facturas guardadas sin proveedor cuyo NIT ya existe entre los proveedores
  async vincularProveedores() {
    const sinProveedor = await prisma.facturaElectronica.findMany({ where: { proveedorId: null }, select: { id: true, nitEmisor: true } });
    let vinculadas = 0;
    for (const f of sinProveedor) {
      const proveedorId = await proveedorPorNit(f.nitEmisor);
      if (proveedorId) {
        await prisma.facturaElectronica.update({ where: { id: f.id }, data: { proveedorId } });
        vinculadas += 1;
      }
    }
    return vinculadas;
  },

  async listar(query: FacturaQueryDTO) {
    const where: Prisma.FacturaElectronicaWhereInput = {};
    const and: Prisma.FacturaElectronicaWhereInput[] = [];
    if (query.nit) where.nitEmisor = soloDigitos(query.nit);
    if (query.estado) where.estado = query.estado;
    if (query.compradorNit) where.nitComprador = soloDigitos(query.compradorNit);
    if (query.desde || query.hasta) {
      where.fechaEmision = {
        ...(query.desde ? { gte: inicioDia(query.desde) } : {}),
        ...(query.hasta ? { lte: finDia(query.hasta) } : {}),
      };
    }
    if (query.busqueda) {
      const t = { contains: query.busqueda, mode: "insensitive" as const };
      const n = Number(query.busqueda);
      and.push({
        OR: [
          { razonSocialEmisor: t },
          ...(soloDigitos(query.busqueda) ? [{ nitEmisor: { contains: soloDigitos(query.busqueda) } }] : []),
          { cuf: t },
          ...(Number.isInteger(n) ? [{ numeroFactura: n }] : []),
        ],
      });
    }
    if (and.length) where.AND = and;
    const orderBy: Prisma.FacturaElectronicaOrderByWithRelationInput[] = [{ fechaEmision: "desc" }, { numeroFactura: "desc" }];

    const [filas, total, vigentes] = await Promise.all([
      prisma.facturaElectronica.findMany({
        where,
        orderBy,
        select: { ...seleccion, pdf: false },
        ...(query.sinPaginar ? {} : { skip: ((query.page ?? 1) - 1) * (query.limit ?? 100), take: query.limit ?? 100 }),
      }),
      prisma.facturaElectronica.count({ where }),
      prisma.facturaElectronica.aggregate({ where: { ...where, estado: "VIGENTE" }, _sum: { montoTotal: true }, _count: { _all: true } }),
    ]);
    return {
      facturas: filas.map((f) => ({ ...f, montoTotal: Number(f.montoTotal) })),
      meta: {
        total,
        vigentes: vigentes._count._all,
        anuladas: total - vigentes._count._all,
        montoVigente: Number(vigentes._sum.montoTotal ?? 0),
      },
    };
  },

  // Un renglón por NIT de emisor: cuántas facturas, cuánto suman y cuántas se anularon
  async resumenPorEmisor(query: Pick<FacturaQueryDTO, "desde" | "hasta" | "busqueda">) {
    const fecha = query.desde || query.hasta
      ? { fechaEmision: { ...(query.desde ? { gte: inicioDia(query.desde) } : {}), ...(query.hasta ? { lte: finDia(query.hasta) } : {}) } }
      : {};
    const texto = query.busqueda
      ? {
          OR: [
            { razonSocialEmisor: { contains: query.busqueda, mode: "insensitive" as const } },
            ...(soloDigitos(query.busqueda) ? [{ nitEmisor: { contains: soloDigitos(query.busqueda) } }] : []),
          ],
        }
      : {};
    const grupos = await prisma.facturaElectronica.groupBy({
      by: ["nitEmisor", "estado"],
      where: { ...fecha, ...texto },
      _count: { _all: true },
      _sum: { montoTotal: true },
      _max: { fechaEmision: true },
    });
    const nombres = await prisma.facturaElectronica.findMany({
      where: { nitEmisor: { in: [...new Set(grupos.map((g) => g.nitEmisor))] } },
      distinct: ["nitEmisor"],
      orderBy: { fechaEmision: "desc" },
      select: { nitEmisor: true, razonSocialEmisor: true, proveedor: { select: { id: true, nombre: true } } },
    });
    const porNit = new Map<string, { nitEmisor: string; razonSocialEmisor: string; proveedor: { id: number; nombre: string } | null; vigentes: number; anuladas: number; montoVigente: number; ultima: Date | null }>();
    for (const n of nombres) {
      porNit.set(n.nitEmisor, { nitEmisor: n.nitEmisor, razonSocialEmisor: n.razonSocialEmisor, proveedor: n.proveedor, vigentes: 0, anuladas: 0, montoVigente: 0, ultima: null });
    }
    for (const g of grupos) {
      const fila = porNit.get(g.nitEmisor);
      if (!fila) continue;
      if (g.estado === "VIGENTE") {
        fila.vigentes = g._count._all;
        fila.montoVigente = Number(g._sum.montoTotal ?? 0);
      } else {
        fila.anuladas = g._count._all;
      }
      if (g._max.fechaEmision && (!fila.ultima || g._max.fechaEmision > fila.ultima)) fila.ultima = g._max.fechaEmision;
    }
    return [...porNit.values()].sort((a, b) => b.montoVigente - a.montoVigente);
  },

  async obtenerPdf(id: string) {
    const f = await prisma.facturaElectronica.findUnique({ where: { id }, select: { pdf: true, numeroFactura: true, nitEmisor: true } });
    if (!f) throw new HttpError("Factura no encontrada", 404);
    if (!f.pdf) throw new HttpError("Esta factura no trae PDF", 404);
    return { pdf: Buffer.from(f.pdf), nombre: `Factura-${f.nitEmisor}-${f.numeroFactura}.pdf` };
  },

  async estadoSync() {
    const s = await prisma.facturaCorreoSync.findUnique({ where: { id: 1 } });
    return {
      configurado: Boolean(process.env.FACTURAS_IMAP_USER && process.env.FACTURAS_IMAP_PASSWORD),
      ultimaSyncAt: s?.ultimaSyncAt ?? null,
      ultimoError: s?.ultimoError ?? null,
      total: await prisma.facturaElectronica.count(),
    };
  },
};
