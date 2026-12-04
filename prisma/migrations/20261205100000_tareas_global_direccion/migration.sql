-- La dirección (Superintendente y Administrador) revisa y asigna en todas las áreas del
-- módulo Tareas: permiso tareas.global (ver y asignar). El rol ADMIN ya lo tiene todo.
-- Se puede quitar o dar a otros roles desde Sistema → Roles y permisos.
INSERT INTO "RolPermiso" ("rolId", "recurso", "accion")
SELECT r."id", 'tareas.global', a."accion"
FROM "Rol" r
CROSS JOIN (VALUES ('ver'), ('asignar')) AS a("accion")
WHERE r."codigo" IN ('SUPERINTENDENTE', 'ADMINISTRADOR')
ON CONFLICT ("rolId", "recurso", "accion") DO NOTHING;
