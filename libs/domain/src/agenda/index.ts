/** API pública del dominio agenda (llx_actioncomm). */
export { AgendaModule } from './agenda.module.js';
export { AgendaEdicionService, type OpcionesEvento } from './agenda-edicion.service.js';
export {
  AgendaService,
  type CategoriaAgenda,
  type EstadoEvento,
  type EventoAgenda,
  type FichaEvento,
  type TienePermisoAgenda,
  type VistaAgenda,
} from './agenda.service.js';
