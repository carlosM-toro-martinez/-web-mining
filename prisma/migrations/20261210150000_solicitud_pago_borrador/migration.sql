-- CreateTable
CREATE TABLE "SolicitudPagoBorrador" (
    "id" TEXT NOT NULL,
    "empresa" TEXT NOT NULL DEFAULT 'MARTE',
    "titulo" TEXT,
    "datos" JSONB NOT NULL,
    "creadoPorId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SolicitudPagoBorrador_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SolicitudPagoBorrador_empresa_updatedAt_idx" ON "SolicitudPagoBorrador"("empresa", "updatedAt");

-- AddForeignKey
ALTER TABLE "SolicitudPagoBorrador" ADD CONSTRAINT "SolicitudPagoBorrador_creadoPorId_fkey" FOREIGN KEY ("creadoPorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
