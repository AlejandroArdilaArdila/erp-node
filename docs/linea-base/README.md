# Línea base de MySQL (fase 0)

Para comparar antes y después de pasar el tráfico a erp-node. Se genera con:

```bash
MYSQL_PWD=… sql/diagnostico/linea-base-mysql.sh <usuario> <base> [host] > docs/linea-base/<cliente>-<fecha>.md
```

Solo lee resúmenes de `performance_schema` (la consulta normalizada con `?`, **sin valores
literales**) con un tope de 5 s por consulta; corre en menos de un segundo. No se activó el
log de consultas lentas a propósito: guarda cada consulta con sus valores (datos de clientes).
Para medir un periodo (p. ej. un día de ventas en horas pico) se vacían antes los resúmenes
(ver el encabezado del script).

## mercaboy, 2026-11-30 (preproducción) — [informe](mercaboy-2026-11-30.md)

Contadores desde el último arranque de MySQL (≈ 57 h). **Incluyen las pruebas de carga** de la
migración (la venta por procedimiento con hasta 50 ventas simultáneas), así que son una
referencia, no el uso real. La línea base que vale es la del servidor de producción de cada
cliente, en horas pico.

| Medida                                        | Valor                                                               | Lectura                                                                                                                                                                                                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Venta POS (`CALL sp_pos_validar_factura_pos`) | 836 llamadas; p50 550 ms, p95 1.738 ms, p99 2.188 ms, máx. 2.213 ms | Es el 60 % del tiempo de base de datos de mercaboy (535 de 889 s). Con la venta nativa: p95 1,85 s **de punta a punta por HTTP con 50 ventas simultáneas** (incluye todo, no solo la base).                                                                      |
| Deadlocks (InnoDB, todo el servidor)          | 479                                                                 | Solo **2** llegaron como error al cliente (`ER_LOCK_DEADLOCK`): el procedimiento los atrapa en su `EXIT HANDLER` y los devuelve como respuesta con el mensaje "Error SQL [40001]". Por eso apipos casi nunca "veía" deadlocks: el cajero veía una venta fallida. |
| Claves duplicadas (`ER_DUP_ENTRY`)            | 10.598                                                              | Todo el servidor; en buena parte los choques de numeración (1062) y sus reintentos en cascada (H1) durante las pruebas de carga.                                                                                                                                 |
| Esperas por bloqueo de fila                   | 4.024 (prom. 57 ms, máx. 1.372 ms)                                  |                                                                                                                                                                                                                                                                  |
| Tiempos de espera de bloqueo (1205)           | 0                                                                   |                                                                                                                                                                                                                                                                  |

Otros hallazgos (Dolibarr y apipos, por petición):

- `llx_const` se lee completa **54.697 veces** (sin índice) y los permisos del usuario 37.000:
  es el arranque de cada página de Dolibarr y de cada petición de apipos. Cada una es barata
  (< 1 ms) pero suman tanto como 50 ventas.
- `SHOW TABLE STATUS LIKE ?` 24.850 veces y `SHOW TRIGGERS LIKE ?` 24.181 (Dolibarr, por petición).
- 74.690 `INSERT` en `llx_pos_auditoria` (la tormenta del 28 de noviembre, ya resuelta).
- Volcados completos de `llx_product`, `llx_actioncomm` y `llx_stock_mouvement` (`SELECT SQL_NO_CACHE *`,
  36 veces cada uno, hasta 1,9 s): son respaldos (`mysqldump`), no tráfico de usuarios.

Cómo comparar después: en el mismo servidor, vaciar los resúmenes, dejar correr un día de
ventas reales con apipos, generar el informe; repetir con el enrutamiento a erp-node activo.
En erp-node la venta ya no es un solo `CALL`: comparar el p95 de `POST pos/ticket/payment`
(logs de erp-node) y los deadlocks/esperas del servidor.
