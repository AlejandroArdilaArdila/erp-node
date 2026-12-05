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
4. Lo valida: consecutivo con la máscara y la fecha del egreso, estado 10.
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

Pantalla: botón **Pagar** (letra P) en la ficha de la factura. Abre el formulario con la factura
marcada por su saldo. Teclas:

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

## Pendiente

- **4b**: anular el egreso (y volver a borrador).
- **4c**: descuento por pronto pago (como el de ventas, sin tocar la factura), anticipos, notas
  crédito, egresos libres y pagar varias facturas desde el listado.
