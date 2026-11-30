# Venta POS en TypeScript (`VentaPosNativa`)

`POST /api.php/integrospos/pos/ticket/payment` hoy llama a `sp_pos_validar_factura_pos`
(27 procedimientos, ~4.900 líneas). La migración a TypeScript va por partes, cada una
verificada con las **pruebas de referencia** contra el procedimiento.

## Estado (2026-11-30): etapa 1 lista, APAGADA

`libs/domain/src/facturacion/venta-pos-nativa.ts` reemplaza a los dos procedimientos que
**orquestan** la venta:

| Procedimiento                                                                                                    | Estado                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `sp_pos_validar_factura_pos`                                                                                     | En TypeScript (validaciones, idempotencia, respuesta, retenciones, post-proceso).                                                       |
| `sp_pos_crear_ticket_v1` (venta nueva)                                                                           | En TypeScript: transacciones, numeración, pagos, stock, orden de los pasos.                                                             |
| `sp_pos_crear_ticket_v1` (actualizar cotización existente)                                                       | Sigue en el procedimiento (se delega antes de escribir nada).                                                                           |
| Stock (`llx_stock_mouvement`, `llx_product_stock`, `llx_product.stock`)                                          | En TypeScript (mismas sentencias, bloqueo ordenado).                                                                                    |
| Líneas, totales, cupón, pagos, extrafields, domicilio, coordenadas, cierre, puntos, asientos, eventos, JSON DIAN | Siguen siendo procedimientos, llamados desde TypeScript dentro de la misma transacción. Se portan uno por uno en las etapas siguientes. |

Se enciende con `VENTA_POS_NATIVA=true` en el `.env` del tenant (y `pm2 restart`); se
apaga con `false`. Apagada, todo sigue como antes (procedimiento).

### Diferencias con el procedimiento (a propósito)

- **H1:** el número de factura se calcula y el encabezado se crea bajo un candado por
  resolución (`GET_LOCK`): sin choques 1062 ni la cascada de hasta 30 reintentos con `SLEEP`.
  (Se conserva un reintento por si apipos numera al mismo tiempo.)
- **H7:** el upsert de stock usa `AS dt … reel + dt.delta` en vez de `VALUES(reel)`
  (obsoleto en MySQL 9: ocultaba el error real).
- **H8:** un deadlock se lanza como excepción y el servicio reintenta la venta completa.
- **B32:** el procedimiento corta el ciclo de pagos (y el de revisión de stock) cuando una
  consulta interna no encuentra fila (`SELECT … INTO` dispara el `NOT FOUND` del cursor):
  con una cuenta de pago inexistente, los métodos siguientes no se registran y la factura
  queda pagada sin sus pagos. TypeScript procesa todos los métodos y todas las líneas.

## Pruebas de referencia

`sql/diagnostico/golden-venta-pos.mts`: la misma secuencia de ventas en dos copias
idénticas de la base (procedimiento vs TypeScript), con la hora de la sesión fija en cada
venta, y comparación de las respuestas y de **todas las tablas** fila por fila.

Resultado (2026-11-30, copias de mercaboy): **21 casos con respuestas idénticas y las 673
tablas iguales** (facturas, líneas, pagos, banco, stock, extrafields, puntos, asientos,
eventos, JSON DIAN con su CUFE). Casos: efectivo exacto y con cambio, tarjeta, mixto,
reenvío (idempotencia), domicilio/coordenadas/notas/retenciones, borrador, cotización
provisional y su validación, numeración local, crédito, crédito + efectivo, stock
suficiente e insuficiente, y los errores (sin líneas, sin refLocal, apertura inexistente,
resolución POS inexistente, crédito en cotización).

```bash
# Copias con la MISMA intercalación que la base (si no, los procedimientos fallan):
CREATE DATABASE mercaboy_prueba_gsp CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;  # y _gts
# (mysqldump --routines --triggers de mercaboy a las dos; GRANT a erp_node)
env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
  COPIA_SP=mercaboy_prueba_gsp COPIA_TS=mercaboy_prueba_gts \
  npx tsx --tsconfig tsconfig.json sql/diagnostico/golden-venta-pos.mts /home/opc/carga/plantilla-carga.json
# INCLUIR_B32=1 agrega el caso de la diferencia conocida B32.
```

Carga con la venta nativa encendida (copia de mercaboy): 86 ventas en tandas de 1, 10, 25
y 50 simultáneas, **todas bien y sin un solo reintento por bloqueo**; p95 1,8 s con 50.
Numeración consecutiva sin huecos, líneas = movimientos de stock, pagos = facturado,
stock de todos los productos cuadrado.

## Siguientes etapas

1. Encender en preproducción (`VENTA_POS_NATIVA=true`) y vigilar los logs unos días.
2. Portar los procedimientos de a uno, cada uno con su corrida de referencia en verde:
   pagos (`sp_pos_registrar_pago`), extrafields/domicilio/coordenadas/cierre, puntos,
   totales y cupón, líneas (`sp_pos_crear_lineas_factura_bulk`, 789 líneas).
3. Sacar contabilidad, eventos y JSON DIAN de la transacción a una cola (outbox, H3).
4. La rama "actualizar cotización existente".
5. Numeración con contador por resolución en vez de recorrer `llx_facture` (H1 completo).
