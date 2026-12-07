-- Solicitudes de pago que debe recepcionar almacén.
ALTER TABLE "SolicitudPago" ADD COLUMN "paraAlmacen" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "RecepcionSolicitud" (
    "id" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "solicitudId" TEXT NOT NULL,
    "compraId" TEXT,
    "fechaLlegada" DATE NOT NULL DEFAULT CURRENT_DATE,
    "yaCargado" BOOLEAN NOT NULL DEFAULT false,
    "usuarioId" INTEGER NOT NULL,
    "nota" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RecepcionSolicitud_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "RecepcionSolicitudLinea" (
    "id" TEXT NOT NULL,
    "recepcionId" TEXT NOT NULL,
    "solicitudItemId" TEXT NOT NULL,
    "productoId" INTEGER,
    "descripcion" TEXT NOT NULL,
    "unidad" TEXT,
    "cantidad" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "montoBs" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "completa" BOOLEAN NOT NULL DEFAULT false,
    "noIngresa" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "RecepcionSolicitudLinea_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RecepcionSolicitud_clienteId_key" ON "RecepcionSolicitud"("clienteId");
CREATE UNIQUE INDEX "RecepcionSolicitud_compraId_key" ON "RecepcionSolicitud"("compraId");
CREATE INDEX "RecepcionSolicitud_solicitudId_idx" ON "RecepcionSolicitud"("solicitudId");
CREATE INDEX "RecepcionSolicitudLinea_recepcionId_idx" ON "RecepcionSolicitudLinea"("recepcionId");
CREATE INDEX "RecepcionSolicitudLinea_solicitudItemId_idx" ON "RecepcionSolicitudLinea"("solicitudItemId");

ALTER TABLE "RecepcionSolicitud" ADD CONSTRAINT "RecepcionSolicitud_solicitudId_fkey" FOREIGN KEY ("solicitudId") REFERENCES "SolicitudPago"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecepcionSolicitud" ADD CONSTRAINT "RecepcionSolicitud_compraId_fkey" FOREIGN KEY ("compraId") REFERENCES "Compra"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RecepcionSolicitudLinea" ADD CONSTRAINT "RecepcionSolicitudLinea_recepcionId_fkey" FOREIGN KEY ("recepcionId") REFERENCES "RecepcionSolicitud"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecepcionSolicitudLinea" ADD CONSTRAINT "RecepcionSolicitudLinea_solicitudItemId_fkey" FOREIGN KEY ("solicitudItemId") REFERENCES "SolicitudPagoItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecepcionSolicitudLinea" ADD CONSTRAINT "RecepcionSolicitudLinea_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE SET NULL ON UPDATE CASCADE;
