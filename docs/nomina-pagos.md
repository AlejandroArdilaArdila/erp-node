# Nómina: orquestador único de pagos

Todo egreso de nómina (neto de la nómina, anticipo y pago de vacaciones, anticipo y pago de prima,
cesantías al fondo, pagos a las entidades de seguridad social, liquidación de contrato) pasa por un
solo servicio: `PagosNominaService` (`libs/domain/src/nomina/pagos/`). En Dolibarr cada pantalla
armaba su egreso a mano (`ContabilidadPagos::guardarPago` + `ContabilidadApi::validarPago`), con
el total que mandaba el navegador y sin una forma común de anular.

Fase 1: **anticipo de vacaciones** y **cesantías al fondo**, registrar y anular. Después: la
**prima creada en "Crear Primas" y sin pagar** (solo registrar; ver abajo).

## Rutas

`apps/api/src/nomina/nomina-pagos-web.controller.ts`, con sesión web y el permiso
`nomina.liquidador.write` (escritura del liquidador, el mismo de las demás acciones con dinero de
nómina: primas, provisiones, liquidación):

| Ruta                                            | Qué hace                                                       |
| ----------------------------------------------- | -------------------------------------------------------------- |
| `POST /api/web/nomina/pagos/:origen/:id`        | Pagar: `{ fecha?, medios: [{ idCuenta, valor }], retencion? }` |
| `POST /api/web/nomina/pagos/:origen/:id/anular` | Anular el pago vigente                                         |

`origen`: `anticipo-vacaciones` (`id` = rowid de `llx_vacaciones`), `cesantias-fondo` (`id` =
rowid de `llx_cesantias`) o `prima` (`id` = rowid de `llx_prima`). `totalNeto` se acepta y se ignora. Los errores son `{ error }` (400 datos,
404 origen o fila inexistente, 409 regla de negocio, 503 candado ocupado).

## Flujo de un pago

1. **Fuera de la transacción**: valida la entrada (zod), revisa que la fecha esté en un periodo
   abierto y que las máscaras de egresos (`INTEGROS_COMPROBANTEEGRESOS_MASCARA`) y, si el origen
   genera nota, de notas contables existan y las maneje la web.
2. **Una transacción** con los candados `egresos-consecutivo` → `notas-contables-consecutivo`:
   1. El origen **bloquea su fila** (`FOR UPDATE`), rechaza si ya tiene un egreso vigente
      (estado 10) y **recalcula** lo que se paga en el servidor.
   2. Los medios deben sumar **exactamente** el neto; cada cuenta bancaria debe existir, estar
      abierta y tener cuenta contable válida en el PUC.
   3. Nota contable de causación validada (si el origen la lleva), con el tercero de cada línea y
      sus cuentas revisadas en el PUC (existe, activa, sin subcuentas).
   4. Egreso libre (tipo 3) validado: consecutivo, asiento `certificado_egreso`, movimientos de
      banco y auditoría, por el **motor de egresos** de compras.
   5. Vínculo con la fila origen en las tablas que ya existen (`vacaciones.fk_egreso` +
      `nomina_vacaciones_pagos` con `fk_egreso`/`fk_nota`; `cesantias.fk_egreso`).

Si algo falla, nada queda escrito (rollback de toda la transacción).

## Idempotencia

Por `(origen, id)`: la fila origen se bloquea con `FOR UPDATE` dentro de la transacción y se
rechaza (409 «ya tiene un egreso validado (CE…)») si ya tiene un egreso en estado 10. Un segundo
intento simultáneo espera el candado y el bloqueo de la fila, y al entrar ya ve el primero. Un
egreso anulado (estado 20) no cuenta: la fila vuelve a quedar pendiente.

## Orden de los candados

Siempre **`egresos-consecutivo` antes de `notas-contables-consecutivo`**
(`CANDADOS_PAGOS_NOMINA`), tomados en la misma conexión con `TransaccionesLegado.ejecutarConBloqueos`
y liberados al revés. Los demás procesos toman uno solo (egresos de compras: el de egresos;
retenciones: el de notas), así que no hay ciclo. Cualquier proceso futuro que tome los dos debe
usar este mismo orden. Dentro de la transacción, primero se bloquea la fila origen y después el
motor bloquea lo suyo.

## Motor de egresos (decisión)

El motor vive en compras (`MotorEgresosService`, `libs/domain/src/compras/motor-egresos.service.ts`)
dentro de un módulo pequeño, `MotorEgresosModule`, que solo importa configuración y contabilidad.
Nómina importa ese módulo y **no** `ComprasModule` (que arrastra facturación e inventario).
Compras también lo usa: `EgresosLibresService.registrar` y `EgresosProveedorService.anularEgreso`
abren su transacción y llaman a `registrarLibreEnTx` / `anularEnTx`; la auditoría de facturas de
proveedor la pone compras (`AuditoriaFacturasEgreso`), sin ella el motor no acepta egresos con
facturas. Se eligió esto en vez de mover todo a contabilidad porque los repositorios de egresos son
de compras y moverlos era un cambio mayor sin beneficio en esta fase.

Lo que se agregó al motor para nómina: tercero propio por línea (`fk_soc`, `tipo_tercero` de
`integros_comprobantes_egresos_movimientos`, como `ContabilidadPagos::egresoLineaTieneTercero`; el
asiento usa el tercero de la línea), centro de costos por línea, tercero «sin rol» (fondos que no
son proveedores) y `soloPeriodoAbierto` al anular. De contabilidad se exportan
`NotasGeneradasService` y `CANDADO_NOTAS`; `crearValidada` acepta `tipoNota: null` y
`anularGenerada` acepta `soloPeriodoAbierto`.

## Anular

Solo por la vía de reversa del motor (nunca un `UPDATE estado = 20` suelto): el motor revisa que
ningún movimiento de banco esté conciliado, borra el asiento y los movimientos de banco del egreso y
lo marca anulado (estado 20) con auditoría; después se anula la nota de causación por
`NotasContablesService.anularGenerada`. Se permite solo con el **periodo abierto**: con el asiento
en un periodo cerrado responde 409 (decisión pendiente del equipo, ver docs/pendientes-equipo.md).
La fila origen conserva su `fk_egreso` (apunta a un egreso anulado, que ya no cuenta).

## Orígenes de la fase 1

### Anticipo de vacaciones (`anticipo-vacaciones`)

Reemplaza `registrarEgresoVacaciones` y `anularAnticipoVacaciones` (api_vacaciones). Valor de la
vacación guardada, liquidado con `VacacionesService.calcularAnticipo` (la misma lógica de
`liquidarAnticipo`): días hábiles a valor de vacaciones, domingos y festivos a salario ordinario,
descuentos del empleado (salud, pensión, solidaridad, retención digitada) y aportes del empleador.
Nota de causación (provisión hasta su saldo y el faltante al gasto, sueldo, EPS/AFP/caja con su
tercero, neto a salarios por pagar) y egreso del neto a nombre del empleado. Validaciones del PHP:
egreso validado anterior, anticipo vigente, nómina validada que la pagó o cuyo período la cruza,
cuentas del rol; aviso de las nóminas en borrador que la incluyen. Anular se bloquea si una nómina
validada ya descontó los días.

### Cesantías al fondo (`cesantias-fondo`)

Reemplaza `registrarEgresoCesantias` (api_cesantias). Valor = `valor_cesantias` de la cesantía
registrada. Egreso a nombre del fondo del empleado (tercero de su entidad en
`c_nomina_configuracion_seguridad_social`); líneas a nombre del empleado (tipo 3): débito al pasivo
por lo provisionado hasta la fecha de corte (sin anulados) y la diferencia contra el gasto. Requiere
las columnas de tercero en las líneas del egreso (integros reinicializado). Anular es nuevo.

### Prima creada y sin pagar (`prima`, ERP clásico 31d7b63)

Reemplaza `registrarEgresoPrima` (api_primas). En la web: Nómina › Primas › vista **Anticipos**, ícono
**Pagar con egreso** en la fila del empleado cuya prima del semestre ya se creó en "Crear Primas"
(`prima_creada.pagable` de `anticiposPrima`). Paga la prima completa **menos lo anticipado** en el
semestre.

- No paga dos veces: rechaza (409) si la prima ya tiene egreso validado o si ya entró en una nómina
  del semestre (también en borrador; `status <> 3` y `valor_prima_periodo > 0`). La fila de la
  prima se bloquea con `FOR UPDATE`.
- Nota de causación: débito a la provisión del empleado, primero la cuenta **crédito de Prima**
  (donde la nómina la acumula) y, si es otra cuenta, la **débito de Primas consolidadas**, cada una
  hasta su saldo (al peso; un saldo negativo no se usa) y hasta el valor a pagar; el faltante va al
  **gasto** (débito de Prima). Crédito a salarios por pagar por el neto. Todo a nombre del empleado.
- Egreso: débito a salarios por pagar por el neto. Vínculo: `prima.fk_egreso` y `prima.fk_nota`.
- Con el egreso validado, la nómina ya no toma la prima (`primasSinPagar`) y las nóminas que llegan
  a la fecha del egreso ya no la provisionan (c48079b, `docs/nomina.md`).
- Anular: no se ofrece (el ERP clásico tampoco); responde 409.

Ejemplo: prima $ 1.500.000, anticipado $ 300.000 → se pagan $ 1.200.000. Con saldo $ 700.000 en la
crédito de Prima y $ 900.000 en Primas consolidadas, la nota debita $ 700.000 y $ 500.000 y no va
nada al gasto. Con solo $ 400.000 de provisión, $ 1.100.000 van al gasto.

## Pago a entidades desde Provisiones (fuera del orquestador)

`PagosEntidadesService` (rutas `/api/web/nomina/provisiones/pago-entidades/*`) paga a cada entidad
con el egreso libre, no con un `OrigenPagoNomina`. Reglas (port de `armarPago` del PHP, función pura
en `provisiones/pagos-entidades.ts`, con dinero en `Decimal`):

- Pagar exacto o menos (abono, repartido por cuenta en proporción) = concepto PAGO.
- Pagar más hasta el margen `NOMINA_PAGO_ENT_MARGEN_AJUSTE` (1000): la diferencia va a
  `NOMINA_PAGO_ENT_CTA_AJUSTE_PESO` (AJUSTE_PESO). Ej.: pendiente $ 1.000.000, pago $ 1.000.300 →
  $ 1.000.000 a las cuentas por pagar y $ 300 de ajuste al peso.
- Pagar más que el margen: responde status 2 y pide el concepto: MORA (`..._CTA_MORA`), CORRECCION
  (se abona a lo pendiente de otro mes de la misma entidad; el resto hasta el margen es ajuste) o
  MAYOR_VALOR (`..._CTA_MAYOR_VALOR`). Si falta la cuenta la pide y la recuerda en la constante.
- Solo PAGO, CORRECCION y CIERRE cuentan como pagado; AJUSTE_PESO, MORA y MAYOR_VALOR no.
- Cerrar diferencia: nota contable contra `NOMINA_PAGO_ENT_CTA_RECUPERACION` con filas CIERRE
  (`fk_nota`, `fk_egreso` 0); se anula desde la misma pantalla (Notas contables no la deja tocar).
- Pagar según PILA: valor liquidado en la PILA del mes por entidad (`ResultadoPila.por_entidad`:
  pensión con FSP, salud, ARL, caja) contra lo causado y lo pagado.
- Candados: egresos y luego notas; lo pagado se vuelve a leer dentro de la transacción.

## Orígenes pendientes (siguientes fases)

- Neto de la nómina (`liquidaciones_totales` / `nomina_liquidador.fk_egreso`), con la validación de
  la nómina (etapa 5 contable).
- Anticipo de prima (`nomina_prima_anticipos.fk_egreso`). La prima creada ya está (`prima`).
- Pagos a entidades de seguridad social (`nomina_provisiones_pagos`).
- Liquidación de contrato (`user_extrafields.liquidation_fk_egreso`).
- Pago (no anticipado) de vacaciones dentro de la nómina.

Cada uno es un `OrigenPagoNomina` nuevo (`preparar`, `vincular`, `vigente`) registrado en el
servicio; el egreso y la nota no se tocan.

## Fase 2: diferencias en nóminas ya pagadas

Corregir una nómina ya pagada (pago complementario si falta, saldo a favor si sobró) irá por el
mismo orquestador como un origen más, sin anular el pago original. Antes hay que cerrar las
decisiones abiertas de docs/pendientes-equipo.md (pago de más: deducción o cuenta por cobrar).
