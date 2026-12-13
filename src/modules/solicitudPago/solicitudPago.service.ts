import { Prisma } from "@prisma/client";
import { PARA_CODIGO, codigoPedido } from "../pedidosLocales/pedidosLocales.codigo.js";
import { prisma } from "../../config/prisma.js";
import { logger } from "../../config/logger.js";
import { HttpError } from "../../errors/http.error.js";
import { tieneRecepciones } from "../almacenSolicitud/almacenSolicitud.service.js";
import { notificar } from "../notificaciones/notificaciones.service.js";
import { cerrarFaltantes } from "../pedidosLocales/pedidosLocales.compras.js";
import { descripcionDocumento, hayCosasParaAlmacen, referenciaDocumento, validarAsignaciones } from "../pedidosLocales/pedidosLocales.compras.js";
import { EMPRESA_SOLICITUDES, TIPOS_FIRMA } from "./solicitudPago.schema.js";
import type {
  AnularSolicitudDTO,
  CreateSolicitudDTO,
  EntregaSolicitudDTO,
  FacturaSolicitudDTO,
  PagarSolicitudDTO,
  SolicitudQueryDTO,
  TipoFirma,
  UpdateSolicitudDTO,
} from "./solicitudPago.types.js";

const ETIQUETA_FIRMA: Record<TipoFirma, string> = {
  ELABORADO: "Elaboró",
  REVISADO: "Revisó",
  VISTO_BUENO: "VºBº",
  ADMINISTRADOR: "Administración",
};

// Si el proveedor no tenía NIT, queda guardado el que se escribió en la solicitud para la próxima vez.
// Nunca se pisa un NIT que ya tenga (si falla, no frena la solicitud).
async function recordarNit(userId: number, proveedorId?: number | null, nit?: string | null) {
  const valor = nit?.trim();
  if (!proveedorId || !valor) return;
  try {
    const { count } = await prisma.proveedor.updateMany({
      where: { id: proveedorId, OR: [{ nit: null }, { nit: "" }] },
      data: { nit: valor },
    });
    if (count) await registrar(userId, "UPDATE_PROVEEDOR", { proveedorId, nit: valor, origen: "solicitud de pago" });
  } catch (error) {
    logger.warn({ error, proveedorId }, "No se pudo guardar el NIT del proveedor");
  }
}

// La cuenta usada queda guardada en el proveedor para la próxima solicitud (si falla, no frena la solicitud)
async function recordarCuenta(proveedorId?: number | null, banco?: string | null, cuenta?: string | null) {
  const b = banco?.trim();
  const c = cuenta?.trim();
  if (!proveedorId || !b || !c) return;
  try {
    await prisma.proveedorCuenta.upsert({
      where: { proveedorId_banco_cuenta: { proveedorId, banco: b, cuenta: c } },
      update: { ultimoUso: new Date() },
      create: { proveedorId, banco: b, cuenta: c },
    });
  } catch (error) {
    logger.warn({ error, proveedorId }, "No se pudo guardar la cuenta del proveedor");
  }
}

// Firmantes por defecto: lo que se marcó como predeterminado (si falla, no frena la solicitud)
async function guardarFirmantes(empresa: string, data: { solicitadoPor: string; firmas?: Partial<Record<TipoFirma, { nombre: string; cargo?: string | null | undefined } | undefined>> | undefined; guardarFirmantes?: boolean | undefined }) {
  if (!data.guardarFirmantes) return;
  try {
    const firmas: Record<string, { nombre: string; cargo: string | null }> = {};
    for (const tipo of TIPOS_FIRMA) {
      const f = data.firmas?.[tipo];
      if (f) firmas[tipo] = { nombre: f.nombre, cargo: f.cargo ?? null };
    }
    await prisma.solicitudPagoConfig.upsert({
      where: { empresa },
      update: { solicitadoPor: data.solicitadoPor, firmas },
      create: { empresa, solicitadoPor: data.solicitadoPor, firmas },
    });
  } catch (error) {
    logger.warn({ error }, "No se pudieron guardar los firmantes por defecto");
  }
}

const incluir = {
  items: {
    orderBy: { orden: "asc" },
    include: {
      asignaciones: {
        orderBy: [{ pedidoLinea: { pedido: { numero: "asc" } } }, { pedidoLinea: { orden: "asc" } }],
        include: {
          pedidoLinea: {
            select: {
              id: true,
              descripcion: true,
              unidad: true,
              cantidadAprobada: true,
              pedido: { select: { id: true, numero: true, ...PARA_CODIGO, solicitante: { select: { nombre: true } } } },
            },
          },
        },
      },
    },
  },
  firmas: true,
  proveedor: { select: { id: true, nombre: true } },
  compra: {
    select: {
      id: true,
      estado: true,
      tipoDocumento: true,
      numeroFactura: true,
      proveedor: { select: { nombre: true } },
    },
  },
} satisfies Prisma.SolicitudPagoInclude;

const ordenFirmas = (a: { tipo: string }, b: { tipo: string }) =>
  TIPOS_FIRMA.indexOf(a.tipo as TipoFirma) - TIPOS_FIRMA.indexOf(b.tipo as TipoFirma);

// Cada pedido que aparece en la solicitud lleva su código (SIS 1/11-12-2026) ya armado
function conFirmasOrdenadas<T extends { firmas: Array<{ tipo: string }>; items?: unknown }>(solicitud: T): T {
  const items = (solicitud.items as Array<{ asignaciones?: Array<{ pedidoLinea: { pedido: Parameters<typeof codigoPedido>[0] } }> }> | undefined)?.map((it) => ({
    ...it,
    asignaciones: it.asignaciones?.map((a) => ({ ...a, pedidoLinea: { ...a.pedidoLinea, pedido: { ...a.pedidoLinea.pedido, codigo: codigoPedido(a.pedidoLinea.pedido) } } })),
  }));
  return { ...solicitud, ...(items ? { items } : {}), firmas: [...solicitud.firmas].sort(ordenFirmas) };
}

// Filtro por mes (anio/mes) o por rango de fechas (desde/hasta, ambos días incluidos)
function filtroPeriodo(q: { anio?: number | undefined; mes?: number | undefined; desde?: string | undefined; hasta?: string | undefined }) {
  const filtro: Prisma.SolicitudPagoWhereInput = {};
  if (q.anio) filtro.anio = q.anio;
  if (q.mes) filtro.mes = q.mes;
  if (q.desde || q.hasta) {
    filtro.fecha = {
      ...(q.desde ? { gte: new Date(`${q.desde}T00:00:00.000Z`) } : {}),
      ...(q.hasta ? { lte: new Date(`${q.hasta}T23:59:59.999Z`) } : {}),
    };
  }
  return filtro;
}

function anioMes(fecha: Date) {
  return { anio: fecha.getUTCFullYear(), mes: fecha.getUTCMonth() + 1 };
}

// Un ítem con pedidos locales es un documento (factura o cotización): su total es
// la suma de lo asignado a cada línea de pedido, y la descripción y el Nº de ítem
// se arman solos si no se escribieron.
function prepararItems(items: CreateSolicitudDTO["items"]) {
  // Con pedidos, la numeración de ítems corre seguida por toda la solicitud
  const hayPedidos = items.some((i) => (i.pedidos ?? []).length > 0);
  let siguiente = 1;
  return items.map((item, indice) => {
    const pedidos = item.pedidos ?? [];
    const desde = siguiente;
    siguiente += Math.max(1, pedidos.length);
    if (pedidos.length > 0) {
      const total = pedidos.reduce((suma, a) => suma.add(a.montoBs), new Prisma.Decimal(0)).toDecimalPlaces(2);
      return {
        orden: indice + 1,
        referencia: item.referencia?.trim() || referenciaDocumento(desde, pedidos.length),
        descripcion: item.descripcion,
        documento: item.documento?.trim() || null,
        cantidad: 1,
        precioUnit: total,
        descuento: 0,
        total,
        pedidos,
      };
    }
    if (!item.descripcion) throw new HttpError(`El ítem ${indice + 1} necesita su descripción`, 400);
    const total = new Prisma.Decimal(item.cantidad).mul(item.precioUnit).sub(item.descuento).toDecimalPlaces(2);
    if (total.isNegative()) {
      throw new HttpError(`El descuento del ítem ${indice + 1} supera su valor`, 400);
    }
    return {
      orden: indice + 1,
      referencia: item.referencia?.trim() || (hayPedidos ? String(desde) : null),
      descripcion: item.descripcion,
      documento: item.documento?.trim() || null,
      cantidad: item.cantidad,
      precioUnit: item.precioUnit,
      descuento: item.descuento,
      total,
      pedidos,
    };
  });
}

type ItemPreparado = ReturnType<typeof prepararItems>[number];

// Valida las líneas de pedido (dentro de la transacción) y arma lo que se guarda
async function itemsParaGuardar(tx: Prisma.TransactionClient, items: ItemPreparado[], empresa: string, solicitudId: string | null) {
  const lineas = await validarAsignaciones(tx, { empresa, solicitudIdExcluir: solicitudId }, items);
  return items.map(({ pedidos, ...item }) => ({
    ...item,
    descripcion: item.descripcion || descripcionDocumento(pedidos.map((a) => lineas.get(a.pedidoLineaId)?.descripcion ?? "")),
    ...(pedidos.length
      ? { asignaciones: { create: pedidos.map((a) => ({ pedidoLineaId: a.pedidoLineaId, cantidad: a.cantidad, montoBs: a.montoBs })) } }
      : {}),
  }));
}

const conPedidos = (items: ItemPreparado[]) => items.some((i) => i.pedidos.length > 0);
// Lo comprado con pedidos locales lo recibe almacén, salvo que todo sean servicios
const cosasParaAlmacen = (items: ItemPreparado[]) => hayCosasParaAlmacen(items.flatMap((i) => i.pedidos.map((a) => a.pedidoLineaId)));

// Avisa a quienes pidieron cuando lo suyo entra en una solicitud o se paga
async function avisarPedidos(solicitudId: string, tipo: "EN_COMPRA" | "PAGADA") {
  try {
    const asignaciones = await prisma.solicitudPagoAsignacion.findMany({
      where: { solicitudItem: { solicitudId } },
      select: { cantidad: true, pedidoLinea: { select: { id: true, descripcion: true, unidad: true, cantidadAprobada: true, esServicio: true, pedido: { select: { id: true, numero: true, solicitanteId: true, ...PARA_CODIGO } } } } },
    });
    // Si lo que se compra es menos de lo aprobado, se dice cuánto falta
    const compradoPorLinea = new Map<string, number>();
    for (const a of asignaciones) compradoPorLinea.set(a.pedidoLinea.id, (compradoPorLinea.get(a.pedidoLinea.id) ?? 0) + Number(a.cantidad));
    const porPedido = new Map<string, { numero: string; userId: number; cosas: string[]; soloServicios: boolean }>();
    for (const a of asignaciones) {
      const p = a.pedidoLinea.pedido;
      const actual = porPedido.get(p.id) ?? { numero: codigoPedido(p), userId: p.solicitanteId, cosas: [], soloServicios: true };
      if (!a.pedidoLinea.esServicio) actual.soloServicios = false;
      const aprobada = Number(a.pedidoLinea.cantidadAprobada ?? 0);
      const comprado = compradoPorLinea.get(a.pedidoLinea.id) ?? 0;
      actual.cosas.push(
        tipo === "EN_COMPRA" && comprado < aprobada - 0.0001
          ? `${a.pedidoLinea.descripcion} (se compra ${comprado} de ${aprobada} ${a.pedidoLinea.unidad})`
          : a.pedidoLinea.descripcion,
      );
      porPedido.set(p.id, actual);
    }
    await notificar(
      [...porPedido.entries()].map(([id, p]) => ({
        userId: p.userId,
        tipo: tipo === "EN_COMPRA" ? "PEDIDO_LOCAL_EN_COMPRA" : "PEDIDO_LOCAL_EN_CAMINO",
        titulo: `Pedido ${p.numero}: ${tipo === "EN_COMPRA" ? "ya se está comprando" : p.soloServicios ? "ya se pagó, el servicio está completo" : "ya se pagó, está en camino"}`,
        mensaje: p.cosas.slice(0, 5).join(", ") + (p.cosas.length > 5 ? ` y ${p.cosas.length - 5} más` : ""),
        enlace: `/pedidos-locales/${id}`,
      })),
    );
  } catch (error) {
    logger.warn({ error, solicitudId }, "No se pudo avisar a los pedidos locales");
  }
}

const sumar = (items: Array<{ total: Prisma.Decimal }>) =>
  items.reduce((suma, item) => suma.add(item.total), new Prisma.Decimal(0)).toDecimalPlaces(2);

async function validarVinculos(proveedorId?: number | null, compraId?: string | null) {
  if (proveedorId) {
    const proveedor = await prisma.proveedor.findUnique({ where: { id: proveedorId }, select: { id: true } });
    if (!proveedor) throw new HttpError("Proveedor no encontrado", 404);
  }
  if (compraId) {
    const compra = await prisma.compra.findUnique({ where: { id: compraId }, select: { id: true } });
    if (!compra) throw new HttpError("Pedido de compra no encontrado", 404);
  }
}

// Con mercadería ya recibida, cambiar o quitar la solicitud dejaría el almacén sin respaldo
async function exigirSinRecepciones(id: string, accion: string) {
  if (await tieneRecepciones(id)) {
    throw new HttpError(`Almacén ya recibió algo de esta solicitud: no se puede ${accion}. Primero almacén debe revertir esa llegada (Recepción de compras).`, 409);
  }
}

async function obtener(id: string) {
  const solicitud = await prisma.solicitudPago.findUnique({ where: { id }, include: incluir });
  if (!solicitud) throw new HttpError("Solicitud de pago no encontrada", 404);
  return solicitud;
}

async function registrar(userId: number, accion: string, data: Prisma.InputJsonValue) {
  await prisma.log.create({ data: { usuarioId: userId, accion, data } });
}

function todasFirmadas(firmas: Array<{ tipo: string; firmadoAt: Date | null }>) {
  return TIPOS_FIRMA.every((tipo) => firmas.some((f) => f.tipo === tipo && f.firmadoAt !== null));
}

// El número que toca en el mes: el primero libre. Las anuladas conservan el suyo a la vista
// pero lo dejan libre para la siguiente; lo mismo las eliminadas.
async function numeroLibre(db: Prisma.TransactionClient, empresa: string, anio: number, mes: number) {
  const filas = await db.solicitudPago.findMany({ where: { empresa, anio, mes }, select: { numero: true, estado: true } });
  if (filas.length === 0) return 1;
  const usados = new Set(filas.filter((f) => f.estado !== "ANULADA").map((f) => f.numero));
  // El mes puede arrancar en un número distinto de 1 (sigue la numeración que ya traían)
  let numero = Math.min(...filas.map((f) => f.numero));
  while (usados.has(numero)) numero += 1;
  return numero;
}

export const solicitudPagoService = {
  // Datos que se repiten de una solicitud a la siguiente: quién solicita y los nombres de las firmas
  async getDefaults(anio: number, mes: number, empresa: string = EMPRESA_SOLICITUDES) {
    const siguiente = await numeroLibre(prisma, empresa, anio, mes);
    // Primero lo que se dejó como predeterminado; si no hay, lo de la última solicitud
    const config = await prisma.solicitudPagoConfig.findUnique({ where: { empresa } });
    const ultima = await prisma.solicitudPago.findFirst({
      where: { empresa },
      orderBy: { createdAt: "desc" },
      select: { solicitadoPor: true, firmas: { select: { tipo: true, nombre: true, cargo: true } } },
    });
    const firmas: Record<string, { nombre: string; cargo: string | null }> = {};
    for (const firma of ultima?.firmas ?? []) firmas[firma.tipo] = { nombre: firma.nombre, cargo: firma.cargo };
    const guardadas = (config?.firmas ?? {}) as Record<string, { nombre: string; cargo: string | null }>;
    for (const [tipo, firma] of Object.entries(guardadas)) if (firma?.nombre) firmas[tipo] = firma;
    return {
      siguienteNumero: siguiente,
      solicitadoPor: config?.solicitadoPor || ultima?.solicitadoPor || "",
      firmas,
      predeterminadosGuardados: Boolean(config),
    };
  },

  async createSolicitud(data: CreateSolicitudDTO, userId: number) {
    await validarVinculos(data.proveedorId, data.compraId);
    const items = prepararItems(data.items);
    const total = sumar(items);
    const { anio, mes } = anioMes(data.fecha);
    const empresa = data.empresa ?? EMPRESA_SOLICITUDES;
    // Lo comprado con pedidos locales siempre lo recibe almacén
    const paraAlmacen = (await cosasParaAlmacen(items)) || (data.paraAlmacen ?? false);

    const usuario = await prisma.user.findUnique({ where: { id: userId }, select: { nombre: true } });
    const defaults = await this.getDefaults(anio, mes, empresa);
    const ahora = new Date();
    const firmas = TIPOS_FIRMA.map((tipo) => {
      const propia = data.firmas?.[tipo];
      const previa = defaults.firmas[tipo];
      return {
        tipo,
        // (el formulario de EMUSA no lleva firmas impresas: ahí no se rellena solo)
        nombre: propia?.nombre || previa?.nombre || (tipo === "ELABORADO" && empresa === EMPRESA_SOLICITUDES ? (usuario?.nombre ?? "") : ""),
        cargo: propia?.cargo ?? previa?.cargo ?? null,
        // Quien arma la solicitud queda registrado como "Elaboró" en el mismo acto
        ...(tipo === "ELABORADO" ? { usuarioId: userId, usuarioNombre: usuario?.nombre ?? null, firmadoAt: ahora } : {}),
      };
    });

    const maxIntentos = data.numero ? 1 : 5;
    for (let intento = 1; intento <= maxIntentos; intento += 1) {
      try {
        const creada = await prisma.$transaction(async (tx) => {
          const numero = data.numero ?? (await numeroLibre(tx, empresa, anio, mes));
          return tx.solicitudPago.create({
            data: {
              empresa,
              anio,
              mes,
              numero,
              fecha: data.fecha,
              solicitadoPor: data.solicitadoPor || defaults.solicitadoPor,
              cotizacion: data.cotizacion || null,
              destino: data.destino || null,
              informeUso: data.informeUso || null,
              observaciones: data.observaciones || null,
              total,
              proveedorId: data.proveedorId ?? null,
              compraId: data.compraId ?? null,
              beneficiarioNombre: data.beneficiarioNombre,
              beneficiarioNit: data.beneficiarioNit || null,
              banco: data.banco || null,
              cuenta: data.cuenta || null,
              tipoDocumento: data.tipoDocumento ?? null,
              numeroFactura: data.tipoDocumento && data.tipoDocumento !== "SIN_DOCUMENTO" ? data.numeroFactura || null : null,
              documentoRegistradoAt: data.tipoDocumento ? ahora : null,
              estadoEntrega: data.estadoEntrega ?? "PENDIENTE",
              notaEntrega: data.notaEntrega || null,
              creadoPorId: userId,
              paraAlmacen,
              items: { create: await itemsParaGuardar(tx, items, empresa, null) },
              firmas: { create: firmas },
            },
            include: incluir,
          });
        });
        await registrar(userId, "CREATE_SOLICITUD_PAGO", { solicitudId: creada.id, empresa, numero: creada.numero, anio, mes, total: Number(total) });
        await recordarCuenta(data.proveedorId, data.banco, data.cuenta);
        await recordarNit(userId, data.proveedorId, data.beneficiarioNit);
        await guardarFirmantes(empresa, data);
        logger.info({ userId, solicitudId: creada.id, action: "CREATE_SOLICITUD_PAGO" }, "Solicitud de pago creada");
        await cerrarFaltantes(items.flatMap((i) => i.pedidos.filter((a) => a.cerrarFaltante).map((a) => a.pedidoLineaId)), userId);
        if (conPedidos(items)) await avisarPedidos(creada.id, "EN_COMPRA");
        return conFirmasOrdenadas(creada);
      } catch (error) {
        const repetido = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
        if (!repetido) throw error;
        if (data.numero) {
          throw new HttpError(`Ya existe la solicitud Nº ${data.numero} de ${empresa} de ${mes}/${anio}`, 409);
        }
        if (intento === maxIntentos) throw new HttpError("No se pudo asignar el número de la solicitud, intenta de nuevo", 409);
      }
    }
    throw new HttpError("No se pudo crear la solicitud", 500);
  },

  async updateSolicitud(id: string, data: UpdateSolicitudDTO, userId: number) {
    const actual = await obtener(id);
    if (actual.estado === "PAGADA" || actual.estado === "ANULADA") {
      throw new HttpError(
        actual.estado === "PAGADA"
          ? "La solicitud ya está pagada: no se puede modificar su contenido"
          : "La solicitud está anulada: no se puede modificar",
        409,
      );
    }
    await exigirSinRecepciones(id, "modificar");
    await validarVinculos(data.proveedorId, data.compraId);
    const items = prepararItems(data.items);
    const paraAlmacenEdit = await cosasParaAlmacen(items);
    const total = sumar(items);
    const { anio, mes } = anioMes(data.fecha);

    const actualizada = await prisma.$transaction(async (tx) => {
      let numero = actual.numero;
      if (anio !== actual.anio || mes !== actual.mes) {
        // Cambió de mes: toma el primer número libre del mes nuevo
        numero = await numeroLibre(tx, actual.empresa, anio, mes);
      }

      await tx.solicitudPagoItem.deleteMany({ where: { solicitudId: id } });
      const itemsGuardar = await itemsParaGuardar(tx, items, actual.empresa, id);
      const volvioABorrador = actual.estado === "SOLICITADA";
      // Si el contenido cambia, las firmas de revisión ya no corresponden: se vuelven a pedir
      await tx.solicitudPagoFirma.updateMany({
        where: { solicitudId: id, tipo: { in: ["REVISADO", "VISTO_BUENO", "ADMINISTRADOR"] } },
        data: { usuarioId: null, usuarioNombre: null, firmadoAt: null },
      });
      for (const tipo of TIPOS_FIRMA) {
        const texto = data.firmas?.[tipo];
        if (texto) {
          await tx.solicitudPagoFirma.update({
            where: { solicitudId_tipo: { solicitudId: id, tipo } },
            data: { nombre: texto.nombre, cargo: texto.cargo ?? null },
          });
        }
      }

      return tx.solicitudPago.update({
        where: { id },
        data: {
          anio,
          mes,
          numero,
          fecha: data.fecha,
          solicitadoPor: data.solicitadoPor,
          cotizacion: data.cotizacion || null,
          // Si no llega (pantalla sin actualizar) se conserva el que tenía
          ...(data.destino !== undefined ? { destino: data.destino || null } : {}),
          informeUso: data.informeUso || null,
          observaciones: data.observaciones || null,
          total,
          proveedorId: data.proveedorId ?? null,
          compraId: data.compraId ?? null,
          beneficiarioNombre: data.beneficiarioNombre,
          beneficiarioNit: data.beneficiarioNit || null,
          banco: data.banco || null,
          cuenta: data.cuenta || null,
          ...(data.tipoDocumento !== undefined
            ? {
                tipoDocumento: data.tipoDocumento ?? null,
                numeroFactura: data.tipoDocumento && data.tipoDocumento !== "SIN_DOCUMENTO" ? data.numeroFactura || null : null,
              }
            : {}),
          ...(data.estadoEntrega ? { estadoEntrega: data.estadoEntrega } : {}),
          ...(data.notaEntrega !== undefined ? { notaEntrega: data.notaEntrega || null } : {}),
          ...(volvioABorrador ? { estado: "BORRADOR" as const } : {}),
          ...(conPedidos(items) ? { paraAlmacen: paraAlmacenEdit || (data.paraAlmacen ?? false) } : data.paraAlmacen !== undefined ? { paraAlmacen: data.paraAlmacen } : {}),
          items: { create: itemsGuardar },
        },
        include: incluir,
      });
    });

    await recordarCuenta(data.proveedorId, data.banco, data.cuenta);
    await recordarNit(userId, data.proveedorId, data.beneficiarioNit);
    await guardarFirmantes(actual.empresa, data);
    await registrar(userId, "UPDATE_SOLICITUD_PAGO", { solicitudId: id, numero: actualizada.numero, total: Number(total) });
    await cerrarFaltantes(items.flatMap((i) => i.pedidos.filter((a) => a.cerrarFaltante).map((a) => a.pedidoLineaId)), userId);
    const habiaPedidos = actual.items.some((i) => i.asignaciones.length > 0);
    if (conPedidos(items) && !habiaPedidos) await avisarPedidos(id, "EN_COMPRA");
    return conFirmasOrdenadas(actualizada);
  },

  async getSolicitudes(query: SolicitudQueryDTO) {
    const where: Prisma.SolicitudPagoWhereInput = { empresa: query.empresa ?? EMPRESA_SOLICITUDES };
    const and: Prisma.SolicitudPagoWhereInput[] = [];
    Object.assign(where, filtroPeriodo(query));
    if (query.estado) where.estado = query.estado;
    if (query.entrega) where.estadoEntrega = query.entrega;
    if (query.factura === "PENDIENTE") and.push({ tipoDocumento: null, estado: { not: "ANULADA" } });
    else if (query.factura) where.tipoDocumento = query.factura;
    if (query.busqueda) {
      const texto = { contains: query.busqueda, mode: "insensitive" as const };
      const numero = Number(query.busqueda);
      and.push({
        OR: [
          { beneficiarioNombre: texto },
          { beneficiarioNit: texto },
          { numeroFactura: texto },
          { cotizacion: texto },
          { destino: texto },
          { informeUso: texto },
          { items: { some: { descripcion: texto } } },
          ...(Number.isInteger(numero) ? [{ numero }] : []),
        ],
      });
    }
    if (and.length) where.AND = and;

    const orderBy: Prisma.SolicitudPagoOrderByWithRelationInput[] =
      query.anio && query.mes ? [{ numero: "asc" }] : [{ fecha: "desc" }, { numero: "desc" }];

    if (query.sinPaginar) {
      const solicitudes = await prisma.solicitudPago.findMany({ where, orderBy, include: incluir });
      return { solicitudes: solicitudes.map(conFirmasOrdenadas), meta: { total: solicitudes.length } };
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const [solicitudes, total] = await Promise.all([
      prisma.solicitudPago.findMany({ where, orderBy, include: incluir, skip: (page - 1) * limit, take: limit }),
      prisma.solicitudPago.count({ where }),
    ]);
    return {
      solicitudes: solicitudes.map(conFirmasOrdenadas),
      meta: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    };
  },

  async getSolicitudById(id: string) {
    return conFirmasOrdenadas(await obtener(id));
  },

  // Contadores del tablero del mes: cuántas hay en cada estado y cuánto dinero representan
  async getResumen(rango: { empresa?: string | undefined; anio?: number | undefined; mes?: number | undefined; desde?: string | undefined; hasta?: string | undefined } = {}) {
    const where: Prisma.SolicitudPagoWhereInput = { empresa: rango.empresa ?? EMPRESA_SOLICITUDES, ...filtroPeriodo(rango) };
    const [porEstado, pagadasSinDocumento, entregaPendiente] = await Promise.all([
      prisma.solicitudPago.groupBy({ by: ["estado"], where, _count: { _all: true }, _sum: { total: true } }),
      prisma.solicitudPago.count({ where: { ...where, estado: "PAGADA", tipoDocumento: null } }),
      prisma.solicitudPago.count({ where: { ...where, estado: "PAGADA", estadoEntrega: { not: "COMPLETADO" } } }),
    ]);
    const estados = { BORRADOR: 0, SOLICITADA: 0, PAGADA: 0, ANULADA: 0 };
    const montos = { BORRADOR: 0, SOLICITADA: 0, PAGADA: 0, ANULADA: 0 };
    for (const fila of porEstado) {
      estados[fila.estado] = fila._count._all;
      montos[fila.estado] = Number(fila._sum.total ?? 0);
    }
    return {
      total: estados.BORRADOR + estados.SOLICITADA + estados.PAGADA + estados.ANULADA,
      estados,
      montos,
      // Ya se pagaron y todavía no tienen factura ni recibo registrado
      pagadasSinDocumento,
      // Ya se pagaron y lo comprado todavía no llegó o la obra no terminó
      pagadasPorEntregar: entregaPendiente,
    };
  },

  // Beneficiarios = proveedores del sistema, con las cuentas bancarias que ya se les usó
  async getBeneficiarios(search?: string) {
    const texto = search ? { contains: search, mode: "insensitive" as const } : undefined;
    const proveedores = await prisma.proveedor.findMany({
      where: texto ? { OR: [{ nombre: texto }, { nit: texto }, { razonSocial: texto }] } : {},
      orderBy: { nombre: "asc" },
      select: {
        id: true,
        nombre: true,
        nit: true,
        cuentas: { orderBy: { ultimoUso: "desc" }, select: { id: true, banco: true, cuenta: true } },
      },
      take: 40,
    });
    return proveedores.map((p) => ({
      nombre: p.nombre,
      nit: p.nit,
      banco: p.cuentas[0]?.banco ?? null,
      cuenta: p.cuentas[0]?.cuenta ?? null,
      cuentas: p.cuentas,
      proveedorId: p.id,
      origen: "proveedor" as const,
    }));
  },

  async firmar(id: string, tipo: Exclude<TipoFirma, "ELABORADO">, userId: number) {
    const solicitud = await obtener(id);
    if (solicitud.estado === "PAGADA" || solicitud.estado === "ANULADA") {
      throw new HttpError("La solicitud ya no admite firmas", 409);
    }
    const firma = solicitud.firmas.find((f) => f.tipo === tipo);
    if (firma?.firmadoAt) throw new HttpError(`Ya tiene la firma de ${ETIQUETA_FIRMA[tipo]}`, 409);

    const anterior = TIPOS_FIRMA[TIPOS_FIRMA.indexOf(tipo) - 1]!;
    if (!solicitud.firmas.some((f) => f.tipo === anterior && f.firmadoAt)) {
      throw new HttpError(`Primero debe firmar ${ETIQUETA_FIRMA[anterior]}`, 409);
    }

    const usuario = await prisma.user.findUnique({ where: { id: userId }, select: { nombre: true } });
    const ahora = new Date();
    await prisma.solicitudPagoFirma.upsert({
      where: { solicitudId_tipo: { solicitudId: id, tipo } },
      update: { usuarioId: userId, usuarioNombre: usuario?.nombre ?? null, firmadoAt: ahora, ...(firma?.nombre ? {} : { nombre: usuario?.nombre ?? "" }) },
      create: { solicitudId: id, tipo, nombre: usuario?.nombre ?? "", usuarioId: userId, usuarioNombre: usuario?.nombre ?? null, firmadoAt: ahora },
    });

    const firmas = solicitud.firmas.map((f) => (f.tipo === tipo ? { ...f, firmadoAt: ahora } : f));
    if (todasFirmadas(firmas) && solicitud.estado === "BORRADOR") {
      await prisma.solicitudPago.update({ where: { id }, data: { estado: "SOLICITADA" } });
    }
    await registrar(userId, "FIRMAR_SOLICITUD_PAGO", { solicitudId: id, tipo });
    return conFirmasOrdenadas(await obtener(id));
  },

  // Quitar una firma también quita las que dependen de ella (las siguientes)
  async quitarFirma(id: string, tipo: Exclude<TipoFirma, "ELABORADO">, userId: number) {
    const solicitud = await obtener(id);
    if (solicitud.estado === "PAGADA" || solicitud.estado === "ANULADA") {
      throw new HttpError("La solicitud ya no admite cambios en las firmas", 409);
    }
    const desde = TIPOS_FIRMA.indexOf(tipo);
    await prisma.solicitudPagoFirma.updateMany({
      where: { solicitudId: id, tipo: { in: TIPOS_FIRMA.slice(desde) as unknown as TipoFirma[] } },
      data: { usuarioId: null, usuarioNombre: null, firmadoAt: null },
    });
    if (solicitud.estado === "SOLICITADA") {
      await prisma.solicitudPago.update({ where: { id }, data: { estado: "BORRADOR" } });
    }
    await registrar(userId, "QUITAR_FIRMA_SOLICITUD_PAGO", { solicitudId: id, tipo });
    return conFirmasOrdenadas(await obtener(id));
  },

  async registrarFactura(id: string, data: FacturaSolicitudDTO, userId: number) {
    const solicitud = await obtener(id);
    if (solicitud.estado === "ANULADA") throw new HttpError("La solicitud está anulada", 409);
    const numero = data.tipoDocumento && data.tipoDocumento !== "SIN_DOCUMENTO" ? data.numeroFactura?.trim() || null : null;
    await prisma.solicitudPago.update({
      where: { id },
      data: { tipoDocumento: data.tipoDocumento, numeroFactura: numero, documentoRegistradoAt: data.tipoDocumento ? new Date() : null },
    });
    await registrar(userId, "FACTURA_SOLICITUD_PAGO", {
      solicitudId: id,
      antes: { tipoDocumento: solicitud.tipoDocumento, numeroFactura: solicitud.numeroFactura },
      despues: { tipoDocumento: data.tipoDocumento, numeroFactura: numero },
    });
    return conFirmasOrdenadas(await obtener(id));
  },

  async registrarEntrega(id: string, data: EntregaSolicitudDTO, userId: number) {
    const solicitud = await obtener(id);
    if (solicitud.estado === "ANULADA") throw new HttpError("La solicitud está anulada", 409);
    await prisma.solicitudPago.update({
      where: { id },
      data: { estadoEntrega: data.estadoEntrega, notaEntrega: data.notaEntrega || null },
    });
    await registrar(userId, "ENTREGA_SOLICITUD_PAGO", { solicitudId: id, estadoEntrega: data.estadoEntrega, nota: data.notaEntrega ?? null });
    return conFirmasOrdenadas(await obtener(id));
  },

  async pagar(id: string, data: PagarSolicitudDTO, userId: number) {
    const solicitud = await obtener(id);
    if (solicitud.estado === "PAGADA") throw new HttpError("La solicitud ya está pagada", 409);
    if (solicitud.estado === "ANULADA") throw new HttpError("La solicitud está anulada", 409);
    await prisma.solicitudPago.update({
      where: { id },
      data: {
        estado: "PAGADA",
        fechaPago: data.fechaPago,
        referenciaPago: data.referenciaPago || null,
        pagadoPorId: userId,
        pagadoAt: new Date(),
      },
    });
    await registrar(userId, "PAGAR_SOLICITUD_PAGO", { solicitudId: id, numero: solicitud.numero, total: Number(solicitud.total) });
    if (solicitud.items.some((i) => i.asignaciones.length > 0)) await avisarPedidos(id, "PAGADA");
    return conFirmasOrdenadas(await obtener(id));
  },

  async revertirPago(id: string, userId: number) {
    const solicitud = await obtener(id);
    if (solicitud.estado !== "PAGADA") throw new HttpError("La solicitud no está pagada", 409);
    await prisma.solicitudPago.update({
      where: { id },
      data: {
        estado: todasFirmadas(solicitud.firmas) ? "SOLICITADA" : "BORRADOR",
        fechaPago: null,
        referenciaPago: null,
        pagadoPorId: null,
        pagadoAt: null,
      },
    });
    await registrar(userId, "REVERTIR_PAGO_SOLICITUD_PAGO", { solicitudId: id });
    return conFirmasOrdenadas(await obtener(id));
  },

  async anular(id: string, data: AnularSolicitudDTO, userId: number) {
    const solicitud = await obtener(id);
    if (solicitud.estado === "ANULADA") throw new HttpError("La solicitud ya está anulada", 409);
    await exigirSinRecepciones(id, "anular");
    await prisma.solicitudPago.update({
      where: { id },
      data: { estado: "ANULADA", motivoAnulacion: data.motivo, anuladoPorId: userId, anuladoAt: new Date() },
    });
    await registrar(userId, "ANULAR_SOLICITUD_PAGO", { solicitudId: id, numero: solicitud.numero, motivo: data.motivo, estabaPagada: solicitud.estado === "PAGADA" });
    return conFirmasOrdenadas(await obtener(id));
  },

  // Borra la solicitud por completo (ítems y firmas caen en cascada). No toca el
  // pedido de compra, el proveedor ni sus cuentas. Si era la última del mes, su
  // número queda libre para la siguiente. Solo queda el rastro en el log.
  async eliminar(id: string, userId: number) {
    const solicitud = await obtener(id);
    const { numero, anio, mes } = solicitud;
    await exigirSinRecepciones(id, "eliminar");
    await prisma.solicitudPago.delete({ where: { id } });
    await registrar(userId, "ELIMINAR_SOLICITUD_PAGO", {
      solicitudId: id, empresa: solicitud.empresa, numero, anio, mes,
      beneficiario: solicitud.beneficiarioNombre,
      total: Number(solicitud.total),
      estaba: solicitud.estado,
    });
    return { id, numero, anio, mes };
  },
};
