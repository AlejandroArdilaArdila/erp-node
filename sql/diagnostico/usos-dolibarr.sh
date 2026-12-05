#!/usr/bin/env bash
# Uso de las pantallas de Dolibarr según los logs de acceso de Apache, para el inventario de la
# migración del frontend (docs/inventario-pantallas.md). Autocontenido: se copia y se corre en el
# servidor de producción. SOLO LEE los logs.
#
# El archivo que genera tiene solo "conteo ruta.php": sin IPs, sin parámetros (?…), sin usuarios
# ni fechas. Se puede enviar sin riesgo.
#
# Uso:
#   sudo bash usos-dolibarr.sh '/var/log/httpd/<vhost-de-dolibarr>_access.log*' > usos-dolibarr.txt
#
# Incluye los logs rotados y comprimidos (.gz) que coincidan con el patrón. Con más días de logs,
# mejor el inventario: si la rotación guarda pocas semanas, conviene correrlo de nuevo más adelante.
set -euo pipefail

patron="${1:?Indique el patrón de los logs de acceso del vhost de Dolibarr (entre comillas)}"
# shellcheck disable=SC2086
archivos=$(ls -1 $patron 2>/dev/null || true)
if [ -z "$archivos" ]; then
  echo "No hay archivos que coincidan con: $patron" >&2
  exit 1
fi

{
  echo "# Período cubierto (primera y última fecha de los logs):" >&2
  # shellcheck disable=SC2086
  zcat -f $archivos | awk '{print substr($4, 2, 11)}' | sort -t/ -k3,3n -k2,2M -k1,1n | sed -n '1p;$p' >&2
}

# Solo respuestas 2xx/3xx, ruta sin parámetros, solo páginas .php, sin la API del POS (/apipos).
# shellcheck disable=SC2086
zcat -f $archivos \
  | awk '$9 ~ /^[23]/ {print $7}' \
  | sed -E 's/[?].+$//; s#//+#/#g; s#([.]php)/.+$#\1#' \
  | grep -E '[.]php$' \
  | grep -v '^/apipos' \
  | sort | uniq -c | sort -rn
