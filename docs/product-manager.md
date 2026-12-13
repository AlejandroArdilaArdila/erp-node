# Área Product Manager (PM): servicios, listas de materiales, puestos de trabajo y fabricación

Plan por fases para llevar a la aplicación web lo que hoy se hace en el ERP clásico con los módulos
Productos/Servicios, BOM (listas de materiales), Workstation (puestos de trabajo) y MRP (órdenes de
fabricación). Rama de trabajo: `feat/product-manager`.

Estado: fases 0, 1, 2a, 3, 2b, 4a (2026-12-10) y 4b (2026-12-11) hechas. La 5, aplazada.

## Fases

| Fase | Qué                                                                                                                                                                                                                                                                                                                                                                                                                                             | Escribe stock |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 0    | Preparación, sin lógica de negocio: este documento, esquema `libs/database/src/legacy/schema/fabricacion.ts`, `sql/2026-12-10_fabricacion-web.sql` (SELECT; escrituras comentadas por fase) y línea base `sql/diagnostico/linea-base-pm.sql`.                                                                                                                                                                                                   | No            |
| 1    | Servicios en el listado y la ficha de productos: columna y filtro Tipo, stock vacío para servicios, campo Duración (solo servicios), no convertir en servicio un producto con existencias, permisos `service.*` por tipo.                                                                                                                                                                                                                       | No            |
| 2a   | Hecha. Listas de materiales, solo lectura: listado, ficha con líneas y costo (port de `Bom::calculateCosts`: componentes a `cost_price`/PMP, sublistas recursivas, servicios de mano de obra por duración × tarifa del puesto).                                                                                                                                                                                                                 | No            |
| 3    | Hecha. Puestos de trabajo: listado y ficha con edición (tipo, operarios, tarifas hora operario/máquina, grupos de usuarios, máquinas), activar/desactivar y eliminar si no se usa.                                                                                                                                                                                                                                                              | No            |
| 2b   | Hecha. Edición de listas de materiales: crear, editar cabecera y líneas (cantidad, congelada, eficiencia, unidad, puesto, posición), validar, volver a borrador, desactivar, reabrir, clonar y eliminar.                                                                                                                                                                                                                                        | No            |
| 4a   | Hecha. Órdenes de fabricación sin stock: crear desde una lista (líneas `toconsume`/`toproduce`), editar en borrador, validar, cancelar. Ref única por entidad con consecutivo bloqueado al final de la transacción.                                                                                                                                                                                                                             | No            |
| 4b   | Hecha. Consumir y producir: movimientos con `MovimientosStockService.registrar` (sin cambiar su firma), candado por OF, productos bloqueados `FOR UPDATE` ordenados por id, y las protecciones de `custom/integros/class/integros_mrp_proteccion.class.php` (no volver a borrador con movimientos, no duplicar un producto ya consumido, no editar un consumo registrado sin ajustar stock, no borrar una producción, revertir con una salida). | Sí            |
| 5    | Variantes de producto: **aplazada**. Las variantes viven en el contrato del POS (catálogo, códigos, venta) y no se tocan hasta tener un plan acordado con el equipo del POS.                                                                                                                                                                                                                                                                    | —             |

Orden de publicación: 0 → 1 → 2a → 3 → 2b → 4a → 4b. Cada fase lleva sus GRANT en
`sql/2026-12-10_fabricacion-web.sql` (o un script nuevo con fecha) y sus pruebas.

## No tocar

Contratos de los POS y escritores de stock que ya funcionan en producción:

- La venta POS y su descuento de stock, **incluidos los servicios** (`venta-pos-nativa.ts`,
  `sp_pos_crear_ticket_v1`). Los servicios tienen stock negativo por esto: es conocido y no se
  corrige en estas fases.
- Notas crédito POS.
- `catalogo-pos.*`, `codigos-operativos.*`.
- Rutas `api.php/integrospos/*` y `api.php/integros/tomafisica/*`.
- La firma de `MovimientosStockService.registrar` (4b la usa tal cual).
- Los filtros `fk_product_type = 0` de existencias y tomas físicas se quedan: los servicios no se
  cuentan ni se ajustan.

## Decisiones pendientes

1. **Contabilidad de la mano de obra** (fase 4b): ¿la producción genera asiento (consumo de
   materiales contra inventario de producto terminado, mano de obra contra un pasivo o gasto)? El
   ERP clásico no contabiliza la OF; si no se decide, 4b solo mueve stock y costo como el clásico.
   **4b se hizo así** (sin asiento); el punto para agregarlo queda marcado en
   `orden-fabricacion-produccion-reglas.ts` (`OperacionProduccion`).
2. **Apagar las OF en el ERP clásico al publicar 4b**: dos sistemas moviendo stock de la misma OF
   rompen las protecciones (el candado de erp-node no lo ve el PHP). Propuesta: al publicar 4b,
   quitar el permiso `mrp` de escritura en el ERP clásico o ocultar los botones de producir.

## Fase 0: decisiones

- `fabricacion.ts` declara ya las columnas que usarán las fases 2 a 4 (no todas las de la tabla:
  sin notas, `import_key`, `model_pdf`, `last_main_doc`, `extraparams`, proyecto ni tercero). Es
  una excepción acotada a "declarar solo lo que se usa" de CLAUDE.md: al publicar cada fase se
  quitan las columnas que no se usaron. `llx_c_units` ya estaba declarada (`unidadesMedida` en
  `configuracion.ts`).
- El script SQL solo da SELECT (erp_node ya lo tiene sobre toda la base: queda explícito). Las
  escrituras van comentadas con la fase que las necesita.

## Fase 1: decisiones

- **Tipo en el listado**: columna "Tipo" (Producto/Servicio) con filtro de lista; la API ya filtraba
  por `tipo`. El Stock de un servicio se muestra vacío (no el número negativo que deja la venta POS).
- **Duración** (`llx_product.duration`): mismo formato del ERP clásico, número entero + unidad de
  `llx_c_units` tipo `time` (`s`, `mn`, `h`, `d`, `w`, `m`, `y`; p. ej. `8h`, `30mn`). También se
  aceptan `i` y `min`, que `Product::getProductDurationHours` entiende. Solo se lee y escribe en
  servicios; en productos la columna no se toca. Valores sin número (`h`, `0s`, `0`, vacío: 1.086
  filas en la copia) se leen como "sin duración"; al borrarla se guarda vacío (`''`).
- **No convertir en servicio un producto con existencias** (Corrige el ERP clásico, que lo permite
  con `setValueFrom` sin revisar nada): 409 si alguna fila de `llx_product_stock` es distinta de 0.
- **Permisos `service.*`**: el ERP clásico (`product/card.php` y `custom/integros/product/card.php`)
  exige `service.lire` / `creer` / `supprimer` para ver, editar y eliminar un servicio. La web aplica
  la misma regla **además** de `produit.*` (la entrada al área sigue siendo `produit.lire`): ver la
  ficha o sus pestañas de un servicio exige `service.lire`; crear, editar, cambiar precio, notas y
  documentos de un servicio (o convertir en servicio) exige `service.creer`; eliminarlo,
  `service.supprimer`. El listado mixto se queda como en el clásico (`produit|service`). Pendiente
  para el equipo: un usuario con solo `service.*` (sin `produit.lire`) no entra al área en la web.
- Menú "Servicios" (listado prefiltrado): no se hizo. El menú admite parámetros (`consulta`), pero
  la entrada "Productos y servicios" (sin parámetros) quedaría marcada a la vez, abrir una ficha
  reemplaza los parámetros de la URL y el menú no sabe exigir dos permisos a la vez
  (`produit.lire` y `service.lire`). Con la columna Tipo el filtro es un clic.
- Lo que no cambia: la lista de cambios de precio (`CambiosPrecioService`) no revisa `service.*`
  (su permiso es el de Precios); el listado mixto muestra servicios con `produit.lire`.

## Fase 2a: decisiones (listas de materiales, solo lectura)

- Dominio nuevo `libs/domain/src/fabricacion/` (módulo `FabricacionModule`, importa solo
  `ConfiguracionModule`; ningún dominio depende de él). API `POST
/api/web/fabricacion/listas-materiales/consulta` (grilla, mismo patrón que los demás listados) y
  `GET /api/web/fabricacion/listas-materiales/:id` (ficha), permiso `bom.read` (`llx_rights_def`
  651, módulo `bom`). Web: menú "Productos e inventario → Listas de materiales" (`/m/listas-materiales`,
  módulo `BOM`), ficha en panel lateral y en ventana (`/v/listas-materiales/:id`) con pestañas
  Productos, Servicios y Costo.
- Producto a fabricar y productos de las líneas con LEFT JOIN: en mercavil031126 las 2 listas
  apuntan al producto 20 y a los productos 14 y 15, que no existen; salen como "Producto no
  encontrado (#id)" con costo 0, y el costo de la lista es 4260 (igual que el ERP clásico).
- Líneas separadas como la ficha de integros (`fetchLinesbytypeproduct`): servicios las de
  `fk_product_type` distinto de 0; el resto en productos. Diferencia: integros no muestra en ninguna
  grilla las líneas cuyo producto ya no existe; aquí van en Productos con aviso.
- Costo: `costo-lista.ts`, port de `Bom::calculateCosts` con `Decimal`. Decimales de
  `MAIN_MAX_DECIMALS_UNIT`/`TOT` (por defecto 5/2, como `Conf::setValues`; mercavil tiene 2/2) y
  puestos según `MAIN_MODULE_WORKSTATION`. Reglas: `cost_price` si no es NULL, si no PMP; si da 0, el
  menor precio de proveedor activo con descuento (un `cost_price` en 0 salta el PMP, como el PHP);
  producto = costo × cantidad / eficiencia; sublista recursiva = costo unitario de la hija ×
  cantidad / eficiencia; servicio = horas × (tarifa operario + máquina) con puesto, o horas /
  duración × costo, o cantidad × costo sin duración (la eficiencia no cuenta en servicios).
- Vectores: `sql/diagnostico/generar-vectores-costo-lista.php` corre el PHP real (master.inc.php,
  sesión MySQL READ ONLY, solo SELECT; productos, precios de proveedor, unidades, puestos y listas
  hijas servidos en memoria, nada se guarda) y sus resultados están congelados en
  `costo-lista.spec.ts` (16 casos: merma, sublista, sublista anidada, servicio con puesto, con el
  módulo de puestos apagado, por duración, costo NULL → PMP, PMP 0 → proveedor, producto
  inexistente, redondeo, cantidad negativa/cero). Los 13 casos normales coinciden exactos en total y
  unitario (líneas a 6 decimales). Hooks: integros (`actions_integros.class.php`, contexto
  `bomcard`) solo reemplaza la ficha; ningún módulo define `calculateCostsBom`, así que el costo de
  integros es el de Dolibarr (su API `bom/lines` calcula por tipo de línea, mismo valor por línea).
- Prueba de solo lectura en la copia: `sql/diagnostico/probar-listas-materiales.mts`.

Corrige Dolibarr (3 casos "DIFERENCIA" del spec, con aviso en la línea; ver
`docs/pendientes-equipo.md`):

1. Servicio sin unidad: el PHP (`CUnits::fetch` sin id) toma la PRIMERA fila de `llx_c_units`
   (tonelada, escala 3). Aquí la línea no tiene horas.
2. Servicio con unidad que no es de tiempo: el PHP usa su escala como segundos (gramos, escala −3,
   dan costo negativo). Aquí no tiene horas.
3. Puesto (o sublista) inexistente: el PHP corta el cálculo (total a medias, unitario 0). Aquí la
   línea vale 0 y se calculan las demás. También: producto inexistente con el tipo del producto
   anterior (aquí siempre producto), ciclo de sublistas (el PHP no termina) y eficiencia 0 (el PHP
   falla): la línea vale 0 con aviso.

No se hizo: costos en el listado (exigiría calcular cada lista), documentos/notas/eventos de la
lista, árbol de necesidades (`getNetNeedsTree`). La edición es la fase 2b.

## Fase 3: decisiones (puestos de trabajo)

- API `apps/api/src/fabricacion/puestos-trabajo-web.controller.ts`, base
  `/api/web/fabricacion/puestos-trabajo`: `POST consulta` (grilla), `GET opciones` (grupos de
  usuarios, recursos y la ref que tomaría uno nuevo), `GET :id`, `POST`, `PUT :id`, `PUT :id/estado`
  (`{ activo }`) y `DELETE :id`. Permisos de `llx_rights_def` (módulo `workstation`):
  `workstation.workstation.read` (691) para ver, `.write` (692) para opciones, crear, editar y
  activar/desactivar, `.delete` (693) para eliminar. Web: menú "Productos e inventario → Puestos de
  trabajo" (`/m/puestos-trabajo`, módulo `WORKSTATION`) junto a Listas de materiales, ficha en panel
  lateral y en ventana (`/v/puestos-trabajo/:id`). En la ficha de una lista de materiales, el puesto
  de una línea de servicio enlaza a la ficha del puesto (con permiso de ver puestos).
- Dominio: `puestos-trabajo.repositorio.ts` / `.service.ts` en `libs/domain/src/fabricacion`. El
  módulo importa ahora `AuthModule` para los grupos de usuarios (`GruposPermisosService.listarGrupos`:
  opciones y validación); los nombres de grupos y recursos de la ficha y la columna "Grupos de
  usuarios" van con JOIN en el repositorio, como 2a. Los recursos (`llx_resource`) no tienen dominio
  propio: se leen aquí.
- Campos: ref, etiqueta (`label`), tipo (`HUMAN` Humano, `MACHINE` Máquina, `BOTH` Humano y
  máquina), estado (1 activo, 0 inactivo; al crear, por defecto activo), operarios requeridos,
  tarifas por hora del operario y de la máquina (DOUBLE: se leen con CAST a DECIMAL y se escriben
  como texto decimal validado, nunca `number`), grupos de usuarios
  (`llx_workstation_workstation_usergroup`) y máquinas (`llx_workstation_workstation_resource`). La
  tabla no tiene descripción; las notas pública y privada (pestaña Notas del clásico) no se migraron.
- Numeración: `mod_workstation_standard` (en mercavil no hay `WORKSTATION_WORKSTATION_ADDON`, así que
  es la estándar): `WKSTATION-` + MAX del número de **toda** la tabla (el clásico no filtra por
  entidad) + 1, a 4 dígitos. Se calcula dentro de `TransaccionesLegado.ejecutarConBloqueo`
  ('puestos-trabajo'), que también serializa la revisión de ref única al crear y editar. Si el ERP
  clásico usa otra numeración, la web exige escribir la ref (`siguienteRef` = null).
- Como el clásico: la ref se limpia con las reglas de `dol_string_nospecial` (espacios, `/`, `:`,
  `,`, `;`, comillas… pasan a `_`); `PUT` sin `grupos`/`recursos` los conserva (como
  `Workstation::update` fuera de la ficha) y con `[]` los quita; activar/desactivar solo cambia
  `status` (`setStatusCommon`); eliminar borra grupos, recursos y vínculos de `llx_element_element`
  (no hay tabla de campos adicionales en la base); la ficha oculta operarios y grupos en un puesto
  de máquina y las máquinas en uno humano, pero los datos se conservan y se envían (el formulario
  del clásico solo los oculta con JavaScript).
- Eventos y auditoría: el clásico no genera ninguno para puestos (no hay códigos `WORKSTATION_*` en
  `llx_c_action_trigger`, ningún trigger de integros los maneja y la auditoría de integros solo
  cubre la página de configuración `admin/workstation.php`). La web tampoco.
- Hooks: integros no tiene hooks sobre `workstationcard` ni sobre la clase Workstation.
- Prueba de solo lectura en mercavil031126: `sql/diagnostico/probar-puestos-trabajo.mts` (sesión
  READ ONLY): 1 puesto, WKSTATION-0001 "PRUEBA", humano, 1 operario, sin tarifas, activo, grupo
  SUPERVISORES, sin máquinas ni usos; 11 grupos elegibles, 0 recursos; siguiente ref WKSTATION-0002.

Corrige Dolibarr (ver `docs/pendientes-equipo.md`):

1. Ref obligatoria y única en la entidad: la tabla no tiene índice único y el clásico acepta una ref
   repetida, o vacía si se borra en el formulario (al crear, la web toma la siguiente si se deja
   vacía; al editar, 400). Repetida: 409.
2. La ref se calcula al guardar, bajo candado; el clásico la calcula al abrir el formulario, así que
   dos personas creando a la vez obtienen la misma.
3. Tarifas negativas o que no son número y operarios negativos o con decimales: 400 (el clásico los
   guarda: `price2num` sin validar).
4. Grupos y recursos inexistentes: 400 (el clásico guarda el id que llegue).
5. Eliminar: además de productos (puesto por defecto), líneas de listas de materiales y de órdenes de
   fabricación, revisa esas tablas aunque el módulo BOM o MRP esté apagado (el clásico las omite).
   409 con el detalle (`usos`) y un mensaje claro en vez de `ErrorRecordHasChildren`.

Comparador contra el ERP clásico (no se ha corrido: CREA dos copias de mercaboy y escribe en
ellas): `sql/diagnostico/comparar-puestos-trabajo.mts` con `sql/diagnostico/php/puestos-trabajo-copia.php`
(Workstation real, una operación por proceso). En un servidor de pruebas con espacio para dos copias,
`.env` de erp-node con `LEGACY_DB_USER`/`LEGACY_DB_PASSWORD` de un usuario que pueda crear bases y
`php83`:

```bash
npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-puestos-trabajo.mts
```

Vuelca `mercaboy`, crea `mercaboy_prueba_puestos_php` y `_erp`, corre en las dos crear (ref por
numeración, grupos, tarifa), crear con ref repetida y con tarifa negativa (ESPERADA), editar a
máquina con ref con caracteres especiales, editar con ref vacía (ESPERADA), desactivar, activar,
eliminar usado por un producto (los dos rechazan) y eliminar libre; compara puesto, grupos,
recursos y vínculos tras cada paso y al final borra las dos copias. Esperado: "Cero diferencias."
con 3 ESPERADA.

No se hizo: clonar (botón "Clonar" del clásico), pestañas Notas, Documentos y Agenda del puesto
(la agenda siempre está vacía: no hay eventos), y la columna/selector de puesto por defecto en la
ficha de servicios (`llx_product.fk_default_workstation`; se puede sumar con la fase 2b).

## Fase 2b: decisiones (edición de listas de materiales)

- API en el mismo controlador de 2a (`apps/api/src/fabricacion/listas-materiales-web.controller.ts`,
  base `/api/web/fabricacion/listas-materiales`): `GET opciones` (bodegas, unidades, puestos activos,
  si el módulo de puestos está encendido y si la numeración es la estándar), `POST productos`
  (buscador: `texto`, `tipo` 0/1, `fabricables`, `idLista` para no ofrecer el producto que fabrica
  la lista; trae unidad, puesto por defecto y las listas que fabrican cada producto), `POST` (crear),
  `PUT :id` (cabecera), `POST :id/lineas`, `PUT :id/lineas/:idLinea`, `DELETE :id/lineas/:idLinea`,
  `POST :id/validar|borrador|desactivar|reabrir`, `POST :id/clonar` y `DELETE :id`. Todo con
  `bom.write` (652) salvo eliminar: `bom.delete` (653) en cualquier estado o `bom.write` en borrador
  (`$permissiontodelete` de `bom_card.php`). Las escrituras devuelven la ficha completa (con costo).
- Dominio: `lista-materiales-reglas.ts` (estados y transiciones, numeración, posiciones, foto de
  auditoría; puras y probadas), `listas-materiales-edicion.repositorio.ts` y
  `listas-materiales-edicion.service.ts` en `libs/domain/src/fabricacion`.
- Web: en "Productos e inventario → Listas de materiales" (`/m/listas-materiales`), botón **Nueva
  lista** (atajo N, con `bom.write`); la ficha (panel lateral y `/v/listas-materiales/:id`) tiene
  la barra de acciones según el estado: borrador → Modificar, Validar (deshabilitado sin líneas o si
  la numeración no es la estándar), Clonar, Eliminar; validada → Volver a borrador, Desactivar,
  Clonar; cancelada → Reabrir, Clonar. En borrador, las pestañas Productos y Servicios tienen
  "Agregar producto/servicio" y editar/eliminar por fila (diálogo con buscador, lista hija,
  cantidad, cantidad fija, no mueve stock, eficiencia para productos, unidad, puesto para servicios
  y posición al editar). Clonar abre la copia. La ficha muestra además duración estimada y
  descripción.
- Estados (`bom_card.php` / clase Bom): crear deja borrador (0) con ref `(PROV<id>)` (primero
  `(PROV)` y luego con el id, como `createCommon`), eficiencia de cabecera 1. Validar solo desde
  borrador, con al menos una línea y el producto a fabricar existente; volver a borrador desde
  validada; desactivar validada → 9 (`BOM_CLOSE`); reabrir 9 → validada. Editar cabecera y líneas,
  agregar y eliminar líneas: solo en borrador (409 con mensaje).
- Numeración (`mod_bom_standard`, la de mercavil en `BOM_ADDON`): `BOM` + `yymm` de la **fecha de
  creación** + `-` + (máximo del número de las refs `BOM____-%` de la entidad + 1) a 4 dígitos (sin
  relleno desde 9999). Se calcula al validar, dentro de `ejecutarConBloqueo('listas-materiales')`
  (que también serializa crear y clonar). Una lista con ref ya definitiva (volvió a borrador) la
  conserva. Si `BOM_ADDON` no es `mod_bom_standard`, la web no valida (409) y el botón lo explica.
- Líneas (`Bom::addLine`/`updateLine`/`deleteLine`): posición al final (o la indicada, corriendo las
  demás), al cambiar de posición se reordenan las otras y al eliminar se compactan. La unidad por
  defecto es la del producto (como el formulario de `bom_card.php`; el REST de integros mandaba 0) y
  en servicios el puesto por defecto del servicio (`fk_default_workstation`; el diálogo lo propone
  si está activo). Eficiencia
  de servicios: 1. El puesto solo en servicios y con el módulo de puestos encendido; uno nuevo debe
  estar activo (el que ya tiene la línea se conserva aunque esté inactivo). La lista hija debe
  fabricar el producto de la línea. Editar no cambia producto ni lista hija (como `updateLine`); lo
  omitido se conserva.
- Clonar (`createFromClone`): borrador `(PROV<id>)`, etiqueta "Copia de …", mismas líneas, bajo el
  candado.
- Eliminar (`deleteCommon`): líneas y sus extracampos, vínculos en `llx_element_element`,
  extracampos de la cabecera y la cabecera; después del commit, la carpeta de documentos
  (`DocumentosService.eliminarCarpeta`, mejor esfuerzo).
- Validar renombra la carpeta de documentos `(PROVn)` → ref definitiva (`renombrarCarpeta`, después
  del commit, mejor esfuerzo); no regenera el PDF.
- Eventos de agenda (si `MAIN_MODULE_AGENDA` y la constante `MAIN_AGENDA_ACTIONAUTO_<código>`
  están activas; en mercavil lo están VALIDATE, UNVALIDATE, CLOSE, REOPEN y DELETE): `AC_BOM_*`,
  tipo `AC_OTH_AUTO`, `elementtype` `bom@bom`, título y nota como los textos es_CO del clásico
  ("Lista de materiales validada", "… no validada", "… deshabilitada", "Reabrir lista de
  materiales", "… eliminada"), con su fila en `llx_actioncomm_resources`. Auditoría de integros
  (`llx_integros_auditoria_cambios`, módulo `bom`, foto de la ficha antes y después) en cada acción
  que cambie algo, ligada al evento de la acción o a uno `AC_BOM_MODIFY` si esa constante está
  activa (en mercavil no), como `integrosAuditoriaTabsEvento`.
- Cantidades y eficiencias: `Decimal` y texto con hasta 8 decimales, nunca `number`. Duración de la
  cabecera en segundos enteros (la web la pide en horas y minutos).
- GRANT: `sql/2026-12-10_fabricacion-web.sql`, sección "Fase 2b".

Corrige Dolibarr (ver `docs/pendientes-equipo.md`):

1. Cantidad (cabecera y líneas) 0, negativa o no numérica: 400 (el clásico la guarda con
   `price2num` sin validar).
2. Eficiencia de una línea fuera de (0, 1]: 400 (el clásico la cambia en silencio por 1).
3. Producto, bodega, unidad, puesto de trabajo y lista hija deben existir en la entidad (el clásico
   guarda el id que llegue); el producto a fabricar no puede ser materia prima ni línea de su
   propia lista.
4. Lista hija que es la misma lista o que ya la contiene (ciclo): 400 (el clásico no revisa la
   misma lista y el costo luego no termina).
5. Eliminar una línea solo en borrador (`deleteLine` solo revisa `status < 0`).
6. Eliminar una lista usada como hija por otra lista o con órdenes de fabricación: 409 con el
   detalle (el clásico la borra y deja esas referencias rotas).
7. Clonar no copia la fecha ni el usuario de validación (ni de modificación) del original.
8. La ref definitiva se calcula bajo candado en la transacción (el clásico puede dar la misma a dos
   validaciones simultáneas).

No se hizo: pestañas Notas, Documentos y Agenda de la lista; generar el PDF; extracampos (en
mercavil no hay definidos); evento `BOM_CREATE`/`BOM_MODIFY` propio (desactivados en mercavil; la
auditoría sí se registra); árbol de necesidades; selector de puesto por defecto en la ficha de
servicios (se usa el que ya tenga). Comparador contra el ERP clásico: no se escribió (las reglas
quedan cubiertas por las pruebas unitarias y e2e); conviene uno, como el de puestos, antes de
publicar si se quiere validar la numeración y los eventos contra el PHP real.

## Fase 4a: decisiones (órdenes de fabricación, sin stock)

- API `/api/web/fabricacion/ordenes-fabricacion` (`apps/api/src/fabricacion/ordenes-fabricacion-web.controller.ts`):
  `POST consulta` (grilla), `GET opciones`, `POST productos` y `POST terceros` (buscadores), `GET :id`
  (ficha con líneas a consumir / a producir y, en solo lectura, lo consumido y producido), `POST`
  (crear desde una lista validada), `PUT :id` (cabecera, solo borrador), `POST :id/regenerar`,
  `POST/PUT/DELETE :id/lineas`, `POST :id/validar | borrador | cancelar | reabrir | clonar` y
  `DELETE :id`. Permisos `mrp.read`, `mrp.write` y `mrp.delete` (en borrador basta `mrp.write`).
- Dominio en `libs/domain/src/fabricacion/` (`orden-fabricacion-reglas.ts`, servicio y repositorio):
  líneas generadas como `Mo::createProduction` (escala por cantidad, sublistas, desmontaje), ref
  provisional `(PROVn)` y definitiva `MOaamm-nnnn` bajo candado al validar, evento de agenda y
  auditoría de integros como el clásico.
- Web: menú "Productos e inventario -> Órdenes de fabricación" (`/m/ordenes-fabricacion`, módulo
  `MRP`), ficha en panel lateral y en ventana (`/v/ordenes-fabricacion/:id`). La ficha de una lista
  validada tiene "Crear orden de fabricación" (`?ficha=nuevo&lista=<id>`).
- No mueve stock: consumir y producir (fase 4b) quedan fuera; reabrir una orden con consumos la deja
  en curso. Volver a borrador y eliminar se rechazan si ya tiene consumos o producción.
- Pruebas: `orden-fabricacion-reglas.spec.ts`, `apps/api/test/ordenes-fabricacion-web.e2e-spec.ts`,
  `textos-orden-fabricacion.spec.ts` y el vector de `generar-vectores-orden-fabricacion.php`.

## Fase 4b: decisiones (consumir y producir, mueve stock)

- API (`ordenes-fabricacion-web.controller.ts`, mismo controlador de 4a):
  `GET :id/produccion` (panel: pendiente, bodega y costo sugeridos por línea; el costo solo con
  `bom.read`), `POST :id/produccion` (consumir y producir; "consumir y producir todo" es el mismo
  POST con lo pendiente), `POST :id/produccion/lineas` (agregar línea a una orden validada o en
  curso), `DELETE :id/produccion/lineas/:idLinea` (eliminar línea sin registros, `mrp.delete`),
  `DELETE :id/produccion/registros/:idLinea` (papelera de un consumo o producción, `mrp.delete`),
  `POST :id/cerrar` (producida, si ya produjo algo) y `POST :id/produccion/cancelar` (cancelar
  devolviendo el stock, el "anular consumos y producción" del clásico). Escribir con `mrp.write`.
- Dominio: `orden-fabricacion-produccion-reglas.ts` (sin base de datos),
  `ordenes-fabricacion-produccion.service.ts` y su repositorio. El stock lo escribe SOLO
  `MovimientosStockService.registrar`, con su firma sin cambiar: recibe `number`, así que la
  cantidad y el costo se validan y calculan en `Decimal` y se convierten justo al llamarla (hasta
  8 decimales; las cantidades de `llx_mrp_production` se escriben como texto decimal).
- Movimientos como `mo_production.php`: consumo = salida tipo 2 (o entrada tipo 3 si la cantidad es
  negativa: devolver material), producción = entrada tipo 3 con el costo unitario escrito (PMP
  recalculado por `registrar` como `_create`, redondeado a `MAIN_MAX_DECIMALS_UNIT`), origen `mo`,
  sin causa de integros (como los movimientos de OF del clásico), etiqueta "Producción de <ref>" y
  código AAAAMMDD-HHMMSS por defecto. Sin `bom.read` el costo va en 0 (el PMP no cambia), como el
  clásico. Servicios y líneas "sin movimiento de stock": solo la fila, sin movimiento.
- Estado: en curso (2) tras registrar; producida (3) si se marcó "cerrar automáticamente" y todas
  las líneas (de productos con `stockable_product`) alcanzaron su cantidad. Evento
  `MRP_MO_PRODUCED` en ambos casos, como el clásico. Anular no cambia el estado.
- Reversa (papelera y cancelar devolviendo): movimiento contrario por lo que movió el movimiento
  original (`value`, ya redondeado por los triggers de integros): consumo → entrada tipo 3,
  producción → **salida** tipo 2 (como `IntegrosMrpProteccion::revertirProduccion`), precio 0
  (el PMP no cambia), etiqueta "Cancelación de decremento de stock de producto para producto
  <ref>". Con `STOCK_DISALLOW_NEGATIVE_TRANSFER` no se saca más de lo que hay.
- Protecciones de integros replicadas: no se agrega un producto que ya está en la orden con el
  mismo rol (409, `IntegrosMoErrorProductoRepetido`); los consumos y producciones registrados no
  se editan (no hay ruta; solo papelera); una línea a producir con producción no se elimina
  (`IntegrosMoErrorBorrarLineaProducida`) y tampoco una a consumir con consumos (el clásico no
  muestra la papelera en ese caso); la producción se revierte con una salida; no se vuelve a
  borrador ni se elimina una orden con consumos o producción (4a). Además, como
  `mo_production.php`: solo se borran líneas a producir agregadas a mano, y con
  `MRP_NEVER_CONSUME_MORE_THAN_EXPECTED` no se consume una línea ya completa.
- No soportado (409 con mensaje claro, "regístrelo en el ERP clásico"): productos por lotes o series
  (con el módulo de lotes activo, o un movimiento con lote al anular), kits con
  `PRODUIT_SOUSPRODUITS` y servicios con `STOCK_SUPPORTS_SERVICES`. En mercavil031126 ningún
  producto va por lotes y esas constantes están apagadas.
- Costo sugerido: el de `mo_production.php` (lo consumido según `cost_price` o PMP ÷ cantidad de la
  orden; si da 0, el costo de la lista; si no, `cost_price` y luego PMP del producto de la línea).
  No busca precio de proveedor ni convierte horas de servicios (el clásico sí): queda el costo de
  la lista como respaldo. Es solo sugerencia; el usuario lo cambia.
- **Concurrencia.** Cada acción es una transacción: candado con nombre por orden
  (`orden-fabricacion:<id>`, `ejecutarConBloqueo`, READ COMMITTED) → fila de la orden `FOR UPDATE`
  → existencias (`llx_product_stock … FOR UPDATE`) de todos los productos que se moverán, en orden
  ascendente de id → filas de `llx_product FOR UPDATE`, también ascendentes → y solo entonces los
  INSERT/UPDATE. `registrar` vuelve a pedir producto y existencias, ya bloqueados por la misma
  transacción, así que no cambia el orden. Agregar línea desde la producción usa el mismo candado.
- **Orden de bloqueos frente al POS** (definición de `sp_pos_crear_ticket_v1` leída con SELECT en
  `information_schema.routines` de mercavil031126 y mercaboy_erp_24, iguales, 47.235 bytes): el
  procedimiento no hace `SELECT … FOR UPDATE` de productos (el script ordenado de
  `sql/propuestas-apipos/` no está aplicado). Bloquea así: INSERT en `llx_stock_mouvement` (filas
  nuevas, sin conflicto), luego `INSERT … ON DUPLICATE KEY UPDATE llx_product_stock` agregando por
  producto desde una tabla temporal con PK (ascendente por id) y después `UPDATE llx_product JOIN`
  esa tabla (ascendente). Es decir: **existencias primero, productos después, ambos ascendentes**,
  el mismo orden de 4b, así que una venta POS y una producción sobre los mismos productos esperan
  una a la otra pero no forman ciclo. Los triggers de integros sobre esas tablas solo redondean
  (no bloquean nada más). Riesgo conocido: los demás escritores de erp-node (traslados, toma
  física, recepciones) bloquean por producto "producto → existencias"; contra ellos puede haber un
  deadlock, que InnoDB corta y `TransaccionesLegado` reintenta; no se cambió `registrar` (está en
  "No tocar").
- Web: en la ficha de una orden validada o en curso, pestaña **Consumir y producir**
  (`panel-produccion-orden.ts`): cantidad por línea (por defecto lo pendiente), bodega (la de la
  orden, la predeterminada del producto o la única abierta) con su stock, costo unitario (con
  `bom.read`), etiqueta, código y "cerrar automáticamente"; botones Consumir y producir / Consumir y
  producir todo / Restablecer. "Agregar línea" en A consumir y A producir; papelera en Movimientos
  (anular) y en las líneas sin registros (eliminar), con `mrp.delete`; botones Cerrar y "Cancelar y
  devolver el stock".
- **Antes de publicar 4b en producción: apagar las acciones de escritura de OF en el ERP clásico**
  (decisión pendiente 2: quitar el permiso `mrp` de escritura o los botones de producir). El
  candado de erp-node no lo ve el PHP: los dos sistemas moviendo stock de la misma orden rompen
  las protecciones. Ejecutar antes los GRANT de la sección "Fase 4b" de
  `sql/2026-12-10_fabricacion-web.sql` y volver a correr `sql/diagnostico/linea-base-pm.sql`
  (mercavil031126 ya tiene 8 órdenes, 13 consumos y 14 producciones hechas en el clásico).
- Pruebas: `orden-fabricacion-produccion-reglas.spec.ts`, `ordenes-fabricacion-produccion.service.spec.ts`
  (orden de bloqueos, reversas, cancelar devolviendo) y
  `apps/api/test/ordenes-fabricacion-produccion-web.e2e-spec.ts`. Sin comparador contra el PHP.

Corrige Dolibarr (ver `docs/pendientes-equipo.md`):

1. Producción en negativo: 400 (el clásico hace una "recepción" negativa que baja el stock con
   tipo entrada). Para deshacer, la papelera.
2. Costo unitario negativo o no numérico: 400 (el clásico lo pasa a `price2num` sin validar).
3. Enviar con todo en 0: 400 (el clásico solo cambia la orden a "en curso" sin registrar nada).
4. La bodega debe existir en la entidad (el clásico usa el id que llegue).
5. Todo en una transacción bajo candado por orden: dos envíos simultáneos no consumen doble (el
   clásico no bloquea la orden y puede registrar dos veces lo pendiente).

## Línea base (mercavil031126, solo lectura, 2026-12-10)

`sql/diagnostico/linea-base-pm.sql`:

| #   | Verificación                                        | Resultado                                                                                                                                                                          |
| --- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `product.stock` ≠ `SUM(product_stock.reel)`         | 0 productos descuadrados (6.012 productos, 43 servicios).                                                                                                                          |
| 2   | Movimientos `facture` sobre servicios / existencias | 33.447 movimientos `facture` de 11 servicios (2026-09-23 a 2026-12-03); 29 filas de `product_stock` de servicios, las 29 negativas; 11 servicios con `stock` < 0 (mínimo −33.991). |
| 3   | Refs repetidas en `llx_mrp_mo`                      | 0 (la tabla está vacía: 0 órdenes).                                                                                                                                                |
| 4   | Integridad `mrp_production` ↔ `stock_mouvement`     | Sin filas: 0 líneas consumidas/producidas, 0 movimientos con origen `mo`.                                                                                                          |
| 5   | Contexto                                            | 2 listas de materiales (1 validada, 1 borrador), 6 líneas sin sublistas, 1 puesto de trabajo.                                                                                      |

Volver a correrlo antes de publicar 4b y después de la primera semana con órdenes reales.
