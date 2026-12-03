import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import type { ParsedMail } from "mailparser";
import { prisma } from "../../config/prisma.js";
import { HttpError } from "../../errors/http.error.js";
import { leerAnulacion } from "./facturaElectronica.parser.js";
import { facturaElectronicaService } from "./facturaElectronica.service.js";

// Solo se leen los correos que envía el SIAT; el resto del buzón no se toca ni se guarda.
const REMITENTE = "impuestos.gob.bo";

export interface ResultadoSync {
  revisados: number;
  facturasNuevas: number;
  repetidas: number;
  anulaciones: number;
  ignorados: number;
  fallidos: Array<{ uid: number; asunto: string; motivo: string }>;
}

// Avance de la lectura en curso (o de la última terminada); lo consulta la pantalla mientras corre
export interface ProgresoSync {
  enCurso: boolean;
  total: number;
  revisados: number;
  facturasNuevas: number;
  anulaciones: number;
  fallidos: number;
  iniciadoAt: string;
  terminadoAt: string | null;
  error: string | null;
}

let enCurso = false;
let progreso: ProgresoSync | null = null;

export const obtenerProgreso = (): ProgresoSync | null => (progreso ? { ...progreso } : null);

// Lanza la lectura sin esperarla: la primera vez son cientos de correos y tarda minutos
export function iniciarSincronizacion(): ProgresoSync {
  if (!process.env.FACTURAS_IMAP_USER || !process.env.FACTURAS_IMAP_PASSWORD) {
    throw new HttpError("El correo de facturas no está configurado (faltan FACTURAS_IMAP_USER y FACTURAS_IMAP_PASSWORD)", 409);
  }
  if (enCurso) return obtenerProgreso()!;
  sincronizarCorreo().catch((error: unknown) => console.error("[facturas] lectura del correo:", (error as Error).message));
  return obtenerProgreso()!;
}

// Una misma función procesa cada correo, venga del buzón o de un archivo .eml
export async function procesarCorreo(correo: ParsedMail, recibidoAt: Date | null) {
  const asunto = correo.subject ?? "";
  const adjuntos = correo.attachments ?? [];
  const xml = adjuntos.find((a) => /xml/i.test(a.contentType) || /\.xml$/i.test(a.filename ?? ""));
  if (xml) {
    const pdf = adjuntos.find((a) => /pdf/i.test(a.contentType) || /\.pdf$/i.test(a.filename ?? ""));
    const r = await facturaElectronicaService.registrarFactura(xml.content.toString("utf8"), pdf ? pdf.content : null, recibidoAt);
    return r.creada ? ("factura" as const) : ("repetida" as const);
  }
  if (/anulaci[oó]n/i.test(asunto)) {
    const datos = leerAnulacion(`${correo.text ?? ""}\n${asunto}`);
    if (!datos) throw new Error("No se encontró el código de autorización en el aviso de anulación");
    await facturaElectronicaService.registrarAnulacion(datos.cuf, datos.numeroFactura, correo.date ?? recibidoAt ?? new Date());
    return "anulacion" as const;
  }
  return "ignorado" as const;
}

export async function sincronizarCorreo(): Promise<ResultadoSync> {
  const usuario = process.env.FACTURAS_IMAP_USER;
  const clave = process.env.FACTURAS_IMAP_PASSWORD;
  if (!usuario || !clave) throw new HttpError("El correo de facturas no está configurado (faltan FACTURAS_IMAP_USER y FACTURAS_IMAP_PASSWORD)", 409);
  if (enCurso) throw new HttpError("Ya hay una lectura del correo en curso", 409);
  enCurso = true;
  progreso = { enCurso: true, total: 0, revisados: 0, facturasNuevas: 0, anulaciones: 0, fallidos: 0, iniciadoAt: new Date().toISOString(), terminadoAt: null, error: null };

  const resultado: ResultadoSync = { revisados: 0, facturasNuevas: 0, repetidas: 0, anulaciones: 0, ignorados: 0, fallidos: [] };
  const cliente = new ImapFlow({
    host: process.env.FACTURAS_IMAP_HOST ?? "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user: usuario, pass: clave },
    logger: false,
  });
  try {
    await cliente.connect();
    const buzon = await cliente.getMailboxLock("INBOX");
    try {
      const estado = await prisma.facturaCorreoSync.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
      const encontrados = (await cliente.search({ from: REMITENTE, uid: `${estado.ultimoUid + 1}:*` }, { uid: true })) || [];
      const uids = encontrados.filter((u) => u > estado.ultimoUid).sort((a, b) => a - b);
      let ultimo = estado.ultimoUid;
      progreso.total = uids.length;
      for (const uid of uids) {
        resultado.revisados += 1;
        try {
          const mensaje = await cliente.fetchOne(String(uid), { source: true, internalDate: true }, { uid: true });
          if (!mensaje || !mensaje.source) throw new Error("No se pudo descargar el correo");
          const fecha = mensaje.internalDate instanceof Date ? mensaje.internalDate : mensaje.internalDate ? new Date(mensaje.internalDate) : null;
          const correo = await simpleParser(mensaje.source);
          const r = await procesarCorreo(correo, fecha);
          if (r === "factura") resultado.facturasNuevas += 1;
          else if (r === "repetida") resultado.repetidas += 1;
          else if (r === "anulacion") resultado.anulaciones += 1;
          else resultado.ignorados += 1;
        } catch (error) {
          resultado.fallidos.push({ uid, asunto: "", motivo: (error as Error).message });
        }
        ultimo = uid;
        progreso.revisados = resultado.revisados;
        progreso.facturasNuevas = resultado.facturasNuevas;
        progreso.anulaciones = resultado.anulaciones;
        progreso.fallidos = resultado.fallidos.length;
      }
      await facturaElectronicaService.vincularProveedores();
      await prisma.facturaCorreoSync.update({
        where: { id: 1 },
        data: {
          ultimoUid: ultimo,
          ultimaSyncAt: new Date(),
          ultimoError: resultado.fallidos.length ? `${resultado.fallidos.length} correos no se pudieron leer: ${resultado.fallidos.slice(0, 3).map((f) => `#${f.uid} ${f.motivo}`).join(" | ")}` : null,
        },
      });
    } finally {
      buzon.release();
    }
    return resultado;
  } catch (error) {
    const mensaje = (error as Error).message || "Error al conectar con el correo";
    if (progreso) progreso.error = mensaje;
    await prisma.facturaCorreoSync
      .upsert({ where: { id: 1 }, create: { id: 1, ultimoError: mensaje }, update: { ultimoError: mensaje } })
      .catch(() => undefined);
    throw error instanceof HttpError ? error : new HttpError(`No se pudo leer el correo: ${mensaje}`, 502);
  } finally {
    enCurso = false;
    if (progreso) {
      progreso.enCurso = false;
      progreso.terminadoAt = new Date().toISOString();
    }
    await cliente.logout().catch(() => undefined);
  }
}

// Lectura periódica: solo si hay credenciales configuradas
export function iniciarLecturaPeriodica() {
  if (!process.env.FACTURAS_IMAP_USER || !process.env.FACTURAS_IMAP_PASSWORD) return;
  const minutos = Math.max(Number(process.env.FACTURAS_SYNC_MINUTOS) || 10, 2);
  const correr = () => {
    sincronizarCorreo().catch((error: unknown) => console.error("[facturas] lectura del correo:", (error as Error).message));
  };
  setTimeout(correr, 15_000);
  setInterval(correr, minutos * 60_000);
  console.log(`📧 Lectura de facturas del SIAT cada ${minutos} min`);
}
