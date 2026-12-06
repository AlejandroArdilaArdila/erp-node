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

| Parte                          | Estado                                   | Commit                                                                            | Notas                                                                                                                                                                                                                                                                                                                          |
| ------------------------------ | ---------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Registros contables            | Publicado                                | afffda8                                                                           | Contabilidad › Registros contables: por movimiento y por cuenta, año fiscal, filtros, exportar. Totales iguales a SUM directo (8.611 movimientos de 2026, débito = crédito = 3.538.669.647,91).                                                                                                                                |
| Información tributaria         | Hecho, sin publicar (falta GRANT)        | rama `tanda-contabilidad` («Configuración: información tributaria…»)              | Configuración › Información tributaria: periodicidad, UVT, salario mínimo, CIIU, actividades ICA, conceptos de retención, ReteICA por ciudad. Sonda con permisos de producción OK (`sql/diagnostico/probar-informacion-tributaria.mts`).                                                                                       |
| Plan de cuentas (PUC)          | Hecho, sin publicar (falta GRANT)        | rama `tanda-contabilidad` («feat(contabilidad): plan de cuentas y plantillas…»)   | Configuración › Plan de cuentas: listado, crear, editar, activar/inactivar, eliminar, con auditoría. Sonda OK (`probar-puc.mts`); lecturas verificadas con el usuario de producción.                                                                                                                                           |
| Plantillas contables           | Hecho, sin publicar (falta GRANT)        | rama `tanda-contabilidad` («feat(contabilidad): plan de cuentas y plantillas…»)   | Configuración › Plantillas contables: listado, líneas, clonar, eliminar, historial. Sonda OK (`probar-plantillas.mts`); lecturas verificadas con el usuario de producción.                                                                                                                                                     |
| Notas contables                | Hecho, sin publicar (falta GRANT)        | rama `tanda-contabilidad` («feat(contabilidad): notas contables»)                 | Contabilidad › Notas contables: listado, borrador con movimientos, validar (consecutivo y asiento), modificar, anular (asiento contrario si el mes está cerrado), clonar. Sonda OK (`probar-notas.mts`); lecturas verificadas con el usuario de producción.                                                                    |
| Cierre fiscal                  | Hecho, sin publicar (falta GRANT)        | rama `tanda-contabilidad` («feat(contabilidad): cierre fiscal»)                   | Contabilidad › Cierre fiscal: cuentas de utilidad/pérdida, vista previa (clases 4 a 7 por cuenta y tercero), generar la nota de cierre con su asiento (periodo 13), anular e historial. Sonda OK con permisos de producción (`probar-cierre-fiscal.mts`): 316 líneas, asiento cuadrado, clases 4 a 7 en cero.                  |
| Retenciones que me practicaron | Fase 1 hecha, sin publicar (falta GRANT) | rama `tanda-contabilidad` («feat(contabilidad): retenciones que me practicaron…») | Contabilidad › Retenciones que me practicaron: conciliación registrado contra certificados (por periodo o año, resumen por estado), detalle, certificados con soporte, estado manual. Sonda OK con permisos de producción (`probar-retenciones.mts`). Consolidación, ajuste, Excel, solicitudes y tarjetas siguen en integros. |
| Comprobantes de egreso         | Publicado                                | «Egresos: listado con grilla del servidor, ficha y anular borradores»             | Finanzas › Comprobantes de egreso: listado de todos los tipos con filtros y total, ficha con asiento, pago a proveedor, anular libres, anticipos, pagos simples y borradores. Lecturas verificadas con el usuario de producción.                                                                                               |
| Recibos de caja                | Publicado                                | «Recibos de caja: listado, ficha, cobrar a un cliente y anular borradores»        | Finanzas › Recibos de caja: listado con filtros y total, ficha con asiento, cobrar a un cliente (Registrar pago de la factura de venta) y anular borradores. Lecturas verificadas con el usuario de producción.                                                                                                                |
| Cuentas por defecto            | No se porta                              | —                                                                                 | En integros no tiene efecto en ningún cálculo (ver decisiones).                                                                                                                                                                                                                                                                |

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

### Scripts SQL pendientes de correr (usuario)

- `sql/2026-12-06_contabilidad-parametrizacion.sql` (en la rama `tanda-contabilidad`): GRANT de
  escritura sobre las tablas de la información tributaria, el PUC (`llx_cuentas_contables`) y las
  plantillas contables (con su historial) y las notas contables (con sus movimientos); a medida
  que avance la tanda, retenciones recibidas (certificados y estado de la conciliación, ya incluidos). Es un solo script acumulado e idempotente.

### Sin publicar

Lo que depende del script vive en la rama `tanda-contabilidad` (encima de `feat/tablero-inicio`;
se rebasa con cada cambio de la bitácora, por eso se cita por título y no por hash),
para que publicar lo de solo lectura no arrastre pantallas que fallarían sin permisos. Cuando el
script esté corrido: unir la rama, correr `npm run check` y publicar.

- Información tributaria.
- Plan de cuentas.
- Plantillas contables.
- Notas contables.
- Cierre fiscal.
- Retenciones que me practicaron.
