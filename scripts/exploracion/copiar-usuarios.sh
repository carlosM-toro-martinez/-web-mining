#!/usr/bin/env bash
# Copia el personal de Exploraciones (correo y contraseña cifrada) a Administración,
# para que entren con la misma clave y llenen su parte diario aquí.
#
# Se ejecuta contra el servidor, donde están las dos bases:
#   ssh root@SERVIDOR 'bash -s --' < scripts/exploracion/copiar-usuarios.sh            # solo muestra
#   ssh root@SERVIDOR 'bash -s -- --aplicar' < scripts/exploracion/copiar-usuarios.sh  # guarda
#
# Opciones:
#   --aplicar              guarda los cambios (sin esto no se modifica nada)
#   --excluir=a@x,b@y      correos de Exploraciones que no se copian
#   --pasar-trabajadores   las cuentas que ya existen aquí como TRABAJADOR pasan al rol
#                          EXPLORACIONES con la clave de Exploraciones (si no, nadie las
#                          puede revisar; dejan de salir como TRABAJADOR en Vales/Entregas)
#   --actualizar-claves    vuelve a copiar la clave a las cuentas con rol EXPLORACIONES
#
# No copia visitantes ni usuarios inactivos. Nunca toca cuentas con otros roles.
set -euo pipefail

ORIGEN_CONTENEDOR=${ORIGEN_CONTENEDOR:-api-dataroom-postgres-explora-1}
DESTINO_CONTENEDOR=${DESTINO_CONTENEDOR:-api-mining-postgres-1}
ORIGEN_DB=${ORIGEN_DB:-}
DESTINO_DB=${DESTINO_DB:-}

APLICAR=0
PASAR=0
CLAVES=0
EXCLUIR=""
for arg in "$@"; do
  case "$arg" in
    --aplicar) APLICAR=1 ;;
    --pasar-trabajadores) PASAR=1 ;;
    --actualizar-claves) CLAVES=1 ;;
    --excluir=*) EXCLUIR="${arg#--excluir=}" ;;
    *) echo "Opción desconocida: $arg" >&2; exit 2 ;;
  esac
done

# Se lee todo antes de abrir el destino: si falla el origen, no se escribe nada.
datos=$(docker exec -i -e DB="$ORIGEN_DB" "$ORIGEN_CONTENEDOR" \
  sh -c 'psql -U "$POSTGRES_USER" -d "${DB:-$POSTGRES_DB}" -v ON_ERROR_STOP=1 -q' <<'SQL'
COPY (
  SELECT trim(nombre), trim(email), password
  FROM "User"
  WHERE activo AND role <> 'VISITANTE' AND password LIKE '$2%'
) TO STDOUT;
SQL
)
[ -n "$datos" ] || { echo "No hay usuarios para copiar." >&2; exit 1; }

{
  cat <<'SQL'
BEGIN;
SET client_min_messages = warning;
CREATE TEMP TABLE origen (nombre text, email text, password text) ON COMMIT DROP;
COPY origen FROM stdin;
SQL
  printf '%s\n' "$datos"
  printf '%s\n' '\.'
  cat <<'SQL'
DELETE FROM origen WHERE lower(email) = ANY (string_to_array(lower(replace(:'excluir', ' ', '')), ','));

INSERT INTO "Rol" ("codigo", "nombre", "descripcion", "updatedAt")
VALUES ('EXPLORACIONES', 'Exploraciones', 'Personal de Exploraciones: solo Tareas', now())
ON CONFLICT ("codigo") DO NOTHING;

CREATE TEMP TABLE plan ON COMMIT DROP AS
SELECT o.nombre, o.email, o.password, u.id AS user_id, u.role AS rol_actual,
  CASE
    WHEN u.id IS NULL THEN 'CREAR'
    WHEN u.role = 'TRABAJADOR' AND :pasar = 1 THEN 'PASAR A EXPLORACIONES'
    WHEN u.role = 'TRABAJADOR' THEN 'SIN CAMBIO: es TRABAJADOR, nadie podrá revisarlo'
    WHEN u.role = 'EXPLORACIONES' AND :claves = 1 AND u.password <> o.password THEN 'ACTUALIZAR CLAVE'
    WHEN NOT u.activo THEN 'SIN CAMBIO: ya existe, pero inactivo'
    ELSE 'SIN CAMBIO: ya existe'
  END AS accion
FROM origen o
LEFT JOIN "User" u ON lower(u.email) = lower(o.email);

INSERT INTO "User" ("nombre", "email", "password", "role")
SELECT nombre, email, password, 'EXPLORACIONES' FROM plan WHERE accion = 'CREAR';

UPDATE "User" u SET "role" = 'EXPLORACIONES', "password" = p.password, "refreshToken" = NULL, "refreshTokenExpiry" = NULL
FROM plan p WHERE u.id = p.user_id AND p.accion = 'PASAR A EXPLORACIONES';

UPDATE "User" u SET "password" = p.password
FROM plan p WHERE u.id = p.user_id AND p.accion = 'ACTUALIZAR CLAVE';

\echo
SELECT nombre, email, COALESCE(rol_actual, '-') AS "rol aquí", accion FROM plan ORDER BY accion, nombre;

\if :aplicar
COMMIT;
\echo 'GUARDADO.'
\else
ROLLBACK;
\echo 'SIMULACION: no se guardó nada. Agrega --aplicar para guardar.'
\endif
SQL
} | docker exec -i -e DB="$DESTINO_DB" "$DESTINO_CONTENEDOR" \
  sh -c 'psql -U "$POSTGRES_USER" -d "${DB:-$POSTGRES_DB}" -v ON_ERROR_STOP=1 -q -v excluir="$1" -v pasar="$2" -v claves="$3" -v aplicar="$4"' \
  _ "$EXCLUIR" "$PASAR" "$CLAVES" "$APLICAR"
