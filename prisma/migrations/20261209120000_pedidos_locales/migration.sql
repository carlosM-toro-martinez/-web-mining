-- Pedidos locales: lo que pide cada jefe de área, su aprobación, la parte que
-- se compra en cada solicitud de pago y su llegada a almacén.
-- Los permisos del módulo no se dan a ningún rol (ADMIN los tiene siempre).

-- CreateEnum
CREATE TYPE "EstadoLineaPedidoLocal" AS ENUM ('PENDIENTE', 'APROBADA', 'RECHAZADA', 'CERRADA');

-- AlterTable
ALTER TABLE "RecepcionSolicitudLinea" ADD COLUMN     "asignacionId" TEXT,
ADD COLUMN     "recogidoAt" TIMESTAMP(3),
ADD COLUMN     "recogidoNota" TEXT,
ADD COLUMN     "recogidoPorId" INTEGER;

-- AlterTable
ALTER TABLE "SolicitudPagoItem" ADD COLUMN     "documento" TEXT;

-- CreateTable
CREATE TABLE "PedidoLocal" (
    "id" TEXT NOT NULL,
    "numero" SERIAL NOT NULL,
    "clienteId" TEXT NOT NULL,
    "empresa" TEXT NOT NULL DEFAULT 'MARTE',
    "areaId" INTEGER NOT NULL,
    "solicitanteId" INTEGER NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL,
    "recibidoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nota" TEXT,
    "canceladoAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PedidoLocal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PedidoLocalLinea" (
    "id" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "orden" INTEGER NOT NULL,
    "productoId" INTEGER,
    "descripcion" TEXT NOT NULL,
    "unidad" TEXT NOT NULL,
    "cantidad" DECIMAL(12,2) NOT NULL,
    "estado" "EstadoLineaPedidoLocal" NOT NULL DEFAULT 'PENDIENTE',
    "cantidadAprobada" DECIMAL(12,2),
    "motivo" TEXT,
    "revisadoPorId" INTEGER,
    "revisadoAt" TIMESTAMP(3),

    CONSTRAINT "PedidoLocalLinea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SolicitudPagoAsignacion" (
    "id" TEXT NOT NULL,
    "solicitudItemId" TEXT NOT NULL,
    "pedidoLineaId" TEXT NOT NULL,
    "cantidad" DECIMAL(12,2) NOT NULL,
    "montoBs" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "SolicitudPagoAsignacion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PedidoLocal_numero_key" ON "PedidoLocal"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "PedidoLocal_clienteId_key" ON "PedidoLocal"("clienteId");

-- CreateIndex
CREATE INDEX "PedidoLocal_areaId_creadoEn_idx" ON "PedidoLocal"("areaId", "creadoEn");

-- CreateIndex
CREATE INDEX "PedidoLocal_solicitanteId_idx" ON "PedidoLocal"("solicitanteId");

-- CreateIndex
CREATE INDEX "PedidoLocalLinea_pedidoId_idx" ON "PedidoLocalLinea"("pedidoId");

-- CreateIndex
CREATE INDEX "PedidoLocalLinea_estado_idx" ON "PedidoLocalLinea"("estado");

-- CreateIndex
CREATE INDEX "SolicitudPagoAsignacion_solicitudItemId_idx" ON "SolicitudPagoAsignacion"("solicitudItemId");

-- CreateIndex
CREATE INDEX "SolicitudPagoAsignacion_pedidoLineaId_idx" ON "SolicitudPagoAsignacion"("pedidoLineaId");

-- CreateIndex
CREATE INDEX "RecepcionSolicitudLinea_asignacionId_idx" ON "RecepcionSolicitudLinea"("asignacionId");

-- AddForeignKey
ALTER TABLE "RecepcionSolicitudLinea" ADD CONSTRAINT "RecepcionSolicitudLinea_asignacionId_fkey" FOREIGN KEY ("asignacionId") REFERENCES "SolicitudPagoAsignacion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoLocal" ADD CONSTRAINT "PedidoLocal_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "AreaTrabajo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoLocal" ADD CONSTRAINT "PedidoLocal_solicitanteId_fkey" FOREIGN KEY ("solicitanteId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoLocalLinea" ADD CONSTRAINT "PedidoLocalLinea_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "PedidoLocal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoLocalLinea" ADD CONSTRAINT "PedidoLocalLinea_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoLocalLinea" ADD CONSTRAINT "PedidoLocalLinea_revisadoPorId_fkey" FOREIGN KEY ("revisadoPorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudPagoAsignacion" ADD CONSTRAINT "SolicitudPagoAsignacion_solicitudItemId_fkey" FOREIGN KEY ("solicitudItemId") REFERENCES "SolicitudPagoItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudPagoAsignacion" ADD CONSTRAINT "SolicitudPagoAsignacion_pedidoLineaId_fkey" FOREIGN KEY ("pedidoLineaId") REFERENCES "PedidoLocalLinea"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

