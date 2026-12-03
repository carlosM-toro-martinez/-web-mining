import { prisma } from "../../config/prisma.js";
import { HttpError } from "../../errors/http.error.js";

// Conciliación entre los proveedores del sistema y los emisores reales de las facturas del SIAT.
// Regla de oro: solo se liga o completa solo lo OBVIO (mismo nombre exacto); lo demás lo decide una persona.

export interface ProveedorLite {
  id: number;
  nombre: string;
  nit: string | null;
  razonSocial: string | null;
  lugar: string | null;
  contacto: string | null;
}

const digitos = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "");

// Palabras que no distinguen a un proveedor de otro
const RUIDO = new Set(["SRL", "SA", "LTDA", "DE", "DEL", "LA", "LAS", "LOS", "Y", "E", "EMPRESA", "VDA", "CIA"]);

export function tokensNombre(texto: string): string[] {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/\./g, "")
    .replace(/[^A-Z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !RUIDO.has(t));
}

// Mismo nombre aunque cambie el orden, los acentos, las mayúsculas o "S.R.L."
const claveNombre = (texto: string) => [...new Set(tokensNombre(texto))].sort().join(" ");

function jaccard(a: string, b: string) {
  const A = new Set(tokensNombre(a));
  const B = new Set(tokensNombre(b));
  if (!A.size || !B.size) return 0;
  let comunes = 0;
  for (const t of A) if (B.has(t)) comunes += 1;
  return comunes / (A.size + B.size - comunes);
}

export type EstadoConciliacion = "LIGADO" | "POR_CONFIRMAR" | "SIN_PROVEEDOR" | "CONFLICTO";

export interface Candidato extends ProveedorLite {
  motivo: "MISMO_NOMBRE" | "PARECIDO";
}

export interface FilaConciliacion {
  nit: string;
  razonSocial: string;
  nombresSiat: string[];
  facturas: number;
  vigentes: number;
  montoVigente: number;
  proveedor: ProveedorLite | null;
  estado: EstadoConciliacion;
  candidatos: Candidato[];
  // Proveedor al que se puede ligar sin dudas (mismo nombre exacto, sin NIT y sin otro igual)
  obvio: ProveedorLite | null;
}

export interface GrupoRepetidos {
  motivos: Array<"MISMO_NIT" | "MISMO_NOMBRE" | "PARECIDO">;
  proveedores: ProveedorLite[];
}

const seleccionProveedor = { id: true, nombre: true, nit: true, razonSocial: true, lugar: true, contacto: true } as const;

// Deja guardado en cada factura el proveedor que hoy tiene su NIT (y suelta el que ya no coincide)
async function sincronizarVinculos() {
  await prisma.$executeRaw`
    UPDATE "FacturaElectronica" f SET "proveedorId" = p.id
    FROM (SELECT DISTINCT ON (regexp_replace(nit, '\D', '', 'g')) id, regexp_replace(nit, '\D', '', 'g') AS d
          FROM "Proveedor" WHERE nit IS NOT NULL AND regexp_replace(nit, '\D', '', 'g') <> '' ORDER BY regexp_replace(nit, '\D', '', 'g'), id) p
    WHERE p.d = f."nitEmisor" AND f."proveedorId" IS DISTINCT FROM p.id`;
  await prisma.$executeRaw`
    UPDATE "FacturaElectronica" f SET "proveedorId" = NULL
    WHERE f."proveedorId" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "Proveedor" p WHERE p.id = f."proveedorId" AND regexp_replace(coalesce(p.nit, ''), '\D', '', 'g') = f."nitEmisor")`;
}

export const conciliacionProveedores = {
  async obtener() {
    await sincronizarVinculos();
    const [proveedores, porNombre, porEstado] = await Promise.all([
      prisma.proveedor.findMany({ select: seleccionProveedor, orderBy: { nombre: "asc" } }),
      prisma.facturaElectronica.groupBy({ by: ["nitEmisor", "razonSocialEmisor"], _count: { _all: true }, _max: { fechaEmision: true } }),
      prisma.facturaElectronica.groupBy({ by: ["nitEmisor", "estado"], _count: { _all: true }, _sum: { montoTotal: true } }),
    ]);

    const proveedoresPorNit = new Map<string, ProveedorLite[]>();
    for (const p of proveedores) {
      const d = digitos(p.nit);
      if (d) proveedoresPorNit.set(d, [...(proveedoresPorNit.get(d) ?? []), p]);
    }
    const proveedoresPorClave = new Map<string, ProveedorLite[]>();
    for (const p of proveedores) {
      const k = claveNombre(p.nombre);
      if (k) proveedoresPorClave.set(k, [...(proveedoresPorClave.get(k) ?? []), p]);
    }

    // Emisores reales: un renglón por NIT, con el nombre más reciente y todos los que usó
    const emisores = new Map<string, { razon: string; ultima: Date; nombres: Set<string>; facturas: number; vigentes: number; monto: number }>();
    for (const g of porNombre) {
      const e = emisores.get(g.nitEmisor) ?? { razon: g.razonSocialEmisor, ultima: new Date(0), nombres: new Set<string>(), facturas: 0, vigentes: 0, monto: 0 };
      e.nombres.add(g.razonSocialEmisor);
      e.facturas += g._count._all;
      if (g._max.fechaEmision && g._max.fechaEmision > e.ultima) {
        e.ultima = g._max.fechaEmision;
        e.razon = g.razonSocialEmisor;
      }
      emisores.set(g.nitEmisor, e);
    }
    for (const g of porEstado) {
      const e = emisores.get(g.nitEmisor);
      if (e && g.estado === "VIGENTE") {
        e.vigentes = g._count._all;
        e.monto = Number(g._sum.montoTotal ?? 0);
      }
    }

    // Cuántos NIT del SIAT comparten nombre: si dos NIT apuntan al mismo proveedor, no es "obvio"
    const nitsPorClave = new Map<string, number>();
    for (const [, e] of emisores) {
      const k = claveNombre(e.razon);
      nitsPorClave.set(k, (nitsPorClave.get(k) ?? 0) + 1);
    }

    const filas: FilaConciliacion[] = [];
    for (const [nit, e] of emisores) {
      const ligados = proveedoresPorNit.get(nit) ?? [];
      const clave = claveNombre(e.razon);
      const candidatos: Candidato[] = [];
      if (!ligados.length) {
        for (const p of proveedores) {
          if (digitos(p.nit) === nit) continue;
          const mismoNombre = claveNombre(p.nombre) === clave || (p.razonSocial ? claveNombre(p.razonSocial) === clave : false);
          const parecido = Math.max(jaccard(p.nombre, e.razon), p.razonSocial ? jaccard(p.razonSocial, e.razon) : 0);
          if (mismoNombre) candidatos.push({ ...p, motivo: "MISMO_NOMBRE" });
          else if (parecido >= 0.5) candidatos.push({ ...p, motivo: "PARECIDO" });
        }
        candidatos.sort((a, b) => (a.motivo === b.motivo ? 0 : a.motivo === "MISMO_NOMBRE" ? -1 : 1));
      }
      const exactos = candidatos.filter((c) => c.motivo === "MISMO_NOMBRE");
      const unico = exactos.length === 1 && (proveedoresPorClave.get(clave)?.length ?? 0) === 1 && (nitsPorClave.get(clave) ?? 0) === 1;
      const obvio = unico && !digitos(exactos[0]!.nit) ? exactos[0]! : null;
      const conflicto = !ligados.length && exactos.some((c) => digitos(c.nit)); // mismo nombre pero con OTRO NIT
      filas.push({
        nit,
        razonSocial: e.razon,
        nombresSiat: [...e.nombres],
        facturas: e.facturas,
        vigentes: e.vigentes,
        montoVigente: e.monto,
        proveedor: ligados[0] ?? null,
        estado: ligados.length ? "LIGADO" : conflicto ? "CONFLICTO" : candidatos.length ? "POR_CONFIRMAR" : "SIN_PROVEEDOR",
        candidatos: candidatos.slice(0, 6),
        obvio: obvio ? { id: obvio.id, nombre: obvio.nombre, nit: obvio.nit, razonSocial: obvio.razonSocial, lugar: obvio.lugar, contacto: obvio.contacto } : null,
      });
    }
    filas.sort((a, b) => b.facturas - a.facturas || a.razonSocial.localeCompare(b.razonSocial));

    // Repetidos entre los proveedores del sistema: mismo NIT, mismo nombre o nombres casi iguales
    const padre = new Map<number, number>();
    const raiz = (x: number): number => (padre.get(x) === undefined || padre.get(x) === x ? x : raiz(padre.get(x)!));
    const unir = (a: number, b: number) => padre.set(raiz(a), raiz(b));
    const motivosPorRaiz = new Map<number, Set<GrupoRepetidos["motivos"][number]>>();
    const marcas: Array<[number, number, GrupoRepetidos["motivos"][number]]> = [];
    for (const lista of proveedoresPorNit.values()) if (lista.length > 1) for (const p of lista.slice(1)) marcas.push([lista[0]!.id, p.id, "MISMO_NIT"]);
    for (const lista of proveedoresPorClave.values()) if (lista.length > 1) for (const p of lista.slice(1)) marcas.push([lista[0]!.id, p.id, "MISMO_NOMBRE"]);
    for (let i = 0; i < proveedores.length; i += 1) {
      for (let j = i + 1; j < proveedores.length; j += 1) {
        const a = proveedores[i]!;
        const b = proveedores[j]!;
        if (claveNombre(a.nombre) !== claveNombre(b.nombre) && jaccard(a.nombre, b.nombre) >= 0.75) marcas.push([a.id, b.id, "PARECIDO"]);
      }
    }
    for (const [a, b] of marcas) unir(a, b);
    for (const [a, , m] of marcas) {
      const r = raiz(a);
      motivosPorRaiz.set(r, (motivosPorRaiz.get(r) ?? new Set()).add(m));
    }
    const grupos = new Map<number, ProveedorLite[]>();
    for (const p of proveedores) {
      const r = raiz(p.id);
      if (motivosPorRaiz.has(r)) grupos.set(r, [...(grupos.get(r) ?? []), p]);
    }
    const repetidos: GrupoRepetidos[] = [...grupos.entries()]
      .filter(([, lista]) => lista.length > 1)
      .map(([r, lista]) => ({ motivos: [...(motivosPorRaiz.get(r) ?? [])], proveedores: lista }));

    // Proveedores del sistema que no aparecen como emisores de ninguna factura
    const soloSistema = proveedores.filter((p) => !emisores.has(digitos(p.nit)));

    return {
      filas,
      repetidos,
      soloSistema,
      resumen: {
        soloSistema: soloSistema.length,
        emisores: filas.length,
        ligados: filas.filter((f) => f.estado === "LIGADO").length,
        porConfirmar: filas.filter((f) => f.estado === "POR_CONFIRMAR" || f.estado === "CONFLICTO").length,
        sinProveedor: filas.filter((f) => f.estado === "SIN_PROVEEDOR").length,
        obvios: filas.filter((f) => f.obvio).length,
        proveedoresSinNit: proveedores.filter((p) => !digitos(p.nit)).length,
        proveedores: proveedores.length,
      },
    };
  },

  // Completa solo lo evidente: el proveedor sin NIT cuyo nombre es EXACTAMENTE el de la factura
  async aplicarObvios(simular: boolean) {
    const { filas } = await this.obtener();
    const cambios = filas.filter((f) => f.obvio).map((f) => ({ nit: f.nit, razonSocial: f.razonSocial, proveedor: f.obvio! }));
    if (!simular) {
      for (const c of cambios) {
        await prisma.proveedor.update({
          where: { id: c.proveedor.id },
          data: { nit: c.nit, ...(c.proveedor.razonSocial ? {} : { razonSocial: c.razonSocial }) },
        });
      }
      await sincronizarVinculos();
    }
    return { simulado: simular, cambios };
  },

  async vincular(nit: string, proveedorId: number, actualizarNombre = false) {
    const proveedor = await prisma.proveedor.findUnique({ where: { id: proveedorId }, select: seleccionProveedor });
    if (!proveedor) throw new HttpError("Proveedor no encontrado", 404);
    const existente = digitos(proveedor.nit);
    if (existente && existente !== nit) throw new HttpError(`Ese proveedor ya tiene otro NIT (${proveedor.nit}). Corrígelo con Editar si está mal.`, 409);
    const factura = await prisma.facturaElectronica.findFirst({ where: { nitEmisor: nit }, orderBy: { fechaEmision: "desc" }, select: { razonSocialEmisor: true } });
    if (!factura) throw new HttpError("No hay facturas con ese NIT", 404);
    await prisma.proveedor.update({
      where: { id: proveedorId },
      data: {
        nit,
        // Con "actualizarNombre" el proveedor queda con el nombre real que figura en la factura
        ...(actualizarNombre ? { nombre: factura.razonSocialEmisor, razonSocial: factura.razonSocialEmisor } : proveedor.razonSocial ? {} : { razonSocial: factura.razonSocialEmisor }),
      },
    });
    await sincronizarVinculos();
    return { ok: true };
  },

  async crear(nit: string) {
    if (await prisma.proveedor.findFirst({ where: { nit: { contains: nit } }, select: { id: true, nit: true } }).then((p) => p && digitos(p.nit) === nit)) {
      throw new HttpError("Ya hay un proveedor con ese NIT", 409);
    }
    const factura = await prisma.facturaElectronica.findFirst({ where: { nitEmisor: nit }, orderBy: { fechaEmision: "desc" }, select: { razonSocialEmisor: true, xml: true } });
    if (!factura) throw new HttpError("No hay facturas con ese NIT", 404);
    const municipio = factura.xml?.match(/<municipio>([^<]+)<\/municipio>/)?.[1]?.trim();
    const creado = await prisma.proveedor.create({
      data: { nombre: factura.razonSocialEmisor, razonSocial: factura.razonSocialEmisor, nit, ...(municipio ? { lugar: municipio } : {}) },
      select: seleccionProveedor,
    });
    await sincronizarVinculos();
    return creado;
  },

  // Crea los proveedores de los NIT que no se parecen a ninguno del sistema
  async crearSinParecido() {
    const { filas } = await this.obtener();
    const creados: ProveedorLite[] = [];
    for (const f of filas.filter((x) => x.estado === "SIN_PROVEEDOR")) creados.push(await this.crear(f.nit));
    return { creados };
  },
};
