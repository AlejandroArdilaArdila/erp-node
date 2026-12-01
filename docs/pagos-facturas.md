# Pago de facturas de cliente: qué hace integros (base del port)

Etapa 1 del port de "registrar pago" (decisión 2026-12-01: por etapas, cada una comparada contra el
PHP en una copia hasta cero diferencias). Banco de pruebas: `sql/diagnostico/php/pago-factura-copia.php`
(la secuencia de `custom/integros/facture/paiement.php`, action=confirm_paiement, pago normal) y
`sql/diagnostico/descubrir-pago-factura.mts` (copia, escenario, huella de todas las tablas, efectos).

## Efectos de un pago normal (una factura, pagada completa)

Medido en `mercaboy_prueba_pagos_php` pagando MBOY100364 ($10.450) con la cuenta CREDIBANCO (id 12,
contable 11050501), modo LIQ. Todo en una transacción. Cambian 13 tablas:

| Tabla                                   | Qué queda                                                                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `llx_paiement`                          | ref `PAYyymm-nnnn` (mod_payment de Dolibarr), fecha 12:00 del día elegido, monto, modo (`c_paiement`), nota, `fk_bank`                      |
| `llx_paiement_facture`                  | monto por factura, `multicurrency_*` (COP, 1)                                                                                               |
| `llx_bank`                              | línea por el total, `(CustomerInvoicePayment)`, `fk_type` = código del modo, cuenta bancaria                                                |
| `llx_bank_url`                          | dos: el pago (`/compta/paiement/card.php?id=`, `payment`) y el tercero (`/comm/card.php?socid=`, `company`)                                 |
| `llx_facture`                           | `paye = 1`, `fk_statut = 2` si queda en cero (casilla "cerrar facturas pagadas")                                                            |
| `llx_actioncomm` + `_resources`         | `AC_BILL_PAYED` "La factura X cambió a pagada"                                                                                              |
| `llx_ecm_files`                         | el PDF de la factura regenerado (`facture/<ref>/<ref>.pdf`, `generated`)                                                                    |
| `llx_integros_recibo_caja`              | tipo 1 (abono), estado 10 (validado), `fk_paiement`, monto, observación = nota, fecha                                                       |
| `llx_integros_recibo_caja_detail`       | una fila por factura con el monto                                                                                                           |
| `llx_integros_recibo_caja_metodos_pago` | cuenta bancaria y su cuenta contable                                                                                                        |
| `llx_integros_accounting_bookkeeping`   | asiento `recibo_caja`: débito a la cuenta de la cuenta bancaria, crédito a la cuenta por cobrar de la factura (la de su asiento, con saldo) |
| `llx_integros_auditoria_cambios`        | módulo `recibos_caja`, todo el recibo como "después"                                                                                        |

## Hallazgos (errores de integros que el port debe corregir o decidir)

1. **Licencia:** el motor contable solo corre si el NIT de la empresa es `CODLICENCE`
   (`custom/integros/core/modules/conf/autorization.php`). En mercaboy no lo es (999999999): hoy
   **ningún pago se puede registrar desde la pantalla web** (falla en los asientos y se deshace). Los
   57 pagos de mercaboy vienen del POS. En la copia se pone el NIT de la licencia.
2. **ONLY_FULL_GROUP_BY:** si el asiento de la factura no deja la cuenta por cobrar abierta (venta de
   contado o sin asiento), el motor la busca en la plantilla contable con un `GROUP BY` inválido en
   este MySQL: la consulta falla y el mensaje dice "no tiene cuenta por cobrar configurada". Igual
   que B51/B52 del recibo de caja del POS.
3. **Consecutivo del recibo:** sin `INTEGROS_RECIBOCAJA_MASCARA` (mercaboy no la tiene) queda
   `(PROV1)` aunque esté validado; con máscara, `get_next_value` (MAX+1, sin candado).
4. **Diario equivocado:** el asiento del recibo de caja queda en el diario `AC` "Diario de compras",
   como B45 en las ventas.
5. **Tercero inconsistente en el asiento:** la línea de caja va con `tipo_tercero` 2 y subcuenta
   `CU2611-00001`; la de cartera con `tipo_tercero` 1 y `N/A`.
6. **Descuento al pagar:** agrega una línea negativa a una factura ya validada y enviada a la DIAN
   y le cambia los totales (ver etapa 3).

## Etapa 2: resultado (2026-12-01)

Hecha. `PagosFacturasService` (`libs/domain/src/facturacion/`) y la pantalla en la ficha de la
factura. `sql/diagnostico/comparar-pago-factura.mts` prepara dos copias desde un mismo volcado,
corre cada escenario en PHP (una copia) y en erp-node con el usuario MySQL limitado del script de
permisos (la otra), y compara 11 tablas más el estado de las facturas ignorando columnas de reloj:

| Escenario                     | Resultado        |
| ----------------------------- | ---------------- |
| Una factura, pago total       | cero diferencias |
| Una factura, pago parcial     | cero diferencias |
| Resto del parcial             | cero diferencias |
| Dos facturas en un mismo pago | cero diferencias |

Correcciones comprobadas en la misma corrida: sobrepago → 409; dos pagos a la vez de la misma
factura → uno pasa; cuenta por cobrar desde la plantilla (13050501) sin el error de `GROUP BY`.
Diferencias a propósito: PDF no regenerado (no se compara `ecm_files`), recibo numerado bajo
candado cuando hay máscara. Hallazgos 4 y 5 se mantienen iguales (decisión del usuario).

## Etapa 3: descuento al pagar (2026-12-01)

**Decisión del usuario: descuento financiero (pronto pago), distinto de integros a propósito.**
La pantalla de integros (`paiement.php`, "Aplicar descuento") le agrega a la factura **ya enviada y
aceptada por la DIAN** una línea `Remisse` negativa, le baja `total_ht`/`total_ttc`, guarda el
descuento en `facture_extrafields`, recalcula todas sus retenciones y en el asiento del recibo
reversa IVA y retenciones en proporción (`lib/descuento_pago.lib.php`). Problemas:

- la factura de la base deja de ser la que tiene la DIAN (mismo CUFE) y se baja IVA sin nota crédito;
- la línea va a la factura marcada en pantalla, pero el asiento se calcula sobre la **primera**
  factura del pago (`array_key_first`), aunque sean distintas;
- la línea de cartera del ajuste no queda amarrada a la factura: su saldo contable no cierra.

En mercaboy nunca se usó (0 líneas `Remisse`) y la cuenta del descuento no está configurada.

En erp-node la factura **no se toca**. Por cada factura con descuento (valor + descuento = lo
pendiente):

| Dónde                              | Qué queda                                                                                                                                                         |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `integros_recibo_caja_movimientos` | débito a `INTEGROS_CUENTA_DESCUENTO_PAGO_CLIENTE` ("Descuento REF", concepto) y crédito a la cuenta principal de la factura, amarrado a ella (`customer_invoice`) |
| `integros_accounting_bookkeeping`  | esas dos líneas por el motor de integros (`getMovimientoLibre`): tercero del recibo, etiqueta = descripción                                                       |
| `paiement` + `paiement_facture`    | pago de cruce sin banco por el descuento (`CRUCE-LINEAS-LIBRES`, `num_paiement` = ref del recibo), que deja la factura pagada                                     |
| `integros_paiement_rel`            | relación del cruce con el recibo (`cruce_mixto`)                                                                                                                  |
| `actioncomm`, auditoría            | "La factura cambió a pagada" del cruce; la foto del recibo con sus líneas contables y el pago registrado                                                          |

Es la convención de integros para las líneas libres que cruzan facturas
(`ContabilidadPagos::procesarCrucesLineasComprobante`): el banco PHP la llama directamente y el
script `scripts/registrar_pagos_cruces_lineas.php` encuentra el cruce ya registrado.

Comparado con `sql/diagnostico/comparar-pago-factura.mts` (cuenta 53053501 solo en las copias):

| Escenario                                  | Resultado        |
| ------------------------------------------ | ---------------- |
| Resto de un parcial con descuento          | cero diferencias |
| Dos facturas, una con descuento y concepto | cero diferencias |

Reglas: sin la cuenta configurada (o si no existe en el PUC) → 409; pago + descuento distinto de lo
pendiente → 409; factura con varias cuentas por cobrar o cuya cartera no es la principal → 409.

## Etapa 4: reembolso de notas crédito — aplazada

Decisión 2026-12-01: se hace junto con la creación de notas crédito. En mercaboy no hay ninguna nota
crédito, ni comprobantes de egreso, ni máscara de su consecutivo: no hay con qué compararlo.

## Etapas siguientes

2. ~~Pago normal~~ (hecha, arriba).
3. ~~Descuento al pagar~~ (hecha, arriba).
4. Reembolso de notas crédito (comprobante de egreso): con las notas crédito.
