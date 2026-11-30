# Encender la venta nativa en preproducción (mercaboy)

Lista para encender `VENTA_POS_NATIVA` en el erp-node de **mercaboy en este servidor**
(preproducción, DIAN en habilitación). Verificada el 2026-11-30 contra el estado real de la
base. Todo se vuelve atrás en segundos (paso 9).

**Qué enciende el flag:** la venta POS, la nota crédito, el borrado de cotizaciones, las
entradas/salidas, el recibo de caja y el vencimiento de puntos pasan a TypeScript, sin
procedimientos almacenados. Detalle en `docs/venta-pos-nativa.md` (etapas 1 a 16).

**Estado (2026-11-30, 18:47): pasos 1 a 6 aplicados en mercaboy**, enrutamiento todavía apagado.
Respaldos en `/home/opc/respaldos/` (`grants-erp_node-2026-11-30-1346*.sql`,
`mercaboy.env.antes-venta-nativa-*`, `venta-nativa-mercaboy.sql`).

**Qué no hace el flag solo:** el POS sigue hablando con apipos mientras el enrutamiento esté
apagado (`sudo /usr/local/sbin/erp-node-enrutamiento estado`). El flag solo afecta a lo que llega a erp-node. El
paso 7 enruta el POS.

**MySQL:** `sudo mysql` no entra en este servidor (root pide otra clave). Los comandos usan el
usuario administrador del `.env` de erp-node:

```bash
cd /var/www/erp-node && set -a && . ./.env && set +a && export MYSQL_PWD="$LEGACY_DB_PASSWORD"
alias mysqladm='mysql -u"$LEGACY_DB_USER" -h localhost'
```

## 1. Comprobar el código que se va a desplegar

```bash
cd /var/www/erp-node
git status --short    # solo deben aparecer archivos de otras personas, sin commitear
git log --oneline -1  # commit esperado (rama feat/caja-consultas)
npm run build         # dist/ con ese commit: el paso 6 lo despliega al reiniciar
```

## 2. Respaldo de los permisos actuales de `erp_node`

```bash
mysqladm -N -e "SHOW GRANTS FOR 'erp_node'@'127.0.0.1'" > /home/opc/respaldos/grants-erp_node-$(date +%F-%H%M).sql
```

## 3. Armar el SQL para este servidor y revisarlo

Los scripts de `sql/` vienen con otra base y otro host (`mercaboy_erp_24`,
`192.168.254.212`). Aquí la base es `mercaboy` y erp-node se conecta como
`erp_node@127.0.0.1`:

```bash
cat sql/2026-11-30_consecutivos.sql sql/2026-11-30_cola-facturas.sql \
    sql/2026-11-30_json-dian-factura.sql sql/2026-11-30_asientos-venta.sql \
    sql/2026-11-30_venta-nativa-permisos.sql \
  | sed -e 's/`mercaboy_erp_24`/`mercaboy`/g' \
        -e "s/'erp_node'@'192.168.254.212'/'erp_node'@'127.0.0.1'/g" \
  > /home/opc/respaldos/venta-nativa-mercaboy.sql
grep -c '^GRANT' /home/opc/respaldos/venta-nativa-mercaboy.sql            # 51
grep -n 'mercaboy_erp_24\|192.168' /home/opc/respaldos/venta-nativa-mercaboy.sql   # nada
```

Contenido: 2 tablas nuevas, vacías (`llx_erp_consecutivos`, contador de numeración H1, y
`llx_erp_tareas_factura`, cola de asientos y JSON DIAN H3) y 51 `GRANT`. **No modifica datos.**
Probado el 2026-11-30 sobre una copia de mercaboy: corre de principio a fin sin errores, y todos
los objetos que nombra existen en `mercaboy`.

## 4. Aplicar

```bash
mysqladm mercaboy < /home/opc/respaldos/venta-nativa-mercaboy.sql
mysqladm -N -e "SHOW TABLES FROM mercaboy LIKE 'llx_erp%'"   # las 2 tablas
```

Opcional, fuera de horas pico (índices para buscar por `refLocal` en caja, B49):

```bash
mysqladm < sql/2026-11-30_indices-ref-local-caja.sql
```

No hace falta el índice único H2 (`ref_local` de facturas): con el flag, la idempotencia de la
venta la da un candado por `refLocal`.

## 5. Encender el flag

En `tenants/mercaboy.env` (dejar `DIAN_ENVIO_COLA` como está: el envío a la DIAN sigue en
Dolibarr):

```
VENTA_POS_NATIVA=true
```

## 6. Reiniciar erp-node y probar que responde

```bash
sudo pm2 restart erp-node-mercaboy
curl -s http://127.0.0.1:$(grep '^PORT=' tenants/mercaboy.env | cut -d= -f2)/api/health/ready
sudo pm2 logs erp-node-mercaboy --lines 50 --nostream   # sin errores al arrancar
```

Para confirmar que el flag quedó activo: la cola de facturas (solo existe con el flag) consulta
`llx_erp_tareas_factura` cada 60 s; se ve en `performance_schema` (si
`Performance_schema_digest_lost` crece, vaciar antes `events_statements_summary_by_digest`):

```bash
mysqladm -e "SELECT LAST_SEEN, LEFT(DIGEST_TEXT, 80) FROM performance_schema.events_statements_summary_by_digest
              WHERE SCHEMA_NAME = 'mercaboy' AND DIGEST_TEXT LIKE '%llx_erp_tareas_factura%'"
```

## 7. Enrutar el POS a erp-node

Seguir `docs/enrutamiento-pos.md` ("Antes de activar") y luego:

```bash
sudo /usr/local/sbin/erp-node-enrutamiento activar
```

Probar con un POS real: ingreso, venta de contado y a crédito, nota crédito, entrada/salida,
recibo de caja (anticipo), cierre de caja, envío de factura.

## 8. Vigilar (los primeros días)

Verificador de solo lectura de las ventas nativas (numeración, contador, refLocal, totales,
pagos, stock, partida doble, cola y JSON DIAN); termina con código 1 si hay algo grave:

```bash
ENV_FILE=tenants/mercaboy.env DESDE='2026-11-30 00:00:00' \
  npx tsx --tsconfig tsconfig.json sql/diagnostico/verificar-ventas-nativas.mts
```

Otras consultas útiles:

```bash
# Errores y avisos de la venta
sudo pm2 logs erp-node-mercaboy --nostream --lines 500 | grep -iE "error|en la cola|otro usuario"

# Cola de asientos y JSON DIAN: 1 = hecha; si crecen las pendientes con intentos, revisar ultimo_error
mysqladm mercaboy -e "SELECT tipo, estado, COUNT(*), MAX(intentos) FROM llx_erp_tareas_factura GROUP BY tipo, estado"

# Contador = último número emitido por prefijo
mysqladm mercaboy -e "SELECT * FROM llx_erp_consecutivos"
```

En mercaboy los asientos fallan hoy por configuración (métodos de pago sin cuenta contable):
esas tareas quedan pendientes en la cola y la venta responde `statusAsientos` con el error,
igual que el procedimiento.

Para diagnosticar la carga: con `LOG_LEVEL=debug`, erp-node registra las esperas por candado
(`Espera por candado`) y los tiempos posteriores al COMMIT (`Venta: tiempos después del COMMIT`).

## 9. Volver atrás

```bash
sudo /usr/local/sbin/erp-node-enrutamiento desactivar      # el POS vuelve a apipos (segundos)
# y/o, en tenants/mercaboy.env: VENTA_POS_NATIVA=false
sudo pm2 restart erp-node-mercaboy
```

Las tablas y permisos del paso 4 pueden quedarse: no afectan a apipos ni a Dolibarr. Ojo con
la numeración (H1): erp-node no rellena huecos y el procedimiento sí, así que al volver a apipos
el procedimiento podría usar un número libre por debajo del último.

## Diferencias a propósito con apipos (para no confundirlas con errores)

- **H1:** numeración con contador por prefijo, siempre creciente, sin rellenar huecos.
- **H3:** asientos y JSON DIAN después del COMMIT; si fallan, quedan en la cola y se reintentan.
- **S24:** `llx_facturacione_dian_debug_log` sin el PIN ni la clave técnica.
- **Recibo de caja:**
  - el abono a facturas funciona; en apipos siempre falla (B52);
  - `tipo_fk_soc` vacío ya no da error (B51);
  - un reintento del POS devuelve el mismo recibo (B49).
- **Venta:** el stock y los pagos se registran al final de la transacción. El resultado es el
  mismo; solo baja la espera entre ventas.
