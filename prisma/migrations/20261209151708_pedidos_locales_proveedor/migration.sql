-- AlterTable
ALTER TABLE "PedidoLocalLinea" ADD COLUMN     "proveedorId" INTEGER;

-- CreateIndex
CREATE INDEX "PedidoLocalLinea_proveedorId_idx" ON "PedidoLocalLinea"("proveedorId");

-- AddForeignKey
ALTER TABLE "PedidoLocalLinea" ADD CONSTRAINT "PedidoLocalLinea_proveedorId_fkey" FOREIGN KEY ("proveedorId") REFERENCES "Proveedor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
