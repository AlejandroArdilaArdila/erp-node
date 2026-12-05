# Pago de facturas de proveedor con comprobante de egreso (compras etapa 4a)

Decisión del usuario (2026-12-04): los pagos a proveedores son **solo comprobantes de egreso de
integros** (`llx_integros_comprobantes_egresos*`); no se usan los pagos de Dolibarr
(`llx_paiementfourn`). Lo pagado de una factura en erp-node sale de los egresos validados
(`PAGADO_FACTURA_PROVEEDOR` en `facturas-proveedor.repositorio.ts`).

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

- integros crea pagos de Dolibarr (`paiementfourn`, su relación con la factura e
  `integros_paiement_rel`) y enlaza la línea de banco al pago; erp-node la enlaza al egreso;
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

- **4c**: hechos pagar varias facturas desde el listado y el descuento por pronto pago; faltan
  anticipos, notas crédito y egresos libres.
