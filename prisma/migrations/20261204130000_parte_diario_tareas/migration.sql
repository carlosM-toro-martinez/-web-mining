-- CreateEnum
CREATE TYPE "EstadoTarea" AS ENUM ('PENDIENTE', 'EN_PROCESO', 'COMPLETADA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "PrioridadTarea" AS ENUM ('BAJA', 'MEDIA', 'ALTA');

-- CreateEnum
CREATE TYPE "EstadoParte" AS ENUM ('BORRADOR', 'ENTREGADO', 'REVISADO');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "areaTrabajoId" INTEGER;

-- CreateTable
CREATE TABLE "AreaTrabajo" (
    "id" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "jefeId" INTEGER,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AreaTrabajo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tarea" (
    "id" SERIAL NOT NULL,
    "titulo" TEXT NOT NULL,
    "descripcion" TEXT,
    "fecha" DATE NOT NULL,
    "horaInicio" TEXT,
    "horaFin" TEXT,
    "avance" INTEGER NOT NULL DEFAULT 0,
    "estado" "EstadoTarea" NOT NULL DEFAULT 'PENDIENTE',
    "prioridad" "PrioridadTarea" NOT NULL DEFAULT 'MEDIA',
    "asignadoAId" INTEGER NOT NULL,
    "creadoPorId" INTEGER NOT NULL,
    "areaId" INTEGER,
    "completadaAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tarea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ParteDiario" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "fecha" DATE NOT NULL,
    "sugerencias" TEXT,
    "observaciones" TEXT,
    "nota" TEXT,
    "estado" "EstadoParte" NOT NULL DEFAULT 'BORRADOR',
    "entregadoAt" TIMESTAMP(3),
    "revisadoAt" TIMESTAMP(3),
    "revisadoPorId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ParteDiario_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AreaTrabajo_nombre_key" ON "AreaTrabajo"("nombre");

-- CreateIndex
CREATE INDEX "Tarea_asignadoAId_fecha_idx" ON "Tarea"("asignadoAId", "fecha");

-- CreateIndex
CREATE INDEX "Tarea_fecha_idx" ON "Tarea"("fecha");

-- CreateIndex
CREATE INDEX "Tarea_areaId_idx" ON "Tarea"("areaId");

-- CreateIndex
CREATE INDEX "ParteDiario_fecha_idx" ON "ParteDiario"("fecha");

-- CreateIndex
CREATE UNIQUE INDEX "ParteDiario_userId_fecha_key" ON "ParteDiario"("userId", "fecha");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_areaTrabajoId_fkey" FOREIGN KEY ("areaTrabajoId") REFERENCES "AreaTrabajo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AreaTrabajo" ADD CONSTRAINT "AreaTrabajo_jefeId_fkey" FOREIGN KEY ("jefeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tarea" ADD CONSTRAINT "Tarea_asignadoAId_fkey" FOREIGN KEY ("asignadoAId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tarea" ADD CONSTRAINT "Tarea_creadoPorId_fkey" FOREIGN KEY ("creadoPorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tarea" ADD CONSTRAINT "Tarea_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "AreaTrabajo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParteDiario" ADD CONSTRAINT "ParteDiario_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParteDiario" ADD CONSTRAINT "ParteDiario_revisadoPorId_fkey" FOREIGN KEY ("revisadoPorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Datos iniciales del parte diario ────────────────────────────────────────
-- Áreas de trabajo. Los jefes se asignan desde la app (Tareas → Áreas).
INSERT INTO "AreaTrabajo" ("nombre", "orden", "updatedAt") VALUES
  ('Administrativa', 1, CURRENT_TIMESTAMP),
  ('Minera',         2, CURRENT_TIMESTAMP),
  ('Geología',       3, CURRENT_TIMESTAMP),
  ('Almacenes',      4, CURRENT_TIMESTAMP)
ON CONFLICT ("nombre") DO NOTHING;

-- Ubicación inicial según el rol del usuario (se puede cambiar desde la app).
UPDATE "User" u SET "areaTrabajoId" = a."id"
FROM "AreaTrabajo" a
WHERE u."areaTrabajoId" IS NULL
  AND (
    (a."nombre" = 'Administrativa' AND u."role" IN ('ADMINISTRADOR', 'CONTADOR', 'ASISTENTE_ADMINISTRATIVO'))
    OR (a."nombre" = 'Geología'    AND u."role" IN ('GEOLOGO', 'GEOLOGOADMIN'))
    OR (a."nombre" = 'Almacenes'   AND u."role" IN ('ALMACENERO'))
  );

-- La cabeza (ADMIN, que siempre pasa, y SUPERINTENDENTE) ve y asigna tareas en
-- todas las áreas y administra las áreas. El resto solo ve su propio parte, y
-- los jefes de área el de su área (eso no depende del rol, sino del área).
INSERT INTO "RolPermiso" ("rolId", "recurso", "accion")
SELECT r."id", p."recurso", p."accion"
FROM "Rol" r
CROSS JOIN (VALUES
  ('tareas.global', 'ver'),
  ('tareas.global', 'asignar'),
  ('tareas.areas',  'gestionar')
) AS p("recurso", "accion")
WHERE r."codigo" = 'SUPERINTENDENTE'
ON CONFLICT ("rolId", "recurso", "accion") DO NOTHING;
