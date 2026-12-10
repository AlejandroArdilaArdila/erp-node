/** API pública del dominio viáticos. */
export { ViaticosModule } from './viaticos.module.js';
export {
  type FichaViatico,
  permisoViatico,
  type TienePermisoViatico,
  ViaticosService,
} from './viaticos.service.js';
export { type ResumenViaticos, type ViaticoFila } from './viaticos.repositorio.js';
export {
  CONST_MASCARA_VIATICOS,
  type OpcionesSolicitudViatico,
  SolicitudesViaticoService,
} from './solicitudes-viatico.service.js';
