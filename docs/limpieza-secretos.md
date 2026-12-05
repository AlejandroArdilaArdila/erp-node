# Limpieza de secretos (fase 0) — 2026-11-30

Revisión de `/var/www` (Dolibarr, apipos, wss, erp-node y respaldos) buscando credenciales en
archivos de respaldo, documentos y código. **Ningún valor se imprimió ni se copió a la
conversación:** solo nombres de archivo, número de línea, largo del valor y si coincide con
un usuario o token vigente (cifrando el candidato y comparando con la base).

## Qué se encontró y qué se hizo

| #   | Hallazgo                                                                                                                                                                                                                                                                                                                                   | Acción                                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **52 archivos descargables desde internet** en `mercaboy-erp` (Dolibarr no está en git y los respaldos se dejaban junto al código): fuentes PHP/JS/Twig como `.bak*`/`.old` (Apache los sirve como texto), un `.swp`, `.zip` y `.csv`.                                                                                                     | Los 36 respaldos de código (`.bak*`, `.old`, `.swp`) se **movieron a cuarentena** (no se borró nada). Verificado: ya no se descargan; Dolibarr y apipos siguen respondiendo.                                               |
| 2   | `custom/integros/lib/facturacion_dian.lib.php.bak_20261023` (descargable): **usuario y contraseña escritos en el código** para `login_check` del proveedor de facturación electrónica (`FACTURACIONE_MYPARAM8`). La versión actual ya no los tiene.                                                                                        | En cuarentena. **Hay que cambiar esa contraseña en el proveedor** (no se pudo verificar si sigue vigente).                                                                                                                 |
| 3   | Copias de `.env` con contraseñas y permiso 777: `apipos/.env.bak-2026-10-05`, `apipos/wss/.env.bak_20260929`.                                                                                                                                                                                                                              | Movidas a cuarentena.                                                                                                                                                                                                      |
| 4   | Respaldos completos con los `.env` (contraseñas de la base) legibles por cualquier usuario del servidor: `/var/www/Mercaboy/erp-mercaboy.zip`, `mercaboy-web-2026-11-27.tar.gz`, `erp-mercaboy/agente-integrostime-mercaboy.zip` (y `erp-node.zip`, de root).                                                                              | Permiso 600 a los tres de `opc`. **Pendiente (root):** `sudo chmod 600 /var/www/Mercaboy/erp-node.zip`, o mejor moverlos fuera de `/var/www`.                                                                              |
| 5   | Claves escritas en documentación (`integrospos/docs/EVENTOS_CARD_*.md`, `integrospresta/DOC_API_ORDENES_VENTA.md`, también descargables) y una contraseña comentada en `dol_wa_api_dian/class/CONFIG_DIAN.php` y `CONFIG_DIAN_POS.php`. Ninguna corresponde a un usuario de mercaboy (pueden ser de otro ambiente).                        | Reemplazadas por `TU_API_KEY` / `<contraseña retirada>`; originales en cuarentena. PHP validado (`php -l`).                                                                                                                |
| 6   | Claves en código que funciona y que no se tocaron: `apipos` (`AuthController`, `IntegrosoneController`: ejemplos de Swagger con `APIKEY` y tokens) e `integros/js/cargueFacturas/facturasCargadas.js` (una `api_key` en la URL de carga); 3 plantillas de `integrospos/ordencompra` con `var apikey = '…'`. Ninguna es válida en mercaboy. | **Equipo:** reemplazarlas por la clave del usuario en sesión o por marcadores (están en apipos, que se va a retirar, y en módulos de Dolibarr que se instalan en todos los clientes: pueden ser válidas en otro servidor). |
| 7   | Archivos con secretos legibles por todos en el servidor: `apipos/.env` y `apipos/wss/.env` (777), `erp/htdocs/conf/conf.php` (555).                                                                                                                                                                                                        | Sin cambios (decisión: los permisos se ajustan en producción). `conf/` sí está protegido por web (`.htaccess`, verificado: 403 desde fuera).                                                                               |
| 8   | erp-node: `.env` y `tenants/*.env` con permiso 600, fuera de git; en el código solo claves de prueba de los tests.                                                                                                                                                                                                                         | Nada que hacer.                                                                                                                                                                                                            |

Falsos positivos descartados: tokens CSRF de Dolibarr (`token=` en enlaces), traducciones de
librerías (`locales.js`), código de terceros en `vendor.zip` y ejecutables del controlador de
impresión.

## Cuarentena

`/home/opc/respaldos/cuarentena-secretos-20261130/` (700, solo `opc`), con la ruta original
completa de cada archivo y `MANIFIESTO.txt` (ruta, permisos y huella de cada uno). Para
devolver un archivo: `mv <cuarentena>/var/www/… /var/www/…`.

## Pendiente (necesita root o decisión)

1. ~~**Regla de Apache**~~ **Instalada (2026-11-30, autorizada):** `/etc/httpd/conf.d/zz-bloquear-respaldos.conf`
   (copia en `deploy/apache/`). Verificado con archivos de prueba: `.bak`, `.php.bak_…`, `.old` y `.env`
   → 403; un `.txt` → 200; Dolibarr, apipos, wss, Socket.IO, erp-node y la app siguen igual.
2. Cambiar la contraseña del proveedor de facturación electrónica (hallazgo 2).
3. `erp-node.zip` (hallazgo 4) y los `.zip`/`.csv` que siguen publicados en Dolibarr
   (`custom/precios/vendor.zip`, `custom/integrospresta/vendor.zip`, `custom/nomina/v2.zip`,
   `custom/integrospos/ordencompra/orden_card_files.zip`, `custom/integrospresta/scripts/aa_shop_url_prueba.csv`):
   no tienen credenciales, pero exponen código; el equipo decide si se usan (p. ej. el
   controlador de impresión `servicePrinter/APD_459aEWM_e.zip` sí parece una descarga legítima).
