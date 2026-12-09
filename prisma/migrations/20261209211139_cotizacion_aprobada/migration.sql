-- AlterTable
ALTER TABLE "CotizacionPedidoLocal" ADD COLUMN     "aprobadaAt" TIMESTAMP(3),
ADD COLUMN     "aprobadaPorId" INTEGER;

-- AddForeignKey
ALTER TABLE "CotizacionPedidoLocal" ADD CONSTRAINT "CotizacionPedidoLocal_aprobadaPorId_fkey" FOREIGN KEY ("aprobadaPorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
