# Venta POS en TypeScript (`VentaPosNativa`)

`POST /api.php/integrospos/pos/ticket/payment` hoy llama a `sp_pos_validar_factura_pos`
(27 procedimientos, ~4.900 líneas). La migración a TypeScript va por partes, cada una
verificada con las **pruebas de referencia** contra el procedimiento.

## Estado (2026-11-30): etapas 1 a 16 listas, APAGADA

`libs/domain/src/facturacion/venta-pos-nativa.ts` reemplaza a los dos procedimientos que
**orquestan** la venta:

| Procedimiento                                                                                                                                                                                          | Estado                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sp_pos_validar_factura_pos`                                                                                                                                                                           | En TypeScript (validaciones, idempotencia, respuesta, retenciones, post-proceso).                                                                                                                                                                                                                                                                              |
| `sp_pos_crear_ticket_v1` (venta nueva)                                                                                                                                                                 | En TypeScript: transacciones, numeración, pagos, stock, orden de los pasos.                                                                                                                                                                                                                                                                                    |
| `sp_pos_crear_ticket_v1` (actualizar cotización existente)                                                                                                                                             | **Etapa 6:** en TypeScript (`actualizarCotizacion`): reemplazo de líneas, `accion: eliminar`, `eliminarItems`, y en modo normal número, pagos, stock, cierre, puntos, asientos y JSON DIAN.                                                                                                                                                                    |
| Stock (`llx_stock_mouvement`, `llx_product_stock`, `llx_product.stock`)                                                                                                                                | En TypeScript (mismas sentencias, bloqueo ordenado).                                                                                                                                                                                                                                                                                                           |
| Encabezado, apertura de caja, totales, pagos, extrafields, domicilio, coordenadas, cierre (contado y crédito), puntos, eventos                                                                         | **Etapa 2:** en TypeScript (`venta-pos-pasos.ts`), sentencia por sentencia, con los mismos `CAST` de los parámetros originales.                                                                                                                                                                                                                                |
| Numeración (`sp_pos_numerar_factura`) y cupón                                                                                                                                                          | **Etapa 3:** en TypeScript (`venta-pos-pasos.ts`).                                                                                                                                                                                                                                                                                                             |
| Líneas (`sp_pos_crear_lineas_factura_bulk`, rama de líneas estáticas, la única que usa la venta)                                                                                                       | **Etapa 4:** en TypeScript (`venta-pos-lineas.ts`): las tres sentencias del procedimiento copiadas tal cual (insertar líneas, extrafields, corregir IVA no válido).                                                                                                                                                                                            |
| `sp_pos_actualizar_puntos_fidelizacion` (cliente de la venta), `sp_pos_asignar_idresolucion_factura`, `sp_pos_facturas_vencidas`, `sp_pos_estado_cupo_credito`, `sp_pos_ticket_liberar_numero_interna` | **Etapa 8:** en TypeScript (`venta-pos-pasos.ts`). Los puntos ya no crean dos tablas temporales en cada venta.                                                                                                                                                                                                                                                 |
| JSON DIAN (`sp_pos_dian_armar_json_factura_interna` con `sp_pos_dian_validar_documento` y `sp_pos_dian_calc_doc_tax_totals`) y `sp_pos_dian_sembrar_numeracion_local`                                  | **Etapa 9:** en TypeScript (`venta-pos-json-dian.ts`), cada cálculo con la misma expresión SQL y los mismos tipos (DECIMAL(24,8)), en la intercalación de la base. Las funciones puras (`getDVCompat`, `fn_dian_*`, `fn_pos_dian_line_ht_from_ttc`, `fn_dolibarr_decrypt`) se siguen llamando dentro del SQL. Requiere `sql/2026-11-30_json-dian-factura.sql`. |
| Asientos (`sp_pos_generar_asientos_contables` con `sp_pos_asiento_retencion_cliente`)                                                                                                                  | **Etapa 10:** en TypeScript (`venta-pos-asientos.ts`), rama con SAVEPOINT; mismas expresiones y tipos, y las mismas tablas temporales de trabajo. Requiere `sql/2026-11-30_asientos-venta.sql`. **Ya no queda ningún procedimiento en la venta** (solo funciones puras dentro del SQL del JSON DIAN).                                                          |

**Requisito:** aplicar `sql/2026-11-30_cola-facturas.sql` (tabla de la cola, H3) y
`sql/2026-11-30_consecutivos.sql` (contador de numeración, H1).
Se enciende con `VENTA_POS_NATIVA=true` en el `.env` del tenant (y `pm2 restart`); se
apaga con `false`. Apagada, todo sigue como antes (procedimiento).

### Diferencias con el procedimiento (a propósito)

- **H1 (etapa 7, decisiones del equipo del 2026-11-30):** el número sale de un **contador por
  prefijo** (`llx_erp_consecutivos`, `SELECT … FOR UPDATE`) y se toma **al final de la
  transacción** de la venta: el encabezado entra con referencia provisional y recibe su número
  justo antes del `COMMIT`. Consecuencias:
  - el número **siempre crece**: no se rellenan huecos (el procedimiento le daba a una venta de
    hoy un número menor que uno ya emitido; en mercaboy la siguiente venta por apipos sería
    MBOY100020 aunque ya existe MBOY100366);
  - una venta que falla no consume ni libera números (responde `ref: null`; el procedimiento
    devolvía el número que liberaba);
  - ya no se recorre `llx_facture` en cada venta ni hay choques 1062 en cascada;
  - se **rechaza** la venta si el número pasa el tope (`a`) de la resolución o si está vencida
    (`fecha_hasta`): "Se agotó el rango de numeración de la resolución MBOY (hasta 200000)." /
    "La resolución de numeración MBOY venció el …";
  - convive con quien numera por fuera (apipos, notas crédito, Dolibarr): si el siguiente ya
    existe, alcanza el mayor emitido; una venta con numeración local adelanta el contador.
  - En la rama de cotización el número también se toma al final (antes: a mitad de la
    transacción y sin candado).
- **H7:** el upsert de stock usa `AS dt … reel + dt.delta` en vez de `VALUES(reel)`
  (obsoleto en MySQL 9: ocultaba el error real).
- **H8:** un deadlock se lanza como excepción y el servicio reintenta la venta completa.
- **B33:** el consecutivo de pagos `PAYaamm-N` usa orden numérico y un candado por mes
  hasta el `COMMIT` (el procedimiento ordenaba el texto y repetía `PAYaamm-10`). En las
  pruebas de referencia se ignora solo `llx_paiement.ref` y se verifica que las referencias
  nuevas no se repitan.
- **B34:** al dividir un cupón (total negativo), los cupones nuevos quedan a nombre del
  cliente del cupón original (el procedimiento usaba `fk_soc = 0` y la venta fallaba por la
  llave foránea). `INCLUIR_B34=1` agrega esos casos al comparador.
- **H3 (etapa 5):** los asientos contables salen de la transacción de la venta (los candados
  de stock, pagos y numeración se sueltan antes) y se ejecutan en una transacción propia
  justo después del `COMMIT`, antes de responder: `statusAsientos`/`messageAsientos` siguen
  llegando al POS igual. La venta deja en `llx_erp_tareas_factura`, dentro de su
  transacción, una tarea `asientos` y otra `json_dian` (solo ventas normales); si fallan o
  el proceso se cae, `ColaFacturasService` (cada minuto, una sola instancia por candado)
  las reintenta con espera creciente (5 min … 24 h, 15 intentos; luego estado 2 para
  revisar). El JSON DIAN **no** se difiere: ahí se calcula el CUFE/QR que el POS imprime
  enseguida (sin él apipos imprime un CUFE aleatorio).
- **B35:** un error de SQL después del `COMMIT` (evento, numeración local, JSON DIAN) ya no
  le devuelve al POS una venta fallida que sí quedó guardada: se registra y queda en la cola.
- **B36 (etapa 6):** al actualizar o facturar una cotización existente, la cotización se
  bloquea antes de leer su estado y el número se toma con el candado de la resolución hasta
  el `COMMIT`. Con el procedimiento, 5 cajas validando a la vez la misma cotización la
  facturan 5 veces (5 pagos, stock descontado 5 veces); con la venta nativa, 1 OK y 4
  rechazos (`sql/diagnostico/concurrencia-cotizacion.mts`).
- **B32:** el procedimiento corta el ciclo de pagos (y el de revisión de stock) cuando una
  consulta interna no encuentra fila (`SELECT … INTO` dispara el `NOT FOUND` del cursor):
  con una cuenta de pago inexistente, los métodos siguientes no se registran y la factura
  queda pagada sin sus pagos. TypeScript procesa todos los métodos y todas las líneas.

## Pruebas de referencia

`sql/diagnostico/golden-venta-pos.mts`: la misma secuencia de ventas en dos copias
idénticas de la base (procedimiento vs TypeScript), con la hora de la sesión fija en cada
venta, y comparación de las respuestas y de **todas las tablas** fila por fila.

Resultado (2026-11-30, copias de mercaboy, etapa 7): **53 casos con respuestas idénticas y
las 673 tablas iguales** (salvo `llx_paiement.ref`, B33) (facturas, líneas, pagos, banco, stock, extrafields, puntos, asientos,
eventos, JSON DIAN con su CUFE). Casos: efectivo exacto y con cambio, tarjeta, mixto,
reenvío (idempotencia), domicilio/coordenadas/notas/retenciones, borrador, cotización
provisional y su validación, numeración local, crédito, crédito + efectivo, stock
suficiente e insuficiente, y los errores (sin líneas, sin refLocal, apertura inexistente,
resolución POS inexistente, crédito en cotización); y desde la etapa 2: cliente con puntos
(primera y segunda compra, compra bajo el mínimo), puntos sin `PARIEDAD` (la venta falla y
se libera el número), cliente sin clasificación tributaria (asientos fallan y se registra el
evento "guardada sin contabilizar") y domicilio con dirección de solo espacios; y desde la
etapa 3: cupón aplicado, cupones divididos (total negativo: fallan igual en los dos, B34) y
cupón inexistente; y desde la etapa 4: líneas con impuestos extra (ibua, adv, consumo),
retenciones, plantilla, observaciones, nota, lote, costo y descuento; IVA no válido (7 %,
se corrige con el del producto); campos mal formados (`DEFAULT … ON ERROR`); producto
inexistente e `idProduct` vacío (error y se libera el número); cotización provisional con
extras. Los cupones divididos (B34) son diferencia deliberada. Desde la etapa 6 (cotizaciones,
53 casos): crear, editar (cantidades, líneas nuevas, `accion: eliminar` con `eliminarItems`),
validar con tarjeta + efectivo, a crédito, con numeración local, revalidar una ya
facturada (rechazo), cotización inexistente, cupón inexistente (queda "en pedido"),
editar en pedido (rechazo), validar en pedido (se libera y factura), quedar sin líneas y
tipo POS sin resolución. Desde la etapa 5 el
comparador crea la tabla de la cola en las copias, la excluye de la comparación, muestra
el estado de las tareas y prueba la cola sobre la copia: reactivar una tarea hecha rehace
los asientos sin duplicarlos (mismas filas, débitos = créditos) y las pendientes suman un
intento. Desde la etapa 7 las copias arrancan cada resolución después del mayor número emitido
(el procedimiento rellenaría los huecos viejos hacia atrás), los casos de numeración local
usan el siguiente número real (como `ultimoConsecutivo`) y en las ventas que fallan se acepta
`ref: null` frente al número liberado del procedimiento (diferencias decididas de H1).

`sql/diagnostico/copias-golden-venta-pos.sh` crea o recrea las dos copias.

```bash
# Copias con la MISMA intercalación que la base (si no, los procedimientos fallan):
CREATE DATABASE mercaboy_prueba_gsp CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;  # y _gts
# (mysqldump --routines --triggers de mercaboy a las dos; GRANT a erp_node)
env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
  COPIA_SP=mercaboy_prueba_gsp COPIA_TS=mercaboy_prueba_gts \
  npx tsx --tsconfig tsconfig.json sql/diagnostico/golden-venta-pos.mts /home/opc/carga/plantilla-carga.json
# INCLUIR_B32=1 agrega el caso de la diferencia conocida B32.
```

Carga con la venta nativa encendida (copia de mercaboy, etapa 3): 86 ventas en tandas de 1,
10, 25 y 50 simultáneas, **todas bien y sin un solo reintento por bloqueo**; p95 2,1 s con 50
(1,8 s antes del candado de pagos de B33); 86 pagos con referencias distintas y consecutivas.
Numeración consecutiva sin huecos, líneas = movimientos de stock, pagos = facturado,
stock de todos los productos cuadrado. Con la cola (etapa 5): 86/86 bien, p95 1,9 s con 50
(los asientos de mercaboy fallan rápido por configuración, así que la mejora real es
mayor donde la contabilidad sí corre); las 86 con JSON DIAN y sus tareas registradas. Con
el contador (etapa 7): 86/86 bien, p95 1,85 s con 50, números MBOY100392 a MBOY100477 sin
huecos ni repetidos, contador = último número, etiquetas de stock con la referencia final.

Medición para el criterio de salida de la fase 1 (p95 < 500 ms con 50 ventas a la vez), 2026-11-30, en
este servidor (2 núcleos compartidos por MySQL, erp-node y el generador de carga), plantilla de 40 productos y
5 a 15 líneas (casi todas las ventas comparten productos, el peor caso):

| Ventas a la vez | p50 antes | p95 antes | p50 después | p95 después |
| --------------- | --------- | --------- | ----------- | ----------- |
| 1               | ~125 ms   | ~200 ms   | ~130 ms     | ~200 ms     |
| 10              | 650 ms    | 780 ms    | 510 ms      | 665 ms      |
| 25              | 910 ms    | 1.340 ms  | 957 ms      | 1.404 ms    |
| 50              | 1.660 ms  | 2.610 ms  | 1.465 ms    | 2.360 ms    |

"Después": con el stock y los pagos al final, el JSON DIAN por factura y las constantes en lote (212
sentencias por venta en vez de 279).

- Una venta sola: ~275 sentencias, ~73 ms de base de datos. Bajo carga, cada venta consume ~70 ms de CPU
  de MySQL y ~23 ms de erp-node: con 50 ventas la máquina queda al ~85 % de CPU y la latencia crece en
  línea recta con la concurrencia. **El límite es la CPU, no los candados**: para p95 < 500 ms con 50 a
  la vez en 2 núcleos cada venta debería costar ~20 ms de CPU en total.
- Hecho (commit 562b553): el stock y los pagos pasan al final de la transacción (ADR 0004, reglas 3 y 4).
  La espera del candado de pagos `PAY…` bajó a un máximo de ~440 ms; las pruebas de referencia siguen
  56/56 iguales. `SesionLegado.bloquear` registra en debug cada espera de 20 ms o más.
- Lo más caro por venta: la validación y el armado de los asientos (`llx_cuentas_contables` sin índice en
  `codigo` y unida con `pc.cuenta` INT ↔ VARCHAR como `double`: ~10 recorridos de 3.168 cuentas por
  venta), el JSON DIAN (~300 consultas pequeñas por línea) y los eventos de agenda.
- **Probado y descartado:** unir las cuentas contables una sola vez por venta en los asientos (tabla
  temporal con las cuentas de las plantillas de la venta). Las respuestas siguen iguales (174/174 en el
  comparador de asientos, también con los tres motivos de "plantilla incompleta" provocados con
  `EXTRA_SQL`), pero la base pasó de 76,5 a 82,1 ms por venta: recorrer 3.168 cuentas en memoria es
  barato y crear y borrar la tabla temporal cuesta más. El costo de la venta es por sentencia (~279 por
  venta), no por filas recorridas.
- Lo que corre en línea después del COMMIT (debug `Venta: tiempos después del COMMIT`): una venta sola
  ~145 ms en total, de los que 27 ms son asientos, 11 ms eventos y 43 ms JSON DIAN (56 %); con 50 a la
  vez, p50 295 ms de 1,8 s (~16 %), porque el resto es espera de CPU y del pool de 10 conexiones.
- Hecho: el JSON DIAN de la factura arma todas las líneas en una consulta (antes 5 por línea): 279 → 226
  sentencias por venta y JSON DIAN en línea de 43 a 29 ms; comparador del JSON 116/116 iguales también
  con descuentos e impuestos por línea (INC, bolsas, IBUA, ICUI, ICL, ADV, otros; `EXTRA_SQL`), pruebas de
  referencia 56/56. Con 50 a la vez, p95 de ~2,3 a 2,7 s (antes 2,6 a 2,85 s). Además, las 15
  constantes del JSON DIAN se leen en una consulta (`llx_const` tiene clave única `name, entity`):
  14 sentencias menos por venta, comparador del JSON 116/116. La nota crédito también arma sus líneas en
  una consulta (antes 3 por línea): comparador del JSON de notas 32/32 iguales, con impuestos por línea y
  unidad de embalaje (`EXTRA_SQL`).
- Opciones que quedan: medir en el hardware de producción (con 8 núcleos la carga actual daría ~0,6 s);
  responder al POS antes de asientos y JSON DIAN (baja la latencia pero no la CPU total; el QR y el CUFE
  van en la respuesta, hay que decidirlo con el POS); reducir sentencias por venta (las 5 consultas por
  línea del JSON DIAN, ~20 lecturas de `llx_const`, 6 sentencias de eventos), con ganancias de 5 a 15 %
  cada una.

Las respuestas `FACTURAS_VENCIDAS` y `CUPO_EXCEDIDO` hoy no se alcanzan: nadie llama a
`sp_pos_validar_cupo_credito` en la venta (B44 en `pendientes-equipo.md`). Sus consultas se comparan
directo con los procedimientos: `sql/diagnostico/comparar-cartera-venta.mts` (iguales).

Pruebas de referencia con la etapa 8 (2026-11-30): **56 casos con respuestas iguales, 0 tablas
distintas de 675** (nuevas fases `cupo` y `vencidas`).

Etapa 9 (JSON DIAN), 2026-11-30: `sql/diagnostico/comparar-json-dian-factura.mts` (procedimiento en
una copia, TypeScript en otra, misma hora de sesión) sobre 90 facturas regenerando y reusando el CUFE,
con casos preparados (cédula `cc`, retenciones, contacto, medio de pago DIAN, cuenta bancaria, JSON
de pagos inválido, IVA no válido → validación previa): **180 de 180 respuestas iguales, 0 diferencias
en 557 filas** (transacciones DIAN con su JSON, CUFE y QR, resoluciones, extrafields). Pruebas de
referencia de la venta: 56 de 56 iguales; la única tabla distinta es `llx_facturacione_dian_debug_log`
(S24, a propósito).

Etapa 10 (asientos), 2026-11-30: `sql/diagnostico/comparar-asientos-venta.mts` (procedimiento en una
copia, TypeScript en otra, misma hora, dentro de una transacción) sobre 90 facturas en tres pasadas
(factura, factura con `INTEGROS_CONTADO_BANCO_AUTO`, nota crédito), con la configuración contable
completada en las copias (cartera, cuentas de medios de pago, retenciones de factura y de línea,
autorretenciones): **270 de 270 respuestas iguales y 0 diferencias en 412 filas** (libro contable y
extrafields); 57 asientos completos (débito = crédito) y todos los errores de configuración.

Se conserva tal cual (B45, decisión del equipo): los asientos de venta usan como subcuenta el código
de **proveedor** del cliente (o `-1`) y el diario "AC — Diario de compras".

Etapa 11 (JSON DIAN de nota crédito), 2026-11-30: `venta-pos-json-dian-nc.ts`, port de
`sp_pos_dian_armar_json_nc_interna`. `sql/diagnostico/comparar-json-dian-nc.mts` sobre 16 notas creadas
con el procedimiento real en las dos copias (con origen total, parcial, sin origen y con CUDE sembrado
por numeración local), regenerando y reusando el CUDE: **32 de 32 respuestas iguales, 0 diferencias en
598 filas**. No quedaron cubiertas las notas POS (la copia no tiene facturas ni resolución POS). El
endpoint `dian/actualizarTransaccion` ya arma el JSON (factura y nota) en TypeScript, en una
transacción (antes sus escrituras quedaban sueltas).

Etapa 12 (nota crédito), 2026-11-30: `venta-pos-nota-credito.ts`, port de `sp_pos_nota_credito_crear`
(con `sp_pos_cotizacion_resolver_apertura` y `sp_pos_cotizacion_recalcular_totales`); ya no llama a ningún
procedimiento. `NotasCreditoService` (`facturepos/cancelarfactura`) la usa con `VENTA_POS_NATIVA=true`
(mismo candado por `refLocal` y misma fila de respuesta); apagada, sigue el procedimiento.
`sql/diagnostico/comparar-nota-credito.mts`: 22 casos (con origen total, parcial, estática con retención,
por referencia con reembolso en dos métodos, con puntos, con bodega, sin origen dinámica con margen de
redondeo y estática, borrador, numeración local, idempotencia y todos los errores): **22 de 22 respuestas
iguales, 0 diferencias en 16.800 filas de 17 tablas**, también con el lado TypeScript corriendo con un
usuario MySQL que solo tiene los permisos de los scripts `sql/`.

Diferencia a propósito (H1): el número sale del contador por prefijo. Después de una nota con numeración
local (p. ej. 10700), el procedimiento rellena huecos (la siguiente sería 10009) y el contador no (10701).

Corregido de paso: la numeración H1 consultaba `fecha_hasta` en todas las tablas de resolución y la de notas
crédito borrador no la tiene (error SQL); ahora la vigencia se revisa solo si la columna existe.

**Permisos:** la venta nativa y la nota crédito escriben `llx_facture`, `llx_facturedet`, `llx_paiement`,
`llx_actioncomm` y otras tablas que antes escribían los procedimientos con los permisos de su creador;
`erp_node` no los tenía (en mercaboy no tiene, p. ej., INSERT en `llx_facture`). Las pruebas de referencia no
lo veían porque corren con permisos totales. Ver `sql/2026-11-30_venta-nativa-permisos.sql`.

Etapa 13 (borrado de cotizaciones), 2026-11-30: `venta-pos-cotizacion-borrado.ts`, port de
`sp_pos_cotizacion_eliminar_factura(_interna)` y `sp_pos_cotizacion_eliminar_item` (`DELETE pos/factures` y
`pos/factures/item`, con `VENTA_POS_NATIVA=true`). `sql/diagnostico/comparar-cotizacion-borrado.mts` sobre los
borradores de la copia (ítem por id y por `ref_local`, producto ausente, cotización completa y los errores):
**23 de 23 respuestas iguales, 0 diferencias en 6.774 filas**.

Etapa 14 (entradas/salidas de caja), 2026-11-30: `libs/domain/src/pos/entradas-salidas-nativa.ts`, port de
`sp_pos_entrada_salida_crear(_interna)` y `sp_pos_generar_documento_contable_entrada_salida` (recibo de caja
RC de una consignación o comprobante de egreso CE de un retiro de corresponsal). `entradasalidas/create` lo
usa con `VENTA_POS_NATIVA=true`, con el mismo candado `documentos-caja-pos`, el mismo JSON y la misma fila de
respuesta. Se conserva lo del procedimiento: movimiento en autocommit y documento en su propia transacción
(B10), el documento se cancela también ante una **advertencia** de MySQL (su EXIT HANDLER incluye
SQLWARNING), y los parámetros pasan por una tabla temporal con los mismos nombres y tipos que las variables
del procedimiento, para que un valor fuera de rango o muy largo dé el mismo error (`Out of range value for
column 'v_tipo'…`). `sql/diagnostico/comparar-entradas-salidas.mts` arma en las dos copias productos de
consignación, retiro, ambos, sin plantilla, plantilla sin líneas, plantilla no numérica, plantilla
descuadrada y naturalezas `'d '`/`'c'`, y corre 41 movimientos (duplicados por `refLocal`, aperturas,
montos decimales, texto y fuera de rango, tipos, textos largos, JSON inválido): **41 de 41 respuestas
iguales, 0 diferencias en 6 tablas**, también con el lado TypeScript con permisos mínimos.

Etapa 15 (recibo de caja del POS), 2026-11-30: `libs/domain/src/pos/recibo-caja-nativo.ts`, port de
`sp_pos_recibo_caja_crear` con `sp_pos_recibo_caja_registrar_pago_factura` y la entrada de caja de la etapa 14
(`crearReciboCajaPOS`, con `VENTA_POS_NATIVA=true`, mismo candado, JSON y fila de respuesta). Como el
procedimiento depende mucho de sus variables tipadas y su EXIT HANDLER atrapa también advertencias, notas y
la condición "No data", el port corre sentencia por sentencia sobre una tabla temporal con las variables
(mismos nombres y tipos) y materializa los cursores (`procedimiento-emulado.ts`); así los errores, redondeos y
mensajes salen idénticos. `sql/diagnostico/comparar-recibo-caja.mts`, 37 recibos (anticipo, libre, abono a
varias facturas con varios métodos, cupo, refLocal repetido, decimales y todos los errores): **37 de 37
respuestas iguales, 0 diferencias en 12 tablas**, también con permisos mínimos.
Corrige B51 y B52 (ver `docs/pendientes-equipo.md`): el abono a facturas, que en el procedimiento siempre
falla por `ONLY_FULL_GROUP_BY`, funciona (`ANY_VALUE`). La referencia del comparador es el procedimiento
recreado en la copia sin ese modo (`sql/diagnostico/recibo-caja-sin-full-group-by.sh`), con el lado TS en el
`sql_mode` de producción: **34 de 34 iguales, 0 diferencias en 188 filas** (pagos, banco,
`llx_integros_paiement_rel`, cierre de facturas), y las 3 correcciones responden lo esperado. En una de cinco
corridas salieron 6 diferencias que no se repitieron (probablemente el orden de un cursor sin `ORDER BY`).
Con esto, `entradasalidas/create` y `crearReciboCajaPOS` ya no llaman procedimientos con el flag encendido.
Corrige también B49 (un reintento del POS ya no duplica el recibo; también con el flag apagado):
`sql/diagnostico/probar-recibo-repetido.mts` reconoce recibos del procedimiento y del port (anticipo y abono) y
no confunde una entrada común ni otro tercero.

Etapa 16 (vencimiento de puntos), 2026-11-30: `sp_pos_actualizar_puntos_fidelizacion` en TypeScript
(`PuntosRepositorio.recalcular` y `PuntosService.vencerTodos`), todas sus ramas: el lote (0) que corre la
búsqueda de clientes (como mucho una vez por minuto), un cliente (redención de puntos y detalle de factura) y
todos (negativo). Diferencia a propósito: el lote toma la lista de clientes antes de vencer (como el
procedimiento) y la procesa en transacciones cortas de 500 clientes con reintento ante deadlock; el
procedimiento era una sola sentencia larga sobre todos, en autocommit y sin tablas temporales ahora.
`sql/diagnostico/comparar-puntos-vencimiento.mts` (lotes vencidos, futuros, del mismo día, estados 1 a 5,
resumen sin lotes, lotes sin resumen, dos resúmenes del mismo cliente; las tres ramas, también 40 días
después): **0 diferencias**. Queda `actualizarPuntosCliente` de la venta (etapa 8) con el mismo SQL en
`facturacion` (usa la sesión de la venta).

## Siguientes etapas

1. Aplicar `sql/2026-11-30_cola-facturas.sql`, `sql/2026-11-30_consecutivos.sql`, `sql/2026-11-30_json-dian-factura.sql`,
   `sql/2026-11-30_asientos-venta.sql` y `sql/2026-11-30_venta-nativa-permisos.sql`, encender en preproducción
   (`VENTA_POS_NATIVA=true`) y vigilar los logs y la cola unos días.
2. Responder al POS antes de los asientos (contabilidad 100 % en la cola): cambia
   `statusAsientos` de la respuesta, necesita confirmar que el POS no lo usa.

## Hallazgos de configuración en mercaboy

- **Casi ninguna venta se contabiliza:** `llx_facture_extrafields.error_contable` dice
  "El método de pago id [3] no tiene account_number configurado" (la cuenta de efectivo
  LIQ no tiene cuenta contable) y "la deuda del cliente no quedó registrada en la cuenta de
  cartera" (plantilla contable). Por eso solo 4 de las 57 ventas reales tienen asientos.
  Es configuración contable del ERP, igual con el procedimiento y con la venta nativa.
