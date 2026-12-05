# ADR 0008: Se mantiene el contrato con el POS y se corrige el comportamiento

- Estado: aceptado
- Fecha: 2026-11-29
- Complementa: ADR 0005

## Contexto

El ADR 0005 pide que erp-node responda **exactamente** como apipos. Al portar los
primeros endpoints aparecieron bugs y riesgos en el original (`docs/pendientes-equipo.md`):
fechas calculadas en UTC, endpoints que no verifican quién pide los datos, filas
repetidas por un JOIN, sumas de dinero en `float` y filtros que no usan índices.
Replicarlos "por fidelidad" significaría arrastrarlos al proyecto que va a quedar
como único backend.

## Decisión

1. **Se mantiene el contrato HTTP** con los POS en producción: URL, método, nombres
   y tipos de los campos, status y textos de error. Eso es lo que los POS leen.
2. **Se corrige el comportamiento** detrás del contrato cuando es un bug. Cada
   corrección se documenta en el código (comentario "Corrige apipos: …") y en
   `docs/pendientes-equipo.md` (estado "Corregido"), con su test de regresión.
3. Se consulta con el equipo **antes** de corregir solo cuando la corrección puede
   hacer fallar a un POS que hoy funciona (p. ej. quitar un campo que el POS lee).

### Reglas concretas

| Tema                       | Regla en erp-node                                                                                                                                                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zona horaria               | "Hoy" y las fechas que se guardan van en **hora local** (`TZ`, America/Bogota por defecto), como guarda Dolibarr. Nunca UTC.                                                                                                  |
| Datos de otro usuario      | Si el endpoint recibe un id de usuario (`user`, `user_id`, `fk_user`, `byUser`), debe ser el dueño de la DOLAPIKEY o un administrador. Si no: `403 {"message": "No tiene permiso para consultar los datos de otro usuario."}` |
| Dinero                     | Aritmética decimal exacta (`DECIMAL` llega como texto). En la respuesta se escribe como número JSON, igual que apipos.                                                                                                        |
| Filtros por fecha          | Rangos (`col >= dia AND col < dia + 1`) en lugar de `DATE(col) = ?`, para usar los índices. Mismo resultado.                                                                                                                  |
| JOIN que repiten filas     | Se elimina la repetición; el campo se toma de la tabla correcta.                                                                                                                                                              |
| Credenciales en respuestas | No se devuelven (ADR 0006). El endpoint no se porta hasta definir un contrato sin ellas.                                                                                                                                      |

## Consecuencias

- Las respuestas de erp-node pueden diferir de las de apipos en los casos que eran
  bugs. Las pruebas en sombra (ADR 0005) deben ignorar esas diferencias, que quedan
  listadas en `docs/pendientes-equipo.md`.
- Antes de enrutar un endpoint con la regla de "datos de otro usuario", revisar en
  los logs de apipos que ningún POS consulte legítimamente a otro usuario sin ser
  administrador.
