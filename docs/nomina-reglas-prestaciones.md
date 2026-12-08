# Nómina: reglas de prestaciones sociales y provisiones

Las reglas de prima, cesantías, intereses de cesantías, vacaciones, provisiones, aportes del
empleador e indemnización viven en **un solo sitio**: `libs/domain/src/nomina/prestaciones/`.
Son funciones puras con `Decimal`, sin base de datos ni Nest.

Los servicios (las primas, las cesantías, las vacaciones, la liquidación del contrato, las
provisiones y los asientos) leen los datos y llaman a estas funciones. Ningún servicio debe
volver a escribir una fórmula de prestaciones.

En Dolibarr (`custom/nomina`), cada fórmula estaba repetida entre 3 y 8 veces, entre PHP y
JavaScript, y las copias no coincidían. Este documento hace, para cada concepto, el inventario
de esas copias, sus diferencias, la regla que quedó y lo que falta decidir.

En todo el documento, "Corrige Dolibarr" marca un cambio deliberado frente al PHP; cada uno
tiene su prueba en `prestaciones/*.spec.ts`.

Las rutas de archivo se refieren a `/var/www/erp-mercaboy/erp/htdocs/custom/nomina`.

## 1. Redondeo (`redondeo.ts`)

**Regla:**

- Se calcula con `Decimal` exacto, multiplicando antes de dividir: `base × días / 360`.
- Solo el valor final de cada concepto se redondea al peso, con la mitad alejándose de cero
  (`round()` de PHP).
- Las bases (salario promedio) no se redondean antes de usarse.

**Copias en Dolibarr:**

| Sitio                                                                 | Qué hacía                                                                                          |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| PHP de primas, cesantías, liquidación del contrato y `NominaContable` | `round()` al peso, la mitad alejándose de cero                                                     |
| `api_cesantias.class.php:208`                                         | Redondeaba también el salario promedio antes de multiplicar                                        |
| `js/FuncPrima.js:418` y `js/FuncCesantias.js:139`                     | Redondeo a 2 decimales con `Math.round`, que redondea la mitad hacia arriba (difiere en negativos) |
| `api_nomina.class.php:2087`                                           | Intereses de cesantías sin redondear                                                               |

**Diferencia:** al no redondear la base antes de usarla, el resultado puede cambiar hasta en
`días / 360` pesos frente al PHP de cesantías. Es menos de $1 en un año completo.

## 2. Días (`dias.ts`)

### Días en año comercial: `dias360(desde, hasta)`

Cuenta días con meses de 30 y año de 360, ambas fechas incluidas:

- El día 31 cuenta como 30, al inicio y al final.
- **Febrero completo vale 30** cuando la fecha final es su último día (28, o 29 en año
  bisiesto).

| Copia                                                             | Comportamiento                                                                 |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `api_primas.class.php:46` (`diff360`)                             | Día 31 como 30, al inicio y al final                                           |
| `nomina_prima_anticipos.class.php:174`                            | Igual que `diff360`                                                            |
| `liquidador.class.php:7367` (`diffDates`)                         | Solo corrige el día 31 al final. Un ingreso el 31 da 0 días de ese mes         |
| `js/vacaciones/vacaciones.js` y `api_vacaciones.class.php:88,186` | No usan días 360: usan **días calendario** desde el ingreso, divididos por 360 |

- **Corrige Dolibarr:** las tres copias daban 28 o 29 días por un febrero completo, mientras la
  nómina (`nomina2.js`) liquida cada mes como de 30. Un retiro el 28 de febrero perdía 2 días
  de prima, cesantías y vacaciones.
- **Decisión pendiente (equipo):** confirmar que febrero completo cuenta 30. Es la práctica del
  mes comercial y lo que ya hace la nómina.

### Días que no cuentan: `diasNoComputables`

Inasistencias no remuneradas, suspensiones y licencias no remuneradas (CST art. 51 y 53). Se
recortan al período y se cuentan en días calendario. Las que se cruzan cuentan una sola vez.

| Copia                                                             | Comportamiento                                                                                                                     |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Primas (`api_primas.class.php`, SQL de inasistencias y licencias) | Recortaba al semestre e incluía las tres novedades                                                                                 |
| Cesantías (`liquidador.class.php:1569`)                           | Sumaba `inasistencias.dias` sin recortar, solo de las que empezaban **después** del inicio (`>`), sin las licencias no remuneradas |
| Liquidación del contrato (`api_nomina.class.php:1912-1918`)       | Sumaba las inasistencias que empezaban entre `desde` y el retiro, sin recortar                                                     |
| Vacaciones (listado y liquidación)                                | No descontaba nada                                                                                                                 |

- **Corrige Dolibarr:** todas usan ahora la regla de las primas.
- **Decisión pendiente (equipo):** confirmar que también descuentan **vacaciones**. El art. 53
  lo permite para la suspensión del contrato.

## 3. Bases salariales (`base-salarial.ts`)

Tipos de contrato (`c_nomina_configuracion_seguridad_social`, code `CONTRATO`):

| Id  | Tipo                            |
| --- | ------------------------------- |
| 103 | Término fijo                    |
| 104 | Término indefinido              |
| 105 | Obra o labor                    |
| 106 | Prestación de servicios (civil) |
| 107 | Aprendizaje                     |
| 108 | Ocasional                       |
| 109 | Honorarios (civil)              |

### Auxilio de transporte

Aplica con salario hasta 2 SMMLV y contrato laboral, y se quita a quien vive cerca
(`notlivefar = 1`). Es la regla de `js/nomina2.js:1079` (`calcAllowance`).

### Base de prima y cesantías

Se calcula con `basePrimaCesantias` (CST arts. 249, 253 y 306; Ley 1 de 1963 art. 7):

- Con salario variable, o si el salario cambió en los últimos 3 meses: el promedio de lo
  devengado.
- Si no: el último salario más el promedio de los pagos variables.
- En los dos casos se suma el auxilio de transporte.

| Copia                                                                      | Base                                                                                                                                           |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Primas (`api_primas.class.php:396-432`)                                    | Promedio de `total_devengado − valor_vacaciones_periodo`, siempre. El auxilio va incluido en el devengado. Proyecta las quincenas sin liquidar |
| Cesantías anuales (`api_cesantias.class.php:208`)                          | Promedio de `total_devengado`, siempre. No resta las vacaciones pagadas ni la prima pagada en nómina                                           |
| Liquidación del contrato (`api_nomina.class.php:1939-1943, 2067`)          | Salario + parte variable digitada a mano + auxilio                                                                                             |
| `liquidador.class.php:1184-1327` (`getUserBonusAvailable`, sin uso activo) | Salario básico por tramos de salario                                                                                                           |

- **Corrige Dolibarr:** queda una sola regla, y el llamador indica si hubo variación salarial.
  El promedio que se pasa no debe incluir el auxilio (se suma aparte), ni la prima pagada, ni
  las vacaciones pagadas.
- **Decisión pendiente (equipo):** aplicar la regla de los 3 meses del art. 253 a las cesantías.
  Hoy el PHP siempre promedia, lo que perjudica a quien tuvo un aumento.
- **Decisión pendiente (equipo):** cómo proyectar las quincenas aún sin liquidar en la prima.
  El PHP usa la tasa diaria real de lo liquidado; la librería recibe el promedio ya calculado.

### Salario integral (art. 132)

No existía en Dolibarr; se agrega:

- Mínimo 13 SMMLV.
- Sin prima, sin cesantías ni intereses (base 0).
- Con vacaciones, sobre el salario completo.
- IBC del 70 %, con el tope general de 25 SMMLV.

### Base de vacaciones (art. 192)

Salario ordinario, sin auxilio ni horas extra; con salario variable, el promedio del último año.

| Copia                                                                              | Base                             |
| ---------------------------------------------------------------------------------- | -------------------------------- |
| Nómina (`js/nomina2.js:1660`) y anticipo (`nomina_vacaciones_pagos.class.php:389`) | `salary / 30` fijo               |
| Liquidación del contrato (`api_nomina.class.php:1997`)                             | Salario + variable               |
| `js/vacaciones/Vacaciones.md`                                                      | Promedio del devengado (`/ 720`) |

**Decisión pendiente (equipo):** confirmar que se usa el promedio con salario variable.

## 4. Prima de servicios (`prima.ts`)

**Fórmula:** `prima = base × días / 360`, por semestre: enero–junio y julio–diciembre. Se cuenta
desde el mayor entre el ingreso y el inicio del semestre, hasta el fin del semestre o el retiro,
y se resta lo pagado por anticipado. Base legal: CST art. 306 y Ley 1788 de 2016.

**Copias:**

- `api_primas.class.php:438` (`listPrimasUsuarios`)
- `nomina_prima_anticipos.class.php:150-203` (`causado`)
- `api_nomina.class.php:2065-2067` (liquidación del contrato)
- `liquidador.class.php:1184-1327`, `5982` y `6935` (tres variantes)
- `js/FuncPrima.js:153`, `267`, `418` y `458`

Todas usan `base × días / 360`. Cambian la base (§3) y los días (§2).

## 5. Cesantías (`cesantias.ts`)

**Fórmula:** `cesantías = base × días / 360`.

- Período: del 1 de enero (o el ingreso, o el día siguiente a la última liquidación) al 31 de
  diciembre, o hasta el retiro.
- Se consignan al fondo antes del 14 de febrero y se pagan directo al empleado al retirarse.
- Base legal: CST art. 249; Ley 50 de 1990 art. 99.

**Copias:**

- `api_cesantias.class.php:213`
- `api_nomina.class.php:1944` (liquidación del contrato)
- `liquidador.class.php:5990` y `6943`
- `js/FuncCesantias.js:139` y `151`

**Corrige Dolibarr:** el listado anual elegía el año según la fecha de **hoy** (de enero a
marzo, el año anterior) y cortaba en la fecha de hoy si era el año en curso
(`api_cesantias.class.php:114-125`). Ahora `rangoAnualCesantias(año, retiro?)` recibe el año
explícito.

## 6. Intereses de cesantías (`cesantias.ts`)

**Fórmula:** `intereses = cesantías × días × 12 % / 360`, calculado sobre las cesantías ya
redondeadas. Se pagan al empleado antes del 31 de enero; si no se pagan a tiempo, se deben
dobles. Base legal: Ley 52 de 1975 y Decreto 116 de 1976.

**Copias:**

- `api_cesantias.class.php:214`
- `api_nomina.class.php:1946` (usa la constante `INTERES`)
- `api_nomina.class.php:2087` (0,12 fijo, sin redondear)
- `liquidador.class.php:5992` y `6945`
- `js/FuncCesantias.js:152`
- `liquidador_cardAg.php:559` (1 % de la provisión)

- **Corrige Dolibarr:** la liquidación del contrato calculaba **dos** valores de intereses y
  sumaba al total el que iba sin redondear. Ahora hay uno solo.
- **Nota:** la constante `INTERES` (0,12) es a la vez la tasa de provisión mensual (§9) y la
  tasa anual. Si alguien la cambia para la provisión, también cambia la liquidación. La librería
  usa la tasa legal salvo que se pase otra.

## 7. Vacaciones (`vacaciones.ts`)

**Fórmulas:**

- `días causados = días 360 × 15 / 360`
- `valor = base × días hábiles / 30`
- Al retiro: `base × días pendientes / 30`, que equivale a `base × días 360 / 720`
  (Vacaciones.md).

Base legal: CST arts. 186 a 192, y art. 189 para la compensación.

**Copias de los días causados:**

| Sitio                                                     | Fórmula                             |
| --------------------------------------------------------- | ----------------------------------- |
| `api_vacaciones.class.php:88-90` y `186`                  | `FLOOR(días calendario / 360 × 15)` |
| `js/vacaciones/vacaciones.js:821-869`                     | Igual, días calendario              |
| `js/FuncVacaciones.js:186`, `348` y `401`                 | Igual, días calendario              |
| `api_nomina.class.php:1980` y `liquidador.class.php:1469` | Días 360                            |

- **Corrige Dolibarr:** un año de 365 días causaba 15,2 días en el listado; siete años causaban
  106 en vez de 105. Ahora se usan días 360 en todo.
- **Corrige Dolibarr:** la liquidación del contrato sumaba al total `vacaciones_faltantes`,
  calculado como `días / (base − auxilio) × 30` (días divididos por pesos), en vez del valor en
  pesos (`api_nomina.class.php:2083-2092`). `compensacionVacacionesRetiro` devuelve pesos y
  descuenta lo ya pagado en nóminas.

Los domingos y festivos dentro del disfrute se pagan aparte como descanso remunerado
(`valorDescansoEnVacaciones`: salario / 30 por día).

`finDisfrute` calcula el último día y el regreso. Recibe una función `esHabil` que decide
festivos, día de descanso y turnos de rotativos, así que la librería no consulta la base.

## 8. Aportes (`aportes.ts`)

- **Empleado:**
  - Salud 4 % y pensión 4 %.
  - Fondo de solidaridad desde 4 SMMLV (Ley 797 de 2003 art. 8): 1 %, y de 1,2 % a 2 % desde
    16 SMMLV.
  - Copia: `nomina_vacaciones_pagos.class.php:191-216`.
- **Empleador:**
  - Pensión 12 % y caja 4 %.
  - Salud 8,5 %, SENA 2 % e ICBF 3 %, con la exoneración del art. 114-1 E.T.: empresa exonerada
    y empleado que gana menos de 10 SMMLV.
  - Copias: `NominaContable.service.php:128-173` (`tasaAporteEmpresa`,
    `calcularParafiscalesEmpleado`).

**Corrige Dolibarr:** el anticipo de vacaciones llamaba "aprendiz" a los contratos 106 y 109
(prestación de servicios y honorarios), y al verdadero aprendiz (107) le descontaba salud. El
aprendiz no aporta (Ley 789 de 2002 art. 30).

**Decisión pendiente (equipo):** el aprendiz en etapa productiva cotiza ARL y la empresa paga su
salud completa (12,5 %). Falta modelar ese aporte del empleador.

## 9. Provisiones (`provisiones.ts`)

Se porta tal cual la única fórmula vigente: `NominaContable::calcularProvisionesEmpleado`
(`NominaContable.service.php:42-97`). La usan los asientos y `ProvisionesNomina::calcularEsperado`
/ `recalcularMes` (`services/ProvisionesNomina.service.php:114-197` y `609-655`).

**Bases de cada fila** (un empleado en una liquidación), redondeando cada valor por fila:

| Base                 | Cálculo                                                     |
| -------------------- | ----------------------------------------------------------- |
| Base de prestaciones | devengado − prima pagada                                    |
| IBC                  | devengado − auxilio − prima pagada − vacaciones compensadas |
| Base de vacaciones   | IBC − vacaciones disfrutadas                                |
| Base de caja         | IBC + vacaciones compensadas − incapacidades                |

**Conceptos:**

| Concepto           | Cálculo                                                                   |
| ------------------ | ------------------------------------------------------------------------- |
| Cesantías          | base de prestaciones × `CESANTIAS` (8,33 %)                               |
| Intereses          | cesantías × `INTERES` (12 %); 0 si en la fila se pagaron intereses        |
| Prima              | base de prestaciones × `PRIMA` (8,33 %); 0 si en la fila se pagó la prima |
| Vacaciones         | base de vacaciones × `VACACIONES` (4,17 %), sin bajar de 0                |
| Pensión            | IBC × 12 %; 0 si es pensionado                                            |
| Caja               | base de caja × 4 %                                                        |
| Salud, SENA e ICBF | IBC × 8,5 % / 2 % / 3 %, o 0 si está exonerado                            |
| ARL                | La que ya se calculó al guardar la nómina                                 |

**Totales del mes:** `provisionMes` suma las filas y los aportes (pensión, caja y ARL) de las
liquidaciones de contrato del mes. `cruceProvision` separa lo pagado al retiro en provisión
cancelada, gasto no provisionado y exceso.

**Corrige Dolibarr:** la ficha de una liquidación (`liquidador_cardAg.php:555-559`) mostraba
provisiones con fórmulas propias, todas distintas a las de los asientos:

- Cesantías y prima: `total devengado del período × días / 360`. En una quincena da 1/24 del
  valor correcto.
- Vacaciones: `salario × días / 720`.
- Intereses: 1 % de las cesantías provisionadas.

La ficha debe usar `provisionFila`.

## 10. Indemnización por despido sin justa causa (`indemnizacion.ts`)

Base legal: CST art. 64 y Ley 789 de 2002.

| Contrato                                          | Indemnización                                                   |
| ------------------------------------------------- | --------------------------------------------------------------- |
| Indefinido, salario < 10 SMMLV                    | 30 días el primer año + 20 por cada año adicional, proporcional |
| Indefinido, salario ≥ 10 SMMLV                    | 20 días el primer año + 15 por cada año adicional               |
| Término fijo                                      | Lo que falte para terminar el contrato                          |
| Obra o labor                                      | Lo que falte de la obra, mínimo 15 días                         |
| Prestación de servicios, honorarios y aprendizaje | No aplica                                                       |

**Corrige Dolibarr:** `api_nomina.class.php:1966-1972` **solo indemnizaba el tipo 106**
(prestación de servicios, que no es contrato laboral) y nunca el indefinido, el fijo ni el de
obra. Tampoco preguntaba si el despido fue sin justa causa. La tabla de días sí era la del art. 64.

**Decisiones pendientes (equipo):**

- Contrato ocasional (108): qué indemnización le corresponde.
- Dónde se registra la causa del retiro y la fecha pactada de fin. El PHP no tenía esos campos.

## 11. Qué falta integrar

Estos servicios deben llamar a la librería en vez de calcular por su cuenta:

- `liquidacion-datos/liquidacion-datos.service.ts` (`interesesCesantias`): solo lee lo guardado
  en `llx_cesantias`. No calcula, pero el pago de enero debe salir de `valorInteresesCesantias`
  cuando se porte el módulo de cesantías.
- `liquidacion/liquidacion.ts`: la ARL al guardar la nómina (`baseArl × %`) es un aporte. Puede
  usar `aPesos` y las tasas de `aportes.ts`. Es la ARL que luego toma `provisionFila`.
- `liquidacion/recalculo-provision.ts`: hoy es un marcador. Debe leer las filas del mes y llamar
  `provisionFila` + `provisionMes`.
- Los ports pendientes de primas, cesantías, vacaciones, provisiones y liquidación del contrato:
  deben usar `primaSemestre`, `cesantiasPeriodo`, `saldoVacaciones`, `valorVacaciones`,
  `compensacionVacacionesRetiro`, `provisionFila`, `provisionMes` e `indemnizacionDespido`.
- `turnos` y `liquidacion-datos` tienen su propio cálculo de días. Si necesitan días 360 o días
  no computables, deben usar `dias.ts`.
