-- Tareas creadas sin internet: el teléfono manda su propio id para que un reenvío no las duplique
ALTER TABLE "Tarea" ADD COLUMN "clienteId" TEXT;

CREATE UNIQUE INDEX "Tarea_creadoPorId_clienteId_key" ON "Tarea"("creadoPorId", "clienteId");
