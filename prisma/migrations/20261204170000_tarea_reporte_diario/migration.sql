-- Las tareas pueden durar varios días: tienen fecha límite opcional y las horas
-- trabajadas se reportan por día (TareaReporte) en vez de ir fijas en la tarea.
ALTER TABLE "Tarea" ADD COLUMN "fechaLimite" DATE;

CREATE TABLE "TareaReporte" (
    "id" SERIAL NOT NULL,
    "tareaId" INTEGER NOT NULL,
    "fecha" DATE NOT NULL,
    "horaInicio" TEXT,
    "horaFin" TEXT,
    "avance" INTEGER NOT NULL DEFAULT 0,
    "nota" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TareaReporte_pkey" PRIMARY KEY ("id")
);

-- Conserva las horas que ya estaban escritas en tareas: pasan a ser el reporte de su día
INSERT INTO "TareaReporte" ("tareaId", "fecha", "horaInicio", "horaFin", "avance", "updatedAt")
SELECT "id", "fecha", "horaInicio", "horaFin", "avance", CURRENT_TIMESTAMP
FROM "Tarea" WHERE "horaInicio" IS NOT NULL OR "horaFin" IS NOT NULL;

ALTER TABLE "Tarea" DROP COLUMN "horaInicio";
ALTER TABLE "Tarea" DROP COLUMN "horaFin";

CREATE UNIQUE INDEX "TareaReporte_tareaId_fecha_key" ON "TareaReporte"("tareaId", "fecha");
CREATE INDEX "TareaReporte_fecha_idx" ON "TareaReporte"("fecha");
ALTER TABLE "TareaReporte" ADD CONSTRAINT "TareaReporte_tareaId_fkey" FOREIGN KEY ("tareaId") REFERENCES "Tarea"("id") ON DELETE CASCADE ON UPDATE CASCADE;
