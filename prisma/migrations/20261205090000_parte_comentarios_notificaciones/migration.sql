-- CreateTable
CREATE TABLE "ParteComentario" (
    "id" SERIAL NOT NULL,
    "parteId" INTEGER NOT NULL,
    "autorId" INTEGER NOT NULL,
    "tipo" TEXT NOT NULL DEFAULT 'COMENTARIO',
    "texto" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ParteComentario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notificacion" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "tipo" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "mensaje" TEXT,
    "enlace" TEXT,
    "leida" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notificacion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ParteComentario_parteId_createdAt_idx" ON "ParteComentario"("parteId", "createdAt");

-- CreateIndex
CREATE INDEX "Notificacion_userId_leida_createdAt_idx" ON "Notificacion"("userId", "leida", "createdAt");

-- AddForeignKey
ALTER TABLE "ParteComentario" ADD CONSTRAINT "ParteComentario_parteId_fkey" FOREIGN KEY ("parteId") REFERENCES "ParteDiario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParteComentario" ADD CONSTRAINT "ParteComentario_autorId_fkey" FOREIGN KEY ("autorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notificacion" ADD CONSTRAINT "Notificacion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
