import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { horaValida } from '../comun/validacion.js';
import { AuditoriaUsuarioNominaService } from '../perfil/auditoria-usuario-nomina.service.js';
import {
  configuracionSemana,
  type ConfiguracionSemana,
  diasPermitidos,
  type EventoCalendario,
  eventosCalendario,
} from './jornada.js';
import { type Franja, JornadaRepositorio } from './jornada.repositorio.js';

/** Lo que devuelve cada operación (el _formatFull de api_jornada.class.php). */
export interface JornadaCompleta {
  jornada: {
    rowid: number;
    fk_user: number;
    fk_iac_profile: number | null;
    profile_label: string | null;
    active: number;
  } | null;
  segments: Array<{ rowid: number; day_of_week: number; time_start: string; time_end: string }>;
  profiles: Array<{ rowid: number; label: string }>;
  fcEvents: EventoCalendario[];
  allowedDays: number[];
  schedule_config: ConfiguracionSemana;
}

interface DatosFranja {
  dia: number;
  inicio: string;
  fin: string;
}

const NOMBRES_DIA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/**
 * Jornada horaria del empleado (reemplaza JornadaApi de custom/nomina/class/api_jornada.class.php
 * y NominaJornada): franjas propias o un perfil de horario de integrosac, activar / desactivar y
 * limpiar. Los permisos los exige el controlador (nomina.liquidador.write, el de la pestaña Perfil
 * de Nómina, donde vive la jornada). Cada cambio deja la auditoría de la pestaña, como la del PHP
 * (integrosUsuarioTabsDesdeApiNomina: la foto de nómina incluye la jornada).
 *
 * Corrige Dolibarr:
 *  - La API no revisaba ningún permiso ni que el usuario existiera.
 *  - Cambiar o borrar una franja de otro empleado respondía éxito sin hacer nada: aquí 404.
 *  - Horas sin validar (texto suelto fallaba en la base o guardaba 00:00): aquí HH:MM, y la franja
 *    debe terminar después de empezar y no cruzarse con otra del mismo día (las horas se sumaban
 *    dos veces).
 *  - Asignar un perfil de horario que no existe (o sin integrosac instalado) lo guardaba igual.
 *  - Varios pasos sin transacción (crear la jornada, quitar el perfil, agregar la franja).
 */
@Injectable()
export class JornadaService {
  constructor(
    private readonly repositorio: JornadaRepositorio,
    private readonly auditoria: AuditoriaUsuarioNominaService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Empleados cuya jornada de nómina usa ese perfil de horario: Control de acceso no deja borrar
   * un perfil en uso.
   */
  usosPerfilHorario(idPerfil: number): Promise<number> {
    return this.repositorio.usosPerfilHorario(idPerfil);
  }

  private noExiste(): never {
    throw new NotFoundException({ error: 'Usuario no encontrado' });
  }

  async ver(actor: UsuarioAutenticado, idUsuario: number): Promise<JornadaCompleta> {
    const ej = this.repositorio.ejecutorLectura();
    if (!(await this.repositorio.existeUsuario(ej, idUsuario, actor.entity))) this.noExiste();
    return this.completa(ej, idUsuario);
  }

  /** getFullData + _formatFull. */
  private async completa(ej: LegacyEjecutor, idUsuario: number): Promise<JornadaCompleta> {
    const conPerfiles = await this.repositorio.hayPerfilesHorario(ej);
    const [jornada, semana, perfiles] = await Promise.all([
      this.repositorio.jornada(ej, idUsuario, conPerfiles),
      this.repositorio.semana(ej, idUsuario),
      conPerfiles ? this.repositorio.perfilesHorario(ej) : Promise.resolve([]),
    ]);
    const permitidos = diasPermitidos(semana);
    const dePerfil = !!jornada?.idPerfilHorario;
    const propias = jornada && !dePerfil ? await this.repositorio.franjas(ej, jornada.id) : [];
    let calendario: Franja[] = propias;
    if (jornada && dePerfil) {
      calendario = conPerfiles
        ? await this.repositorio.franjasPerfil(ej, jornada.idPerfilHorario!, permitidos)
        : [];
    }
    return {
      jornada: jornada
        ? {
            rowid: jornada.id,
            fk_user: jornada.idUsuario,
            fk_iac_profile: jornada.idPerfilHorario,
            profile_label: jornada.perfilHorario,
            active: jornada.activa ? 1 : 0,
          }
        : null,
      segments: propias.map((f) => ({
        rowid: f.id,
        day_of_week: f.dia,
        time_start: f.inicio,
        time_end: f.fin,
      })),
      profiles: perfiles.map((p) => ({ rowid: p.id, label: p.label })),
      fcEvents: jornada ? eventosCalendario(calendario, dePerfil) : [],
      allowedDays: permitidos,
      schedule_config: configuracionSemana(semana),
    };
  }

  /** Cambio con la auditoría de la pestaña: bloquea al usuario, foto antes y después. */
  private async cambiar(
    actor: UsuarioAutenticado,
    idUsuario: number,
    cambio: (tx: LegacyEjecutor) => Promise<void>,
  ): Promise<JornadaCompleta> {
    const agenda = await this.auditoria.agendaActiva();
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      if (!(await this.repositorio.existeUsuario(tx, idUsuario, actor.entity, true)))
        this.noExiste();
      const antes = await this.auditoria.foto(tx, idUsuario, 'nomina', actor.entity);
      await cambio(tx);
      await this.auditoria.registrar(tx, {
        pestana: 'nomina',
        idUsuario,
        antes,
        idAutor: actor.id,
        entidad: actor.entity,
        ahora,
        agenda,
      });
    });
    return this.completa(this.repositorio.ejecutorLectura(), idUsuario);
  }

  private datosFranja(entrada: unknown): DatosFranja {
    const e = (entrada ?? {}) as Record<string, unknown>;
    const dia = Number(e.day_of_week);
    if (!Number.isInteger(dia) || dia < 0 || dia > 6) {
      throw new BadRequestException({ error: 'day_of_week: debe ser un día de 0 (domingo) a 6.' });
    }
    const inicio = horaValida(e.time_start);
    const fin = horaValida(e.time_end);
    if (!inicio || !fin) {
      throw new BadRequestException({ error: 'time_start y time_end: hora HH:MM.' });
    }
    if (fin <= inicio) {
      throw new BadRequestException({ error: 'La franja debe terminar después de empezar.' });
    }
    return { dia, inicio, fin };
  }

  private async exigirDiaPermitido(tx: LegacyEjecutor, idUsuario: number, dia: number) {
    if (!diasPermitidos(await this.repositorio.semana(tx, idUsuario)).includes(dia)) {
      throw new BadRequestException({ error: 'Día no permitido para la jornada del empleado' });
    }
  }

  /** Ninguna otra franja del mismo día se cruza con esta. */
  private async exigirSinCruce(
    tx: LegacyEjecutor,
    idJornada: number,
    f: DatosFranja,
    excepto = 0,
  ): Promise<void> {
    const corto = (h: string) => h.slice(0, 5);
    const choque = (await this.repositorio.franjas(tx, idJornada)).find(
      (o) =>
        o.id !== excepto && o.dia === f.dia && o.inicio < corto(f.fin) && corto(f.inicio) < o.fin,
    );
    if (choque) {
      throw new ConflictException({
        error: `La franja se cruza con la del ${NOMBRES_DIA[f.dia]} de ${choque.inicio} a ${choque.fin}.`,
      });
    }
  }

  /** add-segmento: crea la jornada si no existe; si usaba un perfil, pasa a franjas propias. */
  async agregarFranja(
    actor: UsuarioAutenticado,
    idUsuario: number,
    entrada: unknown,
  ): Promise<JornadaCompleta> {
    const f = this.datosFranja(entrada);
    return this.cambiar(actor, idUsuario, async (tx) => {
      await this.exigirDiaPermitido(tx, idUsuario, f.dia);
      const idJornada = await this.repositorio.asegurarJornada(tx, idUsuario);
      await this.repositorio.quitarPerfilSiTiene(tx, idJornada);
      await this.exigirSinCruce(tx, idJornada, f);
      await this.repositorio.agregarFranja(tx, idJornada, f);
    });
  }

  /** update-segmento (arrastrar o estirar en el calendario). */
  async modificarFranja(
    actor: UsuarioAutenticado,
    idUsuario: number,
    idFranja: number,
    entrada: unknown,
  ): Promise<JornadaCompleta> {
    const f = this.datosFranja(entrada);
    return this.cambiar(actor, idUsuario, async (tx) => {
      if (!(await this.repositorio.esFranjaDe(tx, idUsuario, idFranja))) this.franjaNoExiste();
      await this.exigirDiaPermitido(tx, idUsuario, f.dia);
      const idJornada = await this.repositorio.asegurarJornada(tx, idUsuario);
      await this.exigirSinCruce(tx, idJornada, f, idFranja);
      await this.repositorio.modificarFranja(tx, idUsuario, { id: idFranja, ...f });
    });
  }

  async eliminarFranja(
    actor: UsuarioAutenticado,
    idUsuario: number,
    idFranja: number,
  ): Promise<JornadaCompleta> {
    return this.cambiar(actor, idUsuario, async (tx) => {
      if ((await this.repositorio.eliminarFranja(tx, idUsuario, idFranja)) === 0)
        this.franjaNoExiste();
    });
  }

  private franjaNoExiste(): never {
    throw new NotFoundException({ error: 'La franja no existe en la jornada del empleado.' });
  }

  /**
   * assign-profile: un perfil de horario de integrosac (o null para volver a franjas propias). Si el
   * perfil tiene franjas en días que la semana hábil del empleado no permite, 422 con esos días
   * (mismo cuerpo que el PHP: error CONFLICT, conflicting_days y message).
   */
  async asignarPerfil(
    actor: UsuarioAutenticado,
    idUsuario: number,
    entrada: unknown,
  ): Promise<JornadaCompleta> {
    const valor = (entrada as { profile_id?: unknown } | null)?.profile_id;
    let idPerfil: number | null = null;
    if (valor !== undefined && valor !== null && valor !== '') {
      idPerfil = Number(valor);
      if (!Number.isInteger(idPerfil) || idPerfil <= 0) {
        throw new BadRequestException({ error: 'profile_id: debe ser un id de perfil o null.' });
      }
    }
    return this.cambiar(actor, idUsuario, async (tx) => {
      if (idPerfil !== null) {
        if (
          !(await this.repositorio.hayPerfilesHorario(tx)) ||
          !(await this.repositorio.existePerfilHorario(tx, idPerfil))
        ) {
          throw new NotFoundException({ error: 'El perfil de horario no existe.' });
        }
        const permitidos = diasPermitidos(await this.repositorio.semana(tx, idUsuario));
        const fuera = (await this.repositorio.diasPerfil(tx, idPerfil)).filter(
          (d) => !permitidos.includes(d),
        );
        if (fuera.length > 0) {
          throw new HttpException(
            {
              error: 'CONFLICT',
              conflicting_days: fuera,
              message: 'El perfil tiene franjas para días fuera de la jornada del empleado.',
            },
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }
      }
      await this.repositorio.asignarPerfil(tx, idUsuario, idPerfil);
    });
  }

  /** toggle: activa o desactiva; activar crea la jornada si no existe. */
  async cambiarActiva(
    actor: UsuarioAutenticado,
    idUsuario: number,
    entrada: unknown,
  ): Promise<JornadaCompleta> {
    const v = (entrada as { active?: unknown } | null)?.active;
    // El PHP tomaba 1 si no venía el campo.
    const activa =
      v === undefined
        ? true
        : v === true || v === 1 || v === '1'
          ? true
          : v === false || v === 0 || v === '0'
            ? false
            : null;
    if (activa === null) {
      throw new BadRequestException({ error: 'active: debe ser true o false.' });
    }
    return this.cambiar(actor, idUsuario, async (tx) => {
      if (activa) await this.repositorio.asegurarJornada(tx, idUsuario);
      await this.repositorio.cambiarActiva(tx, idUsuario, activa);
    });
  }

  /** reset: quita las franjas y el perfil (al cambiar la semana hábil). */
  async reiniciar(actor: UsuarioAutenticado, idUsuario: number): Promise<JornadaCompleta> {
    return this.cambiar(actor, idUsuario, (tx) => this.repositorio.reiniciar(tx, idUsuario));
  }
}
