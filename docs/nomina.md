# Nómina: migración de custom/nomina

Reemplaza el módulo `custom/nomina` de Dolibarr por etapas, de menos a más riesgo. **Empleados**
(`empleados_*`, `contactos_*`) no se migra: no se usa.

| Etapa | Alcance                                                                                                                                                                                                                   | Estado                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| 1     | Perfil de nómina del usuario y cuentas bancarias (`admin/perfil_nomina.php`, `admin/user_bank.php`); configuración (`configuracion.php`), ajustes (`admin/setup.php`) y valores anuales (diccionario "Nomina Año Fiscal") | API hecha (2026-12-08) |
| 2     | Turnos, jornada, horas extra y su aprobación, novedades e inasistencias                                                                                                                                                   | Pendiente              |
| 3     | Historial de acciones y consulta de la liquidación (listado, colillas)                                                                                                                                                    | Pendiente              |
| 4     | Liquidar nómina, provisiones, vacaciones, prima y cesantías                                                                                                                                                               | Pendiente              |
| 5     | Asientos contables (`NominaContable`), PILA, certificado 220 y nómina electrónica (DIAN)                                                                                                                                  | Pendiente              |

Código: `libs/domain/src/nomina/` (dominio), `apps/api/src/nomina/` (controladores web, rutas
`/api/web/nomina/...`). Comparadores contra el PHP real en copias de mercaboy:
`sql/diagnostico/comparar-nomina-*.mts`. Detalle de cada etapa, correcciones y decisiones
pendientes: `docs/pendientes-equipo.md` (secciones "Aplicación web: ... nómina ...").

Fuera de la etapa 1 a propósito: certificados (`generar-certificado`, `certificado220`), soportes de
deducciones (archivos), `delete-nomina-user` (etapa 4), `YearHolidays` (servicio externo) y los
borrados masivos `eraseAll*` de setup.php.
