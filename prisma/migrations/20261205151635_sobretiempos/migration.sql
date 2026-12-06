-- CreateEnum
CREATE TYPE "TipoSobretiempo" AS ENUM ('NORMAL', 'NOCTURNO');

-- CreateTable
CREATE TABLE "Sobretiempo" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL,
    "tipo" "TipoSobretiempo" NOT NULL DEFAULT 'NORMAL',
    "horas" DECIMAL(5,2) NOT NULL,
    "motivo" TEXT,
    "creadoPor" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Sobretiempo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Sobretiempo_fecha_idx" ON "Sobretiempo"("fecha");

-- CreateIndex
CREATE UNIQUE INDEX "Sobretiempo_employeeId_fecha_tipo_key" ON "Sobretiempo"("employeeId", "fecha", "tipo");

-- AddForeignKey
ALTER TABLE "Sobretiempo" ADD CONSTRAINT "Sobretiempo_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
