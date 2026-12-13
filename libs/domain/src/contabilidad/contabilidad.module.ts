import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { CorreoModule } from '@erp/domain/correo';
import { DocumentosModule } from '@erp/domain/documentos';
import { InformesModule } from '@erp/domain/informes';
import { ActaCierreService } from './acta-cierre.service.js';
import { BloqueosPeriodosRepositorio } from './bloqueos-periodos.repositorio.js';
import { BloqueosPeriodosService } from './bloqueos-periodos.service.js';
import { CierreAutomaticoService } from './cierre-automatico.service.js';
import { InformesCierreRepositorio } from './informes-cierre.repositorio.js';
import { InformacionTributariaRepositorio } from './informacion-tributaria.repositorio.js';
import { InformacionTributariaService } from './informacion-tributaria.service.js';
import { PlantillasContablesRepositorio } from './plantillas-contables.repositorio.js';
import { PlantillasContablesService } from './plantillas-contables.service.js';
import { RetencionesConsolidacionRepositorio } from './retenciones-consolidacion.repositorio.js';
import { RetencionesAjusteService } from './retenciones-ajuste.service.js';
import { RetencionesCargueService } from './retenciones-cargue.service.js';
import { RetencionesSolicitudesService } from './retenciones-solicitudes.service.js';
import { RetencionesTarjetasRepositorio } from './retenciones-tarjetas.repositorio.js';
import { RetencionesTarjetasService } from './retenciones-tarjetas.service.js';
import { RetencionesConsolidacionService } from './retenciones-consolidacion.service.js';
import { RetencionesRecibidasRepositorio } from './retenciones-recibidas.repositorio.js';
import { RetencionesRecibidasService } from './retenciones-recibidas.service.js';
import { CierreFiscalRepositorio } from './cierre-fiscal.repositorio.js';
import { CierreFiscalService } from './cierre-fiscal.service.js';
import { ActivosFijosRepositorio } from './activos-fijos.repositorio.js';
import { ActivosFijosService } from './activos-fijos.service.js';
import { ActivosRegistrosRepositorio } from './activos-registros.repositorio.js';
import { ActivosRegistrosService } from './activos-registros.service.js';
import { DepreciacionesRepositorio } from './depreciaciones.repositorio.js';
import { DepreciacionesService } from './depreciaciones.service.js';
import { NotasContablesRepositorio } from './notas-contables.repositorio.js';
import { NotasContablesService } from './notas-contables.service.js';
import { NotaContablePdfService } from './nota-contable-pdf.service.js';
import { ComprobantePdfService } from './comprobante-pdf.service.js';
import { NotasGeneradasService } from './notas-generadas.service.js';
import { PucImportacionRepositorio } from './puc-importacion.repositorio.js';
import { PucImportacionService } from './puc-importacion.service.js';
import { PucRepositorio } from './puc.repositorio.js';
import { PucService } from './puc.service.js';
import { OperacionBloqueosService } from './operacion-bloqueos.service.js';
import { RadianRepositorio } from './radian.repositorio.js';
import { PeriodosCerradosService } from './periodos-cerrados.service.js';
import { RadianService } from './radian.service.js';
import { RegistrosContablesRepositorio } from './registros-contables.repositorio.js';
import { RegistrosContablesService } from './registros-contables.service.js';
import { RevisionCierreRepositorio } from './revision-cierre.repositorio.js';
import { RevisionCierreService } from './revision-cierre.service.js';
import { SimulacionCierreService } from './simulacion-cierre.service.js';
import { TardiosService } from './tardios.service.js';
import { TrabajosBloqueosService } from './trabajos-bloqueos.service.js';

/**
 * Dominio contabilidad: bloqueos de periodos contables (llx_integros_periodo_bloqueo*). El libro
 * contable (llx_integros_accounting_bookkeeping) lo escribe todavía `facturacion` y `pos`; aquí
 * se cuentan sus controles (triggers) y se lee para las fotos y la revisión del cierre.
 */
@Module({
  imports: [AuthModule, ConfiguracionModule, CorreoModule, DocumentosModule, InformesModule],
  providers: [
    BloqueosPeriodosRepositorio,
    BloqueosPeriodosService,
    RevisionCierreRepositorio,
    RevisionCierreService,
    OperacionBloqueosService,
    InformesCierreRepositorio,
    TardiosService,
    RadianRepositorio,
    RadianService,
    SimulacionCierreService,
    ActaCierreService,
    PeriodosCerradosService,
    CierreAutomaticoService,
    TrabajosBloqueosService,
    RegistrosContablesRepositorio,
    RegistrosContablesService,
    InformacionTributariaRepositorio,
    InformacionTributariaService,
    PucRepositorio,
    PucService,
    PucImportacionRepositorio,
    PucImportacionService,
    PlantillasContablesRepositorio,
    PlantillasContablesService,
    NotasContablesRepositorio,
    NotasContablesService,
    NotaContablePdfService,
    ComprobantePdfService,
    NotasGeneradasService,
    CierreFiscalRepositorio,
    CierreFiscalService,
    DepreciacionesRepositorio,
    DepreciacionesService,
    ActivosFijosRepositorio,
    ActivosFijosService,
    ActivosRegistrosRepositorio,
    ActivosRegistrosService,
    RetencionesRecibidasRepositorio,
    RetencionesRecibidasService,
    RetencionesConsolidacionRepositorio,
    RetencionesConsolidacionService,
    RetencionesAjusteService,
    RetencionesCargueService,
    RetencionesSolicitudesService,
    RetencionesTarjetasRepositorio,
    RetencionesTarjetasService,
  ],
  exports: [
    ActivosFijosService,
    ActivosRegistrosService,
    CierreFiscalService,
    DepreciacionesService,
    RetencionesRecibidasService,
    RetencionesConsolidacionService,
    RetencionesAjusteService,
    RetencionesCargueService,
    RetencionesSolicitudesService,
    RetencionesTarjetasService,
    NotasContablesService,
    NotasGeneradasService,
    NotaContablePdfService,
    ComprobantePdfService,
    PucService,
    PucImportacionService,
    PlantillasContablesService,
    InformacionTributariaService,
    RegistrosContablesService,
    BloqueosPeriodosService,
    OperacionBloqueosService,
    TardiosService,
    RadianService,
    SimulacionCierreService,
    ActaCierreService,
    PeriodosCerradosService,
  ],
})
export class ContabilidadModule {}
