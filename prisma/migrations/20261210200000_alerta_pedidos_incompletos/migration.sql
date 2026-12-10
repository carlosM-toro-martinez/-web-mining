-- Nuevo permiso "Recibir aviso al instante cuando un pedido llega incompleto" (Recepción de compras).
-- Arranca para los roles que ya reciben compras o crean pedidos de compra; se ajusta en Roles y permisos.
INSERT INTO "RolPermiso" ("rolId", "recurso", "accion")
SELECT DISTINCT "rolId", 'inventario.recepcion', 'alerta_incompletos'
FROM "RolPermiso"
WHERE ("recurso" = 'inventario.recepcion' AND "accion" = 'recibir')
   OR ("recurso" = 'inventario.compras' AND "accion" = 'crear')
ON CONFLICT ("rolId", "recurso", "accion") DO NOTHING;
