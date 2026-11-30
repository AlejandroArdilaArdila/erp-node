#!/usr/bin/env bash
# Línea base de rendimiento y bloqueos de MySQL (fase 0 del plan): informe en Markdown.
#
#   MYSQL_PWD=… sql/diagnostico/linea-base-mysql.sh <usuario> <base> [host] > informe.md
#
# Solo lee resúmenes de performance_schema e information_schema (sin valores
# literales de las consultas: no expone datos de clientes). Cada consulta tiene un
# tope de 5 s (max_execution_time) para no cargar el servidor. Los contadores son
# desde el último arranque de MySQL; para medir un periodo concreto (p. ej. un día
# de ventas) vaciar antes los resúmenes:
#   TRUNCATE performance_schema.events_statements_summary_by_digest;
#   TRUNCATE performance_schema.events_statements_histogram_by_digest;
#   TRUNCATE performance_schema.events_errors_summary_global_by_error;
set -euo pipefail
USUARIO=${1:?usuario}; BASE=${2:?base}; HOST=${3:-localhost}

q() { timeout 20 mysql -u"$USUARIO" -h "$HOST" --table -e "SET SESSION max_execution_time = 5000; $1" 2>/dev/null; }
v() { timeout 20 mysql -u"$USUARIO" -h "$HOST" -N -e "SET SESSION max_execution_time = 5000; $1" 2>/dev/null; }

echo "# Línea base MySQL: \`$BASE\` ($(date '+%Y-%m-%d %H:%M'))"
echo
echo "MySQL $(v 'SELECT @@version'); contadores desde hace $(v "SELECT ROUND(VARIABLE_VALUE/3600,1) FROM performance_schema.global_status WHERE VARIABLE_NAME='Uptime'") h (último arranque)."
echo
echo "## Servidor (todas las bases)"
echo '```'
q "SELECT VARIABLE_NAME AS variable, VARIABLE_VALUE AS valor FROM performance_schema.global_status
   WHERE VARIABLE_NAME IN ('Questions','Slow_queries','Innodb_row_lock_waits','Innodb_row_lock_time_avg','Innodb_row_lock_time_max','Threads_connected','Max_used_connections')"
q "SELECT NAME AS metrica, COUNT AS valor FROM information_schema.INNODB_METRICS
   WHERE NAME IN ('lock_deadlocks','lock_timeouts','lock_row_lock_waits')"
q "SELECT ERROR_NAME AS error, SUM_ERROR_RAISED AS veces, LAST_SEEN AS ultima_vez
   FROM performance_schema.events_errors_summary_global_by_error WHERE ERROR_NUMBER IN (1213, 1205, 1062)"
echo '```'
echo
echo "## Consultas que más tiempo consumen en \`$BASE\` (top 20)"
echo
echo "total_s = tiempo acumulado; prom/max en ms; lock_s = espera por bloqueos; filas = filas examinadas por ejecución; sin_indice = ejecuciones sin índice."
echo '```'
q "SELECT COUNT_STAR AS n, ROUND(SUM_TIMER_WAIT/1e12,1) AS total_s, ROUND(AVG_TIMER_WAIT/1e9,1) AS prom_ms,
          ROUND(MAX_TIMER_WAIT/1e9) AS max_ms, ROUND(SUM_LOCK_TIME/1e12,2) AS lock_s,
          ROUND(SUM_ROWS_EXAMINED/GREATEST(COUNT_STAR,1)) AS filas, SUM_NO_INDEX_USED AS sin_indice,
          LEFT(REPLACE(DIGEST_TEXT, '\n', ' '), 110) AS consulta
     FROM performance_schema.events_statements_summary_by_digest
    WHERE SCHEMA_NAME = '$BASE' ORDER BY SUM_TIMER_WAIT DESC LIMIT 20"
echo '```'
echo
echo "## Más tiempo esperando bloqueos (top 10)"
echo '```'
q "SELECT COUNT_STAR AS n, ROUND(SUM_LOCK_TIME/1e12,2) AS lock_s, ROUND(SUM_LOCK_TIME/GREATEST(COUNT_STAR,1)/1e9,2) AS lock_prom_ms,
          LEFT(REPLACE(DIGEST_TEXT, '\n', ' '), 110) AS consulta
     FROM performance_schema.events_statements_summary_by_digest
    WHERE SCHEMA_NAME = '$BASE' AND SUM_LOCK_TIME > 0 ORDER BY SUM_LOCK_TIME DESC LIMIT 10"
echo '```'
echo
echo "## Percentiles de las 5 consultas con más tiempo total"
echo
echo '```'
printf '%-10s %8s %8s %8s %8s  %s\n' n p50_ms p95_ms p99_ms max_ms consulta
v "SELECT DIGEST, COUNT_STAR, ROUND(MAX_TIMER_WAIT/1e9), LEFT(REPLACE(DIGEST_TEXT, '\n', ' '), 70)
     FROM performance_schema.events_statements_summary_by_digest
    WHERE SCHEMA_NAME = '$BASE' ORDER BY SUM_TIMER_WAIT DESC LIMIT 5" |
while IFS=$'\t' read -r digest n maximo consulta; do
  # Percentil = límite superior del primer tramo del histograma que alcanza ese cuantil.
  p() { v "SELECT ROUND(BUCKET_TIMER_HIGH/1e9) FROM performance_schema.events_statements_histogram_by_digest
            WHERE SCHEMA_NAME = '$BASE' AND DIGEST = '$digest' AND BUCKET_QUANTILE >= $1 ORDER BY BUCKET_NUMBER LIMIT 1"; }
  printf '%-10s %8s %8s %8s %8s  %s\n' "$n" "$(p 0.5)" "$(p 0.95)" "$(p 0.99)" "$maximo" "$consulta"
done
echo '```'
echo
echo "## Tablas con más espera de E/S (top 10)"
echo '```'
q "SELECT OBJECT_NAME AS tabla, COUNT_READ AS lecturas, COUNT_WRITE AS escrituras, ROUND(SUM_TIMER_WAIT/1e12,1) AS total_s
     FROM performance_schema.table_io_waits_summary_by_table
    WHERE OBJECT_SCHEMA = '$BASE' ORDER BY SUM_TIMER_WAIT DESC LIMIT 10"
echo '```'
echo
echo "## Bloqueos en este momento"
echo '```'
q "SELECT COUNT(*) AS esperas_ahora FROM performance_schema.data_lock_waits"
q "SELECT trx_id, trx_state, TIMESTAMPDIFF(SECOND, trx_started, NOW()) AS segundos, trx_rows_locked AS filas_bloqueadas
     FROM information_schema.innodb_trx ORDER BY trx_started LIMIT 10"
echo '```'
