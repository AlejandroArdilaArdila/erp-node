# Enrutamiento del POS a erp-node (mercaboy)

Los POS, la app de pedidos, Bold y los links públicos de facturas llaman a
`https://mercaboy-erp.waplicaciones.co/apipos/api/...` (apipos, Laravel). El
enrutamiento manda **esas mismas URLs** a erp-node (`127.0.0.1:3100/api/...`):
ningún cliente cambia de URL.

## Estado actual: APAGADO

| Pieza                                 | Dónde                                                                                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Reglas de Apache (no se cargan solas) | `/etc/httpd/erp-node/apipos-a-erp-node.conf` (copia en `deploy/apache/`)                                                                                                                   |
| Interruptor                           | enlace en `/etc/httpd/erp-node/activo/` (vacío = apagado)                                                                                                                                  |
| Línea en el vhost                     | `IncludeOptional /etc/httpd/erp-node/activo/*.conf` en `mercaboy-erp.waplicaciones.co.conf` (respaldo previo: `/home/opc/respaldos/mercaboy-erp.waplicaciones.co.conf.antes-enrutamiento`) |
| Script                                | `sudo erp-node-enrutamiento estado\|activar\|desactivar` (copia en `deploy/apache/`)                                                                                                       |

`activar` revisa que erp-node responda, crea el enlace, valida la configuración,
recarga Apache y hace una prueba de humo por el mismo vhost; si algo falla, vuelve
a apipos solo. `desactivar` quita el enlace y recarga: **la vuelta atrás tarda
segundos** y no toca la base. Cada cambio queda en el journal (`logger -t erp-node-enrutamiento`).

Qué cambia al activar: todo `/apipos/api/*` va a erp-node; `/apipos/api/test-dolibarr`
queda bloqueada (S19). El resto de `/apipos` (público de Laravel) sigue igual. El WSS
(`/wss/`, `/socket.io/`) tiene su propio interruptor: `sudo erp-node-enrutamiento wss …`
(ver `docs/tiempo-real.md`).

Validado (2026-11-30) en un vhost local de prueba con el mismo `Alias` de apipos:
health 200, rutas protegidas 401 de erp-node, `login.php` y `/f/{token}` responden
erp-node, `test-dolibarr` 403, el resto de `/apipos` sigue en Laravel.

## Antes de activar

1. Lista "Antes de enrutar a erp-node" de `docs/pendientes-equipo.md` (regla de
   datos de otro usuario, permisos de toma física y de envío de facturas, apertura
   sin conexión B9, venta POS y su índice H2).
2. Quien arme el link del PDF de preórdenes solo con `ref` debe usar `pdf_url` (S15).
3. Subir los commits a GitHub (rama `feat/caja-consultas`).
4. Probar con un POS real en preproducción: ingreso, venta, cierre de caja,
   envío de factura y cobro Bold/Wompi.
5. Tener a mano `sudo erp-node-enrutamiento desactivar`.

## Después de activar

- Registros: `sudo pm2 logs erp-node-mercaboy` y `/var/log/httpd/mercaboy-erp_error.log`.
- Descargas de datos con credenciales (S1, S4, S6, S9): líneas `getUsersPos:`,
  `pos/configuracion:`, `pos/cajas:` en el log de erp-node.

## Configuración relacionada

- `tenants/mercaboy.env`: `WSS_URL=http://127.0.0.1:3003` (el WSS de mercaboy; el
  valor por defecto 3036 no correspondía y los avisos de Bold/configuración no llegaban).
