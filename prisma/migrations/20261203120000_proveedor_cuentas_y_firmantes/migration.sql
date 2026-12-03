-- Cuentas bancarias por proveedor y firmantes por defecto de las solicitudes de pago (solo agrega tablas)

-- CreateTable
CREATE TABLE "ProveedorCuenta" (
    "id" SERIAL NOT NULL,
    "proveedorId" INTEGER NOT NULL,
    "banco" TEXT NOT NULL,
    "cuenta" TEXT NOT NULL,
    "ultimoUso" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProveedorCuenta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SolicitudPagoConfig" (
    "empresa" TEXT NOT NULL,
    "solicitadoPor" TEXT NOT NULL DEFAULT '',
    "firmas" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SolicitudPagoConfig_pkey" PRIMARY KEY ("empresa")
);

-- CreateIndex
CREATE INDEX "ProveedorCuenta_proveedorId_idx" ON "ProveedorCuenta"("proveedorId");

-- CreateIndex
CREATE UNIQUE INDEX "ProveedorCuenta_proveedorId_banco_cuenta_key" ON "ProveedorCuenta"("proveedorId", "banco", "cuenta");

-- AddForeignKey
ALTER TABLE "ProveedorCuenta" ADD CONSTRAINT "ProveedorCuenta_proveedorId_fkey" FOREIGN KEY ("proveedorId") REFERENCES "Proveedor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Las cuentas que ya se usaron en solicitudes de pago quedan guardadas en su proveedor
INSERT INTO "ProveedorCuenta" ("proveedorId", "banco", "cuenta", "ultimoUso")
SELECT "proveedorId", "banco", "cuenta", MAX("createdAt")
FROM "SolicitudPago"
WHERE "proveedorId" IS NOT NULL AND "banco" IS NOT NULL AND "banco" <> '' AND "cuenta" IS NOT NULL AND "cuenta" <> ''
GROUP BY "proveedorId", "banco", "cuenta"
ON CONFLICT DO NOTHING;
