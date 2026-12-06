# Bitácora de trabajo autónomo

Trabajo hecho sin supervisión directa, con la autorización del 2026-12-06: se hace commit y se
publica solo si pasa `npm run check`, los comparadores contra integros dan cero diferencias y no
queda script SQL pendiente. Las decisiones de negocio se toman siguiendo a integros (corrigiendo sus
errores) y se anotan aquí para revisarlas.

## Tanda 1 (2026-12-06): contabilidad

Pedido: parametrización contable (periodicidad de impuestos, UVT/salario mínimo, actividades
económicas, actividades ICA, conceptos de retención, ReteICA por ciudad, PUC, plantillas contables,
bloqueos), registros contables, notas, comprobantes de egreso (listado y demás tipos), recibos de
caja (integrados a las facturas de venta), cierre fiscal y retenciones que me practicaron.

### Herramientas

- Banco de capturas con Chromium headless sobre una copia aislada de la base
  (`/home/opc/herramientas/capturas`, fuera del repositorio): permite revisar las pantallas antes
  de publicar sin tocar la base real.

### Avance

| Parte | Estado | Commit | Notas |
| --- | --- | --- | --- |
| Registros contables | Publicado | afffda8 | Contabilidad › Registros contables: por movimiento y por cuenta, año fiscal, filtros, exportar. Totales iguales a SUM directo (8.611 movimientos de 2026, débito = crédito = 3.538.669.647,91). |
| Información tributaria | Hecho, sin publicar (falta GRANT) | b059c0c (rama `tanda-contabilidad`) | Configuración › Información tributaria: periodicidad, UVT, salario mínimo, CIIU, actividades ICA, conceptos de retención, ReteICA por ciudad. Sonda con permisos de producción OK (`sql/diagnostico/probar-informacion-tributaria.mts`). |

### Decisiones tomadas

- **Registros contables**: los totales del pie son de todo lo filtrado (integros sumaba solo la
  página); el saldo por cuenta es débito − crédito (integros sumaba los dos); la fecha se muestra
  tal cual (integros le sumaba un día); el detalle de una cuenta se abre en el panel lateral en vez
  de una subgrilla; los documentos enlazan a las fichas ya migradas (facturas de venta y de compra,
  terceros), los demás quedan como texto mientras se migran.
- **Información tributaria**: va como pestaña de Configuración (en integros está en el menú
  Configuración, permiso `integros.configuracion.write`). El código CIIU no se repite (integros
  revisaba la descripción); los códigos ya repetidos (2219) se pueden editar sin cambiarles el
  código. No se borra un CIIU que tengan terceros, un ReteIVA que tengan terceros, un ReteICA que
  tengan facturas ni la última actividad ICA de una agrupación con tarifas por ciudad (integros
  borraba sin revisar). El total del SMMLV lo calcula el servidor. Las cuentas de los conceptos de
  retención se pueden editar en el formulario (integros las tenía comentadas y no había otra forma
  de ponerlas) y entran en la auditoría. La pestaña "Impuestos" (oculta en integros) no se porta.

### Scripts SQL pendientes de correr (usuario)

- `sql/2026-12-06_contabilidad-parametrizacion.sql` (en la rama `tanda-contabilidad`): GRANT de
  escritura sobre las tablas de la información tributaria (y, a medida que avance la tanda, del
  PUC, plantillas, notas y retenciones recibidas). Es un solo script acumulado e idempotente.

### Sin publicar

Lo que depende del script vive en la rama `tanda-contabilidad` (encima de `feat/tablero-inicio`),
para que publicar lo de solo lectura no arrastre pantallas que fallarían sin permisos. Cuando el
script esté corrido: unir la rama, correr `npm run check` y publicar.

- Información tributaria.
