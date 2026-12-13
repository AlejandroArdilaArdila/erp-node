# Plan: indicadores (KPI) en los listados

Pedido del usuario (2026-12-12): una sección de KPIs en cada listado, como la de Facturas de venta y
Compras, que **cada usuario** pueda mostrar u ocultar.

Decisiones (con el usuario):

- **Control por usuario**: botón «Indicadores» (atajo I) en la barra de la grilla. La preferencia va
  en la vista guardada de la grilla (`ConfigGrilla.indicadores`, `llx_user_param`), sin SQL nuevo; la
  predeterminada del administrador también la lleva. El interruptor general de Apariencia
  (`kpisApagados`) sigue: si el administrador apaga un listado, no hay botón ni KPIs.
- **Alcance**: documentos con dinero. Una etapa por listado; cada una con su resumen en el servidor
  calculado con los mismos filtros de la grilla (como `POST …/consulta/resumen` de facturas).

| Etapa | Listado                                                 | Indicadores propuestos                                                                                                  |
| ----- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| K1    | Base (botón, preferencia) + Facturas de venta y Compras | los que ya tienen                                                                                                       |
| K2    | Órdenes de compra                                       | órdenes (borradores), total en órdenes, por aprobar, por recibir, por facturar (lo que falta facturar de las recibidas) |
| K3    | Pedidos                                                 | total, por entregar, por facturar, anulados                                                                             |
| K4    | Presupuestos                                            | total, abiertos, firmados (tasa de cierre), vencidos sin firmar                                                         |
| K5    | Recibos de caja                                         | total recaudado, anticipos, borradores, anulados                                                                        |
| K6    | Comprobantes de egreso                                  | total pagado, anticipos, borradores, anulados                                                                           |
| K7    | Gastos y viáticos                                       | las tarjetas actuales pasan al formato común (por aprobar, sin legalizar, saldo abierto, vencidos, legalizado del año)  |

Cada etapa: comando de resumen con pruebas, controlador, KPIs en la pantalla con
`erp-indicadores-listado` + `ResumenListado`, `[indicadores]` en la barra, clave nueva en la lista
de Apariencia; captura en el banco; publicar.

Avance: K1 publicada (08ae42b). K2 publicada. K3 publicada. K4 publicada. K5 publicada. K6 publicada. K7 publicada; plan completo.
