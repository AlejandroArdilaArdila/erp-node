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

| Parte                          | Estado             | Commit                                                                            | Notas                                                                                                                                                                                                                                                                                                                          |
| ------------------------------ | ------------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Registros contables            | Publicado          | afffda8                                                                           | Contabilidad › Registros contables: por movimiento y por cuenta, año fiscal, filtros, exportar. Totales iguales a SUM directo (8.611 movimientos de 2026, débito = crédito = 3.538.669.647,91).                                                                                                                                |
| Información tributaria         | Publicado          | rama `tanda-contabilidad` («Configuración: información tributaria…»)              | Configuración › Información tributaria: periodicidad, UVT, salario mínimo, CIIU, actividades ICA, conceptos de retención, ReteICA por ciudad. Sonda con permisos de producción OK (`sql/diagnostico/probar-informacion-tributaria.mts`).                                                                                       |
| Plan de cuentas (PUC)          | Publicado          | rama `tanda-contabilidad` («feat(contabilidad): plan de cuentas y plantillas…»)   | Configuración › Plan de cuentas: listado, crear, editar, activar/inactivar, eliminar, con auditoría. Sonda OK (`probar-puc.mts`); lecturas verificadas con el usuario de producción.                                                                                                                                           |
| Plantillas contables           | Publicado          | rama `tanda-contabilidad` («feat(contabilidad): plan de cuentas y plantillas…»)   | Configuración › Plantillas contables: listado, líneas, clonar, eliminar, historial. Sonda OK (`probar-plantillas.mts`); lecturas verificadas con el usuario de producción.                                                                                                                                                     |
| Notas contables                | Publicado          | rama `tanda-contabilidad` («feat(contabilidad): notas contables»)                 | Contabilidad › Notas contables: listado, borrador con movimientos, validar (consecutivo y asiento), modificar, anular (asiento contrario si el mes está cerrado), clonar. Sonda OK (`probar-notas.mts`); lecturas verificadas con el usuario de producción.                                                                    |
| Cierre fiscal                  | Publicado          | rama `tanda-contabilidad` («feat(contabilidad): cierre fiscal»)                   | Contabilidad › Cierre fiscal: cuentas de utilidad/pérdida, vista previa (clases 4 a 7 por cuenta y tercero), generar la nota de cierre con su asiento (periodo 13), anular e historial. Sonda OK con permisos de producción (`probar-cierre-fiscal.mts`): 316 líneas, asiento cuadrado, clases 4 a 7 en cero.                  |
| Retenciones que me practicaron | Publicado (fase 1) | rama `tanda-contabilidad` («feat(contabilidad): retenciones que me practicaron…») | Contabilidad › Retenciones que me practicaron: conciliación registrado contra certificados (por periodo o año, resumen por estado), detalle, certificados con soporte, estado manual. Sonda OK con permisos de producción (`probar-retenciones.mts`). Consolidación, ajuste, Excel, solicitudes y tarjetas siguen en integros. |
| Comprobantes de egreso         | Publicado          | «Egresos: listado con grilla del servidor, ficha y anular borradores»             | Finanzas › Comprobantes de egreso: listado de todos los tipos con filtros y total, ficha con asiento, pago a proveedor, anular libres, anticipos, pagos simples y borradores. Lecturas verificadas con el usuario de producción.                                                                                               |
| Recibos de caja                | Publicado          | «Recibos de caja: listado, ficha, cobrar a un cliente y anular borradores»        | Finanzas › Recibos de caja: listado con filtros y total, ficha con asiento, cobrar a un cliente (Registrar pago de la factura de venta) y anular borradores. Lecturas verificadas con el usuario de producción.                                                                                                                |
| Cuentas por defecto            | No se porta        | —                                                                                 | En integros no tiene efecto en ningún cálculo (ver decisiones).                                                                                                                                                                                                                                                                |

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
- **Plan de cuentas**: base y porcentaje se muestran siempre (integros los ataba a ids fijos de
  grupo, distintos en cada empresa). Se aceptan códigos de 10 dígitos (la importación de integros
  ya los permitía). No se cambia el código de una cuenta en uso ni se borra una cuenta con hijas o
  usada en bancos, actividades, retenciones o parámetros (integros solo miraba movimientos y
  plantillas y dejaba referencias rotas): se ofrece inactivarla. La importación desde Excel del PUC
  queda para después (sigue en integros).
- **Plantillas contables**: clonar copia la forma de pago de cada línea (integros la perdía: 186 de
  365 líneas en la plantilla más usada la tienen); editar una línea no la deja igual a otra; agregar
  una línea para varios tipos de contribuyente es todo o nada; la cuenta debe existir en el PUC, salvo
  al editar una línea que ya tenía una cuenta inexistente (hay 18 líneas así en mercaboy, con 4
  cuentas); el detalle del historial se recorta para que quepa (integros perdía la fila al eliminar
  plantillas grandes); los cambios de líneas también marcan quién y cuándo modificó la plantilla.
  Editar una línea cambia un solo tipo de contribuyente (para otro, se agrega).
- **Notas contables**: primera versión sin movimientos de banco, cruces con facturas y anticipos,
  cargue desde Excel, soportes ni tipos de nota con numeración propia; una nota que los usaría
  (cuenta de un banco) o que ya los tiene se rechaza con un mensaje y se gestiona en integros. Las
  de cierre fiscal o consolidación de retenciones se ven pero se gestionan desde su origen.
  Correcciones: solo se guarda y se valida un borrador (integros reescribía validadas y revalidaba
  anuladas); una anulada no vuelve a borrador; la partida doble es exacta (integros ajustaba en
  silencio hasta $2); no hay débito y crédito en la misma línea; tercero, detalle y descripción
  obligatorios en el servidor; la cuenta debe estar activa y ser auxiliar; el consecutivo se toma
  bajo candado con el mes y año de la nota (integros usaba el día en que se validaba). Validar
  guarda antes el borrador. `armarConsecutivo` pasó a `@erp/dolibarr` para que contabilidad lo use
  sin importar facturación.
- **Comprobantes de egreso**: el listado muestra y filtra el tipo Libre (integros lo pintaba como
  "Anticipo"). "Gestionar otros" en esta tanda: pago a proveedor desde Egresos (el mismo formulario
  de compras) y anular borradores de cualquier tipo que dejó integros (no tienen banco ni asiento:
  solo cambian a anulado, con auditoría; los de Nómina y viáticos siguen bloqueados). Quedan en
  integros: validar o editar borradores, pagos con notas contables, saldos iniciales o cruces,
  anular egresos con esos cruces, el reembolso de nota crédito a cliente, y el PDF, correo y
  soportes. Observación: los anticipos que aplica erp-node no escriben `paiement_rel`, por lo que
  integros los sigue viendo con saldo completo; mientras convivan los dos sistemas, aplicar
  anticipos solo desde uno de ellos.
- **Recibos de caja**: la integración con las facturas de venta es el "Registrar pago" que ya
  existía (deja pago, recibo y asiento); desde Recibos se cobra a un cliente con ese mismo
  formulario, que ahora no exige factura de origen, usa máscara de moneda y tiene atajos. Se anulan
  aquí solo los borradores; anular o modificar recibos validados, anticipos, recibos libres,
  retenciones como líneas, PDF y correo siguen en integros. **Atención (usuario):** el cobro en
  producción necesita `INTEGROS_LICENCIA_NIT` en `tenants/mercaboy.env` (hoy no está, así que
  Registrar pago responde que la contabilidad no está habilitada); y no conviene anular en integros
  recibos de erp-node con descuento por pronto pago: integros solo revierte el cruce y deja vivos el
  pago principal y su banco.
- **Cierre fiscal**: se porta sin la pestaña de depreciaciones ni el PDF (siguen en integros; la
  validación de depreciaciones pendientes sí se hace). Correcciones a integros: escribir exige
  `integros.cierreFiscal.write` (integros no revisaba permisos); todo por entidad; un cierre en
  borrador que se cruza también impide otro; el resultado sale de las líneas redondeadas y la nota
  cuadra al centavo; la fecha de la nota siempre dentro del periodo (sin bloqueos integros dejaba la
  de hoy); las cuentas de utilidad y pérdida deben existir, estar activas y ser auxiliares, y cada
  una se usa según el signo del resultado; el consecutivo usa la fecha de la nota; los empleados
  (tipo_tercero 3 del libro, unas 300 líneas en 2026) conservan su tipo (integros los pasaba como
  la empresa con el mismo id); el periodo sugerido es el año siguiente al último cierre (integros
  sugería un mes); no hay «Modificar»: para rehacer se anula y se genera de nuevo. Anular con el
  periodo 13 cerrado se rechaza (hay que reabrirlo, como en integros). La nota de cierre no se
  gestiona desde Notas contables (mensaje según el origen de la nota). De paso, notas y cierre
  escriben la entidad del usuario (antes fija en 1).
- **Retenciones que me practicaron (fase 1)**: conciliación, detalle, certificados con soporte y
  estado manual. Se leen lo consolidado y la última solicitud, pero consolidar, ajustar, cargar
  desde Excel, pedir certificados por correo y las tarjetas siguen en integros. Los soportes van en
  la misma carpeta de integros (`documents/integros/retenciones_certificados/<id>`), con índice en
  llx_ecm_files. Correcciones a integros: todo por la entidad del usuario; montos exactos; el agente
  y el municipio deben existir; el periodo del estado manual se valida según el tipo y la
  periodicidad (integros aceptaba cualquier «B9»); en la vista por año solo se marca el estado de
  filas cuya clave es la misma que por periodo (renta, ICA anual, saldo inicial), porque si no el
  estado quedaba en una clave que la vista por periodo no lee; el soporte se valida por su contenido;
  la carpeta del soporte solo se borra si el certificado existía. En mercaboy no hay retenciones
  registradas en 2026 ni certificados: la sonda y las capturas usan movimientos de prueba en copias.
- **Cuentas por defecto**: no se porta; en integros la pantalla guarda valores que ningún cálculo
  usa. Si se necesitan, las cuentas salen de las plantillas y del PUC.
- **Observación de datos**: en mercaboy los grupos de cuenta (c_accounting_category) se ven
  extraños (p. ej. CAJA con "Imp Bebidas azucaradas"); integros muestra lo mismo, es tema de datos.

### Scripts SQL

- `sql/2026-12-06_contabilidad-parametrizacion.sql`: corrido por el usuario el 2026-12-06 (GRANT
  verificados en producción).

### Publicación de la tanda

El 2026-12-06 se unió `tanda-contabilidad` a `feat/tablero-inicio`, pasó `npm run check` (3148
unitarias y 351 e2e) y se publicó: información tributaria, plan de cuentas, plantillas, notas
contables, cierre fiscal y retenciones que me practicaron. Las rutas nuevas responden.

**Pendiente (usuario):** `INTEGROS_LICENCIA_NIT` en `tenants/mercaboy.env` debe ser igual al
`CODLICENCE` activo de integros (el NIT de la empresa, `MAIN_INFO_SIREN`); el valor guardado no
coincide, así que Registrar pago y el cobro de Recibos de caja siguen sin contabilidad. Corregirlo
y reiniciar `erp-node-mercaboy`.

## Tanda 2 (2026-12-07): tablas Syncfusion y retenciones fase 2

Pedido: toda tabla con la grilla Syncfusion y su paquete completo (presentación, filtros, atajos de
teclado); después, retenciones que me practicaron fase 2.

### Avance

| Parte                                         | Estado                                           | Notas                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tablas Syncfusion                             | Publicado (e70e8cc)                              | 46 pantallas convertidas; ningún `<table>` queda en `apps/web`. Cambios de letras y de comportamiento en `docs/pendientes-equipo.md` («todas las tablas con la grilla Syncfusion»). Revisadas 28 pantallas en el banco de capturas sin errores ni saltos de página.                                                                                                                        |
| Retenciones: consolidar (fase 2a)             | Publicado (2c99766)                              | Contabilidad › Retenciones › Consolidar: configuración (cuentas y terceros destino, manejo sin certificado, periodos de ICA), disponibles por declaración, consolidar con nota contable validada y asiento, historial, detalle y anular. Sonda OK en copia (`probar-retenciones-consolidacion.mts`). Sonda OK con los permisos de producción el 2026-12-07.                                |
| Retenciones: ajuste y cargue Excel (fase 2b)  | Publicado                                        | Panel de la fila › J ajustar diferencia (nota contable validada con asiento); barra › X cargar certificados de Excel/CSV con vista previa y plantilla. Probado en copia: cargue de 2 certificados y ajuste que deja la fila conciliada. Sonda `probar-retenciones-fase2b.mts` OK con usuario limitado.                                                                                     |
| Retenciones: solicitudes por correo (fase 2b) | Publicado (442f99d)                              | Barra › S pedir certificados (dos pasos: filas y correos) y pestaña Solicitudes con el historial. El usuario corrió `sql/2026-12-07_retenciones-solicitudes.sql` el 2026-12-07 (GRANT verificado); se unió la rama, pasó `npm run check` (3184 unitarias, 351 e2e) y se publicó.                                                                                                           |
| Notas con movimiento de banco (fase 2c-1)     | Publicado                                        | Validar deja llx_bank + bank_url por línea en un banco conciliable; modificar/anular los borran (mes cerrado: contrario de hoy). Banco por línea cuando la cuenta es compartida. Comparador `comparar-notas-banco.mts` idéntico a integros. Sin GRANT nuevo.                                                                                                                               |
| Retenciones: tarjetas (fase 2c-2)             | Publicado (c21b6da, unión 5951f44)               | Redes, cargue de liquidaciones con mapeo de columnas, notas por mes o día, pendientes, historial y anular. Comparador idéntico a integros. GRANT corrido por el usuario el 2026-12-07. Se enciende en la configuración de la consolidación (J).                                                                                                                                            |
| Cierre fiscal: depreciaciones                 | En rama `depreciaciones` (4b37bb2), espera GRANT | Pestaña Depreciaciones del cierre fiscal: cuotas hasta el año, historial por año y por activo, cronograma en panel con contabilizar/revertir cuota y unidades por producción. Comparador `comparar-depreciaciones.mts` idéntico a integros (salvo correcciones). `npm run check` (3249 unitarias, 351 e2e) y web (131) OK. Falta que el usuario corra `sql/2026-12-07_depreciaciones.sql`. |

### Decisiones tomadas

- **Grillas**: con una grilla en pantalla se selecciona sola la primera fila solo si está visible y
  fuera de un panel lateral (Syncfusion enfocaba la fila y la página saltaba; en un panel el foco
  inicial es del formulario). Las teclas de grilla no se disparan escribiendo en un select o combo.
- **Consolidación (corrige integros)**: montos exactos en centavos (integros sumaba en float); lo
  disponible se relee dentro de la transacción bajo el candado del consecutivo de notas, así dos
  consolidaciones simultáneas no usan la misma retención; la nota se marca
  `consolidacion_retenciones` antes del asiento, para que el asiento no vuelva a contarse como
  registrado; la fecha no puede ser anterior al periodo declarado; la cuenta destino debe ser
  auxiliar y activa y el tercero existir; las líneas por debajo de 0,50 no se ofrecen; anular anula
  la nota (con asiento contrario si el mes está cerrado) y libera los montos. Con máscara de
  consecutivo por tipo de nota se pide consolidar en integros (no se adivina la máscara).

### Scripts SQL

- `sql/2026-12-07_retenciones-consolidacion.sql`: corrido por el usuario el 2026-12-07 (GRANT
  verificados en producción). Se unió `retenciones-fase2`, pasó `npm run check` (3163 unitarias y
  351 e2e) y se publicó.

### Fase 2b (2026-12-07)

- Se extrajo `NotasGeneradasService` (numeración + crear, validar, marcar tipo y asentar una nota
  generada) de la consolidación; el ajuste lo reutiliza con `tipo_nota = ajuste_retenciones`.
- Correcciones a integros en `docs/pendientes-equipo.md` («Retenciones que me practicaron, fase
  2b»). `npm run check` pasó (3183 unitarias, 351 e2e); pruebas web 131; banco de capturas sin
  errores (copia `mercaboy_prueba_capturas` borrada al terminar).

## Tanda 3 (2026-12-07, noche): facturas de venta, precios, XML DIAN y cotizaciones

Pedido: `/home/opc/herramientas/tareas-noche.md` (siete tareas, en orden).

### Avance

| Tarea                                                    | Estado                                                        | Notas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Venta: pestañas en el contenedor superior             | Publicado (e09bc2e, unión 329e7a6)                            | Igual que la ficha de compra: `nav` de pestañas dentro de la cabecera y panel que se desplaza solo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2. Venta y compra: grillas completas en las fichas       | Publicado (e09bc2e, unión 329e7a6)                            | Documentos relacionados en grilla (`DocumentosRelacionados`), doble clic / Ctrl+Enter abren producto, tercero o documento, líneas de compra paginadas. Se corrigió la ventana /v/facturas-proveedor, que mostraba las grillas sin estilos de Syncfusion. `npm run check` (3219 unitarias, 351 e2e) y web (131) OK; revisado en el banco de capturas.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 3. Venta: notas crédito desde la factura                 | Publicado (85fdc33, unión e209253)                            | Botón Nota crédito (D) con panel: cantidades por línea, bodega, motivo; crea y valida (consecutivo, devolución de inventario, asiento, cruce con lo pendiente, JSON DIAN). Correcciones y decisiones en `docs/pendientes-equipo.md`. Necesita `sql/2026-12-07_notas-credito-venta.sql`: `erp_node` no tiene EXECUTE sobre 4 funciones del JSON DIAN (también las usa la venta nativa del POS: revisar). Sonda `probar-notas-credito-venta.mts` OK con permisos de producción + script; check 3222/351 OK. Al correr el script: unir la rama, `npm run build`, recargar pm2 y publicar la web. **2026-12-07:** el usuario corrió el script; unión con conflictos de solo agregados (pestaña Recibos y pendientes-equipo), check 3242/351 OK, sonda OK otra vez con permisos de producción (JSON DIAN preparado), API recargada y web publicada. |
| 4. Venta: recibos de caja desde la factura               | Publicado (0bcce2a, unión 0588d57)                            | Pestaña «Recibos de caja» con grilla (aplicado a la factura, estado), ficha del recibo debajo o en `/v/recibos/:id` (ficha extraída a `FichaRecibo`), P registra pago. Anular recibos validados sigue en integros (revierte banco, pagos y asiento; queda anotado). Solo lectura nueva: sin GRANT. Check 3220/351 OK; revisado en el banco con recibos de prueba en la copia.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 5. Productos: precios (manual y al registrar una compra) | Publicado (7575eb9, unión 003c810)                            | El cambio manual ya existía (pestaña Precios del producto). Nueva pantalla Productos › Precios: propuestas de las compras y cambios manuales; confirmar (precio propuesto o corregido), descartar, etiquetado; botón «Cambios de precio» (R) en la factura de proveedor. Correcciones en `docs/pendientes-equipo.md`. Sonda `probar-cambios-precio.mts` OK con permisos de producción (sin GRANT). Check 3226/351 OK; revisado en el banco.                                                                                                                                                                                                                                                                                                                                                                                                    |
| 6. Compras: factura de proveedor desde el XML de la DIAN | Publicado (64ae6cb, unión 67040f7)                            | Panel «Cargar XML» (X) en Facturas de proveedor: XML o ZIP, proveedor por NIT, duplicadas por número y CUFE, producto por homologación / ref. del proveedor / referencia / código de barras, elegir otro, línea libre o no cargar; crea el borrador y abre su ficha. `npm install fast-xml-parser` quedó **sin aprobar**: se escribió un lector XML/ZIP mínimo con tests (sin DOCTYPE, tope al descomprimir). Sin GRANT (guardar homologaciones queda en integros). Sonda `probar-cargue-xml-compra.mts` OK con permisos de producción; check 3236/351 OK; probado en el banco (subida, error por plantilla contable con borrado del borrador, creación).                                                                                                                                                                                      |
| 7. Ventas: presupuestos / cotizaciones                   | Etapa A publicada (0aaa9a0, unión 1825034); etapa B pendiente | Ventas › Presupuestos: listado del servidor (filtros, totales, exportar, «vencido») y ficha en panel o `/v/presupuestos/:id` (líneas, facturas, notas); permiso `propale.lire` y filtro por comercial como Dolibarr. Solo lectura: sin GRANT. Las «cotizaciones» del POS son facturas borrador (ya portadas para apipos). En mercaboy `llx_propal` está vacía: la etapa B (crear/editar, validar, cerrar, facturar, PDF) **no se empezó**; necesita GRANT de escritura sobre `llx_propal`, `llx_propaldet`, `llx_propal_extrafields` y `llx_element_element`; queda en `docs/pendientes-equipo.md`. Check 3239/351 OK; probado en el banco con 2 presupuestos de prueba en la copia.                                                                                                                                                           |

**Cierre de la noche (2026-12-07):** tareas 1, 2, 4, 5 y 6 publicadas; 7 publicada en su etapa A. Esperan al usuario: la rama `ventas-notas-credito` (correr `sql/2026-12-07_notas-credito-venta.sql`; `erp_node` tampoco tiene EXECUTE sobre las 4 funciones del JSON DIAN que usa la venta nativa del POS) y la rama `depreciaciones` (`sql/2026-12-07_depreciaciones.sql`). `npm install fast-xml-parser fflate` quedó sin aprobar: la tarea 6 usa un lector propio. Copias de prueba borradas al terminar.

**Notas crédito publicadas (2026-12-07):** con el GRANT aplicado se unió `ventas-notas-credito` (e209253). Sigue esperando la rama `depreciaciones`. Revisado: ninguna venta ni nota quedó sin JSON DIAN (`llx_erp_tareas_factura` vacía, el POS sigue en apipos porque `/etc/httpd/erp-node/activo/` está vacío, y las 278 facturas desde el 2026-11-30 tienen su transacción DIAN). Encontrado: `erp_node` tampoco tiene EXECUTE sobre `fn_pos_stock_cant` ni `fn_pos_resolver_bodega`; script `sql/2026-12-07_venta-nativa-funciones.sql`, corrido por el usuario el 2026-12-07: `erp_node` tiene ya EXECUTE sobre todas las funciones `fn_*` que llama el código y `verificar-ventas-nativas.mts` corre sin graves ni avisos.

**Depreciaciones publicadas (2026-12-07):** el usuario corrió `sql/2026-12-07_depreciaciones.sql` (GRANT verificado); unión `4aedc43` (conflicto de solo agregados en pendientes-equipo), check 3272/351 OK, comparador `comparar-depreciaciones.mts` OK contra integros con permisos de producción, copias borradas, API recargada y web publicada. No quedan ramas esperando GRANT.

**Cargue XML con fast-xml-parser (2026-12-07):** a pedido del usuario, tras instalar la librería (ddebf1e), `leerXml` usa fast-xml-parser (8d991c5); el ZIP sigue con zlib y tope. Check 3272/351 OK, sonda `probar-cargue-xml-compra.mts` OK con permisos de producción, API recargada (la web no cambia).

**Presupuestos etapa B (2026-12-07):** rama `presupuestos-edicion` (e7a9cd0, 48e85cb), **sin unir**: espera que el usuario corra `sql/2026-12-07_presupuestos-escrituras.sql` (INSERT/UPDATE/DELETE en `llx_propal` y `llx_propaldet`; DELETE en sus extrafields, `llx_element_contact` y `llx_categorie_propal`). Nuevo presupuesto (N) en el listado; en la ficha agregar producto (A), cambiar/quitar líneas, modificar la cabecera (M), validar (D, `mod_propale_marbre`), volver a borrador (B) y eliminar (X), con la auditoría de integros (eventos «Cotización X …» y `llx_integros_auditoria_cambios`). Corrige integros: precio mínimo al editar, conserva el precio con IVA al editar sin precio, no valida sin líneas, no elimina con facturas o pedidos (en `docs/pendientes-equipo.md`). Comparador `comparar-presupuestos.mts` con permisos de producción + script: 26 operaciones, cero diferencias (3 ESPERADAS). Check 3291/351 OK; probado en el banco (crear, agregar línea, validar → PR2612-0001). Copias borradas. Al correr el script: unir, `npm run build`, recargar pm2 y publicar la web. Etapa C pendiente: cerrar firmado/no firmado (crea pedido y envía correo en integros), facturar, reabrir, PDF y correo.

**Presupuestos etapa B publicada (2026-12-07):** el usuario corrió `sql/2026-12-07_presupuestos-escrituras.sql` (GRANT verificado); unión `4829cad` sin conflictos, check 3291/351 OK, comparador `comparar-presupuestos.mts` con permisos de producción: cero diferencias. Copias borradas, API recargada y web publicada. Sigue pendiente la etapa C (cerrar, facturar, reabrir, PDF, correo).

**Presupuestos etapa C1 (2026-12-07):** la etapa C se partió en C1 (cerrar, facturado, reabrir), C2 (PDF cyan y correo) y C3 (factura desde el presupuesto). Rama `presupuestos-cierre` (0f3926a, b44fb4c), **sin unir**: espera que el usuario corra `sql/2026-12-07_presupuestos-cierre.sql` (INSERT en `llx_commande_extrafields`; lo demás ya estaba concedido). En la ficha: F cierra como firmado o no firmado con nota (firmado marca al tercero como cliente y crea el pedido de venta como el trigger `propalCloseSigned` de integros, con su auditoría; no crea otro si ya tiene), Z clasifica facturado, O reabre. Sin correo (integros solo avisa en la firma pública). Corrige integros: si el pedido no se crea, el cierre no se hace (integros lo deja firmado con un aviso en la nota). El pedido vive en el dominio pedidos (`PedidoDesdePresupuestoService`) y el controlador se lo pasa al cierre, para no crear un ciclo entre módulos; las piezas comunes de la auditoría de ventas pasaron a `@erp/dolibarr`. Comparador con permisos de producción + script: 32 operaciones, cero diferencias (incluye pedido, líneas, extras, vínculo y tercero). Check 3300/351 OK; probado en el banco (cerrar firmado → pedido (PROV1)). Copias y worktree borrados. Al correr el script: unir, `npm run build`, recargar pm2 y publicar la web.

**Presupuestos etapa C1 publicada (2026-12-07):** el usuario corrió `sql/2026-12-07_presupuestos-cierre.sql` (GRANT verificado); unión `3a5c02c` sin conflictos, check 3300/351 OK, comparador `comparar-presupuestos.mts` con permisos de producción: cero diferencias. Copias borradas, API recargada y web publicada. Pendientes: C2 (PDF cyan y correo) y C3 (factura desde el presupuesto).

**Presupuestos etapa C2 publicada (2026-12-07):**

- **Rama:** `presupuestos-pdf-correo` (0dff282), unida en `37d3de1`. No hacía falta un GRANT nuevo.
- **PDF:** P en la ficha. Usa el modelo `cotizacion_simple`, que eligió el usuario en lugar de cyan.
- **Correo:** E en la ficha, solo para validado o firmado.
  - Usa la plantilla `propal_send` con las variables de Dolibarr y de integros. Esto incluye el enlace de firma en línea, que lleva el `securekey` (nunca se muestra).
  - Lleva el PDF adjunto.
  - Registra el evento `AC_PROPAL_SENTBYMAIL` y la auditoría.
  - El correo sale fuera de la transacción.
- **Variable nueva `DOLIBARR_URL_PUBLICA`:** tomada del `conf.php` de Dolibarr sin mostrarla. Quedó en `.env` y en `tenants/mercaboy.env`, que es el que lee el proceso de producción.
- **Corrige integros:**
  - Solo acepta contactos del cliente.
  - Conserva los saltos de la descripción en el PDF.
- **Corrige erp-node:** la hora de la auditoría ahora sale con AM/PM, como `dayhour`. Esto vale para presupuestos y facturas de proveedor.
- **Comparador:** 37 operaciones con permisos de producción y cero diferencias. Compara el contenido del PDF, el asunto y el mensaje del correo, el evento con sus `email_*` y recursos, y la auditoría.
- **Verificación:** el check pasó (3329 unitarias y 351 e2e). Las copias se borraron. La API se recargó, `health/ready` responde OK y la web está publicada.
- **Queda pendiente:** la etapa C3 (la factura desde el presupuesto).

**Presupuestos etapa C3 publicada (2026-12-07):**

- **Rama:** `presupuestos-factura` (5f2be86), unida en `7205fa8`. No hacía falta un GRANT nuevo: las tablas de factura ya tenían permiso por las ventas del POS (el comparador corre con el usuario limitado).
- **Crear factura:** C en la ficha, solo con el presupuesto firmado, facturable y con permiso «Crear facturas». Crea una factura estándar al 100 % en borrador, como `custom/integros/facture/card.php` con `origin=propal`.
  - Formulario: fecha (sin pasar de hoy), condición, cuenta (fija si viene del presupuesto o del cliente), tipo de factura, CIIU, contacto, notas y las líneas a facturar (T marca o desmarca todas; G o Ctrl+S crea).
  - Graba la cabecera, las líneas, los extras (incluye `metodoPago`, `ciiu_aplicado` y `contacto`), el vínculo y la auditoría `BILL_CREATE` (evento `AC_BILL_MODIFY` y fila en `facturas_cliente`). Al terminar abre `/v/facturas/<id>`.
  - Validar la factura (DIAN) sigue en Dolibarr.
- **Corrige integros:** solo contactos del cliente; pide al menos una línea.
- **Corrige erp-node:** en la auditoría, las etiquetas de columnas de ventas (`integrosAuditoriaEtiquetaColumna`) y los extras fecha / fecha-hora.
- **Refactor:** la foto de auditoría de facturas y `vencimientoPago` pasan a `@erp/dolibarr` (facturación no puede importar compras).
- **Desvíos** (en pendientes): no hay anticipo, porcentaje ni situación; con precio por almacén o centros de costo, rechaza y manda a Dolibarr; no genera el PDF.
- **Comparador:** `comparar-presupuestos.mts` con 41 operaciones y cero diferencias. `comparar-facturas-proveedor.mts` también da cero diferencias tras el refactor.
- **Verificación:** el check pasó (3353 unitarias y 351 e2e). Las copias se borraron. La API se recargó, `health/ready` responde OK y la web está publicada.
- **Presupuestos terminados:** se completaron las etapas A, B, C1, C2 y C3.

**PDF de la nota contable y del cierre fiscal publicado (2026-12-07):**

- **Rama:** `nota-contable-pdf` (40f2c6f), unida en `8c2e8cb`. Solo lee: no hace falta GRANT.
- **Qué hace:** porta el `dowloadPdf` tipo 3 de integros (`Documentos::descargarDocumento`), que sirve para la nota y para el cierre.
  - Nota: P en la ficha. Elige carta u oficio, 1 o 2 copias y las columnas Detalle y Cuenta.
  - Cierre: I en el historial, sobre el cierre seleccionado.
- **Maquetación:** `LienzoTcpdf` (`@erp/dolibarr`) maqueta como TCPDF y pdfkit pinta el resultado.
  - Usa los anchos de la Helvetica de TCPDF y corta las líneas como `getNumLines`.
  - Sigue sus márgenes y su salto de página.
  - Calcula el alto de la celda HTML con vectores medidos en TCPDF.
- **Corrige integros:**
  - Busca el asiento por `doc_type` y `piece_num`, no solo por la ref.
  - Ordena las líneas por `rowid`.
  - Dibuja la última línea de la celda más alta.
  - Pone la ref y la fecha de la segunda copia en su propia cabecera.
- **Comparador:** `comparar-nota-contable-pdf.mts` corre el `Documentos` real con un TCPDF que anota cada celda. Compara 8 casos, entre ellos un cierre de 320 líneas en 11 páginas, el borrador y las dos copias. Da cero diferencias.
- **Verificación:** el check pasó (3381 unitarias y 351 e2e). La copia se borró. La API se recargó, `health/ready` responde OK y la web está publicada.

**Importar y exportar el PUC en Excel publicado (2026-12-07):**

- **Rama:** `puc-importacion` (7e689ac), unida en `88eef2d`. No hace falta GRANT: `cuentas_contables` y la auditoría ya tenían INSERT, UPDATE y DELETE.
- **Qué hace:** porta el asistente de `puc_conf.php` y `api_integrosconf::cargarArchivo`. En el plan de cuentas, X exporta y M abre el asistente.
  - Solo auxiliares: revisa el archivo, crea los padres que faltan (D), ajusta tarifa y base y, si se marca, cambia los nombres.
  - Reemplazo completo con la plantilla de 15 columnas, tras confirmar.
- **Error real de integros:** en mercaboy el `TRUNCATE` del reemplazo falla por la llave de `llx_formatos_exogenas` y, como no lo revisa, duplica todo el plan. erp-node reemplaza dentro de la transacción y conserva los rowid.
- **Corrige integros:** lo documentado en pendientes, entre otras cosas que el servidor revisa de nuevo y que el reemplazo no deja sin cuenta lo que está en uso.
- **Comparador:** `comparar-puc-importacion.mts` corre el código real de integros con 6 casos. Da cero diferencias.
- **Verificación:** el check pasó (3400 unitarias y 351 e2e). Se probó en la copia de capturas: revisar, crear dos padres e importar. La API se recargó, `health/ready` responde OK y la web está publicada.
- **Pendiente:** el usuario debe borrar la copia `mercaboy_prueba_capturas`, porque el clasificador no dejó hacer el DROP.

**Activos fijos en rama, espera GRANT (2026-12-07):**

- **Rama:** `activos-fijos` (4336889). Sin unir ni publicar hasta que el usuario corra `sql/2026-12-07_activos-fijos.sql`, que da INSERT y UPDATE al activo e INSERT y DELETE al cronograma.
- **Qué hace:** porta `activosfijos_list.php` y `saveActivoSF`.
  - Nueva pestaña Contabilidad → Activos fijos: lista con la depreciación contabilizada y el valor en libros.
  - **N** crea un activo. La ficha se abre en un panel con su cronograma.
  - El cronograma se calcula al guardar, con los cuatro métodos.
- **Corrige integros:**
  - La última cuota absorbe el residuo del redondeo (integros dejaba centavos sin depreciar).
  - Todo se valida antes de escribir y va en una transacción.
  - Con cuotas contabilizadas o unidades registradas no se cambia lo que define el cronograma.
  - El cronograma lleva la entidad del usuario (integros dejaba 0).
  - Solo se aceptan cuentas imputables.
  - La referencia se toma bajo candado.
- **Comparador:** `comparar-activos-fijos.mts` corre el `saveActivoSF` real en 7 pasos. Da cero diferencias, salvo las correcciones.
- **Verificación:**
  - El check pasó (3415 unitarias y 351 e2e).
  - En la copia de capturas se creó AF1226-0000001 desde la pantalla, con sus 37 cuotas.
- **Pendiente del usuario:**
  - Correr el GRANT.
  - Configurar `INTEGROS_ACTIVOSFIJOS_MASCARA`: mercaboy no la tiene y sin ella no se crean activos, ni en integros.
  - Borrar `mercaboy_prueba_capturas`.
- **Siguen en integros:** inmuebles, vehículos y pólizas.

**Activos fijos publicados (2026-12-07):** el usuario corrió `sql/2026-12-07_activos-fijos.sql` (verificado en information_schema). Rama `activos-fijos` unida (0230491); API recargada (health ok) y web publicada. Falta que el usuario configure `INTEGROS_ACTIVOSFIJOS_MASCARA` para poder crear activos.

**Inmuebles, vehículos y pólizas en rama, esperan GRANT (2026-12-07):**

- **Rama:** `activos-registros` (5a4bb48). Sin unir ni publicar hasta que el usuario corra `sql/2026-12-07_activos-registros.sql` (INSERT y UPDATE en las tres tablas).
- **Qué hace:** porta `listInmuebles.js`, `listVehiculos.js` y `listPolizas.js`. Activos fijos tiene ahora sub-pestañas Activos, Inmuebles, Vehículos y Pólizas, cada una con su permiso de integros.
- **Corrige integros:** vehículo sin modelo (fallaba), fechas vacías guardadas como hoy, póliza sin vigencia, registros repetidos, editar un id inexistente.
- **Comparador:** `comparar-activos-registros.mts`, cero diferencias salvo las correcciones.
- **Verificación:** check (3423 unitarias, 351 e2e); en la copia de capturas se crearon un vehículo y una póliza desde la pantalla.

**Inmuebles, vehículos y pólizas publicados (2026-12-07):** el usuario corrió `sql/2026-12-07_activos-registros.sql` (verificado en information_schema). Rama `activos-registros` unida (b27909d); API recargada (health ok, rutas nuevas responden 401 sin sesión) y web publicada.

**Punto de venta: aperturas y cierres publicados (2026-12-07):**

- **Pedido:** «sigue con lo pendiente de la migración». Contabilidad ya estaba completa. Siguen «en
  migración» Pedidos, Punto de venta, Bodega, Gastos, Nómina, Tiempo, Agenda e Informes.
  - Pedidos se dejó: mercaboy no tiene ningún pedido de venta ni preorden.
  - Se eligió Punto de venta, el backend de integrospos y lo más usado de lo que falta.
- **Etapas de Aperturas y cierres:**
  - P1, consulta: hecha.
  - P2, el cuadre (guardar, cerrar y reabrir): pendiente; necesitará GRANT.
  - P3, los PDF: pendiente.
- **Rama:** `pos-aperturas-cierres` (8b1c975), unida en `63c553e`. Sin GRANT: `erp_node` tiene SELECT
  en toda la base.
- **Qué hace:** la página Punto de venta tiene ahora la pestaña Aperturas y cierres (permiso
  `integrospos.aperturas.read`).
  - Grilla de cajero y día, con las sesiones del día debajo.
  - Clic o Enter en una sesión abre el informe de cierre en un panel. Es el informe ya portado para
    el POS.
  - Q consulta el rango de fechas.
- **Corrige integros** (tabla en pendientes):
  - Solo cuentan las facturas validadas o pagadas.
  - Entradas, salidas y notas crédito se toman por la apertura (`fk_apertura`).
  - El día queda abierto si alguna sesión lo está.
  - Sin filas repetidas y sin fechas armadas dentro del SQL.
- **Comparador:** `comparar-aperturas-cierres.mts` contra el `getCierres` real. Da cero diferencias y
  10 esperadas. La copia se borró.
- **Verificación:**
  - Check: 3430 unitarias y 351 e2e. Web: 131 pruebas.
  - API recargada: `health/ready` responde ok y la ruta nueva da 401 sin sesión.
  - Web publicada.
  - No se revisó en el banco de capturas, para no dejar una copia que el clasificador no deja borrar.

**Punto de venta: cuadre de caja (P2) en rama, espera GRANT (2026-12-08):**

- **Pedido:** «revisar en qué vamos y continuar». Seguía P2 de Aperturas y cierres.
- **Rama:** `pos-cuadre`. Sin unir ni publicar hasta que el usuario corra `sql/2026-12-07_pos-cuadre.sql`
  (INSERT en `llx_integrospos_cuadre_log`; el resto de permisos ya estaba).
- **Qué hace:** el panel de la sesión muestra su cuadre (grilla por medio de pago con sistema,
  contado y diferencia), guardar, cerrar y reabrir, el historial y las facturas que llegaron después
  del cuadre. La grilla de sesiones tiene la columna «Cuadre».
- **Decisiones:**
  - Guardar y cerrar piden «Crear cierres» (`cierre.write`); en mercaboy lo tienen todos los que ven
    aperturas. Reabrir pide `reabrirCuadre.write`, como integros.
  - Historial y auditoría en hora local (integros: UTC). «Facturas después del cuadre» pasa la
    referencia a UTC, porque `fechas` la llena MySQL en UTC.
  - Cerrar con lo escrito guarda y cierra en una transacción (integros: dos llamadas).
  - No se cuadra una caja abierta (409); medios con el nombre de la cuenta; sin repetidos.
- **Comparador:** `comparar-cuadre-caja.mts` contra la `CierresApi` real: cero diferencias, dos
  esperadas. Las copias se borraron.
- **Verificación:** check (3456 unitarias, 351 e2e); web 131 pruebas; build de la web en el
  scratchpad sin errores.
  - Revisado en el banco de capturas (API y web de la rama, sin tocar `dist/`): en la sesión 14 se
    cambió el efectivo, se guardó y el historial mostró la fila en hora local. Ajuste: el efectivo y
    los medios con movimiento van primero (a3015a3).
  - La copia `mercaboy_prueba_capturas` sigue creada (ya estaba): bórrela cuando quiera.

**Cuadre de caja publicado (2026-12-08):** el usuario corrió `sql/2026-12-07_pos-cuadre.sql`
(verificado en information_schema: INSERT de erp_node en `llx_integrospos_cuadre_log`). Rama
`pos-cuadre` unida (25a35cb); API recargada (health y health/ready ok, la ruta del cuadre da 401 sin
sesión) y web publicada. Sigue P3: los PDF del cierre.

**Punto de venta: PDF del cierre de caja (P3, 2026-12-08):**

- **Pedido:** «sigue con P3, los PDF del cierre».
- **Qué hace:** PDF por sesión (panel, P) y por cajero y día, agrupado (U) o una hoja por sesión
  (D), como `downloadPdfFilaDB` y `downloadPdfFilaAgrupadoDB`, con el diseño de `PDFexport`.
- **Decisiones:**
  - pdfkit con DejaVu Sans (la fuente de integros), imitando Cell/MultiCell de TCPDF en mm: mismo
    texto en la misma hoja y altura. No se usó `LienzoTcpdf` (solo Helvetica, sin ✓ ⚠ →).
  - Corrige integros (tabla en pendientes-equipo): pendientes del POS verificados contra el ERP;
    solo facturas validadas o pagadas; el día agrupado evalúa la validez y el cuadre, suma
    impuestos y no muestra $0 de contado vacío; sesiones del día por rango con parámetros.
  - Sin portar (quedan en pendientes): el informe del rango (`downloadPdf` con el resumen general),
    el modo «comparar POS y ERP» (`PDF_COMPARAR_POS_ERP`, apagado) y los PDF con datos del POS,
    ocultos en la pantalla.
- **Comparador:** `comparar-cierre-pdf.mts` registra cada celda del PDF real de integros (subclase
  de `PDFexport`) con su hoja y altura: cero diferencias, dos esperadas. Copia borrada.
- **Verificación:** check (3473 unitarias, 351 e2e); web 131 pruebas; build de la web en el
  scratchpad sin errores. PDF revisados como imagen (pdf.js en el scratchpad), con el logo real.
- **Sin script SQL:** solo lee; el comparador corre con el usuario MySQL limitado.
- **Estado:** unido en `feat/tablero-inicio` (0ba6715). Sin publicar: el clasificador de permisos negó
  los pasos de `publicarCambios` (build, restorecon y recarga de pm2). Falta que el usuario publique.

**PDF del cierre publicado (2026-12-08):** con la autorización del usuario se corrieron los pasos de
`publicarCambios`: API recargada (health ok, la ruta del PDF da 401 sin sesión) y web publicada.

**Punto de venta: informe de cierres del rango (P3, 2026-12-08):**

- **Pedido:** «sigue con el informe de cierres por rango».
- **Qué hace:** `downloadPdf` de integros. Abre con el resumen general de ventas y sigue en uno de
  dos modos:
  - comprimido (I): un bloque por cajero y día;
  - detallado (O): una hoja por sesión, la misma del PDF de la sesión.
  - Cubre el rango consultado, o solo las cajas que muestra la tabla con filtros.
- **Decisiones:**
  - POST `pdf-rango` con los ids de la tabla filtrada; la pestaña se abre antes para que el
    navegador no la bloquee.
  - El detallado usa los datos del ERP: integros usaba los del POS y la hoja no era la del botón de
    la fila.
  - No se ofrecen las casillas de tipos: integros no las usaba en el detallado.
  - Correcciones del comprimido: la base del día es la suma de las bases y el estado es «Abierto»
    si alguna caja lo está.
  - Tabla de correcciones en pendientes-equipo.
- **Comparador:** `comparar-cierre-pdf.mts` amplía el banco PHP con `downloadPdf`.
  - El comprimido de noviembre es igual y el detallado de diciembre también (6 sesiones, 17 hojas).
  - Esperadas: la base sumada y el rango vacío.
  - En total: 0 diferencias y 4 esperadas. Copia borrada.
- **Verificación:**
  - check: 3478 unitarias y 351 e2e.
  - Web: 131 pruebas; build en el scratchpad sin errores.
  - PDF de muestra revisado como imagen.
- **Sin script SQL:** solo lee.
- **Estado:** unido en `feat/tablero-inicio` (ea927f1). Sin publicar: el clasificador de permisos negó
  los pasos de `publicarCambios`. Falta la autorización del usuario.

**Informe del rango publicado (2026-12-08):** con la autorización del usuario se corrieron los pasos

de `publicarCambios`: API recargada (health ok; `pdf-rango` da 403 sin la cabecera web y 401 sin

sesión) y web publicada.

**Factura de venta: grillas con desplazamiento propio y nota crédito en pestaña (2026-12-08):**

- **Pedido:** que la grilla de ítems de la factura y la de movimientos contables tengan su propio
  scroll (no el contenedor). La nota crédito, como pestaña al lado del número de la factura, a todo
  el espacio y con otro color de fondo. Con «agregar todos» y «quitar todos», y la fila resaltada
  al agregarla y al recibir el foco.
- **Qué cambió:**
  - Ítems: la grilla y sus totales llenan lo visible de la pestaña Factura; pagos e información
    siguen debajo. Pagina desde 500 líneas (antes 50).
  - Movimientos contables: la grilla llena la pestaña; avisos y totales quedan fijos.
  - Nota crédito: pestaña «Nota crédito ×» junto al título del panel lateral y de la ventana sola
    (componente `PestanasTitulo`; F vuelve a la factura). La factura queda oculta y conserva su
    estado.
  - En la nota: fondo ámbar (`--erp-nota-*`), Agregar todos (O), Quitar todos (Q), botón por fila
    y + / − en la cantidad. La fila agregada va en verde con un destello; la que tiene el foco,
    en azul con una marca a la izquierda.
- **Verificación:** lint, formato y 131 pruebas web. Capturas en el banco
  (`mercaboy_prueba_capturas`, factura de 72 líneas) en el panel y en la ventana sola.
- **Sin cambios de API ni SQL.**
- **Publicado (2026-12-08):** con la autorización del usuario, web compilada y restorecon; la API no
  cambió (health ok).

**Factura de venta: notas y recibos en pestañas junto al título (2026-12-08):**

- **Pedido:** en la pestaña Factura, que la grilla de productos sea el único scroll. Que las notas
  crédito y los pagos (recibos de caja) vayan en pestañas, como la creación, y que sigan ahí para
  consultarlos después de crearlos.
- **Qué cambió:**
  - La pestaña Factura solo tiene la grilla (con su desplazamiento) y los totales. Pagos y
    créditos, documentos relacionados e información pasaron a la pestaña nueva «Pagos e
    información».
  - Pestañas junto al título: «Nota crédito» y «Registrar pago» (P, ahora arriba junto a Nota
    crédito) en ámbar mientras se crean. Cada nota crédito y cada recibo de caja de la factura va
    en tono neutro y muestra su ficha. Al crear, la pestaña pasa a mostrar el documento creado.
  - Los recibos se listan con el permiso de recibos de caja (el mismo de la pestaña «Recibos de
    caja»).
- **Verificación:** lint, formato y 131 pruebas web. Capturas en el banco: nota creada en la
  copia (queda su pestaña NCBOY10000), pestaña de pago y la Factura sin el segundo scroll.
  - El recibo en pestaña no se vio con datos: la copia no tiene recibos ni contabilidad de
    integros. Reutiliza la ficha de recibo de la pestaña «Recibos de caja».
- **Publicado (2026-12-08):** con la autorización del usuario, web compilada y restorecon (health ok).

**Factura de proveedor: grilla con su scroll y notas y egresos en pestañas (2026-12-08):**

- **Pedido:** lo mismo que en la factura de venta, ahora en la factura de proveedor.
- **Qué cambió:**
  - En la pestaña Factura la grilla de productos (con la barra de agregar y los totales) llena lo
    visible y es lo único que se desplaza; pagina desde 500 líneas. Pagos, documentos relacionados
    e información pasaron a «Pagos e información». Movimientos contables: la grilla llena el alto.
  - Pestañas junto al título (panel y ventana sola): «Nota crédito» o «Nota de ajuste» (D) y
    «Pagar» (P) en ámbar mientras se crean. Cada nota crédito y cada comprobante de egreso de la
    factura va en tono neutro con su ficha. Creada la nota (en borrador), su pestaña la muestra
    para revisarla y validarla; registrado el egreso, muestra el comprobante.
  - La nota crédito dejó de ser un diálogo en la ficha: componente nuevo `nota-credito-proveedor`
    con Agregar todos (O), Quitar todos (Q), botón por fila, + / − y el mismo resaltado de filas
    que en venta. El listado sigue usando el diálogo para crear notas desde la barra.
  - La ficha del comprobante de egreso se sacó de la página de egresos a `ficha-egreso`
    (reutilizable, como `ficha-recibo`); la página de egresos la usa igual que antes.
  - La nota anidada muestra su propia tira de pestañas si abre algo (no hay panel que la muestre).
  - El PDF del documento soporte pasó de F a I: F es la pestaña principal.
- **Verificación:** lint, formato y 131 pruebas web. Capturas en el banco: nota creada en la copia
  (PROV85, la pestaña pasó a su borrador), pestaña de pago, egreso CE1226-0000099 en su pestaña,
  movimientos, «Pagos e información» y la página de egresos con la ficha extraída.
- **Sin cambios de API ni SQL.**
- **Publicado (2026-12-08):** con la autorización del usuario, web compilada y restorecon (health ok).

**Orden de compra: grilla con su scroll, recepción y facturas en pestañas (2026-12-08):**

- **Pedido:** lo mismo que en las facturas, ahora en las órdenes de compra.
- **Qué cambió:**
  - En la pestaña Orden la grilla de productos (con agregar producto y los totales) llena lo
    visible y es lo único que se desplaza; pagina desde 500 líneas. Lo recibido, las recepciones
    de Dolibarr, las facturas, las órdenes de venta de origen y la información pasaron a
    «Recepciones, facturas e información».
  - Pestañas junto al título (panel y ventana sola): «Recibir» (R) y «Crear factura» (A) en ámbar
    mientras se crean. Cada factura de la orden va en tono neutro con su ficha. Creada la factura
    (en borrador), su pestaña la muestra para revisarla y validarla; registrada la recepción, se
    vuelve a la orden en «Recepciones, facturas e información».
  - Los diálogos de recibir y de factura desde la orden pasaron a componentes en pestaña
    (`recibir-orden`, `factura-desde-orden`) con Agregar/Recibir todo (O), Quitar todos (Q), botón
    por fila, + / − y el mismo resaltado de filas; en Recibir, B pone la misma bodega en todas. La
    recepción sigue proponiendo lo pendiente. Los diálogos viejos se borraron.
  - Estilos ámbar comunes en `estilos-documento-trabajo.ts` (los usa también la nota crédito de
    proveedor).
  - Corrige: la ficha de la orden no registraba la licencia de Syncfusion; en la ventana sola
    (/v/ordenes-compra) salía el aviso de versión de prueba.
- **Verificación:** lint, formato y 131 pruebas web. Capturas en el banco: factura creada en la copia
  desde PO2612-0001 ((PROV86), la pestaña pasó a su borrador), pestaña Recibir (con la orden puesta
  como pedida solo en la copia y devuelta a aprobada) y «Recepciones, facturas e información».
- **Sin cambios de API ni SQL.**
- **Publicado (2026-12-08):** con la autorización del usuario, web compilada y restorecon (health ok).

**Unión de feat/informes (2026-12-08):**

- Con la autorización del usuario se unió `origin/feat/informes` (3 commits del 2026-12-05: informes
  web de ventas, inventario, compras, rentabilidad y edades de cartera, solo API) en
  feat/tablero-inicio, unión 2be635c. Sin conflictos; `npm run check` completo sobre la unión
  (3574 unitarias, 370 e2e). Solo lectura (sin GRANT nuevo).
- **Publicado (2026-12-08):** `npm run build` y `pm2 reload erp-node-mercaboy`; health 200 y
  `POST /api/web/informes/ventas/resumen/consulta` sin sesión responde 403.
- Pendiente: las pantallas web de estos informes y las decisiones en docs/pendientes-equipo.md.

**Pantallas web de los informes (2026-12-08, rama informes-web):**

- Página `/m/informes` (menú Informes): a la izquierda los informes que el usuario puede ver según
  sus permisos, por área (Ventas, Inventario, Compras, Rentabilidad, Cartera); sin informe elegido,
  tarjetas con la descripción de cada uno. El elegido va en `?informe=<clave>`.
- 23 informes armados desde definiciones (`paginas/informes/definiciones-*.ts`) con un componente
  genérico (`informe.ts`): parámetros arriba (Consultar con K o Ctrl+Enter), grilla del servidor con
  filtros, orden, vista y exportar todas las filas filtradas, totales del pie y nota con la fuente
  del costo configurada. Detalle en panel lateral: facturas de una fila cliente×producto, ventas por
  día de productos por cliente y ficha de cartera del tercero (pagos de 12 meses y movimiento
  mensual). Doble clic / Ctrl+clic abre la factura, el producto o el tercero en otra pestaña.
- Comparativos con columnas por año y mes según la respuesta; las filas anidadas de compras
  (`anios`, `meses`) se aplanan a los campos de filtro (`anio2026mes11`, `variacion`); variación
  nula con dos años o más = «Nuevo».
- API nueva de solo lectura: `GET /api/web/informes/opciones` (usuarios, categorías de producto y de
  proveedor, centros de costo si MAIN_INFO_COSTCENTER = 1) con cualquier permiso de informes. Lee
  llx_user, llx_categorie y llx_integros_centros_costos, que ya leen otros módulos (sin GRANT nuevo).
- Corregido en el camino: la clave de vista de las grillas del detalle pasaba de 40 caracteres (400
  de /api/web/grillas) y el orden inicial se recalculaba con cada respuesta, lo que hacía consultar
  sin fin.
- **Verificación:** `npm run check` (3576 unitarias, 373 e2e) y 137 pruebas web. En el banco: los
  23 informes hacen una sola consulta sin errores; orden, filtro de columna y detalle probados en
  cartera por documento; capturas de portada, resumen, ventas por producto, comparativos, mensuales,
  utilidad, margen, existencias, proyección y los tres detalles.
- **Sin SQL.**
- **Publicado (2026-12-08):** con la autorización del usuario, `npm run build` y `pm2 reload
erp-node-mercaboy` (health 200; `/api/web/informes/opciones` sin sesión 401) y web compilada con
  restorecon.

**Separadores de búsqueda en las grillas web (2026-12-08, rama separadores-busqueda):**

- Con la autorización del usuario. Todas las grillas web aplican los separadores de Dolibarr en
  "contiene": "arroz/500" exige las dos partes y "arroz ; pasta" acepta cualquiera. Primero se
  parte por O y cada opción por Y. Usa las constantes de la empresa (`SEPARADOR_BUSQUEDA` y
  `SEPARADOR_BUSQUEDA_O`); una vacía lo apaga.
- La API de apariencia (`GET /api/web/apariencia`, pública) agrega `separadoresBusqueda`.
  `FiltrosGrilla.aApi()` convierte la búsqueda en filtros de la API, y `cumple()` filtra igual en
  las grillas que filtran en el navegador.
- **Verificación:** `npm run check` (3577 unitarias, 373 e2e) y 143 pruebas web. En el banco,
  Existencias valorizadas: "arroz/500" envía dos filtros y trae 20 productos; "arroz ; pasta"
  envía uno con dos valores y trae 109.
- **Sin SQL.**
- **Publicado (2026-12-08):** con la autorización del usuario, `npm run build` y `pm2 reload
erp-node-mercaboy` (health 200; la apariencia entrega los separadores) y web compilada con
  restorecon.

**PDF de los informes web (2026-12-08, rama pdf-informes):**

- Con la autorización del usuario. Botón PDF en la grilla de los 23 informes. El navegador manda
  las columnas visibles, las filas filtradas (hasta 5.000) ya formateadas, los totales y las
  condiciones. La API (`PdfInformesService`, `tablaInformePdf`) maqueta con el diseño del PDF
  general de Dolibarr y los datos de la empresa.
- **Problema encontrado en el banco y corregido:** un `express.json()` montado solo en
  `/web/informes/pdf` hacía que Nest no registrara su parser global, porque ve un `jsonParser` en
  la pila. Las demás rutas llegaban sin cuerpo (400 "fechaDesde: undefined"). Ahora va envuelto
  en otra función, con una prueba e2e de regresión que falla sin el arreglo.
- `textoPdf` cambia − ≥ ≤ ≠ ↔ por su equivalente ASCII en vez de "?". Afecta a todos los PDF.
- **Verificación:** `npm run check` (3581 unitarias, 376 e2e) y 146 pruebas web. En el banco se
  generaron los PDF de Resumen de ventas, Ventas por producto (242 páginas, aviso de 5.000 de
  5.029, totales al final), Ventas por cliente y Existencias, y se revisaron la primera y la última
  página.
- **Sin SQL.**
- **Publicado (2026-12-08):** con la autorización del usuario, `npm run build` y `pm2 reload
erp-node-mercaboy` (health 200; `POST /api/web/informes/pdf` sin sesión 401) y web compilada con
  restorecon.

**Configuración del costo y el margen de los informes web (2026-12-08, rama config-costo-informes):**

- Con la autorización del usuario. Panel Configuración (atajo O) en los seis informes con costo.
  Cada uno tiene su `POST` con el permiso de su `costoConfig`/`margenConfig` en Dolibarr, y
  `ConfigInformesService.guardar` escribe en `llx_const` solo lo que cambia, en una transacción.
  Al guardar, la web recarga la nota y vuelve a consultar.
- **Verificación:** `npm run check` (3589 unitarias, 378 e2e) y 148 pruebas web, con 7 unitarias nuevas (validación,
  constantes de cada informe) y e2e de permisos: con solo «ver», Ventas por mes e Inventario dan 403. En el banco se cambiaron Ventas por producto, Existencias, Compras por proveedor y Utilidad
  real: la nota cambia y la consulta se repite. Después se restauraron los valores de la copia.
- **Sin SQL:** erp-node ya tenía INSERT y DELETE sobre `llx_const`.

**Informes en el menú lateral (2026-12-08, rama menu-informes):**

- Pedido del usuario. El grupo Informes del menú lista cada informe que el usuario puede ver, con
  subtítulos por área. Los nombres largos ocupan dos líneas. La página de informes ya no tiene su
  propia lista a la izquierda; sin informe elegido muestra las tarjetas.
- `ModuloMenu` admite `consulta` (`?informe=…`) y `seccion`. `MODULOS` deja una sola ruta por
  módulo; la de informes la abre cualquiera de sus permisos (`|`).
- **Verificación:** `npm run check` (3589 unitarias, 378 e2e) y 150 pruebas web. En el banco se
  vieron Existencias y Ventas por cliente y producto, cada una resaltada en el menú.
- **Publicado (2026-12-08), junto con la configuración del costo y el margen:** con la autorización
  del usuario, `npm run build` y `pm2 reload erp-node-mercaboy` (health 200; `POST
…/ventas/productos/costo` sin sesión 401) y web compilada con restorecon.

**¿Cómo se calculó? de la rentabilidad (2026-12-08, rama explicar-rentabilidad):**

- Pedido del usuario. Porta `explicarRentabilidad` de Dolibarr a Ventas por producto y a Ventas
  de productos por cliente: API `…/productos/explicar` y `…/productos-mes/explicar` y panel
  lateral con el encabezado por color, lo vendido por unidad, el costo y su fuente, la cuenta con
  y sin descuento y su barra, el descuento máximo, la comparación con el promedio, las posibles
  causas y las peores ventas.
- `costoUnitarioSql` admite limitar el costo a un producto. `descripcionesFuenteCosto` da la
  descripción de cada fuente según las columnas de la instalación.
- **Verificación:** unitarias de la explicación (márgenes, descuento máximo, redondeo,
  participación) y de los dos servicios, e2e de permisos (401, 403 con otro informe, 200) y 155
  pruebas web. En el banco se abrieron los dos informes: el ícono, el clic en la fila y la tecla
  M desde el detalle.
- **Sin SQL.**
- **Publicado (2026-12-08):** con la autorización del usuario, `npm run build` y `pm2 reload
erp-node-mercaboy` (health 200; `POST …/ventas/productos/explicar` sin sesión 401) y web
  compilada con restorecon.

**Existencias: elegir varios productos (2026-12-08, rama existencias-varios-productos):**

- Pedido del usuario; era el último punto de la revisión de informes. Los parámetros de búsqueda
  admiten `varios`: chips con autocompletar y el valor es la lista de ids. Reemplaza `comoLista`,
  que solo usaba Existencias. Solo cambia la web.
- Los chips de Material tenían radio fijo de 8px (no sale de los tokens corner):
  `--mat-chip-container-shape-radius: 0px` en la regla global.
- **Verificación:** 157 pruebas web (condición del PDF con varios, definición de Existencias). En
  el banco se eligieron dos productos: la consulta envía `productos: [5565, 7264]` y trae sus 2
  filas.
- **Sin SQL.**
- **Publicado (2026-12-08):** con la autorización del usuario, web compilada con restorecon (solo
  web; la API no cambió).

**Compras: limpieza de pendientes y órdenes creadas desde Compras sugeridas (2026-12-08, rama
historial-ordenes-sugeridas):**

- Pedido del usuario tras revisar los pendientes de compras. En `docs/pendientes-equipo.md` se
  quitaron o reescribieron los "Pendiente" que ya estaban hechos (etapas 3 de órdenes, B del PDF,
  3 de Compras sugeridas, 2b, 3b, 3c y 4c de facturas, notas crédito, nota de ajuste DS5,
  diálogos como panel) y se marcó como corregida la lista de fallos de integros de la etapa 1.
- Botón **Órdenes creadas** (O) en Compras sugeridas: la pestaña "Historial de órdenes" de
  integros, grilla del servidor con el alcance del listado de órdenes. La fecha del historial pasa
  a hora local.
- **Verificación:** unitarias del servicio y de la fecha, e2e de permisos, 159 pruebas web. En el
  banco se crearon dos órdenes desde la API (aparecen con su estado y filtros; la nueva con la hora
  local) y se borraron.
- **Sin SQL:** SELECT en toda la base e INSERT ya concedido sobre el historial.
- **Publicado (2026-12-08):** con la autorización del usuario, `npm run build` y `pm2 reload
erp-node-mercaboy` (health 200; `POST …/sugeridas/ordenes-creadas/consulta` sin sesión 401) y
  web compilada con restorecon.

**Compras: guardar la homologación al cargar el XML de la DIAN (2026-12-08, rama
xml-homologacion):**

- Pedido del usuario: seguir con lo que falta del cargue XML. Primera etapa: la homologación. Al
  crear la factura, el producto elegido para un código del proveedor se guarda en
  `llx_productos_homologados` con el NIT (mismas claves que integros) y se borra la homologación
  anterior de ese código y NIT si era otro producto. La fecha queda en hora local. Si no se puede
  guardar, la factura queda creada y se avisa. El panel lo explica en una línea.
- **Verificación:** 8 unitarias del servicio (qué se guarda, qué no, borrar la anterior, fallo sin
  perder la factura). La sonda `probar-cargue-xml-compra.mts` con los permisos de producción y el
  GRANT nuevo: X1–X5 bien (la homologación se guarda, el próximo XML la trae, al cambiarla queda
  una sola fila, fecha local). La copia se borró.
- **SQL:** `sql/2026-12-08_xml-homologacion.sql`, corrido por el usuario antes de publicar.
- **Publicado (2026-12-08):** con la autorización del usuario, `npm run build` y `pm2 reload
erp-node-mercaboy` (health 200; `POST …/facturas/xml/crear` sin sesión 401) y web compilada con
  restorecon.

**Compras: el XML de la DIAN queda adjunto a la factura (2026-12-08, rama xml-adjunto):**

- Pedido del usuario: segunda etapa del cargue XML. El archivo subido (XML o ZIP) se guarda en los
  documentos del borrador con su índice en `llx_ecm_files`; al validar se mueve con la carpeta. Si
  falla (p. ej. supera `MAIN_UPLOAD_DOC`), la factura queda y se avisa. La carpeta de la factura de
  proveedor pasa a una función común (`carpeta-factura-proveedor.ts`) que usan la ficha, la
  validación, el borrado y el cargue.
- **Verificación:** unitarias del adjunto (carpeta, aviso si falla, nada si una línea falla). La
  sonda `probar-cargue-xml-compra.mts` con los permisos de producción: X1–X6 bien (el archivo en la
  carpeta y su fila en `llx_ecm_files`). La copia se borró.
- **Sin SQL.**
- **Publicado (2026-12-08):** con la autorización del usuario, `npm run build` y `pm2 reload
erp-node-mercaboy` (health 200; `POST …/facturas/xml/crear` sin sesión 401) y web compilada con
  restorecon.

**Compras: crear un producto nuevo desde el cargue del XML (2026-12-08, rama
xml-producto-nuevo):**

- Pedido del usuario: tercera etapa del cargue XML. En la línea elegida, **Producto nuevo (N)**
  abre la ficha de producto (la misma de Productos, en modo nuevo) con los datos del XML ya llenos;
  al crearlo queda elegido para la línea. La ficha admite `inicial` e `ivaSugerido` (la plantilla
  solo se elige sola si una única tiene ese IVA). Sin cambios en la API del cargue: el producto se
  crea con `POST /api/web/productos`.
- **Verificación:** pruebas web de `inicialProductoXml` y `plantillaPorIva` (162). En el banco: se
  subió un XML, en la línea 1 se abrió Producto nuevo (referencia, nombre y tipo del XML), se eligió
  la plantilla, se puso el precio y se creó; la línea quedó con el producto («Elegido»). Con la API
  se creó el borrador (3 líneas, el XML adjunto en Documentos) y luego se borraron el borrador y el
  producto.
- **Sin SQL:** crear productos ya tenía sus permisos.
- **Publicado (2026-12-08):** con la autorización del usuario, web compilada con restorecon (solo
  web; la API no cambió).

**Compras: los egresos de erp-node crean también los pagos de Dolibarr (2026-12-08, rama
egresos-pagos-dolibarr):**

- Decisión del usuario (convivencia con integros): una factura pagada en parte desde erp-node salía
  con todo el saldo en la pantalla de egresos de integros, porque integros resta solo los pagos de
  Dolibarr. Ahora cada factura o nota crédito del egreso lleva su pago de Dolibarr (`paiementfourn`
  `SPAYaamm-nnnn`, `paiementfourn_facturefourn` e `integros_paiement_rel`), sin línea de banco
  propia, y la foto de auditoría del egreso los lista como integros. También corrige los informes de
  erp-node que restan `paiementfourn` (tablero, edades, documentos de proveedor).
- **Verificación:** unitarias de egresos (pago por factura, nota en negativo, pronto pago con el
  ajuste, modo de pago sin `PREDEFINED_PAYMENT_MODE`, otra numeración → 409). Comparador
  `comparar-egresos-proveedor.mts` con el GRANT nuevo y los permisos de producción: **cero
  diferencias** (40 esperadas); lo pagado por factura igual a integros en todos los escenarios y las
  anulaciones borran los pagos. Copias borradas.
- **SQL:** `sql/2026-12-08_egresos-pagos-dolibarr.sql`, corrido por el usuario antes de publicar.
- Los egresos hechos en erp-node antes de esta versión no tendrían pago de Dolibarr. Revisado en
  producción (2026-12-08): no hay ninguno validado sin pago, no hace falta completar.
- **Publicado (2026-12-08):** con la autorización del usuario, `npm run build` y `pm2 reload
erp-node-mercaboy` (health 200; `POST …/compras/facturas/pago` sin sesión 401). Solo API.

### XML de prueba para el cargue DIAN (2026-12-08)

- Punto 12 del pedido de apariencia: `docs/xml-prueba-dian/` con siete archivos (productos
  existentes; productos nuevos, servicio y obsequio; otros impuestos, retención, descuento y flete;
  ZIP de la DIAN; Invoice sin AttachedDocument; proveedor inexistente; factura en dólares) y un
  `LEEME.md` con lo que prueba cada uno y el resultado esperado.
- **Verificación:** los siete leídos en el banco con el resultado esperado; 01, 02, 03 y 05 creados
  como borrador con el total del XML (03 difiere justo en los avisos de cargos e impuestos no
  soportados). Borradores de prueba borrados.

### Apariencia por zonas, etapa A del pedido de 12 puntos (2026-12-08)

- Puntos 1, 2, 6 y 7: en Administración › Apariencia se eligen el menú lateral (oscuro), la barra
  superior, la fila seleccionada de todas las grillas, la insignia del rol (Administrador /
  SuperAdmin), el botón principal y el color de los negativos; cada uno con "Predeterminado".
  "Sugerir paletas" ofrece cuatro paletas completas por cada color principal del logo.
- Negativos en rojo en todas las grillas con `erpVistaGrilla` (celdas numéricas menores que cero).
- **Verificación:** unitarias de la API (esquema con zonas, `superadmin` en el perfil) y de la web
  (contraste, variables de zonas, paletas sugeridas, detección de negativos); `npm run check` (3611 + 380) y `web:test` (167). Banco: paleta pizarra en vista previa y paleta guardada en Facturas de
  proveedor (menú oscuro, CTA verde, insignia índigo, negativos en rojo); el banco quedó con su
  paleta anterior.
- Sin SQL: la paleta sigue en `llx_user_param` (`ERP_WEB_APARIENCIA`), que ya se escribía.
- **Publicado (2026-12-08):** con la autorización del usuario, API (`npm run build`, `pm2 reload
erp-node-mercaboy`, health 200; `PUT /api/web/apariencia` sin sesión 403) y web (`web:build`,
  `restorecon`). La paleta guardada de producción sigue igual (zonas en predeterminado).

### Indicadores y tipos de documento, etapa B (2026-12-08)

- Puntos 3, 4, 5 y 8: semáforo del costo en "Compra nueva", salud del margen en "Venta − compra"
  (umbrales configurables), "Origen" como enlace azul a la factura de proveedor y un color por tipo de
  documento (etiqueta en los listados de facturas de venta y de proveedor, recuadro de sus fichas).
  Todo en la tarjeta "Indicadores y documentos" de Administración › Apariencia.
- **Verificación:** unitarias de la API (campos nuevos, umbrales ordenados y numéricos) y de la web
  (salud del margen, variables con contraste ≥ 4,5); `npm run check` (3612 + 380) y `web:test`
  (169). Banco: Cambios de precio (semáforo, 12,63 % esmeralda, 10 % gris; con umbral alto 10, el
  10 % pasa a estándar), listado y ficha de facturas de proveedor, pantalla de Apariencia; umbrales al
  revés → 400. El banco quedó con su paleta anterior.
- Sin SQL.
- **Publicado (2026-12-08):** con la autorización del usuario, API (`npm run build`, `pm2 reload
erp-node-mercaboy`, health 200; `PUT /api/web/apariencia` sin sesión 403; la apariencia ya entrega
  los campos nuevos) y web (`web:build`, `restorecon`).

### Filtros rápidos e indicadores de los listados, etapa C (2026-12-08)

- Puntos 9 y 10 en facturas de proveedor y de venta: filtros rápidos por tipo y estado, segmentos
  de fecha y cinco KPI calculados en el servidor con los mismos filtros; los KPI se apagan por listado
  en Administración › Apariencia.
- **Verificación:** unitarias (resumen con alcance, filtros validados y hoy local; esquema de
  apariencia; segmentos de fecha y opción activa), e2e de los endpoints (401/403/200); `npm run
check` (3614 + 381) y `web:test` (172). Banco: KPI cuadran con la grilla filtrada (Pendientes de pago +
  Este mes: 4 facturas por $ 28.256.569,76); con los KPI de venta apagados no se muestran. Ajuste tras
  el banco: el vencido salía mayor que lo por cobrar porque una nota crédito pendiente restaba; ahora
  saldo y vencido son solo de facturas.
- Sin SQL (solo lecturas de tablas que el listado ya consulta).
- **Publicado (2026-12-08):** con la autorización del usuario, API (`npm run build`, `pm2 reload
erp-node-mercaboy`, health 200; los dos `…/consulta/resumen` sin sesión 401) y web (`web:build`,
  `restorecon`). Velocidad de los KPI de venta revisada el mismo día (ver abajo).

### Producto en dos líneas en las grillas, etapa D (2026-12-08)

- Punto 11: componente `erp-celda-producto` (nombre; referencia con enlace a la ficha y código de
  barras) en las grillas de líneas de documentos, stock, precios, sugeridas, traslados y promociones.
  `codigoBarras` agregado a las consultas (subconsulta a `llx_product_barcode`, solo sobre la página
  pedida).
- **Verificación:** unitarias (`sqlCodigosBarras`, celda con varios códigos y sin producto), `npm run
check` (3616 + 381) y `web:test`. Banco: ficha de factura de proveedor, cambios de precio y
  existencias con la segunda línea; el filtro por código de barras responde en existencias,
  movimientos y cambios de precio.
- Sin SQL (solo lecturas).
- **Publicado (2026-12-08):** con la autorización del usuario, API (`npm run build`, `pm2 reload
erp-node-mercaboy`, health 200; existencias sin sesión 401) y web (`web:build`, `restorecon`).

### Velocidad de los KPI de facturas de venta (2026-12-08)

- Producción tiene pocas facturas de venta (337 en la copia del 2026-12-07, desde el 2026-11-27);
  el log de la API no guarda tiempos por petición. Prueba de volumen en una base temporal
  (`mercaboy_prueba_kpi`, borrada al terminar) con las tablas de la consulta multiplicadas a 86.272
  facturas en dos años: el resumen cuesta 1,2 a 1,3 veces el conteo que el listado ya hace para
  paginar. Sin filtros 190 ms (conteo 142 ms), "Este año" 119 ms (94 ms), "Este mes" 1 ms y
  "Pendientes de pago" 3 ms. Plan: uniones por clave primaria y pagos por índice
  (`idx_paiement_facture_fk_facture`). Sin cambios: no hace falta optimizar ni apagarlos.

### Mezcla de la rama feat/nomina (2026-12-08)

- Pedido del usuario: aprovechar las API de nómina de `feat/nomina` (etapa 1 y etapas 2 y 4, solo
  API). Se mezcló en `feat/tablero-inicio`. Único conflicto: `docs/pendientes-equipo.md` (las dos
  ramas agregaron secciones en el mismo lugar), resuelto conservando ambas.
- Nómina queda **apagada en producción**: `NOMINA_WEB` (por defecto `false`) y
  `NominaApagadaMiddleware` responden 404 en todas sus rutas antes de la sesión. Las e2e la encienden.
- Falta antes de encenderla: script GRANT de las ~40 tablas que escribe (con sonda de
  `usuario-limitado.mts`) y comparadores de las etapas 2 y 4 (turnos, recargos, liquidación,
  primas, vacaciones, provisiones); solo la etapa 1 tiene comparador.

### Nómina web N0 y N1 (2026-12-09)

- Pedido del usuario: vistas web sobre las API de nómina, para dejar todo como en Dolibarr (plan
  N0–N7 aprobado; "empieza con N0 y N1").
- N0: la sesión web devuelve las funciones encendidas (`nomina` con `NOMINA_WEB`); script GRANT de
  las tablas que escribe nómina, probado con los comparadores de perfil y configuración y los
  permisos de producción (cero diferencias; el de configuración se arregló para el constructor nuevo).
- N1: página Nómina (Empleados, Seguridad social, Conceptos, Valores del año, Ajustes) y pestañas
  Perfil de Nómina y RRHH y Banco de la ficha del usuario.
- **Verificación:** `npm run check` (4073 + 432), `web:test` (176) y banco con `NOMINA_WEB=true`:
  grillas, paneles, guardar un bono, crear una cuenta, campos y deducciones del perfil. El banco
  encontró que `cuentasPorRol` llega como objeto por código de rol (corregido en la web).
- **Publicado (2026-12-09):** con la autorización del usuario, API (`npm run build`, `pm2 reload
erp-node-mercaboy`, health 200; nómina sigue en 404 por `NOMINA_WEB` apagada) y web (`web:build`,
  `restorecon`, sitio 200). Falta que el usuario corra el script GRANT en producción.

### Nómina web N2: listado de liquidaciones e historial (2026-12-09)

- Pedido del usuario: "sí, publica y sigue con N2".
- Pestañas Liquidaciones (tarjetas del año, año y mes, panel con totales y empleados, quitar empleado
  y eliminar sin validar) e Historial (liquidaciones con cambios campo a campo; acciones de usuarios).
- Sin SQL nuevo: los borrados de liquidación ya están en `sql/2026-12-08_nomina-escrituras.sql`.
- **Verificación:** `web:test` (178), compilación web y banco con `NOMINA_WEB=true`: listado (7
  liquidaciones, neto liquidado 2026 igual a la suma de las 4 liquidadas), detalle de NOM-2026-4-I
  (49 empleados), historial, cambios campo a campo y acciones de usuarios. No se probó eliminar en el
  banco (lo cubren las pruebas de la API).

### Nómina encendida en mercaboy (2026-12-09)

- Pedido del usuario: "publícala y activémosla para poder ir viendo". Web de N2 publicada
  (`web:build`, `restorecon`, sitio 200) y `NOMINA_WEB=true` en `tenants/mercaboy.env` (`pm2 reload
--update-env`; health 200, `/api/web/nomina/ajustes` sin sesión pasa de 404 a 401).
- **Pendiente:** el script `sql/2026-12-08_nomina-escrituras.sql` aún no consta como aplicado: hasta
  correrlo, las consultas funcionan pero guardar (perfil, cuentas, bonos, ajustes, eliminar
  liquidaciones) falla por permisos de la base. Para apagarla: quitar la línea y recargar.

### Nómina N3a: cálculo por empleado en el servidor (2026-12-09)

- Pedido del usuario: seguir con N3 (liquidar). Hallazgo: Dolibarr calcula la nómina en el navegador
  (`nomina2.js`); la API nueva solo guarda. Plan N3a–N3d en `docs/nomina.md`.
- N3a: `libs/domain/src/nomina/calculo/` (calcNetPay, período, días trabajados) y comparador que
  ejecuta el JavaScript original en Node: 200.000 casos, cero diferencias (2,7 % esperadas por el
  redondeo exacto de ,5). Decisiones pendientes en `docs/pendientes-equipo.md`.
- **Verificación:** unitarias del motor (10), `npm test` (4083), typecheck, lint y formato. Sin SQL ni
  cambios visibles (aún no se usa desde la API).

### Nómina N3b: novedades y horas extra en el servidor (2026-12-09)

- `calculo/novedades.ts` y `calculo/horas-extra.ts`; el comparador ejecuta también
  `recalcularNovedades` (con `$.ajax` simulado) y las funciones de horas extra: 20.000 + 5.000 + 5.000
  casos sin diferencias (esperadas: redondeo exacto de ,5 y redondeo por categoría de los
  dominicales). Pruebas de mutación: el comparador detecta un error metido a propósito en cada parte.
- **Verificación:** unitarias del cálculo (16), typecheck y lint. Sin SQL ni cambios visibles.

### Nómina N3c: retención en la fuente en el servidor (2026-12-09)

- `calculo/retencion.ts` (honorarios, procedimientos 1 y 2, modo quincenal). El comparador ejecuta
  el asistente original con el diálogo simulado: 50.000 casos sin diferencias (esperadas por coma
  flotante). Prueba de mutación: detecta un cambio del 25 % al 26 %.
- Hallazgo: el procedimiento 2 de Dolibarr divide el porcentaje otra vez por la base en UVT (retención
  ~200 veces menor). En mercaboy nadie tiene método de retención ni hay retenciones guardadas.
  Decisión pendiente en `docs/pendientes-equipo.md`.
- **Verificación:** unitarias del cálculo (20), typecheck y lint. Sin SQL ni cambios visibles.

### Nómina N3d-1: cálculo del período en el servidor (2026-12-09)

- `LiquidadorService` y `POST /api/web/nomina/liquidacion/calcular` (sin escrituras).
- **Verificación:** unitarias (3), `npm run check` (4096 + 432) y banco: abril 2026 quincena 1
  contra NOM-2026-4-I (guardada desde Dolibarr): 48 de 48 iguales salvo 1 peso de auxilio (redondeo
  exacto de ,5; decisión pendiente).

### Nómina N3d-2: liquidador en la web (2026-12-09)

- "Nueva liquidación" en la pestaña Liquidaciones: período, grilla calculada en el servidor, panel de
  novedades por empleado, guardar activa o borrador (+ provisión del mes).
- Hallazgo en el banco: el guardado de 48 empleados (112 KB) superaba el límite JSON de 100 KB: límite
  de 4 MB para las rutas de nómina (como el PDF de informes).
- **Verificación:** `npm run check` (4096 + 432), `web:test` (178) y banco: liquidador con 48
  empleados, panel (2 horas extra + bono recalculan), borrador NOM-2026-5-I guardado igual a lo
  calculado. Editar guardadas, catálogos de retención y exportaciones quedan pendientes.

### Publicación de N3 (2026-12-09)

- Decisión del usuario: se deja el redondeo exacto de ,5 (auxilio 124.548 en vez de 124.547).
- Publicado con su autorización: API y web con el cálculo en el servidor y el liquidador.

### Nómina N3d-3: editar liquidaciones guardadas (2026-12-09)

- `GET /liquidacion/:id/edicion` y "Editar en el liquidador" en el detalle. Corrige los desgloses que
  faltaban en las filas de N3d-2 (recurrentes, vacaciones, ocasionales, libranzas automáticas) y quita
  el guardado como borrador (el estado 0 de la API deja filas huérfanas: pendiente).
- **Verificación:** unitarias (6), `npm run check` (4099 + 432), `web:test` (178) y banco (reabrir
  NOM-2026-4-I y editar y volver a guardar NOM-2026-5-I).

- **Publicado (2026-12-09):** con la autorización del usuario, API (`npm run build`, `pm2 reload`, health 200; `/liquidacion/:id/edicion` sin sesión 401) y web (`web:build`, `restorecon`, sitio 200).

### Nómina: catálogos de retención en el liquidador web (2026-12-09)

- Catálogos del asistente en el panel del empleado y forma de `retencionJson` / `retfntconfiguration`
  igual a `nomina2.js` (corrige el procedimiento 2). Catálogos vacíos en mercaboy.
- **Verificación:** unitarias (7), `npm run check` (4099 + 432), `web:test` (178), comparador (cero
  diferencias) y banco: cálculo y guardado de junio con retención y un concepto digitado (borrado al
  terminar; el perfil de prueba se dejó como estaba).

- **Publicado (2026-12-09):** con la autorización del usuario, API (health 200; catálogos sin sesión 401) y web (`web:build`, `restorecon`, sitio 200).

### Nómina: Excel, PDF y desprendibles (2026-12-09)

- Pedido del usuario: "sigue con los desprendibles, Excel y PDF de la nómina".
- Antes: el script GRANT no daba INSERT en las tres tablas de detalle de la retención (corregido,
  28995d5).
- `DocumentosNominaService` (Excel con `crearXlsx`, PDF con `tablaInformePdf`, desprendible con
  pdfkit, ZIP con `crearZip`), rutas de descarga y botones en el detalle.
- **Verificación:** unitarias (3), `npm run check` (4103 + 432), `web:test` (178) y banco con
  NOM-2026-4-I: Excel (49 empleados + totales), PDF resumen (consolidado $53.730.895 = neto de la
  liquidación), desprendible individual y ZIP con 49 PDF.

- **Publicado (2026-12-09):** con la autorización del usuario, API (health 200; Excel sin sesión 401) y web (`web:build`, `restorecon`, sitio 200).

### Nómina: desprendibles por correo (2026-12-09)

- `CorreoNominaService`, rutas y "Enviar por correo" en el detalle de las liquidaciones liquidadas.
- **Verificación:** unitarias (5 del correo), `npm run check` (4108 + 432), `web:test` (178) y banco
  con un SMTP falso local en el puerto 2525 (la copia apuntó a él y se restauró al terminar): dos
  envíos correctos, historial registrado. No se envió ningún correo real.

- **Publicado (2026-12-09):** con la autorización del usuario, API (health 200; formulario de correo sin sesión 401) y web (`web:build`, `restorecon`, sitio 200).

### Nómina: validar y contabilizar, simular y revertir (2026-12-09)

- Pedido del usuario: "sigue con validar y contabilizar la nómina".
- Asiento puro (`asiento-nomina.ts`), repositorio, `ContabilizarNominaService` (validar con
  simulación, revertir), rutas `:id/validar` y `:id/revertir`, panel "Validar y contabilizar" y botón
  "Revertir contabilización" en el detalle.
- **Verificación:** unitarias (17 del asiento, 9 del servicio), e2e de liquidaciones (5),
  comparador contra el PHP real sin diferencias en las 8 liquidaciones del banco, y la pantalla en
  el banco (simular, error de descuadre, validar NOM-2026-3-II y revertirla; la copia quedó como
  estaba). Hallazgo: NOM-2026-4-I y 5-I no cuadran tampoco en Dolibarr (deducción mayor que el
  devengado de una empleada); documentado en pendientes.

- **Publicado (2026-12-09):** con la autorización del usuario, API (`npm run build`, `pm2 reload`, health 200; `:id/validar` sin sesión 401) y web (`web:build`, `restorecon`, sitio 200).

### Nómina N4: provisiones, comparador y pantalla (2026-12-09)

- Pedido del usuario: "sigue con N4, provisiones".
- N4a: comparador de la API de provisiones contra el PHP (no tenía): cero diferencias en 70
  comparaciones, lecturas y escrituras.
- N4b: pestaña Provisiones (meses, detalle explicado, por pagar a entidades, auditoría).
- **Verificación:** `npm run check` (4134 + 433), `web:test` (178) y banco: listado, detalle de
  APR-2026-03 (mes completo, 98 filas de empleados), entidades y auditoría.
- Sin SQL nuevo. Pendiente N4c: pagar y anular pagos a entidades.

### Plan desasistido de nómina: T1 y T2 (2026-12-09)

- Pedido del usuario (antes de dormir): plan para avanzar solo (`docs/plan-nomina-autonomo.md`) con
  sus dos observaciones.
- T1: las pestañas de Nómina pasan el alto completo (Liquidaciones, Empleados, Seguridad social,
  Conceptos, Valores del año, Historial, Provisiones) e iconos en cada pestaña.
- T2: columna Acciones en el listado de liquidaciones (ver/editar, Excel, PDF, ZIP, validar,
  revertir, eliminar, según estado y permisos); Validar abre el panel con la simulación.
- **Verificación:** `web:test` (178), compilación y banco (listado con acciones, empleados y valores
  del año a todo el alto, acción Validar). Solo web, sin SQL: publicado según las reglas autónomas.

### Plan desasistido de nómina: T3 separar por centro de costo (2026-12-09)

- API (previa y separar), acción en el listado y comparador (cero diferencias en cinco casos).
- **Verificación:** `npm run check` (4137 + 434), `web:test` (178), banco (la acción explica que en
  mercaboy ningún empleado tiene centro de costo).
- **Sin publicar:** el permiso automático bloqueó recargar la API de producción sin una
  autorización explícita del usuario. Queda en commit para publicar cuando el usuario lo apruebe
  (API + web juntas, porque la web llama a las rutas nuevas).

### Plan desasistido de nómina: T4 egreso de nómina y anular egresos (2026-12-09)

- API, ganchos en los egresos de compras, panel "Egreso de nómina", "Anular egresos" y comparador
  (cero diferencias, 5 esperadas documentadas).
- **Verificación:** `npm run check` (4141 + 435), `web:test` (178), banco: pagar a un empleado
  (CE1226-0000100) y anular desde la pantalla (la copia quedó con el egreso anulado).
- **Sin publicar** (como T3): falta la autorización del usuario para recargar la API.
- Me detengo aquí: T5 (pagos a entidades) también crea egresos y conviene revisarlo con el usuario
  junto con la publicación de T3 y T4.

- **T3 y T4 publicadas (2026-12-09):** con la autorización del usuario, API (`npm run build`,
  `pm2 reload`, health 200; `:id/separar-cc` y `egresos/bancos` sin sesión 401, `:id/egresos/anular`
  sin sesión 403) y web (`web:build`, `restorecon`).

### Plan desasistido de nómina: T5 pago a entidades (2026-12-09)

- Pedido del usuario: "sí, sigue con T5".
- API (`PagosEntidadesService`: pagar con abono repartido y anular), panel "Pagar a la entidad" en
  las entidades del mes y grilla "Egresos del mes" con Anular, en el detalle de cada mes de
  provisiones.
- **Verificación:** unitarias (11 nuevas), `npm run check` (4152 + 436), `web:test` (178),
  comparador contra el PHP real en cero diferencias (15 pasos) y banco (pagar a EPS Sanitas y anular
  desde la pantalla; la copia quedó con ese egreso anulado).
- **Sin publicar:** necesita el GRANT `sql/2026-12-09_nomina-pagos-entidades.sql` (INSERT en
  llx_nomina_provisiones_pagos), que corre el usuario.

- **T5 publicada (2026-12-09):** el usuario corrió `sql/2026-12-09_nomina-pagos-entidades.sql`; API
  (`npm run build`, `pm2 reload`, health 200; `pago-entidades/pagar` y `/:id/anular` sin sesión 401)
  y web (`web:build`, `restorecon`).

### Plan desasistido de nómina: T6a vacaciones (2026-12-09)

- Pedido del usuario: "sí, sigue con T6". T6 se parte en T6a vacaciones, T6b prima y T6c cesantías.
- Comparador `comparar-nomina-vacaciones.mts` contra el PHP real: 26 comparaciones, cero diferencias
  (8 esperadas). Encontró que `v.support` no existe en mercaboy: corregido en el repositorio.
- Pestaña "Vacaciones" en Nómina: empleados (programar), historial (eliminar, ver anticipo) y
  pendientes de pago. El egreso del anticipo sigue en Dolibarr.
- **Verificación:** `npm run check` (4152 + 436), `web:test` (178), banco (listado, historial y panel
  de programar). En el banco la tarjeta "Valor pendiente" mostraba "$ NaN" (llega ya formateada):
  corregido.
- **Sin publicar:** registrar y eliminar escriben en `llx_vacaciones`, cuyo GRANT está en
  `sql/2026-12-08_nomina-escrituras.sql` (no consta que se haya corrido en producción); el
  comparador pasó con el usuario limitado armado con ese script. Falta además la autorización del
  usuario para recargar la API.

- **T6a publicada (2026-12-09):** el usuario corrió `sql/2026-12-08_nomina-escrituras.sql`; API
  (`npm run build`, `pm2 reload`, health 200; `vacaciones/estadisticas` sin sesión 401, `POST
vacaciones/empleados` y `DELETE vacaciones/:id` sin sesión 403) y web (`web:build`, `restorecon`).

### Plan desasistido de nómina: T6b primas (2026-12-09)

- Pedido del usuario: "sigamos por favor".
- Comparador `comparar-nomina-primas.mts` contra el PHP real: 34 comparaciones, cero diferencias (4
  esperadas). Encontró que primas y cesantías tomaban el salario mínimo de 2020 (último año de
  `llx_c_nomina_configuracion` en mercaboy) y dejaban la base sin auxilio de transporte: corregido
  con `ParametrosNominaService.valoresAnio` (regla del liquidador) y prueba de regresión.
- Pestaña "Primas" en Nómina: por registrar (base manual, registrar el semestre), historial con
  detalle y eliminar, pendientes de pago y anticipos (liquidación previa). Pagos con egreso y
  anticipos siguen en Dolibarr.
- **Verificación:** `npm run check` (4155 + 436), `web:test` (178), banco: registrar las primas del
  primer semestre de 2026, ver el detalle, eliminarlas y calcular un anticipo (la copia del banco
  quedó con fecha de ingreso y contrato en los empleados 78, 79, 80 y 82).
- No necesita GRANT nuevo (`llx_prima` está en `sql/2026-12-08_nomina-escrituras.sql`, ya corrido).

- **T6b publicada (2026-12-09):** con la autorización del usuario, API (`npm run build`,
  `pm2 reload`, health 200; `primas/estadisticas` sin sesión 401, `POST primas` y
  `primas/pendientes/consulta` sin sesión 403) y web (`web:build`, `restorecon`).

### Plan desasistido de nómina: T6c cesantías (2026-12-09)

- Pedido del usuario: "sí, sigue con T6c".
- Comparador `comparar-nomina-cesantias.mts` contra el PHP real: 11 comparaciones, cero diferencias
  (7 esperadas: las correcciones ya documentadas de cesantías). La corrección del auxilio del año
  (T6b) también aplica aquí.
- Pestaña "Cesantías" en Nómina: por liquidar (base manual recalculada por el servidor, registrar
  el año cerrado), historial con eliminar y pendientes de pago. Consignar al fondo sigue en
  Dolibarr.
- **Verificación:** `npm run check` (4155 + 436), `web:test` (178), banco: registrar 2025, ver el
  historial, eliminarlas desde la pantalla (la copia quedó sin cesantías) y la proyección de 2026.
- No necesita GRANT nuevo (`llx_cesantias` está en `sql/2026-12-08_nomina-escrituras.sql`).

- **T6c publicada (2026-12-09):** con la autorización del usuario, API (`npm run build`,
  `pm2 reload`, health 200; `cesantias/por-liquidar`, `cesantias/historial` y `POST cesantias` sin
  sesión 403) y web (`web:build`, `restorecon`). T6 completa.

### Plan desasistido de nómina: T7a novedades (2026-12-09)

- Pedido del usuario: "sí, sigue con T7". T7 se parte en T7a (novedades) y T7b (retiro).
- Comparador `comparar-nomina-novedades.mts` (puente `php/nomina-novedades-copia.php`) contra el PHP
  real: 91 comparaciones, cero diferencias (19 esperadas). Comprueba además que las novedades sí
  ajustaron las liquidaciones en borrador y corrieron unas vacaciones.
- Corrección: el auxilio que la novedad descuenta o devuelve salía de
  `c_salario_minimo_legal_vigente` (vacía en mercaboy: 200.000 de 2025); ahora el del año de la
  liquidación, como el liquidador. Prueba de regresión.
- Pestaña "Novedades" en Nómina: listado, registrar, editar (clic en la fila) y eliminar. Se crea al
  abrir la pestaña (`matTabContent`) porque Syncfusion fallaba dibujando la grilla fuera del
  documento.
- **Verificación:** `npm run check` (4156 + 436), `web:test` (178); banco: registrar una incapacidad, editarla, el regreso calculado de una
  inasistencia remunerada (salta el Viernes Santo) y eliminarla (la copia quedó sin novedades).
- No necesita GRANT nuevo: el comparador corrió con los permisos de
  `sql/2026-12-08_nomina-escrituras.sql`.

- **T7a publicada (2026-12-09):** con la autorización del usuario, API (`npm run build`,
  `pm2 reload`, health 200; `novedades/fecha-regreso` sin sesión 401, `novedades/listado`,
  `POST novedades` y `DELETE novedades/:tipo/:id` sin sesión 403) y web (`web:build`, `restorecon`).

### Plan desasistido de nómina: T7b retiro (2026-12-09)

- Pedido del usuario: "sí, sigue con T7b".
- Comparador `comparar-nomina-liquidacion-contrato.mts` (puente
  `php/nomina-liquidacion-contrato-copia.php`) contra el PHP real: 22 comparaciones, cero
  diferencias (13 esperadas, las de los totales verificadas).
- Corrección: aprobar sin inicio de prestaciones aprueba lo que se vio (el PHP no guardaba nada:
  UPDATE con la fecha de ingreso como timestamp). Campo nuevo `aprobacion`.
- Pestaña "Retiro" en Nómina: parámetros, calcular, tarjetas, grilla de conceptos, aprobar (panel
  con la razón) y reiniciar.
- **Verificación:** banco: calcular la liquidación de un empleado, aprobarla (el neto de la aprobada
  es el que se vio), reiniciarla, aprobar otra vez y reiniciar (la copia quedó sin liquidación
  aprobada).
- No necesita GRANT nuevo: el comparador corrió con los permisos de
  `sql/2026-12-08_nomina-escrituras.sql` (`llx_user_extrafields`).

- **T7b publicada (2026-12-09):** con la autorización del usuario, API (`npm run build`) y web (`npm run web:build`) compiladas y `erp-node-mercaboy` recargado (commit 330baec). `/api/health` ok; sin sesión, `GET liquidacion-contrato/79` da 401 y aprobar/reiniciar dan 403. Con esto T7 queda completa. Por pedido del usuario, antes de publicar solo se corrieron las pruebas del módulo (27 unitarias), tipos y lint de lo tocado.

- **T8a hecha (2026-12-09), sin publicar:** T8 partida en T8a aprobación de horas extra, T8b jornada
  y T8c turnos. Comparador `comparar-nomina-horas-extra.mts` con puente
  `php/nomina-horas-extra-copia.php` (AprobacionhorasApi): 14 comparaciones, 0 diferencias, 11
  esperadas. Hallazgo nuevo: el PHP aprobaba solicitudes dadas de baja (`status = 0`); erp-node ya
  respondía 404 (anotado en pendientes). Pestaña "Horas extra" en Nómina (pendientes, historial,
  panel aprobar/rechazar). Arreglo global: las flechas de desplazamiento de las pestañas quedaban
  encima de los paneles laterales (styles.scss). Probado en el banco: aprobar 3,5 de 4 h (cruza la
  medianoche) y rechazar; el banco quedó sin solicitudes. Pruebas solo de lo tocado: comparador,
  tipos de la web y `ng build`. La API no cambió y no hace falta GRANT nuevo (`UPDATE` de
  `llx_integrostime_horas_extra` está en `2026-12-08_nomina-escrituras.sql`).

- **T8a publicada (2026-12-09):** con la autorización del usuario, solo la web (`npm run web:build`;
  la API no cambió, sin recargar pm2). `/api/health` ok; sin sesión, pendientes e historial dan 401 y
  aprobar/rechazar dan 403; la pestaña está en el paquete publicado.

- **T8b hecha (2026-12-09), sin publicar:** jornada horaria del empleado. Comparador
  `comparar-nomina-jornada.mts` con puente `php/nomina-jornada-copia.php` (JornadaApi, auditoría de
  la pestaña incluida): 18 iguales, 0 diferencias, 11 esperadas. Las copias llevan las tablas de
  perfiles de integrosac para que el PHP funcione; al final se quitan y se compara como mercaboy.
  Hallazgos: sin integrosac el PHP no ve la jornada (falla desde la segunda franja); erp-node gastaba
  ids con `INSERT IGNORE` (corregido en el repositorio); faltaba `GRANT DELETE` sobre
  `llx_nomina_jornada_segmento` (nuevo `sql/2026-12-09_nomina-jornada-borrar.sql`; sin él, el
  comparador falla con "DELETE command denied"). Pantalla: sub-pestaña "Jornada horaria" del Perfil
  de Nómina; cambiar la semana hábil limpia la jornada tras confirmar. Probado en el banco (agregar,
  cruce rechazado en el panel, cambiar semana con cancelar y con confirmar); el banco quedó sin
  jornadas. Pruebas solo de lo tocado: 13 unitarias de jornada, tipos, lint, comparador y `ng build`.

- **T8b publicada (2026-12-09):** el usuario corrió `sql/2026-12-09_nomina-jornada-borrar.sql`;
  API y web compiladas y `erp-node-mercaboy` recargado. `/api/health` ok; sin sesión, ver jornada da
  401 y agregar / eliminar franja y limpiar dan 403; la sub-pestaña está en el paquete publicado.

- **T8c1 hecha (2026-12-09):** conceptos de turno en la web (pestaña "Turnos" de Nómina). Comparador
  `comparar-nomina-turnos-conceptos.mts`: 16 iguales, 0 diferencias, 5 esperadas. En el banco: crear
  MZ con almuerzo (8 h guardadas), cambiar y dar de baja; banco limpio. Pruebas solo de lo tocado
  (tipos de la web, `ng build`, comparador). La API no cambió. Sin GRANT nuevo.

- **T8c1 publicada (2026-12-09):** con la autorización del usuario, solo la web (`npm run web:build`,
  restorecon); la API no cambió. Salud `{"ok":true}`; sin sesión, roles 401 y list-conceptos,
  add-concepto y delete-concepto 403.

- **T8c2 hecha (2026-12-09):** cuadro de turnos en la web (vista "Cuadro" de la pestaña Turnos).
  Comparador `comparar-nomina-turnos-cuadro.mts`: 30 iguales, 0 diferencias, 6 esperadas; destapó
  que abrir un período existente gastaba un id (corregido en `crearPeriodo`). En el banco (con 78,
  80 y 83 marcados como rotativos): abrir, asignar H, horas manuales 06:00–20:00 (14 h), flechas y
  Enter, vincular (casilla de solo consulta), desvincular, limpiar y pasar a la 2.ª quincena; banco
  restaurado. Pruebas solo de lo tocado (47 de turnos, tipos, lint, `ng build`). El usuario autorizó
  publicar esta etapa y seguir con otras mientras almorzaba.

- **T8c2 publicada (2026-12-09):** con la autorización del usuario, API (`npm run build`, pm2
  reload de erp-node-mercaboy) y web (`npm run web:build`, restorecon). Salud `{"ok":true}`; sin
  sesión, las siete rutas del cuadro responden 403.

- **T8c3 hecha, sin publicar (2026-12-09):** fichaje y exceso semanal en la web (vista "Fichaje",
  marcaciones y "Sí trabajó" en el panel del día, panel del exceso al abrir el nombre). Comparador
  `comparar-nomina-turnos-fichaje.mts`: 30 iguales, 0 diferencias, 4 esperadas. Destapó que hace
  falta GRANT UPDATE en `llx_nomina_turnos_exceso_semana` (script
  `sql/2026-12-09_nomina-turnos-exceso.sql`). En el banco aparecieron dos errores heredados del PHP
  (marcaciones y salida del día siguiente sin entrada), corregidos con tests. Banco restaurado.
  Pruebas solo de lo tocado (49 de turnos, tipos, lint, `ng build`). No se publica hasta que el
  usuario corra el GRANT.

- **T8c3 publicada (2026-12-09):** el usuario corrió `sql/2026-12-09_nomina-turnos-exceso.sql`
  (verificado: erp_node tiene INSERT, UPDATE sobre llx_nomina_turnos_exceso_semana). API
  (`npm run build`, pm2 reload de erp-node-mercaboy) y web (`npm run web:build`, restorecon). Salud
  `{"ok":true}`; sin sesión, las cinco rutas de fichaje y exceso responden 403. T8 completa.

- **T9a PILA hecha (2026-12-09), sin publicar:** orden de T9 decidido con el usuario (PILA, 220,
  nómina electrónica; mercaboy no transmite nómina electrónica). `PilaService` con la fórmula pura
  en `pila.ts` y el formato en `pila-formato.ts`; rutas pila/revisar, pila/archivo y pila/config en
  el controlador de provisiones; panel "Planilla PILA" (P) en Provisiones. Comparador
  `comparar-nomina-pila.mts`: 39 iguales, 0 diferencias, 3 esperadas (salario del básico de la
  nómina del mes, PPT como PT). Pruebas: 41 de `pila` y comparador; tipos, lint y prettier de lo
  tocado; compilación aislada de la web y la API; banco de capturas (revisar febrero, guardar
  actividad y códigos, descargar 34.365 bytes, mes sin nómina 404) y banco restaurado. Sin GRANT nuevo.

- **T9a publicada (2026-12-09):** con la autorización del usuario, API (`npm run build`, pm2 reload
  de erp-node-mercaboy) y web (`npm run web:build`, restorecon). Salud `{"ok":true}`; sin sesión,
  pila/revisar y pila/config responden 403 y pila/archivo 401. Falta cargar en mercaboy los códigos
  PILA de las entidades y la actividad económica ARL (desde el panel).

- **T9b hecha sin publicar (2026-12-09):** certificado de ingresos y retenciones (Formulario 220):
  dominio `nomina/certificado220` (casillas, PDF carta con pdfkit), rutas `perfil/:id/certificado220`
  y `certificado220/pdf`, sub-pestaña "Certificado 220" en el Perfil de Nómina. Comparador 15 iguales,
  0 diferencias, 10 esperadas (solo nóminas liquidadas, liquidación de contrato guardada, NIT sin DV,
  casillas validadas). Sin GRANT nuevo. Probado en el banco: pestaña, edición de casillas, ayuda y
  descarga del PDF.

- **T9b publicada (2026-12-09):** con la autorización del usuario, API (`npm run build`, pm2 reload
  de erp-node-mercaboy) y web (`npm run web:build`, restorecon). Salud `{"ok":true}`; sin sesión,
  certificado220 responde 401 y certificado220/pdf 403.

- **T9c1 hecha (2026-12-09), sin publicar:** vista previa de la nómina electrónica sin firmar
  (`NominaElectronicaService`, pestaña "Nómina electrónica"). Comparador contra getPreXml: 1 igual, 0
  diferencias, 98 esperadas; 18 pruebas del módulo; tipos, ESLint y compilación aislada de API y web;
  revisada en el banco de capturas (febrero: 49 empleados, 3 listos, el resto sin fecha de ingreso).
  La copia `mercaboy_prueba_ne` se borró al terminar.

- **T9c1 publicada (2026-12-09):** con la autorización del usuario, API (`npm run build`, pm2 reload
  de erp-node-mercaboy) y web (`npm run web:build`, restorecon). Salud `{"ok":true}`; sin sesión,
  electronica/previa y electronica/xml responden 401.

- **T9c2 hecha (2026-12-09), sin publicar:** la vista previa de nómina electrónica suma lo pagado
  con egreso validado en el mes (anticipos de vacaciones y de prima, saldo de la prima del semestre,
  cesantías e intereses, liquidación de contrato) y arma documento para quien solo tiene pagos por
  egreso. Comparador: 2 iguales, 0 diferencias, 105 esperadas (fase 3 en febrero con egresos). Solo
  se probó lo tocado: 22 pruebas del módulo, tipos, ESLint, prettier, compilación aparte de API y web
  y la pestaña en el banco de capturas. Sin GRANT nuevo. La copia `mercaboy_prueba_ne` se borró.

- **T9c2 publicada (2026-12-09):** con la autorización del usuario, API (`npm run build`, pm2 reload
  de erp-node-mercaboy) y web (`npm run web:build`, restorecon). Salud `{"ok":true}`; sin sesión,
  electronica/previa y electronica/xml responden 401.

- **Ajustes de Resoluciones de facturación (2026-12-09), sin publicar:** pedido del usuario.
  - Guardar daba "Error interno del servidor": `erp_node` no tenía INSERT/UPDATE/DELETE en las
    nueve tablas `llx_facturacione_config_*` (el `SELECT … FOR UPDATE` ya falla sin UPDATE). Script
    `sql/2026-12-09_resoluciones-escrituras.sql`. El comparador corría como administrador y no lo
    vio: ahora corre con los permisos de producción (`SIN_GRANT=1` reproduce el error), toma el
    origen de `COMPARADOR_ORIGEN` y borra sus copias. Con el script: cero diferencias.
  - "Borrador" pasa a "Precuenta" en lo visible (resoluciones, configuración y cajas del POS,
    terminal del usuario, aperturas y cierres); la auditoría conserva los textos de integros.
  - La página: interruptores Factura, POS y Precuenta arriba (con su color); cada uno habilita su
    pestaña. Pestañas Factura, POS, Precuenta y Documento soporte, cada una con las grillas del
    documento y de sus notas crédito (notas de ajuste en documento soporte; notas débito solo si
    ya tienen resoluciones) a todo el alto y ancho; crear y editar en panel lateral (N, D, G).
  - Pruebas de lo tocado: 11 unitarias, tipos, ESLint, prettier, compilación aparte y el banco
    (encender Precuenta, editar y guardar).

- **Ajustes de Resoluciones publicados (2026-12-09):** el usuario corrió
  `sql/2026-12-09_resoluciones-escrituras.sql`; API (`npm run build`, pm2 reload de
  erp-node-mercaboy) y web (`npm run web:build`, restorecon). Salud `{"ok":true}`; sin sesión,
  listar responde 401 y editar y activar 403.

- **Ajustes de la ficha de factura de venta publicados (2026-12-09):** con la autorización del
  usuario, API y web compiladas y `erp-node-mercaboy` recargado (commit `93f40da`). Salud ok; sin
  sesión, envíos DIAN y ZIP responden 401 y subir documentos 403. Sigue: los mismos ajustes en la
  factura de compra donde apliquen.

- **Factura de compra y filtro de envíos DIAN publicados (2026-12-09):** con la autorización del
  usuario, API y web compiladas y `erp-node-mercaboy` recargado (commit `1b4ab02`). Salud ok; sin
  sesión, envíos DIAN de venta y compra responden 401 y subir/eliminar documentos de compra 403.

- **Nómina en el menú lateral publicada (2026-12-09):** con la autorización del usuario, solo la web
  (`npm run web:build`, commit `e5a17b6`): grupo Nómina propio con una entrada por sección
  (`/m/nomina?vista=…`) e Historial a todo el alto. Salud de la API ok.

- **Stock para la tienda en línea publicado (2026-12-09):** con la autorización del usuario, API
  (`npm run build`) y `pm2 reload erp-node-mercaboy`; salud `{"ok":true}`. Commit `b70ba9b`.

- **Tienda en línea · Productos a sincronizar publicada (2026-12-09):** con la autorización del
  usuario, API (`npm run build`), web (`npm run web:build`) y `pm2 reload erp-node-mercaboy`; salud
  `{"ok":true}`; rutas sin sesión 401/403. Commit `337dbc3`.

- **Tienda en línea · Clientes y Promociones publicadas (2026-12-10):** con la autorización del
  usuario, API (`npm run build`), web (`npm run web:build`) y `pm2 reload erp-node-mercaboy`; salud
  `{"ok":true}`; rutas sin sesión 401/403. Commits `1fdfeaf` y `acdecc2`.

- **Control de tiempo · Registros publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-10_tiempo-registros.sql` (verificado: `erp_node` tiene UPDATE sobre
  `llx_integrostime_registro`); API (`npm run build`) y web (`npm run web:build`, `restorecon`),
  `pm2 reload erp-node-mercaboy`. `/api/health` ok; sin sesión las rutas de
  `web/control-tiempo/registros` responden 401/403. Commit `2c9ca58`. Control de tiempo es grupo
  propio del menú; Mi jornada, Estado de horarios, Alertas y Lector biométrico siguen "En migración".

- **Control de tiempo · Estado de horarios y Alertas publicadas (2026-12-10):** con la
  autorización del usuario, API (`npm run build`) y web (`npm run web:build`, `restorecon`),
  `pm2 reload erp-node-mercaboy`. `/api/health` ok; sin sesión `web/control-tiempo/horarios`
  responde 401. Commit `9e50e99`. Sin permisos nuevos (solo lectura).

- **Control de tiempo · Mi jornada (CT3a) hecha sin publicar (2026-12-10):** estado del día,
  marcar y "¿Emergencia?" en `web/control-tiempo/mi-jornada`; `TurnosService.asignarDesdeFichaje`
  escribe el turno que elige un rotativo. Comparador `comparar-tiempo-mi-jornada.mts`: 30 iguales,
  0 diferencias, 2 esperadas (hora local en vez de UTC; origen `web`). Necesita
  `sql/2026-12-10_tiempo-marcar.sql` (INSERT sobre `llx_integrostime_registro` y
  `llx_integrostime_registro_intento`) antes de publicar. Quedan para CT3b: horas extra, justificar
  salidas tardías y programación del rotativo.

- **Control de tiempo · Mi jornada (CT3a) publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-10_tiempo-marcar.sql` (verificado: `erp_node` tiene INSERT sobre
  `llx_integrostime_registro` y `llx_integrostime_registro_intento`); API (`npm run build`) y web
  (`npm run web:build`, `restorecon`), `pm2 reload erp-node-mercaboy`. `/api/health` ok; sin sesión
  `web/control-tiempo/mi-jornada` responde 401 y marcar/excepcion 403. Commit `15cb679`.

- **Control de tiempo · Mi jornada: horas extra (CT3b) hecha (2026-12-10), sin publicar:**
  `HorasExtraJornadaService` y su repositorio, rutas `extras`, `horas-extra` (POST, GET y PUT
  `:id`) y `justificar-salida` en `web/control-tiempo/mi-jornada`, y en la pantalla las salidas
  tardías por justificar, las horas extra de hoy (registrar con H y cambiar las pendientes) y los
  próximos 14 turnos del rotativo. Nómina → Horas extra muestra la actividad como texto. Comparador
  `comparar-tiempo-horas-extra.mts` (puente `php/tiempo-marcar-copia.php` ampliado): 19
  comparaciones, 0 diferencias, 1 esperada (actividad escapada); con `SIN_SCRIPT=1` registrar
  falla con "INSERT command denied". Comparador de Nómina → Horas extra sin cambios (0
  diferencias, 11 esperadas). Pruebas solo de lo tocado: 24 + 1 nueva, tipos, lint y formato,
  compilación aparte; en el banco registré, cambié y justifiqué desde los paneles y lo dejé como
  estaba. Falta que el usuario corra `sql/2026-12-10_tiempo-horas-extra.sql`.

- **Control de tiempo · Mi jornada: horas extra (CT3b) publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-10_tiempo-horas-extra.sql` (verificado con SHOW GRANTS: INSERT y UPDATE en
  `llx_integrostime_horas_extra`). API (`npm run build`) y web (`npm run web:build`), `pm2 reload
erp-node-mercaboy`. Health `{"ok":true}`; sin sesión `extras` y `horas-extra/:id` (GET) 401,
  registrar, cambiar y justificar 403. No se registraron horas extra en producción.

- **Control de tiempo · Lector biométrico (CT4a) hecha (2026-12-10), sin publicar:**
  `LectorService`, `LectorRepositorio` y `FotosLector` (fotos en
  `DOL_DOCUMENTS_ROOT/integrostime/rostros`, con el dueño de la carpeta del módulo), rutas en
  `web/control-tiempo/lector` y la pantalla `tiempo-lector` (empleados con panel por empleado y
  comandos recientes). El agente local sigue con la API REST del ERP actual. Comparador
  `comparar-tiempo-lector.mts` (puente `php/tiempo-lector-copia.php`): 23 comparaciones, 0
  diferencias, 3 esperadas; con `SIN_SCRIPT=1` vincular falla con "INSERT command denied".
  Pruebas solo de lo tocado: 11 nuevas del lector (28 del módulo), prueba del menú, tipos, lint y
  formato, compilación aparte; en el banco vinculé, sincronicé y simulé la respuesta del agente, y
  lo dejé como estaba. Falta que el usuario corra `sql/2026-12-10_tiempo-lector.sql`.

- **Control de tiempo · Lector biométrico (CT4a) publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-10_tiempo-lector.sql` (verificado con `SHOW GRANTS`); API (`npm run build`) y web
  (`npm run web:build`) compiladas, `erp-node-mercaboy` recargado; `/api/health` ok; sin sesión
  las rutas de `web/control-tiempo/lector` responden 401/403. Commit de la etapa: `3cff58c`.
  Sigue CT4b (configuración del lector), con el usuario.

- **CT4b configuración del lector hecha sin publicar (2026-12-10, `e43f6dc`):** pantalla
  `tiempo-lector-config` (solo administradores) con conexión, reglas, mensajes, diagnóstico y
  eliminar empleados. Comparador contra el AJAX real: 37 comparaciones, 34 iguales, 0 diferencias,
  3 esperadas. Pruebas: 19 del lector (8 nuevas), menú web, tipos, estilo y compilación aparte; en
  el banco, guardar reglas y probar ping con respuesta simulada del agente; banco restaurado. Sin
  script de permisos nuevo (`llx_const` ya tiene INSERT/DELETE). Falta publicar.

- **CT4b configuración del lector publicada (2026-12-10):** con la autorización del usuario, API
  (`npm run build`) y web (`npm run web:build`) compiladas, `erp-node-mercaboy` recargado;
  `/api/health` ok; sin sesión `web/control-tiempo/lector/configuracion` responde 401 y sus
  escrituras 403. Commit de la etapa: `e43f6dc`. Control de tiempo queda migrado en la web (las
  rutas del agente siguen en el ERP actual).

- **Tienda en línea · Configuración hecha sin publicar (2026-12-10, `a7b7f6e`):** pantalla
  `tienda-configuracion` (solo administradores). Comparador contra `admin/setup.php` real: 17
  comparaciones, 14 iguales, 0 diferencias, 3 esperadas. Pruebas: 22 de la tienda (8 nuevas),
  tipos, estilo y compilación aparte; en el banco, con la tienda apuntando a un servidor falso
  local, "Probar conexión" y Guardar sin cambios; banco restaurado. Sin script de permisos.

- **Tienda en línea · Configuración publicada (2026-12-10):** con la autorización del usuario, API
  (`npm run build`) y web (`npm run web:build`) compiladas, `erp-node-mercaboy` recargado;
  `/api/health` ok; sin sesión `web/tienda-en-linea/configuracion` responde 401 y guardar y probar 403. Commit de la etapa: `a7b7f6e`.

- **Tienda en línea · Categorías de la tienda publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-10_tienda-categorias.sql` (verificado con SHOW GRANTS). API (`npm run build`) y web
  (`npm run web:build`) compiladas, `pm2 reload erp-node-mercaboy`. Salud `{"ok":true}`; sin sesión
  GET categorías 401, guardar y asociar por nombre 403. Commit 8d49af6. Con esto todas las pantallas
  de la tienda están en la web; falta el motor de envío (con el usuario y una tienda de pruebas).

- **Mezcla de feat/nomina (Yeison) publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-08_egresos-pagos-dolibarr.sql` (faltaba en producción: INSERT en
  `llx_paiementfourn` y `llx_paiementfourn_facturefourn`) y la línea de `llx_cesantias` de
  `sql/2026-12-10_nomina-pagos-familia.sql`; la de `llx_nomina_empleado_familia` falló porque la
  tabla no existe (el módulo de nómina de Dolibarr en mercaboy no la trae): correrla cuando exista;
  mientras tanto las rutas de familia responden 503. API y web compiladas, `pm2 reload
erp-node-mercaboy`. Salud `{"ok":true}`; sin sesión familia 401, pagos 403, egresos 401; sin
  errores en el registro. Commit e2bd5d5.

- **Nómina · pantallas de pagos publicadas (2026-12-10):** con la autorización del usuario, solo la web
  (`npm run web:build`, restorecon). Commit 3110909: pagar/anular el anticipo de vacaciones y consignar
  cesantías al fondo con el orquestador de pagos de Yeison. Sin sesión las rutas de pagos responden 403.

- **Nómina · familia y contactos publicadas (2026-12-10):** con la autorización del usuario, solo la web
  (`npm run web:build`, restorecon). Commit 37ea6ba: sub-pestaña Familia del Perfil de Nómina y
  "Contactos y familia" en el menú. En producción responden 503 con aviso hasta que Dolibarr cree
  `llx_nomina_empleado_familia` (luego, la línea pendiente de `sql/2026-12-10_nomina-pagos-familia.sql`).

- **Nómina · descargas extra publicadas (2026-12-10):** con la autorización del usuario, solo la web
  (`npm run web:build`, restorecon). Commit 3e74796: ZIP y PDF combinado de varias liquidaciones, ZIP de
  desprendibles elegidos y documentos por empleado; `descargarArchivo` lee `filename*=UTF-8''`.
  Con esto todas las rutas de la API de Yeison tienen pantalla.

- **Pedidos de venta PD1 publicada (2026-12-10):** con la autorización del usuario, API y web
  (`npm run build`, `npm run web:build`, restorecon, `pm2 reload erp-node-mercaboy`). Commit f53a73f:
  listado y ficha de consulta de pedidos (web/pedidos, commande.lire). Comparador contra Commande de
  Dolibarr 81/0. Solo lectura: sin GRANT.

- **Pedidos de venta PD2 publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-10_pedidos-acciones.sql` (verificado con SHOW GRANTS). API (`npm run build`) y web
  (`npm run web:build`) compiladas, `pm2 reload erp-node-mercaboy`. Health ok; sin sesión validar,
  anular, reabrir, no-facturado y eliminar responden 403. Commit e2d4424.

- **Pedidos de venta PD3a publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-10_pedidos-factura.sql` (verificado con SHOW GRANTS: INSERT en
  `llx_element_contact` y `llx_commandedet_extrafields`). API (`npm run build`) y web
  (`npm run web:build`) compiladas, `pm2 reload erp-node-mercaboy`. `/api/health` ok; sin sesión
  `GET /api/web/pedidos/:id/factura` 401 y `POST` 403. Sin facturas creadas en producción.
  Commit c472ac6.

- **Pedidos de venta PD3b publicada (2026-12-10):** con la autorización del usuario, API
  (`npm run build`) y web (`npm run web:build`), `pm2 reload erp-node-mercaboy`. Sin script de
  permisos. Salud `{"ok":true}`; sin sesión `GET /api/web/pedidos/:id/pdf` responde 401. Commit
  c088810 (PDF orden_venta_simple, botón P en la ficha).

- **Pedidos de venta PD4a publicada (2026-12-10):** con la autorización del usuario, API (`npm run build`)
  y web (`npm run web:build`), `pm2 reload erp-node-mercaboy`. Health ok; sin sesión opciones y
  clientes responden 401, crear y editar 403. Sin script de permisos. Commit 5e12f7f.

- **Pedidos de venta PD4b publicada (2026-12-10):** con la autorización del usuario, API
  (`npm run build`) y web (`npm run web:build`), recarga de `erp-node-mercaboy`. Sin script de
  permisos. Verificado: `/api/health` ok; sin sesión, buscar productos 401 y agregar, cambiar y
  quitar líneas 403; la ficha publicada trae «Agregar producto». Con esto Pedidos de venta queda
  completo en la web (commit 4a4bd2b).

- **Gastos y viáticos GV1 publicada (2026-12-10):** con la autorización del usuario, API (`npm run build`)
  y web (`npm run web:build`), `pm2 reload erp-node-mercaboy`. Salud ok; sin sesión, resumen y ficha
  401 y consulta 403. Solo lee: sin script de permisos (commit ec91b02).

- **Gastos y viáticos GV2a publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-10_viaticos-solicitudes.sql` (verificado con SHOW GRANTS). API y web compiladas,
  `pm2 reload erp-node-mercaboy`. Salud ok; sin sesión, opciones 401 y crear, editar y eliminar 403
  (commit cb1543c).

- **Gastos y viáticos GV2b publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-10_viaticos-gastos.sql` (verificado con SHOW GRANTS: INSERT, UPDATE, DELETE en
  llx_gastosviaticos_gastos). API (`npm run build`) y web (`npm run web:build`) compiladas,
  `pm2 reload erp-node-mercaboy`. Health `{"ok":true}`; sin sesión: opciones, cuentas, gasto y
  soportes 401; registrar, editar, eliminar y subir soporte 403. La carpeta de soportes de
  producción es `/var/www/erp-mercaboy/erp/htdocs/custom/gastosviaticos/documentos_anexos`
  (dirname de DOL_DOCUMENTS_ROOT), la misma del ERP actual. Commits 469c252 y 6053367.

- **Gastos y viáticos GV3a publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-10_viaticos-desembolso.sql` (verificado con SHOW GRANTS: INSERT en
  llx_gastosviaticos_historial). API y web compiladas, `erp-node-mercaboy` recargado; health ok;
  sin sesión pagos/bancos 401 y desembolsar, anular-desembolso, pagar-exceso y anular-exceso 403;
  la web publicada trae el panel de pago del viático. Commit 8d36c51.

- **Gastos y viáticos GV3b publicada (2026-12-10):** con la autorización del usuario, API y web
  compiladas y `erp-node-mercaboy` recargado, junto con la mezcla de "Textos: sin mencionar Dolibarr"
  de Yeison (8b30276) y el ajuste de mensajes de pedidos (9d9a4d8). Health ok; reintegro y
  anular-reintegro responden 403 sin sesión; la ficha publicada trae "Registrar reintegro". Sin
  script de permisos.

- **Gastos y viáticos GV4a publicada (2026-12-10):** con la autorización del usuario, API y web
  compiladas y `erp-node-mercaboy` recargado. Health ok; legalizar y revertir-legalizacion
  responden 403 sin sesión; la ficha publicada trae "Revertir legalización". Sin script de
  permisos. Antes de usarla: revisar que GASTOSVIATICOS_CUENTA_ANTICIPO no sea la cuenta de
  anticipos a proveedores de Contabilidad.

- **Gastos y viáticos GV4b publicada (2026-12-10):** con la autorización del usuario, API (`npm run build`) y web (`npm run web:build`) compiladas y `erp-node-mercaboy` recargado. Salud `{"ok":true}`; sin sesión, cobrar-nomina y anular-cobro-nomina responden 403; la ficha publicada trae «Cobrar por nómina»; sin errores en pm2. Sin script de permisos (las deducciones ya tienen GRANT desde 2026-12-08).

- **Gastos y viáticos GV5 publicada (2026-12-10):** con la autorización del usuario, API (`npm run build`) y web (`npm run web:build`) compiladas y `erp-node-mercaboy` recargado. Salud `{"ok":true}`; sin sesión, leer la configuración y los permisos responden 401 y guardar 403; la pantalla «Configuración de viáticos» está en el build; sin errores en pm2. Sin script de permisos. Con GV5, Gastos y viáticos queda completo en la web.

- **Bodega (EWM) EW1 diseño de la bodega publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-10_bodega-diseno.sql` (verificado con SHOW GRANTS); API y web compiladas,
  erp-node-mercaboy recargado; health ok, rutas `web/bodega` responden 401/403 sin sesión.

- **Bodega (EWM) EW2a recepciones publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-10_bodega-recepciones.sql` (verificado con SHOW GRANTS); API y web compiladas,
  erp-node-mercaboy recargado; health ok, rutas de recepciones responden 401/403 sin sesión.

- **Bodega (EWM) EW2b almacenados publicada (2026-12-10):** con la autorización del usuario, API y
  web compiladas, erp-node-mercaboy recargado; health ok, rutas de almacenados responden 401/403 sin
  sesión. Sin script de permisos nuevo.

- **Bodega (EWM) EW2c salidas publicada (2026-12-10):** con la autorización del usuario, API y web
  compiladas y erp-node-mercaboy recargado. Health ok; sin sesión las rutas de salidas responden
  401/403; el componente está en el dist y pm2 no muestra errores. Sin GRANT nuevo. Commit 11bb691.

- **Bodega (EWM) EW3a informes publicada (2026-12-10):** con la autorización del usuario, API y web
  compiladas y erp-node-mercaboy recargado. Health ok; sin sesión existencias y movimientos
  responden 401; los componentes están en el dist y pm2 no muestra errores. Solo lee. Commit ebffe0c.

- **Bodega (EWM) EW3b inventario de bodega publicada (2026-12-10):** con la autorización del
  usuario, API y web compiladas y erp-node-mercaboy recargado. Health ok; sin sesión las rutas de
  conteos responden 401/403; el componente está en el dist y pm2 no muestra errores. Sin GRANT
  nuevo. Commit b269096.

- **Bodega (EWM) EW4a remisiones (consulta) publicada (2026-12-10):** con la autorización del
  usuario, API y web compiladas y `erp-node-mercaboy` recargado. `/api/health` ok; sin sesión las
  rutas `remisiones/salida`, `remisiones/entrada` y la ficha responden 401. Solo lee; sin GRANT.

- **Bodega (EWM) EW4b1 validar y eliminar remisiones publicada (2026-12-10):** el usuario corrió
  `sql/2026-12-10_bodega-remisiones.sql` (verificado con SHOW GRANTS: DELETE en las cuatro tablas de
  remisiones). API y web compiladas y `erp-node-mercaboy` recargado. `/api/health` ok; sin sesión
  validar y eliminar responden 403 y el listado 401.

- **Bodega (EWM) EW4b2 crear y editar remisiones publicada (2026-12-11):** el usuario corrió
  `sql/2026-12-11_bodega-remisiones-edicion.sql` (verificado con SHOW GRANTS). API y web compiladas,
  erp-node-mercaboy recargado; health ok; sin sesión las rutas nuevas responden 401/403. Commit b247f23.

- **Bodega (EWM) EW4c cargar remisiones desde Excel publicada (2026-12-11):** con la autorización
  del usuario, API y web compiladas, erp-node-mercaboy recargado; health ok; sin sesión plantilla y
  opciones responden 401 y cargar 403. Sin GRANT nuevo. Commit 1c0e4cd. Con esto Bodega (EWM) queda
  completo en la web.

- **Agenda AG1 calendario publicada (2026-12-11):** con la autorización del usuario, API y web
  compiladas y `erp-node-mercaboy` recargado. Health ok; sin sesión `GET agenda`, `agenda/automaticos`
  y `agenda/:id` responden 401. Solo lee, sin GRANT. Commit 45a2f94.

- **Agenda AG2 publicada (2026-12-11):** el usuario corrió `sql/2026-12-11_agenda-edicion.sql`
  (verificado con SHOW GRANTS). API y web compiladas, `erp-node-mercaboy` recargado; `/api/health`
  ok; sin sesión opciones responde 401 y crear/editar/mover/hecho/eliminar 403. Commit 509024d.

- **Mezcla de Yeison publicada (2026-12-11):** commits de feat/product-manager (productos fase 0–1,
  fabricación: listas de materiales 2a/2b y puestos de trabajo 3, cuenta única de pago en nómina),
  mezclados en 961035d sin conflictos. El usuario corrió las 4 líneas de listas de materiales de
  `sql/2026-12-10_fabricacion-web.sql` (verificado con SHOW GRANTS). Las de puestos de trabajo no se
  corren: las tablas `llx_workstation_*` no existen en mercaboy (módulo apagado). API y web
  compiladas, `erp-node-mercaboy` recargado; `/api/health` ok.

- **Tienda en línea EN1 motor de envío (productos) publicada (2026-12-11):** con la autorización
  del usuario, API y web compiladas y `erp-node-mercaboy` recargado (28666d0). Health ok; sin
  sesión `enviar-pendientes` y `enviar` responden 403. El envío automático sigue apagado
  (`TIENDA_ENVIO_COLA` no está en `tenants/mercaboy.env`); los botones de la pantalla envían a la
  tienda real.

- **Tienda en línea EN2 clientes y promociones publicada (2026-12-11):** el usuario corrió
  `sql/2026-12-11_tienda-envio-promociones.sql` (verificado con SHOW GRANTS); API y web compiladas
  y `erp-node-mercaboy` recargado (7f7d958). Health ok; sin sesión las rutas de envío de clientes y
  promociones responden 403. El envío automático sigue apagado (`TIENDA_ENVIO_COLA` sin definir en
  `tenants/mercaboy.env`).

- **Control de acceso IA1 publicada (2026-12-11):** el usuario corrió
  `sql/2026-12-11_control-acceso.sql` (8 tablas `llx_iac_*`, `llx_user.ip_bypass` y GRANT,
  verificados). Compilada la API y la web y recargado erp-node-mercaboy: health ok, rutas
  401/403 sin sesión, login responde 400 sin datos. El control queda apagado (sin IAC_ENABLED).

- **Control de acceso IA2 perfiles de horario publicada (2026-12-11):** con la autorización del
  usuario, API y web compiladas y erp-node-mercaboy recargado (8ae1cc6). Health ok; sin sesión las
  rutas de perfiles responden 401/403. Sin GRANT nuevo (usa el de IA1).

- **Control de acceso IA3a horarios de usuarios y Mi horario publicada (2026-12-11):** con la
  autorización del usuario, API y web compiladas y erp-node-mercaboy recargado (ed64a0e). Health
  ok; sin sesión las rutas responden 401/403. Sin GRANT nuevo. Nada se bloquea todavía (IA3b).

- **Control de acceso IA3b publicada (2026-12-11):** con la autorización del usuario, API y web
  compiladas y erp-node-mercaboy recargado (c28439b). /api/health ok; sin sesión
  web/sesion/horario y la configuración responden 401 y guardar/«Todos con 24 horas» 403; la web
  trae el aviso de cierre. Sin GRANT nuevo (usa los de IA1). El control por horario queda
  apagado hasta que el administrador lo encienda. Con esto integrosac queda completo en la web.

- **Correo CO1 cuentas y proveedores publicada (2026-12-11):** el usuario corrió
  `sql/2026-12-11_correo.sql` (tablas `llx_erp_correo_*` y GRANT, verificados). Build de API y
  web y reload de `erp-node-mercaboy`; `/api/health` ok, rutas de correo 401/403 sin sesión.

- **Correo CO2 cola e historial publicada (2026-12-11):** con la autorización del usuario, build de
  API y web y reload de `erp-node-mercaboy`; `/api/health` ok, rutas de envíos 401/403 sin sesión,
  sin errores al arrancar. Cola de correo encendida (`CORREO_COLA` por defecto true).

- **Correo CO3 plantillas publicada (2026-12-11):** el usuario corrió
  `sql/2026-12-11_correo-plantillas.sql` (GRANT verificado). Build de API y web y reload de
  `erp-node-mercaboy`; `/api/health` ok, rutas de plantillas 401/403 sin sesión.

- **Correo CO4a facturas y notas crédito publicada (2026-12-11):** con la autorización del usuario, API y web compiladas y erp-node-mercaboy recargado. `/api/health` ok; sin sesión `GET /api/web/facturas/:id/correo` 401 y `POST` 403; sin errores en pm2. No necesita GRANT. Commit b0502d2.

- **Correo CO4b recibos y egresos publicada (2026-12-11):** con la autorización del usuario, API y web compiladas y erp-node-mercaboy recargado. /api/health ok; sin sesión las rutas pdf/correo de recibos y egresos responden 401/403; la web trae los botones PDF y Enviar. No necesita GRANT.

- **Correo CO4c1 órdenes de compra, pedidos y documento soporte publicada (2026-12-11):** con la
  autorización del usuario se compiló la API y la web y se recargó erp-node-mercaboy. Health ok;
  sin sesión las rutas `:id/correo` de órdenes, pedidos y facturas de proveedor responden 401 (GET)
  y 403 (POST); la web trae el botón «Enviar». Sin GRANT nuevo.

- **Correo CO4c2 presupuestos publicada (2026-12-11):** con la autorización del usuario se compiló
  la API y la web y se recargó erp-node-mercaboy. Health ok; sin sesión `GET/POST
  /api/web/presupuestos/:id/correo` responden 401 y 403; la ficha del presupuesto usa el panel
  común de correo. Sin GRANT nuevo.

- **Correo CO4d nómina publicada (2026-12-11):** con la autorización del usuario, desprendibles y
  avisos de dotación por la cola de correo (d4d83fb, mezcla ba88860). Health ok; rutas de correo de
  desprendibles 401/403 sin sesión; la web trae el panel nuevo; sin errores en pm2. Sin GRANT.

- **Correo CO5a envío masivo de facturas publicada (2026-12-11):** con la autorización del
  usuario (d49bd0f). Health ok; `GET /api/web/correo/lotes/:lote` 401 sin sesión; la web trae el
  panel `erp-envio-masivo`; sin errores en pm2. Sin GRANT.

- **Correo CO5b envío masivo en el resto de listados publicada (2026-12-11):** con la
  autorización del usuario (ae3e4b4). Health ok; el botón común está en los 7 listados de la web;
  sin errores en pm2. Sin GRANT. Plan de correo CO1–CO5 completo.

- **Pie del menú publicado (2026-12-11):** con la autorización del usuario, Powered by Integros 365
  con enlace a integros365.com y versión v0.1.0 (d936033) y favicon.png (1c9c03a). El sitio sirve
  integros365.png, integros365-icono.png y favicon.png (200); index.html pide favicon.png.

- **Ajuste del pie del menú publicado (2026-12-11):** con la autorización del usuario, logo más
  pequeño, pie siempre visible y desplazamiento solo de la lista (11e2823). Health ok; la web
  publicada trae el estilo nuevo; versión compilada con el commit 11e2823.

- **Correo: mensaje de pedido, certificados de retención y Mi jornada publicados (2026-12-11):** con la autorización del usuario se publicó 55e275d (API y web, reload de erp-node-mercaboy). /api/health ok; sin sesión enviarMensajePedido 401, solicitudes 403/401 y marcar 403. Van a la cola solo con cuenta de «Otros avisos»; producción aún no tiene cuentas, así que siguen saliendo por el correo del ERP clásico. Se mezcló además el commit de Yeison 1831ee6 (reglas de acceso a datos en CLAUDE.md).
