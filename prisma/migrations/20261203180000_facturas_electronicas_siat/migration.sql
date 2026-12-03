-- CreateEnum
CREATE TYPE "EstadoFacturaElectronica" AS ENUM ('VIGENTE', 'ANULADA');

-- CreateTable
CREATE TABLE "FacturaElectronica" (
    "id" TEXT NOT NULL,
    "cuf" TEXT NOT NULL,
    "nitEmisor" TEXT NOT NULL,
    "razonSocialEmisor" TEXT NOT NULL,
    "numeroFactura" INTEGER NOT NULL,
    "fechaEmision" TIMESTAMP(3) NOT NULL,
    "nitComprador" TEXT NOT NULL,
    "razonSocialComprador" TEXT NOT NULL,
    "montoTotal" DECIMAL(14,2) NOT NULL,
    "codigoDocumentoSector" INTEGER NOT NULL DEFAULT 1,
    "estado" "EstadoFacturaElectronica" NOT NULL DEFAULT 'VIGENTE',
    "anuladaAt" TIMESTAMP(3),
    "detalle" JSONB NOT NULL DEFAULT '[]',
    "xml" TEXT,
    "pdf" BYTEA,
    "proveedorId" INTEGER,
    "correoRecibidoAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacturaElectronica_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FacturaElectronicaAnulacion" (
    "cuf" TEXT NOT NULL,
    "numeroFactura" INTEGER,
    "anuladaAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacturaElectronicaAnulacion_pkey" PRIMARY KEY ("cuf")
);

-- CreateTable
CREATE TABLE "FacturaCorreoSync" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "ultimoUid" INTEGER NOT NULL DEFAULT 0,
    "ultimaSyncAt" TIMESTAMP(3),
    "ultimoError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FacturaCorreoSync_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FacturaElectronica_cuf_key" ON "FacturaElectronica"("cuf");

-- CreateIndex
CREATE INDEX "FacturaElectronica_nitEmisor_idx" ON "FacturaElectronica"("nitEmisor");

-- CreateIndex
CREATE INDEX "FacturaElectronica_fechaEmision_idx" ON "FacturaElectronica"("fechaEmision");

-- CreateIndex
CREATE INDEX "FacturaElectronica_proveedorId_idx" ON "FacturaElectronica"("proveedorId");

-- AddForeignKey
ALTER TABLE "FacturaElectronica" ADD CONSTRAINT "FacturaElectronica_proveedorId_fkey" FOREIGN KEY ("proveedorId") REFERENCES "Proveedor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

