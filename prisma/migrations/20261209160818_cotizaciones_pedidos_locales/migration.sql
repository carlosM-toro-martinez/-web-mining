-- CreateTable
CREATE TABLE "CotizacionPedidoLocal" (
    "id" TEXT NOT NULL,
    "anio" INTEGER NOT NULL,
    "numero" INTEGER NOT NULL,
    "proveedorId" INTEGER NOT NULL,
    "creadoPorId" INTEGER NOT NULL,
    "nota" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CotizacionPedidoLocal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CotizacionPedidoLocalLinea" (
    "id" TEXT NOT NULL,
    "cotizacionId" TEXT NOT NULL,
    "pedidoLineaId" TEXT,
    "orden" INTEGER NOT NULL,
    "descripcion" TEXT NOT NULL,
    "unidad" TEXT NOT NULL,
    "cantidad" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "CotizacionPedidoLocalLinea_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CotizacionPedidoLocal_proveedorId_idx" ON "CotizacionPedidoLocal"("proveedorId");

-- CreateIndex
CREATE UNIQUE INDEX "CotizacionPedidoLocal_anio_numero_key" ON "CotizacionPedidoLocal"("anio", "numero");

-- CreateIndex
CREATE INDEX "CotizacionPedidoLocalLinea_cotizacionId_idx" ON "CotizacionPedidoLocalLinea"("cotizacionId");

-- CreateIndex
CREATE INDEX "CotizacionPedidoLocalLinea_pedidoLineaId_idx" ON "CotizacionPedidoLocalLinea"("pedidoLineaId");

-- AddForeignKey
ALTER TABLE "CotizacionPedidoLocal" ADD CONSTRAINT "CotizacionPedidoLocal_proveedorId_fkey" FOREIGN KEY ("proveedorId") REFERENCES "Proveedor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotizacionPedidoLocal" ADD CONSTRAINT "CotizacionPedidoLocal_creadoPorId_fkey" FOREIGN KEY ("creadoPorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotizacionPedidoLocalLinea" ADD CONSTRAINT "CotizacionPedidoLocalLinea_cotizacionId_fkey" FOREIGN KEY ("cotizacionId") REFERENCES "CotizacionPedidoLocal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotizacionPedidoLocalLinea" ADD CONSTRAINT "CotizacionPedidoLocalLinea_pedidoLineaId_fkey" FOREIGN KEY ("pedidoLineaId") REFERENCES "PedidoLocalLinea"("id") ON DELETE SET NULL ON UPDATE CASCADE;
