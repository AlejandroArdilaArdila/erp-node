import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { htmlATextoPlano } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { esFecha } from '../comun/fechas.js';
import { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import { horasDeMinutos, minutosDe } from '../recargos/clasificacion.js';
import {
  type EmpleadoOpcion,
  type EstadoHorasExtra,
  HorasExtraRepositorio,
  type SolicitudFila,
} from './horas-extra.repositorio.js';

/** Solicitud para la pantalla (el _map de api_aprobacionhoras.class.php; horas como texto decimal). */
export interface SolicitudHorasExtra {
  id: number;
  fk_user: number;
  empleado: string;
  fecha: string;
  hora_desde: string;
  hora_hasta: string;
  horas_solicitadas: string;
  actividad: string | null;
  estado: string;
  horas_aprobadas: string | null;
  fk_user_aprobador: number | null;
  aprobador: string;
  fecha_aprobacion: string | null;
  comentario_aprobacion: string | null;
  date_creation: string | null;
}

/** Máximo de la columna horas_aprobadas DECIMAL(5,2). */
const MAX_HORAS = Decimal.desdeTexto('999.99');

/**
 * Horas solicitadas entre dos horas HH:MM, con 2 decimales. Si termina antes de empezar, cruza la
 * medianoche. Solo cuenta horas: la categoría (diurna, nocturna, dominical) la pone la nómina con
 * la clasificación única de nomina/recargos al liquidar (Turnos → recargos-rotativos).
 */
export function horasEntre(desde: string, hasta: string): Decimal {
  let total = minutosDe(hasta) - minutosDe(desde);
  if (total < 0) total += 1440;
  return horasDeMinutos(total);
}

function aSolicitud(f: SolicitudFila): SolicitudHorasExtra {
  return {
    id: f.id,
    fk_user: f.idUsuario,
    empleado: `${f.nombres} ${f.apellidos}`.trim(),
    fecha: f.fecha,
    hora_desde: f.desde,
    hora_hasta: f.hasta,
    horas_solicitadas: horasEntre(f.desde, f.hasta).toString(),
    // La actividad llega como HTML (editor del ERP actual) o texto escapado (Mi jornada web).
    actividad: f.actividad === null ? null : htmlATextoPlano(f.actividad),
    estado: f.estado,
    horas_aprobadas:
      f.horasAprobadas === null ? null : Decimal.desdeTexto(f.horasAprobadas).toString(),
    fk_user_aprobador: f.idAprobador,
    aprobador: `${f.aprobadorNombres ?? ''} ${f.aprobadorApellidos ?? ''}`.trim(),
    fecha_aprobacion: f.fechaAprobacion,
    comentario_aprobacion: f.comentarioAprobacion,
    date_creation: f.fechaCreacion,
  };
}

/**
 * Aprobación de horas extra desde nómina (reemplaza AprobacionhorasApi de
 * api_aprobacionhoras.class.php, NominaHorasExtra y getUserSelect de api_horasextra.class.php).
 * Los permisos los exige el controlador: ver, nomina.horas_extra.read (el del menú); aprobar y
 * rechazar, nomina.horas_extra.write.
 *
 * Corrige Dolibarr:
 *  - Los listados no pedían permiso.
 *  - Las horas solicitadas de una franja que cruza la medianoche salían negativas.
 *  - Se podían aprobar más horas de las solicitadas (el comentario del PHP decía "nunca más") o
 *    con más de 2 decimales (la columna los redondeaba): aquí 400.
 *  - Una solicitud que no existe respondía "ya había sido decidida" (409): aquí 404.
 *  - fecha_aprobacion con NOW() del servidor MySQL: aquí la hora local (TZ).
 *  - Fechas del filtro sin validar.
 */
@Injectable()
export class HorasExtraService {
  constructor(
    private readonly repositorio: HorasExtraRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly parametros: ParametrosNominaService,
  ) {}

  private fecha(v: unknown, campo: string): string | null {
    if (v === undefined || v === null || v === '') return null;
    if (!esFecha(v)) {
      throw new BadRequestException({ error: `${campo}: fecha AAAA-MM-DD.` });
    }
    return v;
  }

  private async listar(estados: EstadoHorasExtra[], inicio: unknown, fin: unknown) {
    const r = await this.repositorio.listar(
      estados,
      this.fecha(inicio, 'inicio'),
      this.fecha(fin, 'fin'),
    );
    return r.map(aSolicitud);
  }

  /** list-pendientes: solicitudes por decidir. */
  pendientes(inicio?: unknown, fin?: unknown): Promise<SolicitudHorasExtra[]> {
    return this.listar(['pendiente'], inicio, fin);
  }

  /** list-historial: solicitudes ya aprobadas o rechazadas. */
  historial(inicio?: unknown, fin?: unknown): Promise<SolicitudHorasExtra[]> {
    return this.listar(['aprobado', 'rechazado'], inicio, fin);
  }

  private comentario(v: unknown): string {
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string') throw new BadRequestException({ error: 'comentario: texto.' });
    return v;
  }

  private async decidir(
    actor: UsuarioAutenticado,
    id: number,
    estado: 'aprobado' | 'rechazado',
    horas: (solicitadas: Decimal) => Decimal,
    comentario: string,
  ): Promise<{ status: 'ok' }> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const s = await this.repositorio.paraDecidir(tx, id);
      if (!s) throw new NotFoundException({ error: 'La solicitud de horas extra no existe.' });
      if (s.estado !== 'pendiente') {
        throw new ConflictException({ error: 'Esta solicitud ya había sido decidida' });
      }
      await this.repositorio.decidir(tx, {
        id,
        estado,
        horas: horas(horasEntre(s.desde, s.hasta)).toString(),
        idAprobador: actor.id,
        ahora,
        comentario,
      });
    });
    return { status: 'ok' };
  }

  /** aprobar: cuántas de las horas solicitadas se pagan (de 0 a las solicitadas). */
  async aprobar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<{ status: 'ok' }> {
    const e = (entrada ?? {}) as { horas_aprobadas?: unknown; comentario?: unknown };
    const v = e.horas_aprobadas;
    const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) {
      throw new BadRequestException({
        error: 'Horas aprobadas inválidas: un número de 0 a 999.99 con hasta 2 decimales.',
      });
    }
    const aprobadas = Decimal.desdeTexto(s);
    const comentario = this.comentario(e.comentario);
    return this.decidir(
      actor,
      id,
      'aprobado',
      (solicitadas) => {
        if (aprobadas.mayorQue(solicitadas) || aprobadas.mayorQue(MAX_HORAS)) {
          throw new BadRequestException({
            error: `No se pueden aprobar más horas de las solicitadas (${solicitadas.toString()}).`,
          });
        }
        return aprobadas;
      },
      comentario,
    );
  }

  /** rechazar: queda en 0 horas pagadas. */
  async rechazar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<{ status: 'ok' }> {
    const comentario = this.comentario((entrada as { comentario?: unknown } | null)?.comentario);
    return this.decidir(actor, id, 'rechazado', () => Decimal.CERO, comentario);
  }

  /** getUserSelect: empleados de nómina para el selector (por nombre, máximo 15). */
  async empleados(actor: UsuarioAutenticado, q: unknown): Promise<{ results: EmpleadoOpcion[] }> {
    const buscar = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    const idGrupo = await this.parametros.idGrupoNomina(actor.entity);
    if (idGrupo === null) return { results: [] };
    return { results: await this.repositorio.empleados(idGrupo, actor.entity, buscar) };
  }
}
