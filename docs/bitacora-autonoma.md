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
| Registros contables | Publicado | ver git log | Contabilidad › Registros contables: por movimiento y por cuenta, año fiscal, filtros, exportar. Totales iguales a SUM directo (8.611 movimientos de 2026, débito = crédito = 3.538.669.647,91). |

### Decisiones tomadas

- **Registros contables**: los totales del pie son de todo lo filtrado (integros sumaba solo la
  página); el saldo por cuenta es débito − crédito (integros sumaba los dos); la fecha se muestra
  tal cual (integros le sumaba un día); el detalle de una cuenta se abre en el panel lateral en vez
  de una subgrilla; los documentos enlazan a las fichas ya migradas (facturas de venta y de compra,
  terceros), los demás quedan como texto mientras se migran.

### Scripts SQL pendientes de correr (usuario)

### Sin publicar
