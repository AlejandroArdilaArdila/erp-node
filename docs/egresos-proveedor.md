# Pago de facturas de proveedor con comprobante de egreso (compras etapa 4a)

Decisión del usuario (2026-12-04): los pagos a proveedores son **comprobantes de egreso de
integros** (`llx_integros_comprobantes_egresos*`). Lo pagado de una factura en erp-node sale de los
egresos validados (`PAGADO_FACTURA_PROVEEDOR` en `facturas-proveedor.repositorio.ts`).

Cambio del 2026-12-08 (convivencia con integros, decisión del usuario): el egreso también crea el
**pago de Dolibarr** de cada factura o nota crédito, como `registrarPagoFactura` de integros
(`paiementfourn` con ref `SPAYaamm-nnnn` de `mod_supplier_payment_bronan`, su fila en
`paiementfourn_facturefourn` y la de `integros_paiement_rel`, naturaleza `normal`). Motivo: la
pantalla de egresos de integros (`listarFacturasPendientes`), la de pagos de Dolibarr y los informes
de erp-node que restan `paiementfourn` (tablero, edades, documentos de proveedor) mostraban con todo
el saldo una factura pagada en parte desde erp-node. El valor de cada pago es lo que erp-node cuenta
como pagado: el valor de la factura (más el ajuste del descuento por pronto pago, que la cierra) y,
en la nota crédito, el valor en negativo. Sin línea de banco propia (`fk_bank` 0): el dinero sale
con las líneas del egreso, una por medio de pago. Modo de pago: `PREDEFINED_PAYMENT_MODE` o, si está
vacía, el del código del medio (LIQ o VIR). Con otra numeración de pagos (`SUPPLIER_PAYMENT_ADDON`
distinto de bronan) se responde 409. Script: `sql/2026-12-08_egresos-pagos-dolibarr.sql`. La
anulación ya borraba estos pagos (los que dejaba integros).

## Qué hace integros

La pantalla `custom/integros/src/contabilidad/egresos_form.php` lo hace en dos pasos:

1. **Guardar** (`action=save` → `ContabilidadPagos::guardarPago`): el egreso en borrador (estado 0,
   ref `(PROVn)`), su detalle (una fila por factura) y sus métodos de pago (cuenta bancaria y su
   cuenta contable).
2. **Validar** (`api_contabilidad validarPago`, diferenciador 1):
   - consecutivo con `INTEGROS_COMPROBANTEEGRESOS_MASCARA` (en mercaboy `CE{mm}{yy}-{0000000}`) y
     estado 10;
   - asiento `certificado_egreso` (`createAsientosContables2`);
   - por cada factura un pago de Dolibarr con su línea de banco (todo desde la primera cuenta);
   - "cuadre" del banco con el asiento;
   - las facturas saldadas quedan pagadas (`setPaid`, evento "La factura X cambió a pagada").

Asiento (`asientos_contables.services.php` l.1482-1695), diario `AC`:

- **Crédito** a la cuenta contable de cada cuenta bancaria (`account_number` en el PUC), amarrado al
  egreso, sin subcuenta.
- **Débito** a la cuenta por pagar de cada factura:
  - las del asiento real de la factura (22xx y 2335xx con saldo), en proporción a su saldo;
  - si no tiene asiento, la de la plantilla contable de sus productos (`tipo_doc` 1, 3 si es cuenta
    de cobro, 5 si es nota crédito; tipo de cuenta 13 o 14);
  - si tampoco, la de su saldo inicial.
  - Subcuenta: `code_client` del proveedor. Centro de costo: el de la factura.
  - Amarre: `supplier_invoice` con la ref de la factura.

## Qué hace erp-node

`EgresosProveedorService.registrar` (`libs/domain/src/compras/egresos-proveedor.service.ts`) hace los
dos pasos en **una transacción**, con el candado `egresos-consecutivo`:

1. Bloquea las facturas por id y revisa cada una:
   - es del proveedor;
   - está validada y sin pagar;
   - es estándar (también el documento soporte);
   - el valor no pasa de lo pendiente (total sin retenciones − egresos validados − descuentos).
2. Revisa las cuentas bancarias (abiertas y con cuenta contable) y la cuenta por pagar de cada factura.
3. Guarda el egreso (tipo 1, tercero proveedor), su detalle y sus métodos de pago, como `guardarPago`.
4. Lo valida: consecutivo con la máscara y la fecha de hoy (como `get_next_value` de integros, aunque
   el egreso sea de otro mes), estado 10.
5. Registra el asiento `certificado_egreso` (`asiento-egreso.ts`). El periodo cerrado se revisa antes
   de escribir; con `INTEGROS_BLOQUEO_SIN_CONTABILIZAR=mover` se contabiliza el primer día abierto.
6. Saca el dinero de cada cuenta: una línea de banco por medio de pago (`(SupplierInvoicePayment)`,
   ref del egreso en `num_chq`). Cada línea se enlaza al egreso (`payment_egreso_libre`) y al
   proveedor.
7. Las facturas saldadas quedan pagadas (`fk_statut` 2, `paye` 1, `fk_user_closing`,
   `date_closing`), con el evento `AC_BILL_SUPPLIER_PAYED` y la auditoría de la factura.
8. Deja la auditoría del egreso (módulo `egresos`, la foto de `integrosPagosTabsFoto`).

Rutas (permiso `fournisseur.facture.creer` o `supplier_invoice.creer`):

- `GET /api/web/compras/facturas/pago/opciones?proveedor=`: facturas con saldo y cuentas bancarias.
- `POST /api/web/compras/facturas/pago`: registrar el pago. Cuerpo:
  `{ idProveedor, facturas: [{ id, valor }], medios: [{ idCuenta, valor }], fecha, observacion }`.

Pantallas:

- botón **Pagar** (letra P) en la ficha de la factura: abre el formulario con la factura marcada por
  su saldo;
- botón **Pagar a proveedor** (letra A) en el listado (4c): se busca el proveedor (letra P) y el
  formulario muestra todas sus facturas pendientes, sin marcar, para pagar una o varias en un egreso.

Teclas del formulario:

- **G** o **Ctrl+S**: registrar.
- **M**: otro medio de pago.
- **Esc**: cancelar.
- **Enter**: pasa al siguiente valor.

## Comparador

`sql/diagnostico/comparar-egresos-proveedor.mts`:

- corre la secuencia de integros (`php/egreso-proveedor-copia.php`: `guardarPago` y luego
  `validarPago`) y erp-node, cada uno en su copia de mercaboy;
- erp-node corre con el usuario MySQL limitado (los permisos de hoy más los scripts de validar y de
  egresos).

| Escenario                                    | Resultado        |
| -------------------------------------------- | ---------------- |
| Una factura, pago total                      | cero diferencias |
| Pago parcial                                 | cero diferencias |
| Resto del parcial                            | cero diferencias |
| Dos facturas en un egreso                    | cero diferencias |
| Dos medios de pago                           | cero diferencias |
| Factura sin asiento (cuenta de la plantilla) | cero diferencias |

Iguales en todos los escenarios:

- el egreso, su detalle y sus métodos;
- el asiento, fila por fila;
- el dinero que sale de cada cuenta;
- el estado de las facturas;
- el evento "cambió a pagada";
- la foto final de la auditoría del egreso y de la factura.

Diferencias **esperadas**:

- los dos crean el pago de Dolibarr de cada factura (desde el 2026-12-08; lo pagado por factura
  es igual), pero integros enlaza la línea de banco al pago y erp-node al egreso (`fk_bank` 0 en el
  pago); en el pronto pago integros lo parte en dos (valor `normal` y ajuste `cruce_mixto`) y
  erp-node deja uno;
- integros deja una línea de banco por factura y "cuadra" la segunda cuenta con otra línea; erp-node
  deja una por medio de pago (el total por cuenta es el mismo);
- con pago parcial, integros deja además el evento "pago registrado" de la factura, que sale del
  pago de Dolibarr.

Correcciones comprobadas en la misma corrida:

- sobrepago → 409;
- dos pagos a la vez de lo mismo → pasa uno;
- banco sin cuenta contable → 409.

Lista completa de correcciones: `docs/pendientes-equipo.md`, sección del pago con egreso.

## Descuento por pronto pago (compras etapa 4c)

En integros el descuento al pagar está en `fourn/paiement.php`: le agrega a la factura una línea
negativa `Remisse`, le baja los totales, recalcula sus retenciones y deja el egreso en borrador con
las líneas de `integrosMovimientosDescuentoPago` (`lib/descuento_pago.lib.php`). En mercaboy nunca se
usó y la cuenta no estaba configurada.

Decisiones del usuario (2026-12-05):

- la factura **no se toca**;
- el asiento sí reversa IVA y retenciones en proporción, como integros;
- el descuento solo se permite si **salda la factura**;
- la cuenta es la subcuenta **42104001** (bajo 421040 "Descuentos comerciales condicionados"),
  creada y configurada con `sql/2026-12-05_descuento-pronto-pago-proveedor.sql`.

Cómo queda, por factura con descuento (antes de IVA):

- factor = descuento / subtotal sin IVA;
- líneas contables del egreso (`integros_comprobantes_egresos_movimientos`):
  - crédito a `INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR` por el descuento ("Descuento REF");
  - IVA y retenciones del asiento de la factura (grupos 4, 6-11) por el factor, con la naturaleza
    contraria ("Ajuste por descuento");
  - débito a la cuenta por pagar por la diferencia ("Ajuste neto por descuento"), **amarrado a la
    factura** (detalle = ref, `supplier_invoice`). Es lo que el descuento le baja a la deuda.
- el asiento `certificado_egreso` las incluye como el motor de integros (`getMovimientoLibre`).
- lo pagado de la factura (`PAGADO_FACTURA_PROVEEDOR`) suma esas líneas amarradas a su cuenta por
  pagar en egresos validados: valor + ajuste = pendiente y la factura queda pagada.
- sin pago de Dolibarr: integros cruzaría la línea amarrada con un `paiementfourn` al validar.

Reglas (409): sin la cuenta configurada (mensaje de integros) o que no esté en el PUC; factura sin
asiento, sin cuenta por pagar o con varias; descuento mayor que el subtotal; pago + ajuste distinto de
lo pendiente (el mensaje dice cuánto pagar).

Ruta para la pantalla: `GET /api/web/compras/facturas/pago/descuento?factura=&descuento=` →
`{ ajuste, valor, lineas }` (lo que baja y lo que hay que pagar). En el cuerpo del pago cada factura
lleva `descuento` opcional.

Pantalla: con la cuenta configurada, el formulario de pago muestra la columna **Descuento (antes de
IVA)**; al salir del campo el valor a pagar queda en lo que salda la factura y se muestra cuánto baja.

Anular: el egreso con estas líneas se anula desde erp-node (las líneas quedan, como en integros; al
pasar a estado 20 dejan de contar como pagado y la factura vuelve a pendiente).

Comparador: integros arma las líneas con su propia función y la de la cuenta por pagar se le pasa
amarrada (la corrección), así su motor la cruza con la factura.

| Escenario                                   | Resultado        |
| ------------------------------------------- | ---------------- |
| Pronto pago, IVA en dos cuentas, retefuente | cero diferencias |
| Pronto pago con dos medios y centavos       | cero diferencias |
| Anular un pronto pago                       | cero diferencias |

Iguales: las líneas contables del egreso, el asiento fila por fila, el banco, la auditoría y el
estado de las facturas. Esperado: integros crea los pagos de Dolibarr (el del valor y el del cruce).

## Egreso libre (tipo 3, compras etapa 4c)

En integros (`egresos_form.php` con "Libre": `guardarPago` tipo 3 y luego `validarPago`) el dinero
sale de una o varias cuentas bancarias hacia las cuentas contables que se escriban en las líneas.
En mercaboy los 98 egresos libres que hay los creó **Nómina** (no la pantalla); la pantalla de
integros solo deja hacerlos a proveedores.

Decisiones del usuario (2026-12-05):

- tercero **proveedor, cliente o empleado** (`tipo_fk_soc` 2, 1 o 3);
- registrar y validar en **un paso** (sin borrador ni "Modificar": para corregir se anula);
- partida doble **exacta** (integros absorbe hasta $2 en la línea más grande);
- una línea puede **cruzar una factura de proveedor** (débito a su cuenta por pagar): cuenta como
  pagado (sin pago de Dolibarr) y la factura saldada queda pagada.

`EgresosLibresService` (`libs/domain/src/compras/egresos-libres.service.ts`), una transacción con el
candado `egresos-consecutivo`:

1. Revisa: tercero activo del tipo; cuentas bancarias abiertas con cuenta contable; cada línea con
   débito o crédito (solo uno), cuenta del PUC que exista, sea hoja y esté activa; partida doble
   (débitos = créditos + lo que sale de los bancos).
2. Línea en la cuenta contable de una cuenta bancaria conciliable: mueve ese banco (traslado). Si la
   comparten varias, hay que elegir el banco (mensaje de integros).
3. Línea que cruza una factura: del proveedor del egreso, validada con saldo, al débito, en su cuenta
   por pagar principal y sin pasar del saldo. El detalle queda con la ref de la factura (amarre).
4. Escribe el egreso (tipo 3), medios y líneas; consecutivo (fecha de hoy) y estado 10.
5. Asiento `certificado_egreso`: bancos al crédito (con el código del tercero si es cliente) y las
   líneas como `getMovimientoLibre` (base, detalle/cantidad "(n)", subcuenta si es proveedor).
6. Banco: una línea por cuenta bancaria con lo que sale por el medio más lo que mueven las líneas
   (integros: una por medio y luego "cuadra" con UPDATE o líneas sueltas). Enlace al egreso y al
   tercero (proveedor, cliente o usuario).
7. Facturas cruzadas y saldadas: pagadas, con su evento y auditoría. Auditoría del egreso.

Anular: la anulación común (4b) admite tipo 3, líneas libres y cruces con facturas de proveedor;
rechaza los egresos que generó **Nómina** o **Gastos y viáticos** con el mensaje de su módulo
(`origenEgreso` / `viaticoDelPago`).

Rutas (`/api/web/egresos`, permiso de integros "Egresos Contables", `integros.egresos.write`):

- `GET /api/web/egresos?q=`: últimos 100 comprobantes de egreso (todos los tipos).
- `GET /api/web/egresos/libre/opciones`: cuentas bancarias, bancos por cuenta contable, aviso de
  numeración.
- `GET /api/web/egresos/terceros?tipo=proveedor|cliente|empleado&q=`,
  `GET /api/web/egresos/cuentas?q=` (hojas activas),
  `GET /api/web/egresos/facturas-pendientes?proveedor=`.
- `POST /api/web/egresos/libre`: registrar. Cuerpo:
  `{ tipoTercero, idTercero, fecha, observacion, medios: [{ idCuenta, valor }], lineas: [{ cuenta,
detalle, descripcion, debito | credito, base?, idCuentaBancaria?, idFactura? }] }`.
- `POST /api/web/egresos/:id/anular`.

Pantalla: **Finanzas › Comprobantes de egreso**. Lista de los últimos con búsqueda (letra B),
**Nuevo egreso libre** (N) en el panel lateral y **Anular** en los libres validados. En el
formulario: T tercero, L otra línea (propone lo que falta para cuadrar), M otro medio de pago, G o
Ctrl+S registrar, Esc cancelar, Enter pasa al siguiente campo. Muestra débitos, créditos y la
diferencia; solo deja registrar si cuadra al centavo.

Comparador `sql/diagnostico/comparar-egresos-libres.mts` (`php/egreso-libre-copia.php`):

| Escenario                                            | Resultado        |
| ---------------------------------------------------- | ---------------- |
| Proveedor, un medio, gasto                           | cero diferencias |
| Dos medios, gasto con base y retención               | cero diferencias |
| Empleado como nómina (Efectivo, 25050101)            | cero diferencias |
| Cliente (código en el banco)                         | cero diferencias |
| Traslado a Nequi (entrada por la línea)              | cero diferencias |
| Línea en cuenta compartida con su banco (CREDIBANCO) | cero diferencias |
| Detalle con cantidad "(3)"                           | cero diferencias |
| Cruce con una factura de proveedor                   | cero diferencias |
| Cuenta compartida sin elegir banco (error)           | mismo mensaje    |
| Anular: gasto, traslado, cruce                       | cero diferencias |
| Anular un egreso de nómina                           | mismo bloqueo    |

Iguales: encabezado, líneas, medios, asiento (las filas; integros lee los bancos sin `ORDER BY`, así
que su orden no está definido), dinero por cuenta, auditoría, estado de la factura cruzada. Esperado:
el enlace de la línea de banco (integros apunta a la lista de nómina y no enlaza al tercero), una
línea por cuenta en vez de "cuadres", el pago de Dolibarr del cruce, y el descuadre de $1 que
integros registra y erp-node rechaza.

## Anticipos a proveedores (tipo 2, compras etapa 4c)

En integros el anticipo es un egreso tipo 2 (`egresos_form.php` con "Anticipo"): el dinero sale de
los bancos y queda al débito de `INTEGROS_CUENTA_ANTICIPO_EGRESO`. Se aplica después en el formulario
de pago (tabla de anticipos): la relación queda en `integros_comprobantes_egresos_anticipos` y el
asiento del pago acredita la cuenta de anticipos. En mercaboy nunca se usó y la cuenta no estaba
configurada.

Decisiones del usuario (2026-12-05):

- cuenta **13300501** "Anticipos a proveedores" (bajo 133005), creada y configurada con
  `sql/2026-12-05_anticipos-proveedor.sql` (también da el permiso de INSERT en la relación);
- se puede dar un anticipo aunque el proveedor tenga facturas pendientes (integros lo impedía solo en
  el navegador);
- **no** se genera un anticipo desde una línea a la cuenta de anticipos ("ANTICIPO-GENERADO" de
  integros): esa línea se rechaza en el egreso libre ("use Nuevo anticipo");
- un anticipo **aplicado no se anula** (integros lo dejaba y la cuenta del proveedor quedaba
  negativa): primero se anulan los egresos que lo aplicaron.

Crear (`EgresosLibresService.registrarAnticipo`, `POST /api/web/egresos/anticipo`): proveedor,
fecha, observación y medios de pago. Egreso tipo 2 validado; asiento: bancos al crédito y débito a la
cuenta de anticipos (grupo 12 y nombre "ANTICIPO A PROVEEDORES" fijos, como integros); una línea de
banco por medio.

Aplicar (`POST /api/web/compras/facturas/pago` con `anticipos: [{ id, valor }]`):

- lo que se paga = lo que sale de los bancos + los anticipos; se puede pagar solo con anticipos;
- el valor del egreso es lo que sale de los bancos (como integros) y el detalle de cada factura, todo
  lo que se le abona (así lo pagado no cambia de fórmula);
- cada anticipo: del proveedor, validado y sin pasar de su **saldo**; bloqueado por id;
- asiento: crédito a la cuenta de anticipos por cada uno, amarrado al anticipo (`anticipo_aplicado`).

Saldo (`SALDO_ANTICIPO_PROVEEDOR`): valor − lo aplicado por egresos validados (relación de cada
anticipo) − lo aplicado por notas contables. Corrige integros, que lo contaba con los pagos de
Dolibarr (dos anticipos en un egreso quedaban consumidos dos veces).

Anular: el anticipo sin aplicar, como el egreso libre; el egreso que aplicó anticipos se anula normal
y los anticipos vuelven a tener saldo.

Pantallas:

- **Comprobantes de egreso**: **Nuevo anticipo** (T) con proveedor (P), medios (M), G o Ctrl+S; la
  lista muestra el saldo de cada anticipo y deja anularlo.
- **Formulario de pago**: "Anticipos del proveedor" con su saldo; se escribe cuánto aplicar o
  **Usar** (lo que alcance para lo que falta; si cubren todo, no sale dinero de los bancos). A va a los
  anticipos.

Comparador `sql/diagnostico/comparar-anticipos-proveedor.mts`:

| Escenario                                    | Resultado                      |
| -------------------------------------------- | ------------------------------ |
| Anticipo con un medio                        | cero diferencias               |
| Anticipo con dos medios                      | cero diferencias               |
| Anticipo a otro proveedor (Efectivo)         | cero diferencias               |
| Pago con anticipo y banco (salda la factura) | cero diferencias               |
| Pago solo con dos anticipos (abono parcial)  | cero diferencias               |
| Anular el pago que aplicó un anticipo        | cero diferencias, saldo vuelve |
| Anular un anticipo sin aplicar               | cero diferencias               |
| Anular un anticipo aplicado                  | integros sí, erp-node 409      |
| Sobre-aplicar un anticipo                    | erp-node 409                   |

Esperado: los pagos de Dolibarr que integros crea al aplicar y el enlace de la línea de banco.

## Notas crédito en el egreso y egreso de cruce

`POST /api/web/compras/facturas/pago` acepta notas crédito de proveedor en `facturas` (tipo 2,
validadas y con saldo): el valor de la nota resta del pago (los medios y anticipos suman lo de las
facturas menos lo de las notas), su fila de detalle lleva el valor aplicado (positivo, como integros)
y el asiento la pone al crédito de su cuenta por pagar (la del asiento de la nota, amarrada como
`credit_note_supplier`). La nota queda pagada cuando se aplica del todo. Lo pagado de una nota es lo
aplicado (`PAGADO_FACTURA_PROVEEDOR`); lo que queda, su valor absoluto menos eso.

En la pantalla de pago las notas salen en "Notas crédito del proveedor" (C), con valor o "Usar", y
cuentan en el cuadre como los anticipos (`GET .../pago/opciones` las devuelve en `notas`).

`cruzarNotaConFactura` arma el egreso de cruce (sin bancos, valor $0) que usa la validación de la nota
de anulación (ver `docs/pendientes-equipo.md`, notas crédito de proveedor etapa 3). Un egreso con
notas se anula como los demás pagos y las notas vuelven a tener saldo.

## Anular (compras etapa 4b)

integros (`api_contabilidad anularPago` y `_revertirEfectosPago`, diferenciador 1):

- ya anulado → "Este documento ya está anulado.";
- asiento en un periodo cerrado → anula por reversa (hoy tiene que estar abierto: "…anular este
  documento con fecha de hoy");
- un movimiento de banco conciliado lo impide (`mensajeBancoConciliado`);
- por cada pago de Dolibarr del egreso: borra su enlace con la factura, la línea de banco (o la
  reversa) y el pago; luego `integros_paiement_rel`; recalcula las facturas con los pagos de
  Dolibarr que quedan;
- sin reversa borra el asiento y las líneas de banco enlazadas al egreso; con reversa registra el
  asiento contrario (débito ↔ crédito, fecha de hoy, "Anulación: …") y las líneas de banco
  contrarias;
- estado 20.

`EgresosProveedorService.anular` hace lo mismo en una transacción (candado `egresos-consecutivo`, el
egreso y sus facturas bloqueados). Lo pendiente de cada factura sale de los egresos validados: la que
queda con saldo vuelve a pendiente (`fk_statut` 1, `paye` 0, sin datos de cierre), con su auditoría.
Solo anula egresos de pago (tipo 1) a proveedor, validados, sin anticipos, cruces, notas crédito,
líneas libres (salvo las del descuento por pronto pago) ni pago en el encabezado: los demás → 409, se
anulan en integros.

Ruta: `POST /api/web/compras/facturas/egresos/:idEgreso/anular` (permiso de pagar). Responde
`{ idEgreso, ref, reabiertas, mensaje }` con el mensaje de integros.

Pantalla: botón **Anular** en cada egreso validado de la tabla de pagos de la ficha, con
confirmación. **U** anula el más reciente.

Comparador (mismo script, después de los pagos): cada lado anula lo suyo y además los dos anulan el
egreso 148, hecho por integros con pago de Dolibarr.

| Anulación                                  | Resultado        |
| ------------------------------------------ | ---------------- |
| Pago total                                 | cero diferencias |
| Resto de un parcial (queda el primer pago) | cero diferencias |
| Egreso de dos facturas                     | cero diferencias |
| Egreso 148 de integros                     | cero diferencias |
| Noviembre cerrado (reversa)                | cero diferencias |
| Anular otra vez                            | cero diferencias |

Iguales: el mensaje, el estado del egreso, el asiento que queda (borrado o con su contrario), el
dinero de cada cuenta en todo el banco, las líneas contrarias, los pagos de Dolibarr que quedan, la
auditoría del egreso, el estado de las facturas y la bitácora de periodos.

Diferencias **esperadas** (correcciones, `docs/pendientes-equipo.md`): erp-node limpia
`fk_user_closing` y `date_closing` de la factura reabierta y la audita (integros no); el enlace de la
línea contraria apunta al egreso y no a la nómina.

## Pendiente

- **4c**: hechos pagar varias facturas desde el listado, el descuento por pronto pago, los egresos
  libres y los anticipos; faltan las notas crédito (con la creación de notas crédito, compras 3c).
