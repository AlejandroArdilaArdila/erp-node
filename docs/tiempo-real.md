# Tiempo real (Socket.IO) en erp-node

Reemplaza a `apipos/wss/index.js` (proceso PM2 `mercaboy-wss`, puerto 3003), con el
**mismo protocolo y las mismas URLs**: el POS, el servidor local (receptor) y Dolibarr
no cambian nada.

| Pieza                    | Dónde                                                                                                     |
| ------------------------ | --------------------------------------------------------------------------------------------------------- |
| Servidor Socket.IO 4.8.4 | `apps/api/src/tiempo-real/servidor-tiempo-real.ts`, en el puerto de erp-node, ruta `/socket.io/`          |
| Rutas REST `/wss/*`      | `apps/api/src/tiempo-real/wss.controller.ts` (en erp-node: `/api/wss/*`)                                  |
| Lógica y estado          | `libs/domain/src/tiempo-real/` (autenticación, conectados, eventos pendientes, errores de terminal)       |
| Apache (apagado)         | `/etc/httpd/erp-node/wss-a-erp-node.conf` (copia en `deploy/apache/`), `sudo erp-node-enrutamiento wss …` |

## Qué hace (igual que el wss)

- **Conexión:** API key en el handshake (`?apiKey=`, `x-api-key` o `dolapikey`; una
  inválida recibe 403 sin sid) y en `auth.apiKey`/`query.apiKey`. Rooms `user:<id>` y
  `admins`; varias sesiones por usuario. Al conectar: `bienvenida` y los eventos
  pendientes de `llx_integrospos_wss_events` (un emit por `type`, con el arreglo de payloads).
- **Eventos del cliente:** `mensaje`, `ejecutar_accion`; del receptor (dueño de
  `INTEGROSPOS_WSS_API_KEY`): `terminal_error`, `terminal_error_estado`,
  `sincronizacion_pos_erp` (`llx_integrospos_terminal_error`); `cambioProvisionalAplicado`
  se reenvía a las demás sesiones.
- **REST:** `GET usuarios-conectados` (admin), `POST emitir-evento`, `emitir-admins`
  (admin), `desconectar` (admin), `verificar-receptor` y `solicitar-receptor` (eventos con ack
  al servidor local).

## Correcciones (ADR 0008)

- La API key se valida directo en la base (el wss hacía un POST a `validateApiKey.php`,
  que descifra la `api_key` de todos los usuarios en cada conexión). Misma caché de 60 s.
- Ya no se escribe en `wss/eventos_entrantes.log` cada evento de los clientes con sus
  datos (diagnóstico temporal que guardaba datos del POS en disco).
- Eventos pendientes: se leen y borran en una transacción con `FOR UPDATE` (dos sesiones
  que conectan a la vez ya no reciben los mismos eventos dos veces), y un payload que no
  es JSON se entrega como texto en vez de abortar la entrega de todos (ya estaban borrados
  y se perdían).
- B38: `terminal_error` sin `fk_caja_local` fallaba (columna NOT NULL); se guarda vacío.

## Pruebas

- e2e `apps/api/test/tiempo-real.e2e-spec.ts` (10 casos con un cliente Socket.IO real).
- `sql/diagnostico/comparar-wss.mts`: el mismo escenario contra el wss original y contra
  erp-node, sobre una copia de la base (handshake rechazado, pendientes, todas las rutas
  REST con sus errores, acks del receptor, errores de terminal crear/actualizar/estado/
  borrar, reenvío, desconexión forzada): **57 registros idénticos** (2026-11-30).
- Apache: WebSocket directo, polling y polling → WebSocket a través de un vhost de prueba
  con la misma regla (`upgrade=websocket`): las tres conectan.

## Cómo pasar a producción

El estado vive en memoria (quién está conectado): debe haber **un solo** servidor de
tiempo real atendiendo. Por eso el cambio es en un paso:

1. Apuntar los avisos internos a erp-node: `WSS_URL=http://127.0.0.1:3100/api` en el
   `.env` de apipos y en `tenants/mercaboy.env` (`pm2 restart` de erp-node y
   `php artisan config:clear` en apipos).
2. `sudo erp-node-enrutamiento wss activar` (prueba de humo: 401/403 y `X-Request-Id` de erp-node).
3. `sudo pm2 stop mercaboy-wss`: los clientes que seguían en el wss viejo se reconectan
   solos (Socket.IO reintenta) y llegan a erp-node.

Vuelta atrás: `sudo pm2 start mercaboy-wss`, `sudo erp-node-enrutamiento wss desactivar`
y `WSS_URL` como estaba (`http://127.0.0.1:3003`).

## Pendientes para el equipo

Ver S21 y B38 en `pendientes-equipo.md`: cualquier usuario con API key puede enviar
cualquier evento a cualquier usuario, `cambioProvisionalAplicado` llega a todas las
sesiones, e integrosac desconecta usuarios por `http://127.0.0.1:3028` (puerto que no
existe en mercaboy).
