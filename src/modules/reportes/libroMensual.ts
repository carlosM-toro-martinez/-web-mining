// Libro valorado de un mes: UNA sola fuente de montos en centavos para todos los reportes.
// Regla: el total del mes se redondea una vez (ingresos = facturas sin IVA; salidas = cantidad × CPP)
// y se reparte entre sus líneas de modo que cada línea difiera menos de 1 centavo de su valor exacto.
// Así cualquier agrupación (grupo, producto, cuenta, proveedor) suma exactamente el total.
// CPP del mes = (valor inicial registrado + compras sin IVA) / (cantidad inicial + cantidad comprada).
// Al partir del valor registrado, el saldo queda en cantidad × CPP y sin stock queda en 0.
// Lo usan los reportes de inventario y el cierre de mes desde LIBRO_DESDE.
import { prisma } from "../../config/prisma.js";
import { esMesCppMovil } from "../../utils/cppMovil.js";

// Septiembre 2026 y anteriores ya fueron entregados: se calculan como siempre.
export const LIBRO_DESDE = 202610;

export type LibroMes = Awaited<ReturnType<typeof calcularLibroMes>>;

export async function libroSiAplica(anio: number, mes: number): Promise<LibroMes | null> {
  return anio * 100 + mes >= LIBRO_DESDE && !esMesCppMovil(anio, mes) ? calcularLibroMes(anio, mes) : null;
}

// Monto en Bs de un ítem de compra (sin IVA) o de un movimiento de salida.
export const ingresoBsLibro = (libro: LibroMes, itemId: string) => (libro.ingresoPorItem.get(itemId) ?? 0) / 100;
export const salidaBsLibro = (libro: LibroMes, movId: string) => (libro.salidaPorMovimiento.get(movId) ?? 0) / 100;

// Reemplaza los precios de un reporte por el CPP del libro (sin libro, no cambia nada).
export function usarPreciosLibro(libro: LibroMes | null | undefined, precios: Map<number, number>) {
  libro?.productos.forEach((p) => { if (p.precio > 0) precios.set(p.productoId, p.precio); });
}

const CODIGO_GASOLINA = "01-01-0002";
const CODIGO_DIESEL = "01-01-0001";
// Hasta cuántos centavos puede absorber la salida de un producto que queda sin stock.
const MAX_RESIDUO_SIN_STOCK = 5;

export type ProductoLibro = {
  productoId: number;
  inicial: number; // centavos
  ingreso: number;
  salida: number;
  final: number;
  cantidadFinal: number;
  precio: number; // CPP del mes (Bs por unidad)
};

// Reparte `total` centavos entre líneas con valor exacto `exactos` (en centavos, con decimales).
export function repartirCentavos(exactos: number[], total: number): number[] {
  const base = exactos.map((v) => Math.floor(v + 1e-7));
  let resto = total - base.reduce((a, v) => a + v, 0);
  const orden = exactos
    .map((v, i) => ({ i, fraccion: v - base[i]! }))
    .sort((a, b) => b.fraccion - a.fraccion || a.i - b.i);
  for (let k = 0; resto > 0 && orden.length > 0; k++, resto--) base[orden[k % orden.length]!.i]!++;
  for (let k = orden.length - 1; resto < 0 && orden.length > 0; k--, resto++) {
    base[orden[((k % orden.length) + orden.length) % orden.length]!.i]!--;
  }
  return base;
}

const aCentavos = (bs: number) => Math.round(bs * 100 + 1e-7);

export async function calcularLibroMes(anio: number, mes: number) {
  const desde = new Date(Date.UTC(anio, mes - 1, 1));
  const hasta = new Date(Date.UTC(anio, mes, 1));
  const delPeriodo = {
    OR: [
      { periodoAnio: anio, periodoMes: mes },
      { periodoAnio: null, createdAt: { gte: desde, lt: hasta } },
    ],
  };

  const [saldos, items, salidas, anulaciones, especiales] = await Promise.all([
    prisma.saldoMensual.findMany({
      where: { anio, mes },
      select: { productoId: true, saldoInicial: true, precioUnit: true, precioUnitProm: true, totalBsInicial: true },
      orderBy: { productoId: "asc" },
    }),
    prisma.compraItem.findMany({
      where: {
        cantidadRecibida: { gt: 0 },
        compra: {
          estado: { not: "ANULADA" },
          OR: [
            { fechaOperacion: { gte: desde, lt: hasta } },
            { fechaOperacion: null, recibidoAt: { gte: desde, lt: hasta } },
            { fechaOperacion: null, recibidoAt: null, createdAt: { gte: desde, lt: hasta } },
          ],
        },
      },
      select: {
        id: true, productoId: true, cantidadRecibida: true, precioUnit: true, totalBs: true,
        compra: { select: { tieneIva: true, esGasEspecial: true } },
      },
      orderBy: { id: "asc" },
    }),
    prisma.movimiento.findMany({
      where: { tipo: "SALIDA", referencia: { not: "ANULACION_COMPRA" }, ...delPeriodo },
      select: { id: true, productoId: true, cantidad: true, referencia: true, referenciaId: true },
      orderBy: { id: "asc" },
    }),
    prisma.movimiento.findMany({ where: { referencia: "ANULACION_VALE", ...delPeriodo }, select: { referenciaId: true } }),
    prisma.producto.findMany({ where: { codigo: { in: [CODIGO_GASOLINA, CODIGO_DIESEL] } }, select: { id: true, codigo: true } }),
  ]);

  const gasolinaId = especiales.find((p) => p.codigo === CODIGO_GASOLINA)?.id;
  const dieselId = especiales.find((p) => p.codigo === CODIGO_DIESEL)?.id;
  const mesEspecial = anio > 2025 || (anio === 2025 && mes >= 11);

  // ── Ingresos: por ítem de compra, sin IVA ──
  const compraQty = new Map<number, number>();
  const compraBruto = new Map<number, number>();
  const ingresoExacto = items.map((it) => {
    const qty = Number(it.cantidadRecibida);
    const bruto = it.totalBs != null ? Number(it.totalBs) : qty * Number(it.precioUnit);
    const gasEspecial = it.compra.esGasEspecial ??
      (mesEspecial && (it.productoId === gasolinaId || (anio === 2026 && (mes === 2 || mes === 3) && it.productoId === dieselId)));
    const factor = !it.compra.tieneIva ? 1 : gasEspecial ? 1 - 0.7 * 0.13 : 0.87;
    compraQty.set(it.productoId, (compraQty.get(it.productoId) ?? 0) + qty);
    compraBruto.set(it.productoId, (compraBruto.get(it.productoId) ?? 0) + bruto);
    return bruto * factor * 100;
  });
  const totalIngreso = Math.round(ingresoExacto.reduce((a, v) => a + v, 0) + 1e-7);
  const ingresoCentavos = repartirCentavos(ingresoExacto, totalIngreso);
  const ingresoPorItem = new Map(items.map((it, i) => [it.id, ingresoCentavos[i]!]));
  const ingresoPorProducto = new Map<number, number>();
  items.forEach((it, i) => ingresoPorProducto.set(it.productoId, (ingresoPorProducto.get(it.productoId) ?? 0) + ingresoCentavos[i]!));

  // ── Salidas: por movimiento, al CPP del mes ──
  const precio = new Map<number, number>();
  for (const s of saldos) {
    const prom = Number(s.precioUnitProm ?? 0);
    const unit = Number(s.precioUnit ?? 0);
    const qty = compraQty.get(s.productoId) ?? 0;
    precio.set(s.productoId, prom > 0 ? prom : unit > 0 ? unit : qty > 0 ? (compraBruto.get(s.productoId)! / qty) * 0.87 : 0);
  }
  const precioGuardado = new Map(precio);

  // Precio desde el valor registrado. Si no hay con qué promediar (sin cantidad disponible
  // o valor no positivo) se mantiene el precio guardado.
  const ingresoExactoProducto = new Map<number, number>();
  items.forEach((it, i) => ingresoExactoProducto.set(it.productoId, (ingresoExactoProducto.get(it.productoId) ?? 0) + ingresoExacto[i]!));
  const conFila = new Map(saldos.map((s) => [s.productoId, s]));
  for (const productoId of new Set([...conFila.keys(), ...compraQty.keys()])) {
    const s = conFila.get(productoId);
    const cantidadInicial = Number(s?.saldoInicial ?? 0);
    const valorInicial = s?.totalBsInicial != null ? Number(s.totalBsInicial) : cantidadInicial * (precio.get(productoId) ?? 0);
    const cantidad = cantidadInicial + (compraQty.get(productoId) ?? 0);
    const valor = valorInicial + (ingresoExactoProducto.get(productoId) ?? 0) / 100;
    if (cantidad > 1e-6 && valor > 0.004) precio.set(productoId, valor / cantidad);
  }

  const anulados = new Set(anulaciones.map((a) => a.referenciaId).filter(Boolean));
  const vigentes = salidas.filter((m) => !(m.referencia === "VALE" && m.referenciaId && anulados.has(m.referenciaId)));
  const movsPorProducto = new Map<number, typeof vigentes>();
  for (const m of vigentes) movsPorProducto.set(m.productoId, [...(movsPorProducto.get(m.productoId) ?? []), m]);

  // Productos con compras o salidas pero sin fila de saldo: entran con inicial 0.
  const conSaldo = new Set(saldos.map((s) => s.productoId));
  const sinFila = [...new Set([...items.map((i) => i.productoId), ...movsPorProducto.keys()])]
    .filter((id) => !conSaldo.has(id))
    .map((productoId) => ({ productoId, saldoInicial: 0, totalBsInicial: 0 }));

  const base = [...saldos, ...sinFila].map((s) => {
    const movs = movsPorProducto.get(s.productoId) ?? [];
    const salidaQty = movs.reduce((a, m) => a + Number(m.cantidad), 0);
    const cantidadFinal = Math.round((Number(s.saldoInicial) + (compraQty.get(s.productoId) ?? 0) - salidaQty) * 10000) / 10000;
    const inicial = s.totalBsInicial != null
      ? aCentavos(Number(s.totalBsInicial))
      : aCentavos(Number(s.saldoInicial) * (precioGuardado.get(s.productoId) ?? 0));
    const ingreso = ingresoPorProducto.get(s.productoId) ?? 0;
    const exacto = salidaQty * (precio.get(s.productoId) ?? 0) * 100;
    // Sin stock: la salida se lleva todo el valor restante (no quedan centavos ni negativos).
    // Si el promedio supera el valor disponible, la salida es el valor disponible (criterio del cierre).
    const sinStock = cantidadFinal === 0 && movs.length > 0 && inicial + ingreso - exacto <= MAX_RESIDUO_SIN_STOCK;
    return { productoId: s.productoId, movs, inicial, ingreso, exacto, cantidadFinal, sinStock };
  });

  const libres = base.filter((p) => !p.sinStock);
  const repartidas = repartirCentavos(libres.map((p) => p.exacto), Math.round(libres.reduce((a, p) => a + p.exacto, 0) + 1e-7));
  const salidaLibre = new Map(libres.map((p, i) => [p.productoId, repartidas[i]!]));

  const salidaPorMovimiento = new Map<string, number>();
  const productos = new Map<number, ProductoLibro>();
  for (const p of base) {
    const salida = p.sinStock ? p.inicial + p.ingreso : salidaLibre.get(p.productoId)!;
    // Sin stock el total puede no ser cantidad × promedio: se prorratea por cantidad.
    const salidaQty = p.movs.reduce((a, m) => a + Number(m.cantidad), 0);
    const porMov = repartirCentavos(
      p.movs.map((m) => p.sinStock ? (salida * Number(m.cantidad)) / salidaQty : Number(m.cantidad) * (precio.get(p.productoId) ?? 0) * 100),
      salida,
    );
    p.movs.forEach((m, i) => salidaPorMovimiento.set(m.id, porMov[i]!));
    productos.set(p.productoId, {
      productoId: p.productoId,
      inicial: p.inicial,
      ingreso: p.ingreso,
      salida,
      final: p.inicial + p.ingreso - salida,
      cantidadFinal: p.cantidadFinal,
      precio: precio.get(p.productoId) ?? 0,
    });
  }

  return { anio, mes, productos, ingresoPorItem, salidaPorMovimiento, ingresoExactoPorItem: ingresoExacto };
}
