-- Personas que, además del jefe, pueden hacer pedidos locales de su área
CREATE TABLE "AreaPedidor" (
    "areaId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AreaPedidor_pkey" PRIMARY KEY ("areaId","userId")
);

CREATE INDEX "AreaPedidor_userId_idx" ON "AreaPedidor"("userId");

ALTER TABLE "AreaPedidor" ADD CONSTRAINT "AreaPedidor_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "AreaTrabajo"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AreaPedidor" ADD CONSTRAINT "AreaPedidor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
