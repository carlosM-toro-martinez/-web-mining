-- Una persona puede tener varios jefes: el "reporta a" pasa de una columna a una tabla de vínculos.
CREATE TABLE "UsuarioSuperior" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "superiorId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UsuarioSuperior_pkey" PRIMARY KEY ("id")
);

-- Conserva lo ya armado
INSERT INTO "UsuarioSuperior" ("userId", "superiorId")
SELECT "id", "superiorId" FROM "User" WHERE "superiorId" IS NOT NULL;

ALTER TABLE "User" DROP CONSTRAINT IF EXISTS "User_superiorId_fkey";
ALTER TABLE "User" DROP COLUMN "superiorId";

CREATE UNIQUE INDEX "UsuarioSuperior_userId_superiorId_key" ON "UsuarioSuperior"("userId", "superiorId");
CREATE INDEX "UsuarioSuperior_superiorId_idx" ON "UsuarioSuperior"("superiorId");

ALTER TABLE "UsuarioSuperior" ADD CONSTRAINT "UsuarioSuperior_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UsuarioSuperior" ADD CONSTRAINT "UsuarioSuperior_superiorId_fkey" FOREIGN KEY ("superiorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
