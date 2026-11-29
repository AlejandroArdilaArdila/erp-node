# Pendientes del porteo de apipos

Criterio (ADR 0008, 2026-11-29): se mantiene el **contrato** con el POS (URL,
campos, tipos, status, textos de error) y se **corrige** el comportamiento cuando
es un bug. Este documento lista lo corregido (para que el equipo sepa en qué
difiere erp-node de apipos) y lo que sigue abierto porque necesita una decisión.

Última actualización: 2026-11-29.

## Abierto: necesita decisión del equipo

### Seguridad: endpoints no portados

| #   | Endpoint                                     | Problema                                                                                                                                                                                                      | Qué falta                                                                                                    |
| --- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| S1  | `GET /api.php/integrosone/user/getUsersOne`  | Devuelve `pass_crypted` (hash de contraseña) y `api_key` de **todos** los usuarios activos a cualquiera con una DOLAPIKEY válida. En producción es una vulnerabilidad.                                        | Decidir qué necesita realmente la app (¿validación offline del PIN?) y diseñar un contrato sin credenciales. |
| S4  | `GET /api.php/integrospos/pos/configuracion` | Entrega descifradas las claves del datáfono (`password`, `client_secret`), de Wompi y de Bold.                                                                                                                | Igual que S1. Es grande (~700 líneas con reglas tributarias y resoluciones DIAN).                            |
| S5  | `consultadinamica/*`                         | Arma SQL a partir de lo guardado en la base y lo ejecuta.                                                                                                                                                     | Revisión de seguridad dedicada antes de portar.                                                              |
| S6  | `GET /api.php/integrospos/pos/cajas`         | Devuelve la clave técnica y el PIN DIAN del software (`FACTURACIONE_MYPARAM3/4`, `POS_PIN`) y calcula `ultimoConsecutivo` recorriendo `llx_facture` con `LIKE`/`REGEXP` (H1 de `docs/analisis-venta-pos.md`). | ¿El POS calcula el CUFE/CUDE localmente sin conexión? Si no, quitar la clave del contrato.                   |

### Configuración y datos

| #   | Dónde                                       | Problema                                                                                              | Qué falta                                                                       |
| --- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| B3  | `GET /api.php/integrospos/pos/update/check` | En la copia de apipos revisada, `APP_URL=http://localhost`: el POS recibe `http://localhost/pos.exe`. | Configurar `POS_ACTUALIZACION_URL_BASE` en `tenants/<cliente>.env`.             |
| B6  | `llx_pos_logs_errores`                      | Dos definiciones distintas de la tabla en el repositorio; solo una funciona con apipos.               | Verificar con `SHOW CREATE TABLE` (lo pide `sql/2026-11-28_registros-pos.sql`). |

### Criterio del cuadre de caja (B8)

`cashcontrol/getCierreCaja` ya está portado con sumas exactas, pero conserva estas
reglas de apipos porque cambiarlas cambia el cuadre que ve el cajero. Hay que
confirmar cuál es la intención:

| #   | Regla actual                                                                                                                                                       | Duda                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| B8a | Las ventas de la sesión son las facturas con `datef` = **día de la apertura**.                                                                                     | Una caja abierta antes de medianoche no cuenta lo vendido después. ¿Usar `facture_extrafields.fk_apertura`? |
| B8b | `mEfectivo` suma lo recibido en efectivo **sin restar el cambio** (`regreso`); `ventasTotales` sí lo resta, y lo resta una vez por cada línea de pago en efectivo. | ¿`mEfectivo` debe ser neto, como `ventasTotales`?                                                           |
| B8c | `cantidadFacturas` cuenta las facturas **de hoy** (no de la sesión), en **cualquier estado** (incluye borradores y abandonadas).                                   | ¿Solo validadas/pagadas y de la sesión?                                                                     |
| B8d | Entradas y salidas: las del **usuario** entre la apertura y ahora.                                                                                                 | ¿Usar `pos_entrada_salidas.fk_apertura`, que ya existe?                                                     |

### Apertura de caja (B9)

`cashcontrol/aperturaCaja` con `fk_caja_local` nuevo **no** revisa si el usuario ya
tiene otra caja abierta (apipos tampoco): el POS sincroniza aperturas creadas sin
conexión, y rechazarlas podría trabar su cola si el cierre anterior todavía no
llegó. ¿Se rechaza o se cierra la anterior? Hay que decidirlo con quien mantiene
el POS. Mientras tanto, el índice único de `sql/2026-11-29_aperturas-ref-local-unico.sql`
evita los duplicados por reintento.

### Antes de enrutar a erp-node

- **Regla de "datos de otro usuario" (S2, S3, S7):** revisar en los logs de apipos
  que ningún POS consulte legítimamente datos de otro usuario sin ser
  administrador; con erp-node recibiría 403.
- **Hora local (B2, B5, B7):** mientras apipos y erp-node escriban en las mismas
  tablas, `llx_pos_logs_errores.created_at` tendrá filas en UTC (apipos) y en
  hora local (erp-node).

## Corregido en erp-node (difiere de apipos a propósito)

| #   | Endpoint                                                             | En apipos                                                                                                                | En erp-node                                                                                                                                         |
| --- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| S2  | `POST /api.php/integrosone/mensajes`                                 | Cualquier usuario autenticado leía el chat de otro.                                                                      | `user` debe ser el dueño de la DOLAPIKEY o un administrador; si no, 403.                                                                            |
| S3  | `GET /api.php/informes/dashboarddinamico/dashboards` y `/{id}`       | Cualquiera listaba los dashboards privados de otro (`user_id` del query) y veía el detalle de cualquiera por id.         | `user_id` (si no es 0) debe ser el propio o el usuario debe ser administrador (403). Un dashboard privado ajeno responde 404, como si no existiera. |
| S7  | `POST cashcontrol/cajasHoy`, `cashcontrol/movimientos`               | `fk_user`/`byUser` del cuerpo sin verificar.                                                                             | Deben ser el usuario de la DOLAPIKEY (o un administrador); en `movimientos`, también el dueño de la caja de `fk_caja_local`. Si no, 403.            |
| B1  | Permisos (`productos/categorias`)                                    | `subperms = NULL` (como lo guarda Dolibarr) no equivalía a `''`: "Sin permisos" para todos.                              | NULL equivale a `''`.                                                                                                                               |
| B2  | `GET carrusel/activas`                                               | "Hoy" en UTC: desde las 7 p. m. mostraba las imágenes de mañana.                                                         | Hora local.                                                                                                                                         |
| B4  | `carrusel/activas`, `mensajes` (con `fecha`), `cashcontrol/cajasHoy` | `DATE(columna) = ?`: no usa índices.                                                                                     | Rangos del día; mismo resultado. En `mensajes`, una fecha que no es un día válido responde `[]` sin consultar.                                      |
| B5  | `POST logs/registrarErrorEndpoint`                                   | `created_at`/`updated_at` en UTC.                                                                                        | Hora local, como el resto de Dolibarr.                                                                                                              |
| B7  | `POST cashcontrol/cajasHoy`                                          | "Hoy" en UTC; cada apertura repetida por cada equipo en el que el usuario inició sesión, con el `deviceid` de ese token. | Hora local; una fila por apertura con `deviceid` = `device_ape` (el equipo que la abrió).                                                           |
| R4  | `POST cashcontrol/getCierreCaja`                                     | Sumas de `total_ttc` y pagos en `float`; "hoy" en UTC; un pago que no era objeto daba 500.                               | Decimal exacto; hora local; los pagos inválidos se ignoran.                                                                                         |
| R3  | `POST pos/auditoria` (`total`, `subtotal`, `iva`)                    | PDO guardaba el número con 14 dígitos (`1234567.891234567` → `1234567.8912346`).                                         | Se guarda con todos los dígitos recibidos; MySQL redondea a la escala de la columna.                                                                |

### Concurrencia (ADR 0004)

| #   | Endpoint                           | En apipos                                                                                                                                                                                          | En erp-node                                                                                                                                                                                                    |
| --- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | `POST cashcontrol/aperturaCaja`    | "Si no existe, insertar" sin bloqueo ni índice único: dos reintentos simultáneos creaban dos aperturas con el mismo `ref_local`. Revisaba la caja abierta de `idTerminal` pero guardaba `fk_user`. | Candado por usuario (`TransaccionesLegado.ejecutarConBloqueo`) liberado después del commit; revisa la caja de `fk_user`; sin `fk_user` → 400; `fecha` con zona → hora local; `ref_local` vacío se guarda NULL. |
| C2  | `POST cashcontrol/cajaObservacion` | Leía el JSON, agregaba y guardaba: dos observaciones simultáneas se pisaban.                                                                                                                       | `SELECT … FOR UPDATE` dentro de la transacción. Fecha en hora local.                                                                                                                                           |
| C3  | Login del POS (`login.php`)        | — (ya portado) El candado por usuario se liberaba antes del commit: dos equipos simultáneos podían quedar con sesión activa.                                                                       | El candado se libera después del commit.                                                                                                                                                                       |

## Dinero: decimal exacto (ADR 0008)

R1, R2 y R4 quedan resueltos por la regla del ADR 0008: los montos y cantidades
se calculan con aritmética decimal exacta y se responden como número JSON. Pueden
diferir de apipos en los últimos decimales, que en apipos eran error de `float`.
Aplica al portar `pos/actividadesEconomicasIca` (R1), `productos/clientes` y
similares (R2) y `cashcontrol/cierreCaja`. `getCierreCaja` (R4) ya lo aplica, con
`Decimal` de `@erp/shared`.

## Diferencias generales aceptadas

- Ante un método HTTP no permitido, Laravel responde 405 y erp-node 404.
- En las respuestas con JSON de la base (`responderJsonPhp`), los textos se
  escriben con `JSON.stringify`: no se escapan `/` ni los caracteres no ASCII
  como hace PHP (PHP escribe `\/` y `\u00f1`). El JSON es equivalente para cualquier cliente.
- `carbonParse` acepta solo el formato ISO que genera el POS en Dart
  (`DateTime.toString()` y `toIso8601String()`). Carbon también acepta textos
  como `now`, `tomorrow` u `11/28/2026`; con esos, erp-node responde
  "no es una fecha valida".
