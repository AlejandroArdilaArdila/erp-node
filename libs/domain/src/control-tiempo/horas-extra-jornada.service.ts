import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { htmlATextoPlano } from '@erp/dolibarr';
import { esDiaValido, formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { TIPO_ENTRADA, TIPO_SALIDA } from './calculo-tiempo.js';
import {
  HorasExtraJornadaRepositorio,
  type SolicitudHorasExtra,
} from './horas-extra-jornada.repositorio.js';
import { MiJornadaRepositorio } from './mi-jornada.repositorio.js';
import { diaAnterior } from './reglas-marcacion.js';
import {
  actividadAHtml,
  enDias,
  errorCruceConJornada,
  errorRango,
  haceDias,
  horasDelRango,
  salidaTardia,
  type SalidaTardia,
} from './reglas-horas-extra.js';

const CONSTANTE_HABILITADO = 'INTEGROSTIME_HIKVISION_REGISTRAR_HORAS_EXTRA';
/** Días hacia atrás de las salidas tardías que se muestran y que se pueden justificar. */
const DIAS_SALIDAS = 30;
const DIAS_JUSTIFICAR = 365;
const DIAS_PROGRAMACION = 14;

const malo = (error: string) => new BadRequestException({ error });

const esquemaRango = z.object({
  desde: z.string().trim().default(''),
  hasta: z.string().trim().default(''),
  actividad: z.string().max(20_000, 'La actividad es demasiado larga.').default(''),
});
const esquemaNueva = esquemaRango.extend({ fecha: z.string().trim().default('') });
const esquemaJustificar = z.object({
  fecha: z.string().trim().default(''),
  actividad: z.string().max(20_000, 'La actividad es demasiado larga.').default(''),
});

export interface HoraExtraJornada {
  id: number;
  fecha: string;
  desde: string;
  hasta: string;
  horas: number;
  /** Texto plano de la actividad. */
  actividad: string;
  estado: string;
  /** Solo las pendientes se pueden cambiar. */
  editable: boolean;
}

export interface DiaProgramacion {
  fecha: string;
  esHoy: boolean;
  tieneTurno: boolean;
  codigo: string | null;
  descripcion: string | null;
  color: string;
  horaInicio: string | null;
  horaFin: string | null;
}

export interface ExtrasMiJornada {
  /** INTEGROSTIME_HIKVISION_REGISTRAR_HORAS_EXTRA: registrar horas extra a mano. */
  permiteHorasExtra: boolean;
  tieneEntradaYSalida: boolean;
  horasExtra: HoraExtraJornada[];
  salidasTardias: SalidaTardia[];
  /** Próximos 14 días de turnos, solo para rotativos. */
  programacion: DiaProgramacion[];
}

const aVista = (s: SolicitudHorasExtra): HoraExtraJornada => ({
  id: s.id,
  fecha: s.fecha,
  desde: s.desde.slice(0, 5),
  hasta: s.hasta.slice(0, 5),
  horas: horasDelRango(s.desde, s.hasta),
  actividad: htmlATextoPlano(s.actividad),
  estado: s.estado,
  editable: s.estado === 'pendiente',
});

/**
 * Horas extra, salidas tardías y programación de turnos de "Mi jornada" (custom/integrostime:
 * panel de horas extra de index.php y las rutas horas-extra, salidas-tardias-sin-justificar,
 * justificar-salida-tardia y mi-programacion de su API). Corrige integrostime:
 * - dos envíos seguidos ya no duplican una justificación: se hace de a una por empleado;
 * - las fechas son las locales (TZ), no las UTC del servidor;
 * - una solicitud que ya no existe o no es del empleado responde 404 al cambiarla.
 */
@Injectable()
export class HorasExtraJornadaService {
  constructor(
    private readonly repo: HorasExtraJornadaRepositorio,
    private readonly jornada: MiJornadaRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly constantes: ConstantesService,
  ) {}

  private hoy(): string {
    return formatearFecha(this.reloj.ahora());
  }

  async extras(usuario: UsuarioAutenticado): Promise<ExtrasMiJornada> {
    const hoy = this.hoy();
    const [permite, marcas, delDia, salidas, empleado] = await Promise.all([
      this.habilitado(),
      this.jornada.marcasDelDia(usuario.id, hoy),
      this.repo.delDia(usuario.id, hoy),
      this.salidasTardias(usuario.id, DIAS_SALIDAS),
      this.jornada.datosEmpleado(null, usuario.id),
    ]);
    return {
      permiteHorasExtra: permite,
      tieneEntradaYSalida:
        marcas.some((m) => m.tipo === TIPO_ENTRADA) && marcas.some((m) => m.tipo === TIPO_SALIDA),
      horasExtra: delDia.map(aVista),
      salidasTardias: salidas,
      programacion: empleado.rotativo ? await this.programacion(usuario.id, hoy) : [],
    };
  }

  async detalle(usuario: UsuarioAutenticado, id: number): Promise<HoraExtraJornada> {
    const s = await this.repo.solicitud(null, usuario.id, id);
    if (!s) throw new NotFoundException({ error: 'No encontrado.' });
    return aVista(s);
  }

  /** Registra horas extra a mano (registrarHoraExtra), pendientes de aprobación. */
  async registrar(
    usuario: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ id: number; mensaje: string }> {
    const r = esquemaNueva.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    const d = r.data;
    if (!(await this.habilitado())) throw malo('El registro de horas extra no está habilitado.');
    const fecha = d.fecha || this.hoy();
    if (!esDiaValido(fecha)) throw malo('Fecha inválida.');
    const error =
      errorRango(d.desde, d.hasta, htmlATextoPlano(d.actividad)) ??
      (await this.errorCruce(
        usuario.id,
        fecha,
        d.desde,
        d.hasta,
        'Solo puedes registrar horas extra en un día que ya tenga Entrada y Salida marcadas.',
      ));
    if (error) throw malo(error);
    const id = await this.transacciones.ejecutarConBloqueo(
      `tiempo-horas-extra:${usuario.id}`,
      (tx) =>
        this.repo.insertar(tx, {
          idUsuario: usuario.id,
          fecha,
          desde: d.desde,
          hasta: d.hasta,
          actividad: actividadAHtml(d.actividad),
          ahora: formatearFechaHora(this.reloj.ahora()),
        }),
    );
    return { id, mensaje: 'Horas extra registradas, quedaron pendientes por aprobar.' };
  }

  /** Cambia una solicitud propia mientras siga pendiente (actualizarHoraExtra). */
  async actualizar(
    usuario: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    const r = esquemaRango.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    const d = r.data;
    await this.transacciones.ejecutarConBloqueo(`tiempo-horas-extra:${usuario.id}`, async (tx) => {
      const s = await this.repo.solicitud(tx, usuario.id, id);
      if (!s) throw new NotFoundException({ error: 'Registro de horas extra no encontrado.' });
      if (s.estado !== 'pendiente') {
        throw malo(`Esta solicitud ya fue ${s.estado} y no se puede modificar.`);
      }
      const error =
        errorRango(d.desde, d.hasta, htmlATextoPlano(d.actividad)) ??
        (await this.errorCruce(
          usuario.id,
          s.fecha,
          d.desde,
          d.hasta,
          'Ese día ya no tiene Entrada y Salida marcadas.',
        ));
      if (error) throw malo(error);
      await this.repo.actualizar(tx, id, {
        desde: d.desde,
        hasta: d.hasta,
        actividad: actividadAHtml(d.actividad),
        ahora: formatearFechaHora(this.reloj.ahora()),
      });
    });
    return { mensaje: 'Cambios guardados.' };
  }

  /**
   * Justifica una salida tardía ya detectada (justificarSalidaTardia): el rango es el detectado
   * por la alerta de la salida, no el que mande el cliente; solo se escribe la actividad.
   */
  async justificar(
    usuario: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ id: number; mensaje: string }> {
    const r = esquemaJustificar.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    const { fecha, actividad } = r.data;
    if (htmlATextoPlano(actividad).trim() === '') {
      throw malo('Debes indicar la actividad realizada.');
    }
    const id = await this.transacciones.ejecutarConBloqueo(
      `tiempo-horas-extra:${usuario.id}`,
      async (tx) => {
        const pendiente = (await this.salidasTardias(usuario.id, DIAS_JUSTIFICAR, tx)).find(
          (p) => p.fecha === fecha,
        );
        if (!pendiente) throw malo('No hay una salida tardía sin justificar para esa fecha.');
        return this.repo.insertar(tx, {
          idUsuario: usuario.id,
          fecha,
          desde: pendiente.horaDesde,
          hasta: pendiente.horaHasta,
          actividad: actividadAHtml(actividad),
          ahora: formatearFechaHora(this.reloj.ahora()),
        });
      },
    );
    return { id, mensaje: 'Justificación registrada, quedó pendiente de aprobación.' };
  }

  // ── Ayudantes ────────────────────────────────────────────────────────────────────────────

  private async habilitado(): Promise<boolean> {
    const v = (await this.constantes.valores([CONSTANTE_HABILITADO])).get(CONSTANTE_HABILITADO);
    return (Math.trunc(Number(v ?? 0)) || 0) !== 0;
  }

  /** Cruce con la última entrada y la última salida del día. */
  private async errorCruce(
    idUsuario: number,
    fecha: string,
    desde: string,
    hasta: string,
    sinMarcas: string,
  ): Promise<string | null> {
    const marcas = await this.jornada.marcasDelDia(idUsuario, fecha);
    const ultima = (tipo: number) =>
      marcas.filter((m) => m.tipo === tipo).at(-1)?.fechaHora ?? null;
    return errorCruceConJornada(desde, hasta, ultima(TIPO_ENTRADA), ultima(TIPO_SALIDA), sinMarcas);
  }

  /** Salidas tardías sin justificar de los últimos días (getSalidasTardiasSinJustificar). */
  private async salidasTardias(
    idUsuario: number,
    dias: number,
    tx: Parameters<HorasExtraJornadaRepositorio['salidasConAlerta']>[0] = null,
  ): Promise<SalidaTardia[]> {
    const salidas = await this.repo.salidasConAlerta(tx, idUsuario, haceDias(this.hoy(), dias));
    const fechas = [
      ...new Set(
        salidas.flatMap((s) => [s.fechaHora.slice(0, 10), diaAnterior(s.fechaHora.slice(0, 10))]),
      ),
    ];
    const manuales = await this.repo.horasManuales(tx, idUsuario, fechas);
    const resultado: SalidaTardia[] = [];
    for (const s of salidas) {
      const dia = s.fechaHora.slice(0, 10);
      const delDia = manuales.filter((m) => m.fecha === dia || m.fecha === diaAnterior(dia));
      const p = salidaTardia(s.fechaHora, s.motivo, delDia);
      if (p) resultado.push(p);
    }
    return resultado;
  }

  /** Un día por fila desde hoy (getProgramacionProximosDias). */
  private async programacion(idUsuario: number, hoy: string): Promise<DiaProgramacion[]> {
    const fin = enDias(hoy, DIAS_PROGRAMACION - 1);
    const porFecha = new Map(
      (await this.repo.programacion(idUsuario, hoy, fin)).map((p) => [p.fecha, p]),
    );
    return Array.from({ length: DIAS_PROGRAMACION }, (_, i) => {
      const fecha = enDias(hoy, i);
      const p = porFecha.get(fecha);
      return {
        fecha,
        esHoy: i === 0,
        tieneTurno: p !== undefined,
        codigo: p?.codigo ?? null,
        descripcion: p?.descripcion ?? null,
        color: p?.color ?? '#e0e0e0',
        horaInicio: p?.horaInicio ? p.horaInicio.slice(0, 5) : null,
        horaFin: p?.horaFin ? p.horaFin.slice(0, 5) : null,
      };
    });
  }
}
