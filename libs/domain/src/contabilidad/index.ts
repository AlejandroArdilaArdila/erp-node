/** API pública del dominio contabilidad. */
export { ContabilidadModule } from './contabilidad.module.js';
export {
  BloqueosPeriodosService,
  type CierreAutomatico,
  type EntradaHistorial,
  NATURALEZAS,
  type PantallaBloqueos,
  type PeriodoBloqueado,
  type ReglasCierre,
} from './bloqueos-periodos.service.js';
export type { ExcepcionNaturaleza } from './bloqueos-periodos.repositorio.js';
export { GRUPOS_BLOQUEO } from './bloqueos-periodos.reglas.js';
export {
  type DiferenciaDocumento,
  OperacionBloqueosService,
  type SaldoFotoVsActual,
  type VistaPrevia,
} from './operacion-bloqueos.service.js';
export type { Diferencias, Hallazgo, Revision } from './bloqueos-periodos.reglas.js';
export {
  type AreaTardios,
  type DocumentoTardioDetalle,
  type ResumenTardios,
  TardiosService,
} from './tardios.service.js';
export {
  type ArchivoSubido,
  RadianService,
  type ResultadoCargaRadian,
  type ResumenRadian,
} from './radian.service.js';
export { MAX_BYTES_RADIAN } from './radian.reglas.js';
export type { DocumentoListado } from './radian.repositorio.js';
export {
  type CasoSimulacion,
  type Simulacion,
  SimulacionCierreService,
} from './simulacion-cierre.service.js';
export { ActaCierreService, type ArchivoGenerado } from './acta-cierre.service.js';
export {
  errorPeriodoCerrado,
  mensajePeriodoCerrado,
  PeriodosCerradosService,
  primerDiaAbierto,
  type RangoCerrado,
  rangoQueCubre,
} from './periodos-cerrados.service.js';
export {
  type CuentaLibro,
  type RegistroContable,
  TIPOS_DOCUMENTO_LIBRO,
  type TotalesLibro,
} from './registros-contables.repositorio.js';
export { anioFiscal, RegistrosContablesService } from './registros-contables.service.js';
export type {
  ActividadIca,
  Ciiu,
  ConceptoRetencion,
  ReteicaCiudad,
  Smmlv,
  Uvt,
} from './informacion-tributaria.repositorio.js';
export {
  InformacionTributariaService,
  type PantallaTributaria,
} from './informacion-tributaria.service.js';
export type { CatalogosPuc, CuentaPuc, CuentaPucFila } from './puc.repositorio.js';
export { PucService } from './puc.service.js';
export type {
  CatalogosPlantilla,
  HistorialPlantillaFila,
  LineaPlantilla,
  Plantilla,
  PlantillaFila,
} from './plantillas-contables.repositorio.js';
export { PlantillasContablesService } from './plantillas-contables.service.js';
export type { LineaNota, Totales } from './notas-contables.reglas.js';
export type { CabeceraNota, NotaFila } from './notas-contables.repositorio.js';
export { type Nota, NotasContablesService } from './notas-contables.service.js';
// Notas que generan otros procesos (retenciones, pagos de nómina) dentro de su transacción.
export {
  CANDADO_NOTAS,
  NotasGeneradasService,
  type NumeracionNotas,
} from './notas-generadas.service.js';
export { NotaContablePdfService } from './nota-contable-pdf.service.js';
export {
  ComprobantePdfService,
  type OpcionesDescargaComprobante,
} from './comprobante-pdf.service.js';
export {
  type DatosComprobantePdf,
  maquetarComprobante,
  type TipoComprobantePdf,
} from './comprobante-pdf.js';
export { type FilaAsientoPdf, tablaAsientosPdf } from './nota-contable-pdf.js';
export {
  CierreFiscalService,
  type CuentaResultado,
  type VistaPreviaCierre,
} from './cierre-fiscal.service.js';
export type { CierreFila } from './cierre-fiscal.repositorio.js';
export type { PeriodoDepreciacion } from './depreciaciones.reglas.js';
export {
  type ActivoFijoVista,
  ActivosFijosService,
  type CatalogosActivoFijo,
  type FichaActivoFijo,
} from './activos-fijos.service.js';
export {
  ActivosRegistrosService,
  type FichaRegistroActivo,
  type RegistroActivoVista,
} from './activos-registros.service.js';
export { TIPOS_REGISTRO, type TipoRegistro } from './activos-registros.reglas.js';
export {
  type ActivoDepreciacion,
  type AnioDepreciacion,
  type CronogramaActivo,
  DepreciacionesService,
  type ResumenDepreciacion,
} from './depreciaciones.service.js';
export {
  type DetalleRetencion,
  RetencionesRecibidasService,
} from './retenciones-recibidas.service.js';
export type { Certificado, SolicitudCertificados } from './retenciones-recibidas.repositorio.js';
export {
  type ConfigConsolidacion,
  type ConsolidacionVista,
  type LineaConsolidadaVista,
  RetencionesConsolidacionService,
} from './retenciones-consolidacion.service.js';
export type { Disponible } from './retenciones-consolidacion.reglas.js';
export { RetencionesAjusteService } from './retenciones-ajuste.service.js';
export {
  type FilaCargue,
  type ResultadoCargue,
  RetencionesCargueService,
} from './retenciones-cargue.service.js';
export {
  type AgenteSolicitud,
  RetencionesSolicitudesService,
} from './retenciones-solicitudes.service.js';
export type { FilaConciliacion, Periodicidad } from './retenciones-recibidas.reglas.js';
export {
  type LecturaLiquidacion,
  type RedTarjetaVista,
  RetencionesTarjetasService,
  type RevisionLiquidacion,
} from './retenciones-tarjetas.service.js';
export type { CargueTarjeta } from './retenciones-tarjetas.repositorio.js';
export type { LineaCierre, ResumenCierre } from './cierre-fiscal.reglas.js';
export {
  type EstadoLogPuc,
  MAX_FILAS_PUC,
  PucImportacionService,
  type ResultadoImportacionPuc,
  type RevisionImportacionPuc,
} from './puc-importacion.service.js';
export type { RevisionAuxiliar } from './puc-importacion.reglas.js';
