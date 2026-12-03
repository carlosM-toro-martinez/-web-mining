import { XMLParser } from "fast-xml-parser";

export interface LineaFactura {
  descripcion: string;
  cantidad: number;
  unidadMedida: string;
  precioUnitario: number;
  montoDescuento: number;
  subTotal: number;
  codigoProducto: string;
}

export interface FacturaLeida {
  cuf: string;
  nitEmisor: string;
  razonSocialEmisor: string;
  numeroFactura: number;
  fechaEmision: Date;
  nitComprador: string;
  razonSocialComprador: string;
  montoTotal: number;
  codigoDocumentoSector: number;
  detalle: LineaFactura[];
}

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false, // todo como texto: un NIT o un CUF nunca debe convertirse en número
  trimValues: true,
  isArray: (nombre) => nombre === "detalle",
});

// El parser no convierte las referencias numéricas (&#13; &#241;…): se decodifican aquí
const decodificar = (t: string) =>
  t.replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)));
const texto = (valor: unknown) => (typeof valor === "string" || typeof valor === "number" ? decodificar(String(valor)).trim() : "");
const numero = (valor: unknown) => {
  const n = Number(texto(valor));
  return Number.isFinite(n) ? n : 0;
};

// El SIAT escribe la fecha sin zona horaria: es la hora de Bolivia (UTC-4)
export function fechaBolivia(valor: string): Date {
  const limpia = valor.trim().replace(/\.(\d{3})\d*$/, ".$1");
  const fecha = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(limpia) ? limpia : `${limpia}-04:00`);
  if (Number.isNaN(fecha.getTime())) throw new Error(`Fecha de emisión inválida: ${valor}`);
  return fecha;
}

// Lee el XML "facturaComputarizadaCompraVenta" (y sus hermanos del SIAT, que comparten la cabecera).
export function leerFacturaXml(xml: string): FacturaLeida {
  const doc = parser.parse(xml) as Record<string, unknown>;
  const raiz = Object.values(doc).find((v) => v && typeof v === "object" && "cabecera" in (v as object)) as
    | { cabecera: Record<string, unknown>; detalle?: Array<Record<string, unknown>> }
    | undefined;
  if (!raiz) throw new Error("El XML no es una factura del SIAT (no tiene cabecera)");
  const c = raiz.cabecera;
  const cuf = texto(c.cuf).toUpperCase();
  if (!cuf) throw new Error("La factura no trae CUF");
  return {
    cuf,
    nitEmisor: texto(c.nitEmisor),
    razonSocialEmisor: texto(c.razonSocialEmisor),
    numeroFactura: Math.trunc(numero(c.numeroFactura)),
    fechaEmision: fechaBolivia(texto(c.fechaEmision)),
    nitComprador: texto(c.numeroDocumento),
    razonSocialComprador: texto(c.nombreRazonSocial),
    montoTotal: numero(c.montoTotal),
    codigoDocumentoSector: Math.trunc(numero(c.codigoDocumentoSector)) || 1,
    detalle: (raiz.detalle ?? []).map((d) => ({
      descripcion: texto(d.descripcion).replace(/\r/g, ""),
      cantidad: numero(d.cantidad),
      unidadMedida: texto(d.unidadMedida),
      precioUnitario: numero(d.precioUnitario),
      montoDescuento: numero(d.montoDescuento),
      subTotal: numero(d.subTotal),
      codigoProducto: texto(d.codigoProducto),
    })),
  };
}

// Aviso de anulación: "El Documento fiscal Número 33 con Código de Autorización 1229FB…"
export function leerAnulacion(cuerpo: string): { numeroFactura: number; cuf: string } | null {
  const m = cuerpo.match(/N[uú]mero\s+(\d+)\s+con\s+C[oó]digo\s+de\s+Autorizaci[oó]n\s+([0-9A-Fa-f]{20,})/i);
  if (!m) return null;
  return { numeroFactura: Number(m[1]), cuf: m[2]!.toUpperCase() };
}
