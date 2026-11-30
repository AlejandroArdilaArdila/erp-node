#!/usr/bin/env bash
# Crea (o recrea) las dos copias para las pruebas de referencia de la venta POS.
set -euo pipefail
cd /var/www/erp-node
set -a; . ./.env; set +a; export MYSQL_PWD="$LEGACY_DB_PASSWORD"
D=$(mktemp)
mysqldump -u"$LEGACY_DB_USER" -h localhost --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy 2>/dev/null > "$D"
for C in mercaboy_prueba_gsp mercaboy_prueba_gts; do
  mysql -u"$LEGACY_DB_USER" -h localhost -e "DROP DATABASE IF EXISTS $C; CREATE DATABASE $C CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci"
  mysql -u"$LEGACY_DB_USER" -h localhost $C < "$D"
  # Tabla de la cola H3 (solo la sentencia CREATE TABLE del script).
  sed -n '/^CREATE TABLE/,/;$/p' sql/2026-11-30_cola-facturas.sql | mysql -u"$LEGACY_DB_USER" -h localhost $C
  mysql -u"$LEGACY_DB_USER" -h localhost -e "GRANT SELECT, INSERT, UPDATE, DELETE, EXECUTE, LOCK TABLES, CREATE TEMPORARY TABLES ON $C.* TO 'erp_node'@'localhost'; GRANT SELECT, INSERT, UPDATE, DELETE, EXECUTE, LOCK TABLES, CREATE TEMPORARY TABLES ON $C.* TO 'erp_node'@'127.0.0.1';"
done
rm -f "$D"
