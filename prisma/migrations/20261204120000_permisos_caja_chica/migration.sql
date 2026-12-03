-- Caja Chica pasa a permisos dinámicos. Se siembra, para cada rol, exactamente lo
-- que permitían los authorize(...) de sus rutas, de modo que nadie gane ni pierda
-- acceso con este cambio (ADMIN tiene acceso total por código y no necesita filas).
--
--   ADMINISTRADOR, CONTADOR, SUPERINTENDENTE -> ver todas las pantallas y operar
--       (crear/editar parámetros, gastos, presupuestos; registrar movimientos y
--       cuadres; crear rendiciones; anular movimientos de banco).
--   ADMINISTRADOR, SUPERINTENDENTE -> además eliminar parámetros/presupuestos/
--       rendiciones, anular gastos y cerrar o anular rendiciones.
--   SUPERINTENDENTE -> además crear y editar conceptos de retención.
--
-- Reiniciar datos transaccionales de la caja sigue siendo solo de ADMIN.

INSERT INTO "RolPermiso" ("rolId", "recurso", "accion")
SELECT r."id", p."recurso", p."accion"
FROM "Rol" r
CROSS JOIN (VALUES
  ('caja.parametros',   'ver'),
  ('caja.parametros',   'crear'),
  ('caja.parametros',   'editar'),
  ('caja.gastos',       'ver'),
  ('caja.gastos',       'crear'),
  ('caja.gastos',       'editar'),
  ('caja.saldos',       'ver'),
  ('caja.saldos',       'registrar'),
  ('caja.saldos',       'anular'),
  ('caja.saldos',       'cuadre'),
  ('caja.presupuestos', 'ver'),
  ('caja.presupuestos', 'crear'),
  ('caja.presupuestos', 'editar'),
  ('caja.rendiciones',  'ver'),
  ('caja.rendiciones',  'crear'),
  ('caja.reportes',     'ver')
) AS p("recurso", "accion")
WHERE r."codigo" IN ('ADMINISTRADOR', 'CONTADOR', 'SUPERINTENDENTE')
ON CONFLICT ("rolId", "recurso", "accion") DO NOTHING;

INSERT INTO "RolPermiso" ("rolId", "recurso", "accion")
SELECT r."id", p."recurso", p."accion"
FROM "Rol" r
CROSS JOIN (VALUES
  ('caja.parametros',   'eliminar'),
  ('caja.gastos',       'anular'),
  ('caja.presupuestos', 'eliminar'),
  ('caja.rendiciones',  'cerrar'),
  ('caja.rendiciones',  'anular'),
  ('caja.rendiciones',  'eliminar')
) AS p("recurso", "accion")
WHERE r."codigo" IN ('ADMINISTRADOR', 'SUPERINTENDENTE')
ON CONFLICT ("rolId", "recurso", "accion") DO NOTHING;

INSERT INTO "RolPermiso" ("rolId", "recurso", "accion")
SELECT r."id", 'caja.parametros', 'retenciones'
FROM "Rol" r
WHERE r."codigo" = 'SUPERINTENDENTE'
ON CONFLICT ("rolId", "recurso", "accion") DO NOTHING;
