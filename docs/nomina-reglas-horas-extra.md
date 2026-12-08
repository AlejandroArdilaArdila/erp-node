# Nómina: horas extra y recargos (reglas únicas)

Este documento define en un solo sitio cómo se crean, clasifican, valoran y juntan las horas extra y
los recargos de la nómina. En Dolibarr esa lógica estaba repartida en **más de 20 sitios** de PHP y
JavaScript, con copias que no coinciden. La implementación única está en
`libs/domain/src/nomina/recargos/` (funciones puras, `Decimal`, sin base de datos).

Rutas de Dolibarr relativas a `erp/htdocs/custom/nomina/` salvo que se diga otra cosa.

## 1. Inventario: dónde se tocaban las horas extra

### 1.1 Dónde se CREAN las horas

| #   | Sitio                                                                                                                  | Qué decide                                                                                                                                                                                                                     |
| --- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C1  | `custom/integrostime/class/integrostime.class.php` `getSalidasTardiasSinJustificar` (~1892) y `justificarSalidaTardia` | La solicitud de hora extra nace de una salida después de la hora pactada; el rango es [hora pactada, salida real], recortado por las horas manuales de Turnos. **Rechaza rangos que cruzan la medianoche** (`hasta <= desde`). |
| C2  | `integrostime.class.php:1819` `registrarHoraExtra`                                                                     | Formulario libre viejo ("hoy sin uso real").                                                                                                                                                                                   |
| C3  | `class/api_aprobacionhoras.class.php` (portado: `nomina/horas-extra`)                                                  | Aprobar / rechazar; `horas_aprobadas` puede ser menos que lo solicitado, pero el rango guardado sigue siendo el solicitado.                                                                                                    |
| C4  | `class/nomina_turnos.class.php:1365` `actualizarHorasManual` (portado: `nomina/turnos`)                                | Horas manuales de una celda de Turnos (clic derecho), con aviso si se cruzan con una solicitud (`horasTurnosSolicitudesCruzadas`, `libsIntegros/php/horas_turnos.lib.php:84`).                                                 |
| C5  | `nomina_turnos.class.php:605` `confirmarExcesoSemana` y `:639` `_repartirExceso` (portado)                             | Horas de la semana que pasan de 42 h y nómina confirma como extra; se reparten desde el final del último turno hacia atrás.                                                                                                    |
| C6  | Turnos asignados (`llx_nomina_turnos_asignacion` + concepto con horario)                                               | Horas ordinarias del rotativo (fuente de los recargos).                                                                                                                                                                        |
| C7  | `js/nomina2.js:3283-3460` diálogo de horas extra (por fecha + hora, o tabla por días con radio de tipo)                | Nómina digita horas a mano por categoría; tipo sugerido por `autoTipoHE`.                                                                                                                                                      |
| C8  | `js/nomina2.js:155-175` plantilla Excel de novedades (`PLANTILLA_COLS`)                                                | Nómina digita horas por categoría en Excel y las sube.                                                                                                                                                                         |
| C9  | `class/api_nomina.class.php:2906-2921` liquidación de contrato                                                         | Horas digitadas en la liquidación de contrato (`ajustes.horas_extras`), que reemplazan las de Turnos.                                                                                                                          |
| C10 | `js/liquidacion/horasExtras.js` (cargado por `liquidador_cardAg.php`) y `js/nomina.js:2530-2575`                       | Diálogos viejos de la ficha individual. `js/nomina.js` ya no lo carga ninguna página.                                                                                                                                          |

### 1.2 Dónde se CLASIFICAN (en qué categoría cae cada hora)

| #   | Sitio                                                                                                                                    | Regla                                                                                                                                                                                                                                              |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | `js/nomina2.js:3137` `autoTipoHE`                                                                                                        | **Toda la hora por su hora de inicio** (si empieza 20:30 es toda nocturna). "Dominical" según la semana hábil: sh=2 (L-V) **el sábado cuenta como dominical**; sh=3 solo el día de descanso pactado (el domingo no); sh=4 los festivos no cuentan. |
| K2  | `nomina_turnos.class.php:282` `getRecargosRotativo` (portado `turnos/recargos.ts:104`)                                                   | Turno ordinario: parte nocturna en proporción a los minutos; domingo/festivo por la fecha de la celda; la diurna de día hábil no se paga.                                                                                                          |
| K3  | `class/nomina_horas_extra.class.php:32` `getExtraAprobadaClasificada` (portado `recargos.ts:156`)                                        | Extra aprobada: proporción nocturna de los minutos del rango; dominical si la fecha de la solicitud es domingo/festivo (ignora el día pactado). Reparte `horas_aprobadas` en la proporción del rango solicitado.                                   |
| K4  | `nomina_turnos.class.php:389` `getHorasManualesClasificadas` (portado `recargos.ts:500`)                                                 | Manuales: en día laborable solo es extra lo de fuera del turno; en F de domingo/festivo/**descanso pactado** la jornada diaria (HORAS_MES/30) es dominical y lo demás extra dominical; otro descanso: todo extra.                                  |
| K5  | `_repartirExceso` (portado `recargos.ts:305`)                                                                                            | Exceso semanal: diurna/nocturna por minutos; dominical si domingo/festivo.                                                                                                                                                                         |
| K6  | `class/nomina_jornada.class.php:106` `getDominicalesEnJornada` (portado `recargos.ts:660`)                                               | Si un domingo/festivo es parte de la jornada (solo recargo) o su descanso (hora + recargo): horario por franjas > rotativo > semana hábil.                                                                                                         |
| K7  | `js/nomina2.js:3180` `dominicalSoloRecargo`                                                                                              | Lo mismo que K6 en el navegador, con su propia regla de respaldo por semana hábil mientras no llega K6.                                                                                                                                            |
| K8  | Ventana nocturna: `HORA_NOCTURNA_INICIO/FIN` (defecto 21 y 6) leída en `liquidador_list.php:227`, `nomina_turnos.class.php:302` y `:419` | Fija; no sigue la Ley 2466.                                                                                                                                                                                                                        |

### 1.3 Dónde se VALORAN (pesos)

| #   | Sitio                                                                                                                                                                                                                                        | Fórmula                                                                                                                                                    |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1  | `js/nomina2.js:3198` `calcValorHE` / `:3207` `calcValorHEFila`                                                                                                                                                                               | `Math.round(horas × (vh × % / 100 + (recargo ? 0 : vh)))`, `vh = salario / HORAS_MES` (defecto 240). Recargo = `nocturna`, y dominicales si `soloRecargo`. |
| V2  | `js/nomina2.js:341` y `_plantillaColumnasBase` (plantilla Excel)                                                                                                                                                                             | Fórmula de Excel `ROUND(horas × valorHora × factor, 0)`; factor dominical por fila en columnas ocultas `_fDom/_fDomN`.                                     |
| V3  | `class/api_nomina.class.php:2344` `_valorHorasExtrasLiquidacion` (liquidación de contrato)                                                                                                                                                   | Igual a V1 pero redondea **una vez por categoría** (V1 redondea por cada llamada: turnos y manuales por separado, y por día en `_revalorizarDominicales`). |
| V4  | `js/liquidacion/horasExtras.js:338-366` y `js/nomina.js:2544-2571` (fichas viejas)                                                                                                                                                           | **Recargo nocturno como hora + 35 %** (contradice V1, que paga solo el 35 %); sin redondeo.                                                                |
| V5  | `js/liquidacion/cuadreLiquidacion.js:424`                                                                                                                                                                                                    | Explica diferencias del cuadre "en horas extra diurnas" con un 1,25 fijo.                                                                                  |
| V6  | Porcentajes: constantes `HEREGULAR`, `HENOCTURNA`, `HENEXOCTURNA`, `HEDFREGULAR`, `HEDFNOCTURNA`, `HEDFEXREGULAR`, `HEDFEXNOCTURNA` (`liquidador_list.php:211-217` → `templates/nomina_list.html.twig:684`; `liquidador_cardAg.php:213-219`) | Fijas por tenant; nadie las cambia cuando sube el recargo dominical.                                                                                       |

### 1.4 Dónde se JUNTAN y se evita pagar dos veces

| #   | Sitio                                                                     | Regla                                                                                                                                                                                                                                  |
| --- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | `js/nomina2.js:1355` `prefetchRecargosRotativos`                          | Por categoría: si llegan horas automáticas (turno + aprobadas + exceso) **reemplazan lo que nómina digitó a mano** en esa categoría; las manuales de Turnos no se aplican si nómina ya escribió esa categoría (muestra la diferencia). |
| D2  | `getRecargosRotativo` + `getExcesoConfirmadoPorDia` (`nomina_turnos:673`) | El exceso confirmado de un día se resta del recargo de ese turno.                                                                                                                                                                      |
| D3  | `getHorasManualesClasificadas`                                            | Las manuales se recortan por las aprobadas (también las del día siguiente) y por el horario del turno.                                                                                                                                 |
| D4  | `getSalidasTardiasSinJustificar` (C1)                                     | La solicitud se recorta por las manuales ya registradas.                                                                                                                                                                               |
| D5  | Ninguno                                                                   | **Turno vs. hora extra aprobada no se cruzaba**: una aprobada dentro del horario del turno se pagaba como extra y como ordinaria.                                                                                                      |
| D6  | `js/nomina2.js:3314` `_avisarTopeHorasExtra`                              | Tope 2 h/día y 12 h/semana (`HORAS_EXTRA_MAX_*`): aviso, no bloqueo; **solo para lo digitado en el diálogo**, no para turnos ni aprobadas.                                                                                             |

### 1.5 Dónde se GUARDAN y se usan los valores

- `class/api_nomina.class.php:876-906, 987, 1064` (`setNewPayroll`, portado en `liquidacion/liquidacion.ts:152` `HORAS`): los 14
  campos (7 horas + 7 valores) en `llx_nomina_liquidador`; base de ARL = devengado incluidas las horas.
- `api_nomina.class.php:5914` `heDetalle` → `llx_nomina_liquidacion_horas_dia` (horas por día y tipo, para revalorizar).
- `api_nomina.class.php:6189` `addExtras` → `llx_horas_extras`: **código muerto** (la llamada en `:1267` está comentada);
  solo se borra en `:7719`.
- `class/liquidador.class.php:131-138, 372` esquema viejo de 4 categorías (`nomina_liquidador_horas_extras`,
  `createExtraHours`): ficha individual vieja.
- Consumidores de los valores ya calculados: `liquidacionesTotales.class.php`, `NominaContable.service.php`
  (contabilidad), `PilaArchivo.service.php` (IBC), `Certificado220.service.php`, PDF de colillas
  (`lib/export-pdf.lib.php`, `pdf_generator_liquidador`), `provisiones.class.php`.

### 1.6 Constantes

| Constante                                    | Defecto en el código     | Ley vigente (dic. 2026)                        | Dónde                                        |
| -------------------------------------------- | ------------------------ | ---------------------------------------------- | -------------------------------------------- |
| `HORAS_MES`                                  | 240 (48 h)               | 210 (42 h)                                     | V1, V3, K4 (jornada diaria = HORAS_MES / 30) |
| `JORNADA_MAXIMA_SEMANAL`                     | 46                       | 42                                             | solo se muestra                              |
| `NominaTurnos::LIMITE_HORAS_SEMANAL`         | **42 fijo en el código** | 44 hasta el 14/07/2026, 42 desde el 15/07/2026 | exceso semanal (C5)                          |
| `HORA_NOCTURNA_INICIO` / `_FIN`              | 21 / 6                   | 19 / 6 desde el 25/12/2025                     | K1, K2, K4, K8                               |
| `HEDFREGULAR` (y los dominicales combinados) | lo que se digitó         | 90 % desde el 1/07/2026                        | V1-V4                                        |
| `HORAS_EXTRA_MAX_DIARIA` / `_SEMANAL`        | 2 / 12                   | 2 / 12                                         | D6                                           |

## 2. Contradicciones principales

1. **Qué día es "dominical"**: K1 usa la semana hábil (sábado dominical para L-V; domingo no dominical
   para quien descansa otro día; festivo no dominical en sh=4); K2-K5 usan domingo o festivo; K4 suma el
   día de descanso pactado solo para celdas F.
2. **Nocturna**: K1 clasifica todo el bloque por la hora de inicio; K2-K5 en proporción a los minutos.
3. **Recargo nocturno**: V1-V3 pagan solo el 35 %; V4 paga hora + 35 %.
4. **Redondeo**: V1 por llamada (y por día), V3 una vez por categoría, V4 sin redondeo.
5. **Rangos que cruzan la medianoche**: C1 no los acepta; K2-K5 los aceptan pero todo cuenta para la fecha
   de inicio (el sábado 22:00-02:00 no tiene horas dominicales).
6. **Cruces**: D1 deja que lo automático borre lo digitado; D5 no cruza turno con aprobadas; D6 solo
   avisa lo del diálogo.
7. **Fechas legales**: porcentajes, ventana nocturna, horas del mes y límite semanal son constantes fijas
   o están en el código; ninguna cambia con la fecha y un período que cruza el 1/07 o el 15/07 se
   liquida con un solo valor.

## 3. Flujo actual y flujo objetivo

Actual (cada flecha es una regla distinta):

```
integrostime ─► solicitud ─► aprobación ─► getExtraAprobadaClasificada ─┐
Turnos (turno) ─► getRecargosRotativo ◄─ getExcesoConfirmadoPorDia ─────┤
Turnos (manual) ─► getHorasManualesClasificadas ◄─ aprobadas, exceso ───┼─► recargos-rotativos ─► nomina2.js prefetch ─► row[tipo]
Jornada ─► getDominicalesEnJornada ─────────────────────────────────────┘          (reemplaza lo digitado)       │
Diálogo / plantilla (autoTipoHE) ─────────────────────────────────────────────────────────────────────────────────┤
                                                                                     calcValorHE (navegador) ─► setNewPayroll guarda 14 campos
Liquidación de contrato ─► _valorHorasExtrasLiquidacion (otra copia de calcValorHE)
```

Objetivo (una regla por paso, todo en el servidor):

```
fuentes con horario (exceso, turno, aprobada, manual) ─┐
ajustes de nómina por categoría (sumar / reemplazar) ──┼─► consolidar()  ── un minuto se paga una vez, topes, auditoría
                                                       │        │ clasificarIntervalo(): minuto a minuto, día calendario,
normasEn(fecha, config) ───────────────────────────────┘        │ ventana nocturna y % de esa fecha
                                                                ▼
                                       partidasValorables() ─► valorarPartidas() ─► 14 campos de llx_nomina_liquidador
```

## 4. Reglas que quedan definidas (`nomina/recargos/`)

- **Vocabulario** (`tipos.ts`): las 7 categorías con su naturaleza (recargo / extra / dominical), la
  constante de su porcentaje, el código DIAN y sus columnas en `llx_nomina_liquidador`.
- **Normas por fecha** (`normas.ts`): recargo dominical 75 % → 80 % (1/07/2025) → 90 % (1/07/2026) → 100 %
  (1/07/2027) (Ley 2466 de 2025); extra diurna 25 %, extra nocturna 75 %, nocturno 35 %, combinaciones
  sumadas; noche 21:00-06:00 → 19:00-06:00 desde el 25/12/2025 (Ley 2466, art. 10); jornada semanal
  48 → 47 → 46 → 44 → 42 (Ley 2101) y horas del mes = jornada × 5; topes 2 h/día y 12 h/semana. **La
  configuración del tenant gana** cuando está puesta, con una advertencia si no coincide con la ley.
- **Clasificación** (`clasificacion.ts`): minuto a minuto; nocturno según la ventana del día en que cae;
  dominical = domingo o festivo para todos (art. 179 CST); el día de descanso pactado solo cuando se
  trabajó como descanso; por defecto el rango se parte en la medianoche (`cortePorDia: false` para
  reproducir el PHP).
- **Valoración** (`valoracion.ts`): `horas × salario × factor / horas del mes`, factor = %/100 (+1 si paga
  la hora); dominical dentro de la jornada solo recargo, descanso trabajado hora + recargo; un redondeo
  al peso por categoría (`prestaciones/redondeo.ts`).
- **Consolidación** (`consolidacion.ts`): precedencia exceso > turno > aprobada > manual sobre rangos de
  tiempo; ajustes de nómina `sumar` / `reemplazar` con advertencia; topes avisados (no bloquean) para
  todas las fuentes; detalle por partida y minutos descartados para auditoría.

## 5. Decisiones para el equipo

1. **Fechas y porcentajes legales** (Ley 2466 de 2025 y Ley 2101 de 2021): confirmar las fechas de la
   tabla de `normas.ts` con el asesor laboral, en especial la ventana nocturna desde las 19:00 el
   25/12/2025 y el 90 % dominical desde el 1/07/2026. mercaboy tiene `HORAS_MES` = 210 (bien) pero si
   `HORA_NOCTURNA_INICIO` sigue en 21 se está pagando de menos desde el 25/12/2025.
2. **¿La configuración debe ganar a la ley?** Hoy sí (y avisa). Alternativa: la ley por fecha y la
   configuración solo como mejora pactada (un porcentaje mayor al legal).
3. **Dominical por calendario** (art. 179 CST): el domingo de quien descansa otro día pasa a tener
   recargo dominical, y el sábado de quien trabaja L-V deja de ser "dominical" (es extra normal). Cambia
   lo que sugería `autoTipoHE`.
4. **Medianoche**: partir por día calendario (propuesto) o seguir con la fecha de la celda como Turnos.
5. **Turno vs. aprobada**: una hora aprobada dentro del horario del turno ya no se paga como extra (la vía
   para convertir horas del turno en extra es el exceso semanal).
6. **Lo digitado por nómina**: hoy lo borra lo automático. Propuesto: `sumar` o `reemplazar` explícito,
   siempre con advertencia.
7. **Límite semanal del exceso**: debería salir de `jornadaSemanalLegal(fecha)` (44 h antes del
   15/07/2026), no del 42 fijo.
8. **Ficha vieja** (`liquidador_cardAg.php` + `js/liquidacion/horasExtras.js`): paga el recargo nocturno
   como hora + 35 %. No se porta; confirmar que nadie la usa.
9. **`llx_horas_extras`** y el esquema de 4 categorías de `liquidador.class.php`: código muerto, no se
   portan.
10. **Solicitudes que cruzan la medianoche** (integrostime las rechaza): ¿permitirlas?

## 6. Integración pendiente (reemplazos en erp-node)

| Hoy                                                                                                   | Reemplazar por                                                                                           |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `turnos/horas.ts` `minutosEnVentanaNocturna`, `rango`, `minutosDe` y `recargos.ts` `partirNoche`      | `clasificarIntervalo` / `clasificarRango` + `horasDeSegmentos(…, horasPagadas)`                          |
| `turnos/recargos.ts` `recargosTurnos`, `clasificarExtraAprobada`, `clasificarHorasManuales` (reparto) | rangos `turno` / `aprobada` / `manual` → `consolidar()`                                                  |
| `turnos/recargos.ts` `excesoPorDia` (resta del recargo) y el recorte de manuales por aprobadas        | precedencia de `consolidar()`                                                                            |
| `turnos/recargos.ts` `LIMITE_HORAS_SEMANAL` (42 fijo)                                                 | `normasEn(fecha).jornadaSemanal`                                                                         |
| `turnos/calculo-turnos.service.ts` ventana nocturna y jornada diaria desde constantes                 | `normasEn(fecha, config)`                                                                                |
| `turnos/recargos.ts` `dominicalesEnJornada`                                                           | se queda (decide `dentroDeJornada`); pasar su resultado a `RangoFuente.dentroDeJornada` / `AjusteNomina` |
| `liquidacion/liquidacion.ts` `HORAS` (mapa de columnas)                                               | `DEFINICIONES[c].columnaHoras` / `columnaValor`                                                          |
| `liquidacion-datos` (constantes HEREGULAR… y HORAS_MES para el navegador)                             | `normasEn(fecha, config)` (porcentajes por fecha y advertencias)                                         |
| `horas-extra/horas-extra.service.ts` `horasEntre`                                                     | se queda para "horas solicitadas"; la clasificación de las aprobadas va por `consolidar()`               |
| Valoración del navegador (`calcValorHE`) y liquidación de contrato (`_valorHorasExtrasLiquidacion`)   | `valorarPartidas()` en el servidor al guardar la nómina                                                  |
