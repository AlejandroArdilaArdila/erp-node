#!/usr/bin/env bash
# SOLO PARA COPIAS DE PRUEBA: recrea sp_pos_recibo_caja_crear sin ONLY_FULL_GROUP_BY en su sql_mode,
# para que comparar-recibo-caja.mts (SIN_FULL_GROUP_BY=1) pueda ejercitar el abono a facturas,
# que con el modo original siempre falla (B52). Uso: recibo-caja-sin-full-group-by.sh <copia>
set -euo pipefail
C="${1:?copia}"
[[ "$C" == *prueba* ]] || { echo "Solo en copias (el nombre debe contener 'prueba')." >&2; exit 1; }
cd /var/www/erp-node
set -a; . ./.env; set +a; export MYSQL_PWD="$LEGACY_DB_PASSWORD"
CUERPO=$(mysql -u"$LEGACY_DB_USER" -h localhost -N -r "$C" -e "SHOW CREATE PROCEDURE sp_pos_recibo_caja_crear" | sed '1s/^[^\t]*\t[^\t]*\t//' | sed '$s/\t.*$//')
MODO=$(mysql -u"$LEGACY_DB_USER" -h localhost -N "$C" -e "SELECT REPLACE(sql_mode, 'ONLY_FULL_GROUP_BY,', '') FROM information_schema.routines WHERE routine_schema = DATABASE() AND routine_name = 'sp_pos_recibo_caja_crear'")
printf 'SET SESSION sql_mode = %s;\nDROP PROCEDURE sp_pos_recibo_caja_crear;\nDELIMITER $$\n%s$$\nDELIMITER ;\n' "'$MODO'" "$CUERPO" \
  | mysql -u"$LEGACY_DB_USER" -h localhost "$C"
mysql -u"$LEGACY_DB_USER" -h localhost -N "$C" -e "SELECT routine_name, sql_mode FROM information_schema.routines WHERE routine_schema = DATABASE() AND routine_name = 'sp_pos_recibo_caja_crear'"
