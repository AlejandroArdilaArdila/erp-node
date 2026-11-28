# Arreglos propuestos para apipos (antes de migrar la venta)

Resultado del análisis y la prueba de carga de `docs/analisis-venta-pos.md`. Se aplican
en `erp-mercaboy` (apipos y la base de cada cliente), **no** en erp-node.

| Archivo                                                  | Qué hace                                                                                                                                                    | Estado                                                  |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `apipos-log-solo-si-falla.patch`                         | Deja de escribir el SQL completo de cada venta en `procedimientos.log` y de lanzar 4 procesos de portapapeles: solo lo hace si el procedimiento falla (H5). | Aplicado en `/var/www/erp-mercaboy/apipos` (2026-11-28) |
| `apipos-read-committed.patch`                            | Conexión `mysql` de apipos en `READ COMMITTED` (`DB_ISOLATION_LEVEL` lo revierte).                                                                          | Propuesto                                               |
| `2026-11-28_sp_pos_crear_ticket_v1_bloqueo_ordenado.sql` | `sp_pos_crear_ticket_v1` con `SELECT … FOR UPDATE` ordenado de los productos antes de los dos upserts de stock.                                             | Propuesto                                               |

**Los dos últimos van juntos.** Por separado no eliminan los deadlocks; juntos, en la base
de pruebas, pasan 50 de 50 ventas simultáneas (el original: 6 de 50).

## Cómo aplicarlos

```bash
# 0. Respaldo de la base del cliente (incluye procedimientos)
mysqldump --single-transaction --routines --triggers --events --set-gtid-purged=OFF BASE | gzip > respaldo.sql.gz

# 1. Procedimiento (lleva DELIMITER; si el CREATE fallara, el DROP ya se ejecutó: restaurar el respaldo)
mysql BASE < 2026-11-28_sp_pos_crear_ticket_v1_bloqueo_ordenado.sql

# 2. apipos
cd /var/www/erp-mercaboy/apipos && git -c safe.directory='*' apply /ruta/apipos-read-committed.patch
php artisan config:clear   # si la configuración está en caché
```

Verificar con `sql/diagnostico/carga-venta-pos.mjs` en una base de pruebas, nunca en producción.

## Antes de aplicar en producción

- El procedimiento propuesto se generó del archivo fuente
  (`custom/integrospos/sql/procedures/sp_pos_crear_ticket_v1.sql`), que se verificó
  idéntico al instalado en la base de pruebas. Comprobar lo mismo en la base del cliente.
- `READ COMMITTED` cambia lo que ven las lecturas dentro de una transacción en **todo**
  apipos, no solo en la venta. Revisar si algún flujo depende de leer dos veces lo mismo
  dentro de una transacción.
- Requiere `binlog_format = ROW` (verificado en la base de pruebas).
