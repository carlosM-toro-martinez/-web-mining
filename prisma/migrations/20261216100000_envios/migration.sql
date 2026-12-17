-- CreateTable
CREATE TABLE "Envio" (
    "id" TEXT NOT NULL,
    "numero" SERIAL NOT NULL,
    "clienteId" TEXT NOT NULL,
    "fecha" DATE NOT NULL,
    "chofer" TEXT NOT NULL,
    "placa" TEXT,
    "nota" TEXT,
    "usuarioId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "anuladoAt" TIMESTAMP(3),
    "anuladoPorId" INTEGER,
    "llegadaAt" TIMESTAMP(3),
    "llegadaPorId" INTEGER,
    "llegadaNota" TEXT,

    CONSTRAINT "Envio_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnvioLinea" (
    "id" TEXT NOT NULL,
    "envioId" TEXT NOT NULL,
    "pedidoLineaId" TEXT,
    "productoId" INTEGER,
    "descripcion" TEXT NOT NULL,
    "unidad" TEXT NOT NULL,
    "cantidad" DECIMAL(12,2) NOT NULL,
    "cantidadRecibida" DECIMAL(12,2),

    CONSTRAINT "EnvioLinea_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Envio_numero_key" ON "Envio"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "Envio_clienteId_key" ON "Envio"("clienteId");

-- CreateIndex
CREATE INDEX "Envio_createdAt_idx" ON "Envio"("createdAt");

-- CreateIndex
CREATE INDEX "EnvioLinea_envioId_idx" ON "EnvioLinea"("envioId");

-- CreateIndex
CREATE INDEX "EnvioLinea_pedidoLineaId_idx" ON "EnvioLinea"("pedidoLineaId");

-- AddForeignKey
ALTER TABLE "EnvioLinea" ADD CONSTRAINT "EnvioLinea_envioId_fkey" FOREIGN KEY ("envioId") REFERENCES "Envio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvioLinea" ADD CONSTRAINT "EnvioLinea_pedidoLineaId_fkey" FOREIGN KEY ("pedidoLineaId") REFERENCES "PedidoLocalLinea"("id") ON DELETE SET NULL ON UPDATE CASCADE;

