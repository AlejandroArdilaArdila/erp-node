# Esquema de la base legado (fase 0)

- [`mapa-tablas.md`](mapa-tablas.md): las 673 tablas de mercaboy con su tamaño, quién las usa
  (apipos directo, por sus procedimientos o el wss; erp-node) y qué procedimientos las escriben.
- `.introspeccion-legado/esquema.json` (fuera de git): columnas, índices y llaves foráneas de
  todas las tablas, como referencia para declarar tablas en `libs/database/src/legacy/schema/`.

Se regeneran con `sql/diagnostico/mapa-tablas.mts` (solo lee `information_schema` y el código;
instrucciones en el encabezado). `npm run db:introspect:legacy` (drizzle-kit pull) lee bien la
estructura pero falla al generar el TypeScript (error de drizzle-kit 0.31 con un índice único
sin nombre); el script lo reemplaza.

## Resultado (2026-11-30)

| Medida                                                    | Valor                                        |
| --------------------------------------------------------- | -------------------------------------------- |
| Tablas en la base                                         | 673 (45 MB)                                  |
| Usadas por la API de apipos (código, procedimientos, wss) | 151 (30,3 MB)                                |
| Usadas por erp-node                                       | 159                                          |
| **De apipos que erp-node no toca**                        | **0**                                        |
| Procedimientos que alcanza cada uno                       | 53 y 53 (ninguno solo de apipos)             |
| Tablas que erp-node escribe directamente                  | 48 (el resto, por los mismos procedimientos) |

Conclusión: el port de la API de apipos cubre todas sus tablas y procedimientos.

Fuera de alcance: apipos trae además un **panel web** (`routes/web.php`,
`app/Http/Controllers/Panel`, listados de facturas, productos, terceros y usuarios) que está
**apagado** (`APP_PANEL_ENABLED`: la raíz muestra la página de bienvenida) y sin visitas en
los registros de Apache. Usa 10 tablas que la API no usa. No se porta; si el equipo lo quiere
de vuelta, sería parte del frontend nuevo (fase 2).

Para la fase 6 (PostgreSQL): la base es pequeña (45 MB; la tabla más grande, `llx_product`,
4 MB). Lo difícil no es el volumen sino las 81 rutinas almacenadas y las 256 llaves foráneas.
