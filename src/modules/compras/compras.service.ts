import { Prisma } from "@prisma/client";
import { randomUUID } from "crypto";
import { prisma } from "../../config/prisma.js";
import { logger } from "../../config/logger.js";
import { HttpError } from "../../errors/http.error.js";
import { detectarPeriodo } from "../../utils/periodoRetroactivo.js";
import { esFechaCppMovil, fechaInicioCppMovil } from "../../utils/cppMovil.js";
import { esGasEspecialCompra, redondearPrecio, valorEntradaCompra } from "../kardex/kardexMovil.calc.js";
import {
  conTransaccionKardex,
  primerMesAbiertoCppMovil,
  recalcularKardexProductoTx,
  registrarMovimientoMovil,
  registrarMovimientoMovilTx,
  valorReversoCompra,
} from "../kardex/kardexMovil.service.js";
import { RECEPCION_MUEVE_INVENTARIO } from "./compras.config.js";
import { avisarCompraIncompleta } from "./compras.alertas.js";
import type { CreateCompraDTO, RecibirCompraDTO, CompraQueryDTO, DocumentoCompraDTO } from "./compras.types.js";

function calcularCPP(
  qAntes: Prisma.Decimal,
  precioPromExIva: Prisma.Decimal,
  qCompra: Prisma.Decimal,
  precioCompraExIva: Prisma.Decimal,
): Prisma.Decimal {
  const totalQ = qAntes.add(qCompra);
  if (totalQ.isZero()) return precioCompraExIva;
  return qAntes.mul(precioPromExIva).add(qCompra.mul(precioCompraExIva)).div(totalQ);
}

// Filtros compartidos por el listado y el resumen de contadores.
// `conEstadoYDocumento=false` los omite para que el resumen cuente cada categoría.
function buildComprasWhere(query: CompraQueryDTO, conEstadoYDocumento = true) {
  const where: Prisma.CompraWhereInput = {};
  const and: Prisma.CompraWhereInput[] = [];

  if (conEstadoYDocumento) {
    if (query.estado) where.estado = query.estado;
    if (query.pendientes && !query.estado) where.estado = { in: ["PENDIENTE", "PARCIAL"] };
    if (query.documento === "PENDIENTE") {
      and.push({ tipoDocumento: null, estado: { not: "ANULADA" } });
    } else if (query.documento) {
      where.tipoDocumento = query.documento;
    }
  }
  if (query.proveedorId) where.proveedorId = query.proveedorId;

  // Filtro por período (mes exacto tiene precedencia sobre rango libre)
  if (query.anio && query.mes) {
    const start = new Date(Date.UTC(query.anio, query.mes - 1, 1));
    const end   = new Date(Date.UTC(query.anio, query.mes, 1));
    and.push({
      OR: [
        { fechaOperacion: { gte: start, lt: end } },
        { fechaOperacion: null, createdAt: { gte: start, lt: end } },
      ],
    });
  } else if (query.fechaInicio || query.fechaFin) {
    const range: { gte?: Date; lte?: Date } = {};
    if (query.fechaInicio) range.gte = new Date(Date.UTC(query.fechaInicio.getUTCFullYear(), query.fechaInicio.getUTCMonth(), query.fechaInicio.getUTCDate()));
    if (query.fechaFin)    range.lte = new Date(Date.UTC(query.fechaFin.getUTCFullYear(),    query.fechaFin.getUTCMonth(),    query.fechaFin.getUTCDate(),    23, 59, 59, 999));
    and.push({
      OR: [
        { fechaOperacion: range },
        { fechaOperacion: null, createdAt: range },
      ],
    });
  }

  if (query.busqueda) {
    const texto = { contains: query.busqueda, mode: "insensitive" as const };
    and.push({
      OR: [
        { numeroFactura: texto },
        { observacion: texto },
        { proveedor: { nombre: texto } },
        { items: { some: { producto: { OR: [{ nombre: texto }, { codigo: texto }] } } } },
      ],
    });
  }

  if (and.length) where.AND = and;
  return where;
}

export const comprasService = {
  async createCompra(data: CreateCompraDTO, userId: number) {
    // Validar que proveedor existe
    const proveedor = await prisma.proveedor.findUnique({
      where: { id: data.proveedorId },
    });

    if (!proveedor) {
      throw new HttpError("Proveedor no encontrado", 404);
    }

    // Resolver productoId desde productoCodigo cuando sea necesario y validar existencia
    const itemsResueltos: { productoId: number; productoCodigo: string; cantidadPedida: number; precioUnit: number; totalBs?: number }[] = [];
    const noEncontrados: string[] = [];

    for (const item of data.items) {
      if (item.productoId) {
        const p = await prisma.producto.findUnique({
          where: { id: item.productoId },
          select: { id: true, codigo: true },
        });
        if (!p) {
          noEncontrados.push(`id:${item.productoId}`);
        } else {
          itemsResueltos.push({ productoId: p.id, productoCodigo: p.codigo, cantidadPedida: item.cantidadPedida, precioUnit: item.precioUnit, ...(item.totalBs != null ? { totalBs: item.totalBs } : {}) });
        }
      } else {
        const p = await prisma.producto.findUnique({
          where: { codigo: item.productoCodigo! },
          select: { id: true, codigo: true },
        });
        if (!p) {
          noEncontrados.push(`código:"${item.productoCodigo}"`);
        } else {
          itemsResueltos.push({ productoId: p.id, productoCodigo: p.codigo, cantidadPedida: item.cantidadPedida, precioUnit: item.precioUnit, ...(item.totalBs != null ? { totalBs: item.totalBs } : {}) });
        }
      }
    }

    if (noEncontrados.length > 0) {
      throw new HttpError(
        `Productos no encontrados: ${noEncontrados.join(", ")}`,
        404,
      );
    }

    // Documento: si solo llega el número se asume factura (así lo cargaban la
    // pantalla anterior y las importaciones). SIN_DOCUMENTO no lleva número.
    const numeroDocumento = data.tipoDocumento === "SIN_DOCUMENTO" ? null : (data.numeroFactura?.trim() || null);
    const tipoDocumento = data.tipoDocumento ?? (numeroDocumento ? "FACTURA" : null);
    if ((tipoDocumento === "FACTURA" || tipoDocumento === "RECIBO") && !numeroDocumento) {
      throw new HttpError("La factura o el recibo necesitan su número", 400);
    }

    const compra = await prisma.compra.create({
      data: {
        proveedorId: data.proveedorId,
        usuarioRegistroId: userId,
        estado: "PENDIENTE",
        observacion: data.observacion ?? null,
        fechaOperacion: data.fechaOperacion ?? null,
        numeroFactura: numeroDocumento,
        tipoDocumento,
        documentoRegistradoAt: tipoDocumento ? new Date() : null,
        tieneIva: data.tieneIva ?? true,
        esGasEspecial: data.esGasEspecial ?? null,
        items: {
          create: itemsResueltos.map((item) => ({
            productoId: item.productoId,
            cantidadPedida: item.cantidadPedida,
            precioUnit: item.precioUnit,
            ...(item.totalBs != null ? { totalBs: item.totalBs } : {}),
          })),
        },
      },
      include: {
        proveedor: true,
        usuarioRegistro: { select: { id: true, nombre: true, email: true } },
        items: {
          include: {
            producto: true,
          },
        },
      },
    });

    await prisma.log.create({
      data: {
        usuarioId: userId,
        accion: "CREATE_COMPRA",
        data: {
          compraId: compra.id,
          proveedorId: data.proveedorId,
          items: data.items,
        },
      },
    });

    logger.info({ userId, compraId: compra.id, action: "CREATE_COMPRA" }, "Compra creada");

    return compra;
  },

  async getCompras(query: CompraQueryDTO, userId: number) {
    const page  = Number(query.page ?? 1);
    const limit = Number(query.limit ?? 10);
    const skip  = (page - 1) * limit;

    const where = buildComprasWhere(query);

    const include = {
      proveedor: true,
      usuarioRegistro: { select: { id: true, nombre: true, email: true } },
      usuarioRecibe:   { select: { id: true, nombre: true, email: true } },
      anulacion: { include: { usuario: { select: { id: true, nombre: true, email: true } } } },
      items: {
        include: { producto: { include: { stock: true } } },
      },
    };

    if (query.sinPaginar) {
      const compras = await prisma.compra.findMany({ where, include, orderBy: { createdAt: "desc" } });
      return { compras, meta: { total: compras.length } };
    }

    const [compras, total] = await Promise.all([
      prisma.compra.findMany({ where, skip, take: limit, include, orderBy: { createdAt: "desc" } }),
      prisma.compra.count({ where }),
    ]);

    return { compras, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  },

  // Contadores del tablero de seguimiento: cuántos pedidos hay por estado de
  // llegada y por documento, con los mismos filtros de proveedor y fechas.
  async getResumen(query: CompraQueryDTO) {
    const where = buildComprasWhere(query, false);
    const [porEstado, porDocumento, sinDocumento, recibidosSinDocumento] = await Promise.all([
      prisma.compra.groupBy({ by: ["estado"], where, _count: { _all: true } }),
      prisma.compra.groupBy({
        by: ["tipoDocumento"],
        where: { ...where, estado: { not: "ANULADA" } },
        _count: { _all: true },
      }),
      prisma.compra.count({ where: { ...where, estado: { not: "ANULADA" }, tipoDocumento: null } }),
      prisma.compra.count({ where: { ...where, estado: { in: ["PARCIAL", "COMPLETADO"] }, tipoDocumento: null } }),
    ]);

    const estados = { PENDIENTE: 0, PARCIAL: 0, COMPLETADO: 0, ANULADA: 0 };
    for (const fila of porEstado) estados[fila.estado] = fila._count._all;
    const documentos = { FACTURA: 0, RECIBO: 0, SIN_DOCUMENTO: 0, PENDIENTE: sinDocumento };
    for (const fila of porDocumento) {
      if (fila.tipoDocumento) documentos[fila.tipoDocumento] = fila._count._all;
    }

    return {
      total: estados.PENDIENTE + estados.PARCIAL + estados.COMPLETADO + estados.ANULADA,
      estados,
      documentos,
      // Mercadería que ya llegó (total o parcial) y todavía no tiene factura ni recibo registrado
      recibidosSinDocumento,
    };
  },

  async registrarDocumento(id: string, data: DocumentoCompraDTO, userId: number) {
    const compra = await prisma.compra.findUnique({
      where: { id },
      select: { id: true, estado: true, proveedorId: true, tipoDocumento: true, numeroFactura: true },
    });
    if (!compra) throw new HttpError("Compra no encontrada", 404);
    if (compra.estado === "ANULADA") {
      throw new HttpError("No se puede registrar el documento de una compra anulada", 409);
    }

    const numero = data.tipoDocumento === "SIN_DOCUMENTO" ? null : (data.numeroFactura?.trim() || null);

    const actualizada = await prisma.compra.update({
      where: { id },
      data: { tipoDocumento: data.tipoDocumento, numeroFactura: numero, documentoRegistradoAt: new Date() },
      include: {
        proveedor: true,
        usuarioRegistro: { select: { id: true, nombre: true, email: true } },
        usuarioRecibe: { select: { id: true, nombre: true, email: true } },
        items: { include: { producto: true } },
      },
    });

    // Aviso (no bloquea): el mismo número ya está en otra compra del mismo proveedor
    const duplicada = numero
      ? await prisma.compra.count({
          where: { id: { not: id }, proveedorId: compra.proveedorId, numeroFactura: numero, estado: { not: "ANULADA" } },
        })
      : 0;

    await prisma.log.create({
      data: {
        usuarioId: userId,
        accion: "REGISTRAR_DOCUMENTO_COMPRA",
        data: {
          compraId: id,
          antes: { tipoDocumento: compra.tipoDocumento, numeroFactura: compra.numeroFactura },
          despues: { tipoDocumento: data.tipoDocumento, numeroFactura: numero },
        },
      },
    });

    logger.info({ userId, compraId: id, action: "REGISTRAR_DOCUMENTO_COMPRA" }, "Documento de compra registrado");
    return { compra: actualizada, advertenciaDuplicado: duplicada > 0 };
  },

  async getCompraById(id: string) {
    const compra = await prisma.compra.findUnique({
      where: { id },
      include: {
        proveedor: true,
        usuarioRegistro: { select: { id: true, nombre: true, email: true } },
        usuarioRecibe: { select: { id: true, nombre: true, email: true } },
        anulacion: { include: { usuario: { select: { id: true, nombre: true, email: true } } } },
        // Solicitudes de pago que se hicieron por este pedido (módulo Solicitudes de pago)
        solicitudesPago: {
          where: { estado: { not: "ANULADA" } },
          select: { id: true, empresa: true, numero: true, anio: true, mes: true, estado: true, total: true },
          orderBy: { createdAt: "asc" },
        },
        items: {
          include: {
            producto: {
              include: {
                stock: true,
                cuenta: {
                  include: {
                    centroCosto: true,
                    funcionGasto: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!compra) return null;

    // Llegadas registradas: cada entrada de stock que generó esta compra
    const recepciones = await prisma.movimiento.findMany({
      where: { referencia: "COMPRA", referenciaId: id, tipo: "ENTRADA" },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        createdAt: true,
        cantidad: true,
        productoId: true,
        esRetroactivo: true,
        usuario: { select: { id: true, nombre: true } },
      },
    });

    return { ...compra, recepciones };
  },

  async recibirCompra(id: string, data: RecibirCompraDTO, userId: number) {
    const compra = await prisma.compra.findUnique({
      where: { id },
      include: {
        items: {
          include: {
            producto: {
              include: {
                stock: true,
                cuenta: true,
              },
            },
          },
        },
      },
    });

    if (!compra) {
      throw new HttpError("Compra no encontrada", 404);
    }

    if (compra.estado === "COMPLETADO") {
      const compraActual = await prisma.compra.findUnique({
        where: { id },
        include: {
          proveedor: true,
          usuarioRegistro: { select: { id: true, nombre: true, email: true } },
          usuarioRecibe: { select: { id: true, nombre: true, email: true } },
          items: { include: { producto: true } },
        },
      });
      return { compra: compraActual!, movimientos: [] };
    }

    // Validar que todas las cantidades sean válidas
    const recibirIds = Object.keys(data.cantidadesRecibidas);
    for (const itemId of recibirIds) {
      const item = compra.items.find((i) => i.id === itemId);
      if (!item) {
        throw new HttpError(`Item ${itemId} no encontrado en la compra`, 404);
      }

      const cantidad = data.cantidadesRecibidas[itemId];
      if (cantidad === undefined || cantidad < 0) {
        throw new HttpError(`Cantidad inválida para item ${itemId}`, 400);
      }
      // Lo que se recibe ahora no puede pasar de lo que falta por llegar. Compararlo solo con
      // lo pedido dejaba pasar una recepción repetida (por ejemplo un reintento del navegador
      // tras una respuesta perdida) y la contaba dos veces.
      const pendiente = Number(item.cantidadPedida) - Number(item.cantidadRecibida);
      if (cantidad > pendiente + 0.000001) {
        throw new HttpError(
          `La cantidad recibida (${cantidad}) supera lo que falta por recibir (${Math.max(pendiente, 0)}) de ${item.producto.nombre}`,
          409,
        );
      }
    }

    // Fórmula de IVA: la confirma quien recibe. Cambiarla solo es válido mientras
    // no haya llegado nada; con mercadería ya recibida los valores ya se calcularon.
    if (data.tieneIva !== undefined || data.esGasEspecial !== undefined) {
      const nuevoTieneIva = data.tieneIva ?? compra.tieneIva;
      const nuevoGasEspecial = nuevoTieneIva
        ? (data.esGasEspecial === undefined ? compra.esGasEspecial : data.esGasEspecial)
        : null;
      const cambia = nuevoTieneIva !== compra.tieneIva || (nuevoGasEspecial ?? null) !== (compra.esGasEspecial ?? null);
      if (cambia) {
        if (compra.items.some((item) => new Prisma.Decimal(item.cantidadRecibida).gt(0))) {
          throw new HttpError("La fórmula de IVA ya no se puede cambiar: esta compra ya tiene mercadería recibida", 409);
        }
        await prisma.compra.update({ where: { id }, data: { tieneIva: nuevoTieneIva, esGasEspecial: nuevoGasEspecial } });
        await prisma.log.create({
          data: {
            usuarioId: userId,
            accion: "CAMBIAR_IVA_COMPRA",
            data: {
              compraId: id,
              antes: { tieneIva: compra.tieneIva, esGasEspecial: compra.esGasEspecial },
              despues: { tieneIva: nuevoTieneIva, esGasEspecial: nuevoGasEspecial },
            },
          },
        });
        compra.tieneIva = nuevoTieneIva;
        compra.esGasEspecial = nuevoGasEspecial;
      }
    }

    // Recibir un pedido solo anota lo que llegó (ver compras.config.ts); las compras de Vales
    // Históricos piden moverInventario para entrar al stock y al kardex
    const mueveInventario = RECEPCION_MUEVE_INVENTARIO || data.moverInventario === true;

    // Detectar si la operación es retroactiva
    const periodoRecibo = mueveInventario ? await detectarPeriodo(compra.fechaOperacion) : ({ esRetroactivo: false } as const);
    const esRetroactivo = periodoRecibo.esRetroactivo;
    const periodoAnio = periodoRecibo.esRetroactivo ? periodoRecibo.periodoAnio : undefined;
    const periodoMes = periodoRecibo.esRetroactivo ? periodoRecibo.periodoMes : undefined;
    const usarKardexMovil = !esRetroactivo && esFechaCppMovil(new Date());

    // Crear movimientos de entrada para cada item y actualizar stock
    const movimientos = [];
    for (const item of compra.items) {
      const cantidadRecibidaAhora = data.cantidadesRecibidas[item.id] ?? 0;
      if (cantidadRecibidaAhora > 0 && !mueveInventario) {
        // Solo se anota lo que llegó: sin stock, kardex ni CPP
        await prisma.compraItem.update({
          where: { id: item.id },
          data: { cantidadRecibida: new Prisma.Decimal(item.cantidadRecibida).add(cantidadRecibidaAhora) },
        });
      } else if (cantidadRecibidaAhora > 0) {
        const precioUnit = item.precioUnit;

        if (esRetroactivo) {
          // Movimiento retroactivo: actualiza SaldoMensual, NO toca Stock
          const saldo = await prisma.saldoMensual.findUnique({
            where: { productoId_anio_mes: { productoId: item.productoId, anio: periodoAnio!, mes: periodoMes! } },
          });

          const stockAntesRetro = saldo ? new Prisma.Decimal(saldo.saldoFinal) : new Prisma.Decimal(0);
          const stockDespuesRetro = stockAntesRetro.add(cantidadRecibidaAhora);
          const factorIva = !compra.tieneIva ? '1' : compra.esGasEspecial ? '0.909' : '0.87';
          const precioSinIva = new Prisma.Decimal(precioUnit).mul(factorIva);

          const movimiento = await prisma.movimiento.create({
            data: {
              operationId: randomUUID(),
              productoId: item.productoId,
              tipo: "ENTRADA",
              cantidad: cantidadRecibidaAhora,
              precioUnit: precioSinIva,
              entradaBs: precioSinIva.mul(cantidadRecibidaAhora),
              salidaBs: 0,
              saldoBs: stockDespuesRetro.mul(precioSinIva),
              stockAntes: stockAntesRetro,
              stockDespues: stockDespuesRetro,
              usuarioId: userId,
              usuarioEntregaId: userId,
              cuentaId: null,
              referencia: "COMPRA",
              referenciaId: id,
              esRetroactivo: true,
              periodoAnio: periodoAnio ?? null,
              periodoMes: periodoMes ?? null,
              ...(compra.fechaOperacion ? { createdAt: compra.fechaOperacion } : {}),
            },
          });

          const nuevoIngreso    = new Prisma.Decimal(saldo?.ingresoQty ?? 0).add(cantidadRecibidaAhora);
          const nuevoFinal      = new Prisma.Decimal(saldo?.saldoFinal ?? 0).add(cantidadRecibidaAhora);
          const newIngresosBs   = new Prisma.Decimal((saldo as any)?.ingresosBs ?? 0).add(precioSinIva.mul(cantidadRecibidaAhora));
          const cpPrevioRetro   = new Prisma.Decimal(
            Number((saldo as any)?.precioUnitProm ?? 0) > 0
              ? (saldo as any).precioUnitProm
              : Number((saldo as any)?.precioUnit ?? 0) > 0 ? (saldo as any).precioUnit : 0,
          );
          const newPrecioUnitProm = calcularCPP(
            stockAntesRetro,
            cpPrevioRetro,
            new Prisma.Decimal(cantidadRecibidaAhora),
            precioSinIva,
          );
          await (prisma.saldoMensual.upsert as any)({
            where: { productoId_anio_mes: { productoId: item.productoId, anio: periodoAnio!, mes: periodoMes! } },
            update: {
              ingresoQty:     nuevoIngreso,
              saldoFinal:     nuevoFinal,
              precioUnit:     precioSinIva,
              totalBs:        nuevoFinal.mul(precioSinIva),
              ingresosBs:     newIngresosBs,
              precioUnitProm: newPrecioUnitProm,
              totalBsProm:    nuevoFinal.mul(newPrecioUnitProm),
            },
            create: {
              productoId: item.productoId, anio: periodoAnio!, mes: periodoMes!,
              saldoInicial: 0, salidaQty: 0,
              ingresoQty:     cantidadRecibidaAhora,
              saldoFinal:     nuevoFinal,
              precioUnit:     precioSinIva,
              totalBs:        nuevoFinal.mul(precioSinIva),
              ingresosBs:     precioSinIva.mul(cantidadRecibidaAhora),
              precioUnitProm: precioSinIva,
              totalBsProm:    nuevoFinal.mul(precioSinIva),
            },
          });

          await prisma.compraItem.update({
            where: { id: item.id },
            data: { cantidadRecibida: new Prisma.Decimal(item.cantidadRecibida).add(cantidadRecibidaAhora) },
          });

          movimientos.push(movimiento);
        } else if (usarKardexMovil) {
          const ahora = new Date();
          const cantidadDec = new Prisma.Decimal(cantidadRecibidaAhora);
          const valor = valorEntradaCompra({
            cantidad: cantidadDec,
            precioUnit: new Prisma.Decimal(item.precioUnit),
            totalBs: item.totalBs != null ? new Prisma.Decimal(item.totalBs) : null,
            cantidadPedida: new Prisma.Decimal(item.cantidadPedida),
            tieneIva: compra.tieneIva,
            esGasEspecial: esGasEspecialCompra(compra.esGasEspecial, item.producto.codigo, ahora.getUTCFullYear(), ahora.getUTCMonth() + 1),
          });

          const movimiento = await registrarMovimientoMovilTx({
            productoId: item.productoId,
            tipo: "ENTRADA",
            cantidad: cantidadDec,
            regla: { tipo: "ENTRADA_VALOR", valorBs: valor },
            precioCompraSinIva: redondearPrecio(valor.div(cantidadDec)),
            referencia: "COMPRA",
            referenciaId: id,
            usuarioId: userId,
            usuarioEntregaId: userId,
            cuentaId: null,
          });

          await prisma.compraItem.update({
            where: { id: item.id },
            data: { cantidadRecibida: new Prisma.Decimal(item.cantidadRecibida).add(cantidadRecibidaAhora) },
          });

          movimientos.push(movimiento);
        } else {
          const stockAntes = item.producto.stock!.cantidad;
          const stockDespues = new Prisma.Decimal(stockAntes).add(cantidadRecibidaAhora);

          const factorIvaAct    = !compra.tieneIva ? '1' : compra.esGasEspecial ? '0.909' : '0.87';
          const precioSinIvaAct = new Prisma.Decimal(precioUnit).mul(factorIvaAct);
          const movimiento = await prisma.movimiento.create({
            data: {
              operationId: randomUUID(),
              productoId: item.productoId,
              tipo: "ENTRADA",
              cantidad: cantidadRecibidaAhora,
              precioUnit: precioSinIvaAct,
              entradaBs: precioSinIvaAct.mul(cantidadRecibidaAhora),
              salidaBs: 0,
              saldoBs: stockDespues.mul(precioSinIvaAct),
              stockAntes,
              stockDespues,
              usuarioId: userId,
              usuarioEntregaId: userId,
              cuentaId: null,
              referencia: "COMPRA",
              referenciaId: id,
            },
          });

          await prisma.compraItem.update({
            where: { id: item.id },
            data: { cantidadRecibida: new Prisma.Decimal(item.cantidadRecibida).add(cantidadRecibidaAhora) },
          });

          // Recalcular precio ponderado en Stock
          const stockActual   = item.producto.stock!;
          const cantidadAntes = new Prisma.Decimal(stockActual.cantidad);
          const promAnterior  = new Prisma.Decimal(stockActual.precioProm);
          const nuevoPrecioProm = cantidadAntes.gt(0)
            ? cantidadAntes.mul(promAnterior)
                .add(new Prisma.Decimal(cantidadRecibidaAhora).mul(new Prisma.Decimal(precioUnit)))
                .div(stockDespues)
            : new Prisma.Decimal(precioUnit);
          await prisma.stock.update({
            where: { productoId: item.productoId },
            data: { cantidad: stockDespues, precioUnit, precioProm: nuevoPrecioProm },
          });

          // También actualizar SaldoMensual del mes actual a precio sin IVA para que los vales usen precio correcto
          const ahora      = new Date();
          const anioActual = ahora.getUTCFullYear();
          const mesActual  = ahora.getUTCMonth() + 1;
          const saldoActual = await prisma.saldoMensual.findUnique({
            where: { productoId_anio_mes: { productoId: item.productoId, anio: anioActual, mes: mesActual } },
          });
          const nuevoIngresoQty  = new Prisma.Decimal(saldoActual?.ingresoQty ?? 0).add(cantidadRecibidaAhora);
          const newIngresosBs    = new Prisma.Decimal((saldoActual as any)?.ingresosBs ?? 0).add(precioSinIvaAct.mul(cantidadRecibidaAhora));
          // CPP para UPDATE: precio previo viene del saldoActual existente
          const cpPrevioAct = new Prisma.Decimal(
            Number((saldoActual as any)?.precioUnitProm ?? 0) > 0
              ? (saldoActual as any)!.precioUnitProm
              : Number(saldoActual?.precioUnit ?? 0) > 0 ? saldoActual!.precioUnit : 0,
          );
          const newPrecioUnitProm = calcularCPP(
            cantidadAntes,
            cpPrevioAct,
            new Prisma.Decimal(cantidadRecibidaAhora),
            precioSinIvaAct,
          );
          // CPP para CREATE (primera compra del mes): stock.precioProm es CON IVA; 0.87 es aproximación del factor histórico
          const cppCreate = calcularCPP(
            cantidadAntes,
            cantidadAntes.gt(0) ? promAnterior.mul('0.87') : new Prisma.Decimal(0),
            new Prisma.Decimal(cantidadRecibidaAhora),
            precioSinIvaAct,
          );
          const nuevoSaldoFinal  = new Prisma.Decimal(saldoActual?.saldoFinal ?? 0).add(cantidadRecibidaAhora);
          await (prisma.saldoMensual.upsert as any)({
            where: { productoId_anio_mes: { productoId: item.productoId, anio: anioActual, mes: mesActual } },
            update: {
              ingresoQty:     nuevoIngresoQty,
              saldoFinal:     nuevoSaldoFinal,
              precioUnit:     precioSinIvaAct,
              totalBs:        nuevoSaldoFinal.mul(precioSinIvaAct),
              ingresosBs:     newIngresosBs,
              precioUnitProm: newPrecioUnitProm,
              totalBsProm:    nuevoSaldoFinal.mul(newPrecioUnitProm),
            },
            create: {
              productoId:     item.productoId,
              anio:           anioActual,
              mes:            mesActual,
              saldoInicial:   stockActual.cantidad,
              ingresoQty:     new Prisma.Decimal(cantidadRecibidaAhora),
              salidaQty:      0,
              saldoFinal:     stockDespues,
              precioUnit:     precioSinIvaAct,
              totalBs:        stockDespues.mul(precioSinIvaAct),
              ingresosBs:     precioSinIvaAct.mul(cantidadRecibidaAhora),
              precioUnitProm: cppCreate,
              totalBsProm:    stockDespues.mul(cppCreate),
            },
          });

          movimientos.push(movimiento);
        }
      }
    }

    // Verificar si la compra está completa
    const compraActualizada = await prisma.compra.findUnique({
      where: { id },
      include: { items: true },
    });

    const allFullyReceived = compraActualizada!.items.every((item) => {
      return new Prisma.Decimal(item.cantidadRecibida).equals(
        new Prisma.Decimal(item.cantidadPedida),
      );
    });

    const anyReceived = compraActualizada!.items.some((item) => {
      return new Prisma.Decimal(item.cantidadRecibida).gt(0);
    });

    const newState = allFullyReceived ? "COMPLETADO" : anyReceived ? "PARCIAL" : "PENDIENTE";

    const compraFinal = await prisma.compra.update({
      where: { id },
      data: {
        estado: newState,
        usuarioRecibidoId: userId,
        recibidoAt: newState === "COMPLETADO" ? new Date() : compra.recibidoAt,
      },
      include: {
        proveedor: true,
        usuarioRegistro: { select: { id: true, nombre: true, email: true } },
        usuarioRecibe: { select: { id: true, nombre: true, email: true } },
        items: {
          include: {
            producto: true,
          },
        },
      },
    });

    await prisma.log.create({
      data: {
        usuarioId: userId,
        accion: "RECIBIR_COMPRA",
        data: {
          compraId: id,
          cantidadesRecibidas: data.cantidadesRecibidas,
          nuevoEstado: newState,
          muevioInventario: mueveInventario,
        },
      },
    });

    // Si quedó algo sin llegar, se avisa de inmediato a quienes tengan el permiso de alerta
    const llegoAlgoAhora = Object.values(data.cantidadesRecibidas).some((c) => (c ?? 0) > 0);
    if (newState === "PARCIAL" && llegoAlgoAhora) {
      await avisarCompraIncompleta(compraFinal, userId, compraFinal.usuarioRecibe?.nombre ?? null);
    }

    logger.info({ userId, compraId: id, action: "RECIBIR_COMPRA" }, "Compra recibida");

    return {
      compra: compraFinal,
      movimientos,
    };
  },

  async corregirPrecioItem(
    compraId: string,
    itemId: string,
    data: { nuevoPrecioUnit?: number; nuevoTotalBs?: number },
    userId: number,
  ) {
    const compra = await prisma.compra.findUnique({
      where: { id: compraId },
      select: { id: true, estado: true },
    });
    if (!compra) throw new HttpError("Compra no encontrada", 404);
    if (compra.estado === "ANULADA") throw new HttpError("No se puede corregir una compra anulada", 409);

    const item = await (prisma.compraItem.findUnique as any)({
      where: { id: itemId },
      select: { id: true, compraId: true, productoId: true, cantidadRecibida: true, precioUnit: true, totalBs: true },
    }) as { id: string; compraId: string; productoId: number; cantidadRecibida: any; precioUnit: any; totalBs: any } | null;
    if (!item) throw new HttpError("Item de compra no encontrado", 404);
    if (item.compraId !== compraId) throw new HttpError("El item no pertenece a esta compra", 400);

    const precioAnterior = Number(item.precioUnit);
    const totalBsAnterior = item.totalBs != null ? Number(item.totalBs) : null;
    let movimientosActualizados = 0;

    const updateData: any = {};

    if (data.nuevoTotalBs != null) {
      updateData.totalBs = new Prisma.Decimal(data.nuevoTotalBs);
    }

    const inicioMovil = fechaInicioCppMovil();
    const entradaMovil = inicioMovil
      ? await prisma.movimiento.findFirst({
          where: {
            referencia: "COMPRA", referenciaId: compraId, productoId: item.productoId, tipo: "ENTRADA",
            esRetroactivo: false, createdAt: { gte: inicioMovil },
          },
          orderBy: { createdAt: "asc" },
          select: { createdAt: true },
        })
      : null;

    if (entradaMovil) {
      // Con CPP móvil el precio de esta compra cambia el CPP de todos los movimientos posteriores del producto.
      const desde = await primerMesAbiertoCppMovil();
      const mesCompra = entradaMovil.createdAt.getUTCFullYear() * 100 + entradaMovil.createdAt.getUTCMonth() + 1;
      if (mesCompra < desde.anio * 100 + desde.mes) {
        throw new HttpError("La compra pertenece a un mes ya cerrado; reábrelo antes de corregir el precio", 409);
      }
      if (data.nuevoPrecioUnit != null) updateData.precioUnit = new Prisma.Decimal(data.nuevoPrecioUnit);
      await conTransaccionKardex(async (tx) => {
        await tx.compraItem.update({ where: { id: itemId }, data: updateData });
        const r = await recalcularKardexProductoTx(tx, item.productoId, desde, { aplicar: true });
        if (!r.aplicado) throw new HttpError(`No se pudo recalcular el kardex de ${r.codigo}: ${r.motivo}`, 409);
        movimientosActualizados = r.movimientosModificados;
      });
    } else if (data.nuevoPrecioUnit != null) {
      const nuevoPrecio = new Prisma.Decimal(data.nuevoPrecioUnit);
      updateData.precioUnit = nuevoPrecio;

      await prisma.compraItem.update({ where: { id: itemId }, data: updateData });

      const movimientos = await prisma.movimiento.findMany({
        where: { referencia: "COMPRA", referenciaId: compraId, productoId: item.productoId, tipo: "ENTRADA" },
        select: { id: true, cantidad: true, stockDespues: true },
      });
      for (const mov of movimientos) {
        await prisma.movimiento.update({
          where: { id: mov.id },
          data: {
            precioUnit: nuevoPrecio,
            entradaBs: nuevoPrecio.mul(mov.cantidad),
            saldoBs:   nuevoPrecio.mul(mov.stockDespues),
          },
        });
      }
      movimientosActualizados = movimientos.length;
    } else {
      await prisma.compraItem.update({ where: { id: itemId }, data: updateData });
    }

    const nuevoPrecioUnit = data.nuevoPrecioUnit ?? precioAnterior;
    const nuevoTotalBs = data.nuevoTotalBs ?? (totalBsAnterior ?? null);

    await prisma.log.create({
      data: {
        usuarioId: userId,
        accion: "CORRECCION_PRECIO_COMPRA_ITEM",
        data: { compraId, itemId, productoId: item.productoId, precioAnterior, totalBsAnterior, nuevoPrecioUnit, nuevoTotalBs, movimientosAfectados: movimientosActualizados },
      },
    });

    return {
      itemId,
      productoCodigo: null,
      productoId: item.productoId,
      precioAnterior,
      nuevoPrecioUnit,
      cantidadRecibida: Number(item.cantidadRecibida),
      subtotalAnterior: Math.round(precioAnterior * Number(item.cantidadRecibida) * 100) / 100,
      subtotalNuevo:    Math.round(nuevoPrecioUnit * Number(item.cantidadRecibida) * 100) / 100,
      movimientosActualizados,
    };
  },

  async anularCompra(id: string, motivo: string, userId: number) {
    const compra = await prisma.compra.findUnique({
      where: { id },
      include: {
        items: { include: { producto: { include: { stock: true } } } },
        anulacion: true,
      },
    });

    if (!compra) throw new HttpError("Compra no encontrada", 404);
    if (compra.estado === "ANULADA") throw new HttpError("La compra ya está anulada", 409);
    if (compra.anulacion) throw new HttpError("La compra ya tiene una anulación registrada", 409);

    const periodoCompra = await detectarPeriodo(compra.fechaOperacion, { anulacion: true });
    const esRetroactivo = periodoCompra.esRetroactivo;
    const usarKardexMovil = !esRetroactivo && esFechaCppMovil(new Date());
    const periodoAnio   = esRetroactivo ? periodoCompra.periodoAnio : undefined;
    const periodoMes    = esRetroactivo ? periodoCompra.periodoMes  : undefined;

    let contraAsientos = 0;

    // Desde que recibir ya no mueve el inventario, una compra puede tener mercadería recibida sin
    // entradas de stock: solo se revierte lo que de verdad entró (por producto).
    const entradasPorProducto = new Map<number, Prisma.Decimal>();
    for (const m of await prisma.movimiento.findMany({
      where: { referencia: "COMPRA", referenciaId: id, tipo: "ENTRADA" },
      select: { productoId: true, cantidad: true },
    })) {
      entradasPorProducto.set(m.productoId, (entradasPorProducto.get(m.productoId) ?? new Prisma.Decimal(0)).add(m.cantidad));
    }

    for (const item of compra.items) {
      const recibidoRegistrado = new Prisma.Decimal(item.cantidadRecibida ?? 0);
      const movido = entradasPorProducto.get(item.productoId) ?? new Prisma.Decimal(0);
      const recibido = Prisma.Decimal.min(recibidoRegistrado, movido);
      entradasPorProducto.set(item.productoId, Prisma.Decimal.max(movido.sub(recibido), new Prisma.Decimal(0)));
      if (recibido.lte(0)) continue;

      if (esRetroactivo) {
        // Contra-asiento retroactivo: revierte SaldoMensual, NO toca Stock actual
        const saldo = await prisma.saldoMensual.findUnique({
          where: { productoId_anio_mes: { productoId: item.productoId, anio: periodoAnio!, mes: periodoMes! } },
        });

        const stockAntes   = saldo ? new Prisma.Decimal(saldo.saldoFinal) : new Prisma.Decimal(0);
        const stockDespues = stockAntes.sub(recibido);
        const precioUnit   = new Prisma.Decimal(item.precioUnit);

        await prisma.movimiento.create({
          data: {
            operationId: randomUUID(),
            productoId: item.productoId,
            tipo: "SALIDA",
            cantidad: recibido,
            precioUnit,
            entradaBs: 0,
            salidaBs: precioUnit.mul(recibido),
            saldoBs: stockDespues.mul(precioUnit),
            stockAntes,
            stockDespues,
            usuarioId: userId,
            referencia: "ANULACION_COMPRA",
            referenciaId: id,
            esRetroactivo: true,
            periodoAnio: periodoAnio ?? null,
            periodoMes:  periodoMes  ?? null,
          },
        });

        if (saldo) {
          // precioSinIva: la compra almacena precio con IVA en CompraItem; ingresosBs guarda sin IVA.
          const precioSinIva   = new Prisma.Decimal(item.precioUnit).mul(compra.tieneIva ? '0.87' : '1');
          const nuevoIngreso   = new Prisma.Decimal(saldo.ingresoQty).sub(recibido);
          // Clampar a 0: si las unidades ya fueron consumidas por vales, saldoFinal no debe ir negativo.
          const nuevoFinal     = Prisma.Decimal.max(
            new Prisma.Decimal(saldo.saldoFinal).sub(recibido),
            new Prisma.Decimal(0),
          );
          const precioSaldo    = new Prisma.Decimal(saldo.precioUnit);
          const newIngresosBs  = Prisma.Decimal.max(
            new Prisma.Decimal((saldo as any).ingresosBs ?? 0).sub(precioSinIva.mul(recibido)),
            new Prisma.Decimal(0),
          );
          const newPrecioUnitProm = nuevoIngreso.gt(0) ? newIngresosBs.div(nuevoIngreso) : new Prisma.Decimal(0);
          await prisma.saldoMensual.update({
            where: { id: saldo.id },
            data: {
              ingresoQty:     nuevoIngreso,
              saldoFinal:     nuevoFinal,
              totalBs:        nuevoFinal.mul(precioSaldo),
              ingresosBs:     newIngresosBs,
              precioUnitProm: newPrecioUnitProm,
              totalBsProm:    nuevoFinal.mul(newPrecioUnitProm),
            } as any,
          });
        }
      } else if (usarKardexMovil) {
        // Retira las unidades al valor con que entraron (nunca más que el valor que queda en stock).
        if (!item.producto.stock) continue;
        await conTransaccionKardex(async (tx) => {
          const valor = await valorReversoCompra(tx, id, item.productoId, recibido);
          await registrarMovimientoMovil(tx, {
            productoId: item.productoId,
            tipo: "SALIDA",
            cantidad: recibido,
            regla: { tipo: "SALIDA_VALOR", valorBs: valor },
            referencia: "ANULACION_COMPRA",
            referenciaId: id,
            usuarioId: userId,
          });
        });
      } else {
        // Contra-asiento normal: descuenta stock físico
        const stock = item.producto.stock;
        if (!stock) continue;

        const precioUnit   = new Prisma.Decimal(item.precioUnit);
        const stockDespues = new Prisma.Decimal(stock.cantidad).sub(recibido);

        await prisma.movimiento.create({
          data: {
            operationId: randomUUID(),
            productoId: item.productoId,
            tipo: "SALIDA",
            cantidad: recibido,
            precioUnit,
            entradaBs: 0,
            salidaBs: precioUnit.mul(recibido),
            saldoBs: stockDespues.mul(precioUnit),
            stockAntes: stock.cantidad,
            stockDespues,
            usuarioId: userId,
            referencia: "ANULACION_COMPRA",
            referenciaId: id,
          },
        });

        await prisma.stock.update({
          where: { productoId: item.productoId },
          data: { cantidad: { decrement: recibido } },
        });

        // Revertir SaldoMensual del mes actual
        const ahoraAnul    = new Date();
        const anioAnul     = ahoraAnul.getUTCFullYear();
        const mesAnul      = ahoraAnul.getUTCMonth() + 1;
        const saldoAnul    = await prisma.saldoMensual.findUnique({
          where: { productoId_anio_mes: { productoId: item.productoId, anio: anioAnul, mes: mesAnul } },
        });
        if (saldoAnul) {
          const factorIvaAnul  = !compra.tieneIva ? '1' : compra.esGasEspecial ? '0.909' : '0.87';
          const precioSinIvaAnul = new Prisma.Decimal(item.precioUnit).mul(factorIvaAnul);
          const nuevoIngresoAnul = Prisma.Decimal.max(
            new Prisma.Decimal(saldoAnul.ingresoQty).sub(recibido),
            new Prisma.Decimal(0),
          );
          const nuevoFinalAnul = Prisma.Decimal.max(
            new Prisma.Decimal(saldoAnul.saldoFinal).sub(recibido),
            new Prisma.Decimal(0),
          );
          const precioSaldoAnul = new Prisma.Decimal(saldoAnul.precioUnit);
          const newIngresosBsAnul = Prisma.Decimal.max(
            new Prisma.Decimal((saldoAnul as any).ingresosBs ?? 0).sub(precioSinIvaAnul.mul(recibido)),
            new Prisma.Decimal(0),
          );
          const newPrecioPromAnul = nuevoIngresoAnul.gt(0)
            ? newIngresosBsAnul.div(nuevoIngresoAnul)
            : new Prisma.Decimal(0);
          await (prisma.saldoMensual.update as any)({
            where: { id: saldoAnul.id },
            data: {
              ingresoQty:     nuevoIngresoAnul,
              saldoFinal:     nuevoFinalAnul,
              totalBs:        nuevoFinalAnul.mul(precioSaldoAnul),
              ingresosBs:     newIngresosBsAnul,
              precioUnitProm: newPrecioPromAnul,
              totalBsProm:    nuevoFinalAnul.mul(newPrecioPromAnul),
            },
          });
        }
      }

      contraAsientos++;
    }

    const [compraAnulada, anulacion] = await prisma.$transaction([
      prisma.compra.update({
        where: { id },
        data: { estado: "ANULADA" },
        include: {
          proveedor: true,
          usuarioRegistro: { select: { id: true, nombre: true, email: true } },
          items: { include: { producto: { select: { id: true, codigo: true, nombre: true } } } },
        },
      }),
      prisma.anulacionCompra.create({
        data: { compraId: id, usuarioId: userId, motivo },
        include: { usuario: { select: { id: true, nombre: true, email: true } } },
      }),
    ]);

    await prisma.log.create({
      data: { usuarioId: userId, accion: "ANULAR_COMPRA", data: { compraId: id, motivo, contraAsientos, esRetroactivo } },
    });

    logger.info({ userId, compraId: id, contraAsientos, esRetroactivo }, "Compra anulada");
    return { compra: compraAnulada, anulacion, contraAsientos };
  },

  async getAnulaciones() {
    return prisma.anulacionCompra.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        usuario: { select: { id: true, nombre: true, email: true } },
        compra: {
          select: {
            id: true,
            estado: true,
            createdAt: true,
            fechaOperacion: true,
            recibidoAt: true,
            numeroFactura: true,
            tipoDocumento: true,
            proveedor: { select: { id: true, nombre: true, lugar: true } },
            items: {
              select: {
                id: true,
                productoId: true,
                cantidadPedida: true,
                cantidadRecibida: true,
                precioUnit: true,
                totalBs: true,
                producto: { select: { id: true, codigo: true, nombre: true, unidad: true } },
              },
            },
          },
        },
      },
    });
  },
};
