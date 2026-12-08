import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { assertCppMovilInactivo, esMesCppMovil } from "../../utils/cppMovil.js";
import { libroSiAplica, type LibroMes } from "../reportes/libroMensual.js";

type ProductoResult = {
  productoId: number;
  movimientosActualizados: number;
  cppFinal: string;
};

// ── TEMPORAL: precios CPP fijados a mano ─────────────────────────────────────────────────
// Corrección acordada con el cliente. El filtro 02-02-0047 arrastra un CPP de 435 desde oct-2025
// (se anuló una de las dos compras y el CPP no se recalculó): su valor real es 217,50 por pieza
// (3 piezas = Bs 652,50). Sin este ajuste, cada backfill de julio-2026 vuelve a valorar la salida
// del vale a 435 y el total de julio queda en -217,50 Bs.
// Cada backfill de ese producto y mes usa el CPP indicado en lugar del calculado.
// PENDIENTE: borrar esta entrada (y todo este bloque si queda vacío) cuando ya no haga falta.
const CPP_FIJADO: ReadonlyArray<{ codigo: string; anio: number; mes: number; cpp: string }> = [
  { codigo: "02-02-0047", anio: 2026, mes: 7, cpp: "217.5" },
  // Resaltadores 99-01-0024: julio ya está cerrado y no se toca. El inicial de agosto es Bs 117,68 por 22 piezas,
  // que no coincide con 22 × 6,4346; el valor real es 117,68 / 22 = 5,349091 por pieza.
  // Con 6,4346 el total de septiembre queda en -4,57.
  { codigo: "99-01-0024", anio: 2026, mes: 8, cpp: "5.349091" },
  { codigo: "99-01-0024", anio: 2026, mes: 9, cpp: "5.349091" },
];

async function procesarProductoMes(
  productoId: number,
  anio: number,
  mes: number,
  gasolinaId: number,
  dieselId: number,
  libro: LibroMes | null,
): Promise<{ movs: number; saldoActualizado: boolean; cppFinal: string }> {
  const saldo = await (prisma.saldoMensual.findUnique as any)({
    where: { productoId_anio_mes: { productoId, anio, mes } },
  });

  if (!saldo) return { movs: 0, saldoActualizado: false, cppFinal: "0" };

  // Ventana temporal del mes (UTC)
  const desde = new Date(Date.UTC(anio, mes - 1, 1));
  const hasta  = new Date(Date.UTC(mes === 12 ? anio + 1 : anio, mes === 12 ? 0 : mes, 1));

  const movimientos = await prisma.movimiento.findMany({
    where: {
      productoId,
      OR: [
        { esRetroactivo: false, createdAt: { gte: desde, lt: hasta } },
        { esRetroactivo: true,  periodoAnio: anio, periodoMes: mes  },
      ],
    },
    orderBy: [
      { esRetroactivo: "desc" },
      { createdAt: "asc" },
      { id: "asc" },
    ],
  });

  // Desde oct-2026 el CPP es el del libro (parte del valor registrado), igual que en los reportes.
  const cppLibro = libro?.productos.get(productoId)?.precio ?? 0;

  if (movimientos.length === 0) {
    // Sin movimientos el precio igual debe quedar en valor / cantidad.
    if (cppLibro > 0) {
      const precio = new Prisma.Decimal(cppLibro);
      await prisma.saldoMensual.update({
        where: { productoId_anio_mes: { productoId, anio, mes } },
        data: { precioUnitProm: precio, totalBsProm: new Prisma.Decimal(libro!.productos.get(productoId)!.final).div(100) },
      });
      return { movs: 0, saldoActualizado: true, cppFinal: precio.toFixed(6) };
    }
    return { movs: 0, saldoActualizado: false, cppFinal: "0" };
  }

  const entradaCompraIds = [
    ...new Set(
      movimientos
        .filter(m => m.tipo === "ENTRADA" && m.referencia === "COMPRA" && m.referenciaId != null)
        .map(m => m.referenciaId as string),
    ),
  ];

  const compraItemsBatch = entradaCompraIds.length > 0
    ? await prisma.compraItem.findMany({
        where: {
          compraId: { in: entradaCompraIds },
          productoId,
          cantidadRecibida: { gt: 0 },
          compra: { estado: { not: "ANULADA" } },
        },
        select: { compraId: true, precioUnit: true, cantidadRecibida: true, compra: { select: { tieneIva: true, esGasEspecial: true } } },
      })
    : [];

  const ciMap         = new Map(compraItemsBatch.map((ci: any) => [ci.compraId, Number(ci.precioUnit)]));
  const ciTieneIvaMap = new Map(compraItemsBatch.map((ci: any) => [ci.compraId, (ci.compra?.tieneIva ?? true) as boolean]));
  const ciEsGasMap    = new Map(compraItemsBatch.map((ci: any) => [ci.compraId, (ci.compra?.esGasEspecial ?? null) as boolean | null]));

  const hayCompras = ciMap.size > 0;

  // CPP inicial: fuente depende de si este mes tiene compras propias.
  let cppInicialVal: number;

  if (hayCompras) {
    const prevMes   = mes === 1 ? 12 : mes - 1;
    const prevAnio  = mes === 1 ? anio - 1 : anio;
    const saldoPrev = await (prisma.saldoMensual.findUnique as any)({
      where: { productoId_anio_mes: { productoId, anio: prevAnio, mes: prevMes } },
    });
    cppInicialVal =
      Number(saldoPrev?.precioUnitProm ?? 0) > 0 ? Number(saldoPrev.precioUnitProm) :
      Number(saldoPrev?.precioUnit    ?? 0) > 0 ? Number(saldoPrev.precioUnit)    :
      Number(saldo.precioUnit         ?? 0) > 0 ? Number(saldo.precioUnit)        : 0;
  } else {
    cppInicialVal =
      Number(saldo.precioUnit     ?? 0) > 0 ? Number(saldo.precioUnit)     :
      Number(saldo.precioUnitProm ?? 0) > 0 ? Number(saldo.precioUnitProm) : 0;
  }

  // ── PASO 1: CPP periódico — acumula TODAS las compras del período de una vez.
  // Se itera compraItemsBatch (no movimientos) para obtener el total correcto cuando
  // una misma compra tiene múltiples ítems para el mismo producto a distintos precios.
  // El orden cronológico de los movimientos no afecta este cálculo.
  let totalCompraSinIva = new Prisma.Decimal(0);
  let totalCompraQty    = new Prisma.Decimal(0);
  let lastPrecioSinIva: Prisma.Decimal | null = null;

  for (const ci of compraItemsBatch) {
    const tieneIva     = ((ci as any).compra?.tieneIva ?? true) as boolean;
    const esGas        = (ci as any).compra?.esGasEspecial ?? (productoId === gasolinaId || productoId === dieselId);
    const factor       = !tieneIva ? "1" : esGas ? "0.909" : "0.87";
    const precioSinIva = new Prisma.Decimal((ci as any).precioUnit).mul(factor);
    const qty         = new Prisma.Decimal((ci as any).cantidadRecibida);
    totalCompraSinIva = totalCompraSinIva.add(precioSinIva.mul(qty));
    totalCompraQty    = totalCompraQty.add(qty);
    lastPrecioSinIva  = precioSinIva;
  }

  const saldoInicialD = new Prisma.Decimal(saldo.saldoInicial ?? 0);
  const cppDecimal    = new Prisma.Decimal(cppInicialVal);
  const totalQperiodo = saldoInicialD.add(totalCompraQty);

  // CPP = (stockInicial × cppAnterior + Σ(qtyCopra × preciSinIva)) / (stockInicial + ΣqtyCompra)
  const cppCalculado = totalQperiodo.isZero()
    ? cppDecimal
    : saldoInicialD.mul(cppDecimal).add(totalCompraSinIva).div(totalQperiodo);

  // CPP fijado a mano (ver CPP_FIJADO): solo se consulta el código del producto si el mes tiene entradas.
  const fijadosMes = CPP_FIJADO.filter(f => f.anio === anio && f.mes === mes);
  let periodCPP = cppCalculado;
  if (fijadosMes.length > 0) {
    const prod = await prisma.producto.findUnique({ where: { id: productoId }, select: { codigo: true } });
    const fijado = fijadosMes.find(f => f.codigo === prod?.codigo);
    if (fijado) periodCPP = new Prisma.Decimal(fijado.cpp);
  }

  if (cppLibro > 0) periodCPP = new Prisma.Decimal(cppLibro);

  // ── PASO 2: Construir updates (cálculo matemático, sin tocar DB aún) ────────────────
  let currentStock    = saldoInicialD;
  let movActualizados = 0;
  const updates: Prisma.PrismaPromise<unknown>[] = [];

  for (const mov of movimientos) {
    const qty = new Prisma.Decimal(mov.cantidad);

    if (mov.tipo === "ENTRADA" && mov.referencia === "COMPRA" && !ciMap.has(mov.referenciaId as string)) {
      // Entrada de una compra anulada (o sin ítem recibido): su valor ya está guardado sin IVA.
      // Antes se le volvía a aplicar el factor de IVA en cada ejecución, reduciéndolo cada vez.
      const newStock = currentStock.add(qty);

      updates.push(prisma.movimiento.update({
        where: { id: mov.id },
        data: {
          saldoBs: newStock.isNegative() ? new Prisma.Decimal(0) : newStock.mul(periodCPP),
        },
      }));

      currentStock = newStock;
      movActualizados++;

    } else if (mov.tipo === "ENTRADA" && mov.referencia === "COMPRA") {
      const precioConIva = ciMap.get(mov.referenciaId as string) as number;
      const tieneIva     = ciTieneIvaMap.get(mov.referenciaId as string) ?? true;
      const esGas        = ciEsGasMap.get(mov.referenciaId as string) ?? (productoId === gasolinaId || productoId === dieselId);
      const factor       = !tieneIva ? "1" : esGas ? "0.909" : "0.87";
      const precioSinIva = new Prisma.Decimal(precioConIva).mul(factor);
      const newStock     = currentStock.add(qty);

      updates.push(prisma.movimiento.update({
        where: { id: mov.id },
        data: {
          precioUnit: precioSinIva,
          entradaBs:  precioSinIva.mul(qty),
          saldoBs:    newStock.isNegative() ? new Prisma.Decimal(0) : newStock.mul(periodCPP),
        },
      }));

      currentStock = newStock;
      movActualizados++;

    } else if (mov.tipo === "ENTRADA") {
      // ANULACION_VALE u otro: devuelve unidades al CPP periódico
      const newStock = currentStock.add(qty);

      updates.push(prisma.movimiento.update({
        where: { id: mov.id },
        data: {
          precioUnit: periodCPP,
          entradaBs:  periodCPP.mul(qty),
          saldoBs:    newStock.isNegative() ? new Prisma.Decimal(0) : newStock.mul(periodCPP),
        },
      }));

      currentStock = newStock;
      movActualizados++;

    } else if (mov.tipo === "SALIDA") {
      const newStock = currentStock.sub(qty);
      const saldoBs  = newStock.isNegative()
        ? new Prisma.Decimal(0)
        : newStock.mul(periodCPP);

      updates.push(prisma.movimiento.update({
        where: { id: mov.id },
        data: {
          precioUnit: periodCPP,
          salidaBs:   periodCPP.mul(qty),
          saldoBs,
        },
      }));

      currentStock = newStock;
      movActualizados++;
    }
  }

  // ── PASO 3: SaldoMensual incluido en la misma transacción ────────────────────────────
  const saldoData: Record<string, unknown> = {
    precioUnitProm: periodCPP,
    totalBsProm:    currentStock.isNegative()
      ? new Prisma.Decimal(0)
      : currentStock.mul(periodCPP),
  };
  if (totalCompraQty.gt(0)) {
    saldoData.ingresosBs = totalCompraSinIva;
    saldoData.precioUnit = lastPrecioSinIva;
  }

  updates.push(prisma.saldoMensual.update({
    where: { productoId_anio_mes: { productoId, anio, mes } },
    data: saldoData,
  }));

  // Ejecuta todos los updates atómicamente: si uno falla, Postgres revierte todo el producto
  if (updates.length > 0) {
    await prisma.$transaction(updates);
  }

  return { movs: movActualizados, saldoActualizado: true, cppFinal: periodCPP.toFixed(6) };
}

export const backfillService = {
  async backfillCPP({ anio, mes }: { anio: number; mes: number }) {
    if (esMesCppMovil(anio, mes)) {
      return { anio, mes, productosProcessados: 0, movimientosActualizados: 0, saldosActualizados: 0, detalle: [], errores: [], advertencia: "Este mes usa CPP móvil: el kardex se calcula en tiempo real y el backfill no aplica" };
    }
    const esCerrado = !!(await prisma.cierreMes.findUnique({ where: { anio_mes: { anio, mes } } }));
    if (esCerrado) {
      return { anio, mes, productosProcessados: 0, movimientosActualizados: 0, saldosActualizados: 0, detalle: [], errores: [], advertencia: "Mes cerrado — reabrir el mes antes de ejecutar el backfill" };
    }

    const saldos = await prisma.saldoMensual.findMany({
      where: { anio, mes },
      select: { productoId: true },
    });

    const productoIds = saldos.map(s => s.productoId);

    const esEspecialMes = (anio > 2025) || (anio === 2025 && mes >= 11);
    const gasolinaId = esEspecialMes
      ? await prisma.producto
          .findFirst({ where: { codigo: "01-01-0002" }, select: { id: true } })
          .then(p => p?.id ?? -1)
      : -1;
    const dieselId = (anio === 2026 && (mes === 2 || mes === 3))
      ? await prisma.producto
          .findFirst({ where: { codigo: "01-01-0001" }, select: { id: true } })
          .then(p => p?.id ?? -1)
      : -1;

    const libro = await libroSiAplica(anio, mes);

    let totalMovs   = 0;
    let totalSaldos = 0;
    const detalle: ProductoResult[] = [];
    const errores: { productoId: number; error: string }[] = [];

    for (const productoId of productoIds) {
      try {
        const r = await procesarProductoMes(productoId, anio, mes, gasolinaId, dieselId, libro);
        totalMovs += r.movs;
        if (r.saldoActualizado) totalSaldos++;
        detalle.push({ productoId, movimientosActualizados: r.movs, cppFinal: r.cppFinal });
      } catch (err) {
        errores.push({ productoId, error: String(err) });
      }
    }

    return {
      anio,
      mes,
      productosProcessados: productoIds.length,
      movimientosActualizados: totalMovs,
      saldosActualizados: totalSaldos,
      detalle,
      errores,
    };
  },

  async syncStockFromSaldoMensual(): Promise<{
    actualizados: number;
    total: number;
    omitidos: number;
    errores: Array<{ productoId: number; error: string }>;
    detalle: Array<{ productoId: number; codigo: string; cantidad: string; precioUnit: string; precioProm: string }>;
  }> {
    assertCppMovilInactivo("Sincronizar el stock desde SaldoMensual");
    // Traer todos los SaldoMensual ordenados por producto y período descendente
    const todos = await prisma.saldoMensual.findMany({
      orderBy: [
        { productoId: "asc" },
        { anio: "desc" },
        { mes: "desc" },
      ],
      include: { producto: { select: { codigo: true } } },
    });

    // Quedar solo con el más reciente por producto
    const latestByProducto = new Map<number, typeof todos[0]>();
    for (const s of todos) {
      if (!latestByProducto.has(s.productoId)) {
        latestByProducto.set(s.productoId, s);
      }
    }

    let actualizados = 0;
    let omitidos = 0;
    const errores: Array<{ productoId: number; error: string }> = [];
    const detalle: Array<{ productoId: number; codigo: string; cantidad: string; precioUnit: string; precioProm: string }> = [];

    for (const saldo of latestByProducto.values()) {
      try {
        const precioUnit = new Prisma.Decimal(saldo.precioUnit);
        const precioUnitProm = new Prisma.Decimal(saldo.precioUnitProm);
        const precioFinal = precioUnit.gt(0) ? precioUnit : new Prisma.Decimal(0);
        const promFinal  = precioUnitProm.gt(0) ? precioUnitProm : precioFinal;

        const stockExiste = await prisma.stock.findUnique({ where: { productoId: saldo.productoId } });
        if (!stockExiste) {
          omitidos++;
          continue;
        }

        await prisma.stock.update({
          where: { productoId: saldo.productoId },
          data: {
            cantidad:  saldo.saldoFinal,
            precioUnit: precioFinal,
            precioProm: promFinal,
          },
        });

        actualizados++;
        detalle.push({
          productoId: saldo.productoId,
          codigo:     saldo.producto.codigo,
          cantidad:   saldo.saldoFinal.toString(),
          precioUnit: precioFinal.toString(),
          precioProm: promFinal.toString(),
        });
      } catch (err) {
        errores.push({ productoId: saldo.productoId, error: String(err) });
      }
    }

    return { actualizados, total: latestByProducto.size, omitidos, errores, detalle };
  },
};
