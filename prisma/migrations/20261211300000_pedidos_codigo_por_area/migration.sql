-- Sigla por área, correlativo por área en cada pedido, y proveedor/precio que ya conoce quien pide

ALTER TABLE "AreaTrabajo" ADD COLUMN "codigo" TEXT;

UPDATE "AreaTrabajo" SET "codigo" = CASE "nombre"
  WHEN 'Administrativa' THEN 'ADM'
  WHEN 'Minera' THEN 'MIN'
  WHEN 'Geología' THEN 'GEO'
  WHEN 'Almacenes' THEN 'ALM'
  WHEN 'Sistema' THEN 'SIS'
  WHEN 'Medio Ambiente' THEN 'MA'
  WHEN 'Seguridad' THEN 'SEG'
  WHEN 'Maestranza la Moza' THEN 'MLM'
  WHEN 'Maestranza nivel 40' THEN 'MN40'
  WHEN 'Superintendencia' THEN 'SUP'
  WHEN 'Sanidad' THEN 'SAN'
  WHEN 'Laboratorio' THEN 'LAB'
  ELSE NULL END;

-- Las áreas que no estaban en la lista: tres primeras letras (con número si chocan)
WITH faltan AS (
  SELECT id, upper(left(regexp_replace(translate("nombre", 'ÁÉÍÓÚáéíóúÑñ', 'AEIOUaeiouNn'), '[^A-Za-z0-9]', '', 'g'), 3)) AS base,
         row_number() OVER (PARTITION BY upper(left(regexp_replace(translate("nombre", 'ÁÉÍÓÚáéíóúÑñ', 'AEIOUaeiouNn'), '[^A-Za-z0-9]', '', 'g'), 3)) ORDER BY id) AS n
  FROM "AreaTrabajo" WHERE "codigo" IS NULL
)
UPDATE "AreaTrabajo" a SET "codigo" = CASE WHEN f.n = 1 AND NOT EXISTS (SELECT 1 FROM "AreaTrabajo" x WHERE x."codigo" = f.base) THEN f.base ELSE f.base || f.n END
FROM faltan f WHERE a.id = f.id;

CREATE UNIQUE INDEX "AreaTrabajo_codigo_key" ON "AreaTrabajo"("codigo");

ALTER TABLE "PedidoLocal" ADD COLUMN "numeroArea" INTEGER;
UPDATE "PedidoLocal" p SET "numeroArea" = t.n
FROM (SELECT id, row_number() OVER (PARTITION BY "areaId" ORDER BY "numero") AS n FROM "PedidoLocal") t
WHERE p.id = t.id;
ALTER TABLE "PedidoLocal" ALTER COLUMN "numeroArea" SET NOT NULL;
CREATE UNIQUE INDEX "PedidoLocal_areaId_numeroArea_key" ON "PedidoLocal"("areaId", "numeroArea");

ALTER TABLE "PedidoLocalLinea" ADD COLUMN "proveedorSugerido" TEXT;
ALTER TABLE "PedidoLocalLinea" ADD COLUMN "precioSugerido" DECIMAL(14,4);
