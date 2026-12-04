-- Los permisos del parte diario (tareas.global, tareas.areas) no se siembran a
-- ningún rol: nacen visibles solo para ADMIN y se asignan desde Sistema → Roles y
-- permisos. Se retira lo que la migración anterior sembró a SUPERINTENDENTE.
DELETE FROM "RolPermiso" WHERE "recurso" IN ('tareas.global', 'tareas.areas');
