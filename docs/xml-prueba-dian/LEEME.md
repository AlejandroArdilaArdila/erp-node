# XML de prueba para el cargue de facturas de proveedor (DIAN)

Archivos para probar **Compras › Facturas de proveedor › Cargar XML (X)**. Son XML de **prueba**
con la estructura UBL 2.1 de la DIAN (no son facturas reales ni están firmados). Usan NIT y
referencias de productos que existen en mercaboy (proveedores de la copia de pruebas: Nueva EPS,
Compensar y Colpensiones; productos 11821, 11742, 13542 y 16330).

Cada número de factura se puede cargar **una sola vez**: la segunda vez sale "ya está registrada"
(por número y por CUFE). Para volver a probar, borre el borrador.

| Archivo                                              | Qué prueba                                                                                                                                                                                                      | Resultado esperado                                                                                                   |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `01-productos-existentes.xml`                        | AttachedDocument de Nueva EPS con 4 productos que se encuentran por su referencia (IVA 0 y 19, una línea con 5 % de descuento).                                                                                 | Sin avisos; borrador de 4 líneas por $ 206.879,40, igual al XML.                                                     |
| `02-productos-nuevos-servicio-y-obsequio.xml`        | Compensar: código EAN que no existe (sale como código de barras al crear el producto con **N**), producto nuevo con IVA 5 %, un servicio (flete), un obsequio (100 % de descuento) y un producto que sí existe. | 4 líneas sin producto (para **Producto nuevo** o línea libre); $ 285.922,00.                                         |
| `03-otros-impuestos-retencion-descuento-y-flete.xml` | IBUA e INC de bolsas, retención en la fuente de 2,5 %, descuento de cabecera de $ 5.000 y flete de $ 12.000.                                                                                                    | Tres avisos; el borrador queda en $ 243.283,60 y faltan los $ 11.800 avisados (otros impuestos − descuento + flete). |
| `04-zip-de-la-dian.zip`                              | El ZIP como lo entrega la DIAN (XML y PDF).                                                                                                                                                                     | Lee el XML del ZIP; el ZIP queda adjunto en Documentos de la factura.                                                |
| `05-invoice-sin-attacheddocument.xml`                | Un `Invoice` suelto (sin el sobre AttachedDocument), de Colpensiones.                                                                                                                                           | Se lee igual; $ 122.879,40.                                                                                          |
| `06-proveedor-que-no-existe.xml`                     | NIT 901999999, que no es un tercero.                                                                                                                                                                            | Bloqueo: "No hay un tercero con el NIT 901999999…".                                                                  |
| `07-factura-en-dolares.xml`                          | Moneda USD.                                                                                                                                                                                                     | Bloqueo: "La factura está en USD…".                                                                                  |

Para probar la homologación: cargue el `02`, elija o cree un producto para `PRV-CAFE-500` y cree el
borrador; luego cargue otro XML con ese código (p. ej. copie el `02` cambiando el número
`PRB-2001` y el CUFE): la línea ya sale con el producto ("Homologación").
