-- Una solicitud anulada ya no retiene su número: es único solo entre las vigentes
DROP INDEX "SolicitudPago_empresa_anio_mes_numero_key";

-- Renumerar las vigentes de cada mes sin huecos, desde el primer número que tenía el mes
WITH base AS (
  SELECT "empresa", "anio", "mes", MIN("numero") AS primero
  FROM "SolicitudPago"
  GROUP BY "empresa", "anio", "mes"
), orden AS (
  SELECT s."id", b.primero + ROW_NUMBER() OVER (PARTITION BY s."empresa", s."anio", s."mes" ORDER BY s."numero") - 1 AS nuevo
  FROM "SolicitudPago" s
  JOIN base b ON b."empresa" = s."empresa" AND b."anio" = s."anio" AND b."mes" = s."mes"
  WHERE s."estado" <> 'ANULADA'
)
UPDATE "SolicitudPago" s SET "numero" = o.nuevo FROM orden o WHERE s."id" = o."id" AND s."numero" <> o.nuevo;

CREATE UNIQUE INDEX "SolicitudPago_numero_vigente_key" ON "SolicitudPago"("empresa", "anio", "mes", "numero") WHERE "estado" <> 'ANULADA';
