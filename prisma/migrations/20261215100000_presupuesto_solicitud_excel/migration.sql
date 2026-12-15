-- Solicitud de presupuesto en Excel: la columna CANTIDAD de cada partida y el
-- saldo que quedó del presupuesto del mes anterior.
ALTER TABLE "PartidaPresupuestoCaja" ADD COLUMN "cantidad" TEXT;
ALTER TABLE "PresupuestoCaja" ADD COLUMN "saldoAnterior" DECIMAL(14,2) NOT NULL DEFAULT 0;
