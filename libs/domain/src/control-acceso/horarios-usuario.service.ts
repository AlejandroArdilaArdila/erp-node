import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { ControlAccesoRepositorio } from './control-acceso.repositorio.js';
import {
  estadoHorario,
  type FranjaAcceso,
  revisarFranjasUsuario,
  type VentanaAcceso,
} from './horario-acceso.js';
import {
  HorariosUsuarioRepositorio,
  type UsuarioHorarioFila,
} from './horarios-usuario.repositorio.js';
import { DIAS_SEMANA, ORDEN_DIAS } from './perfiles-horario.js';
import { PerfilesHorarioRepositorio } from './perfiles-horario.repositorio.js';

const SCRIPT = 'sql/2026-12-11_control-acceso.sql';

/**
 * - `admin`: los administradores nunca se bloquean por horario.
 * - `sin`: sin horario (con el control por horario encendido no entra, como en el ERP clásico).
 * - `inactivo`: tiene horario pero apagado: no se le aplica.
 * - `perfil` / `propio`: usa un perfil o sus propias franjas.
 */
export type ModoHorario = 'admin' | 'sin' | 'inactivo' | 'perfil' | 'propio';

export interface UsuarioHorario extends UsuarioHorarioFila {
  modo: ModoHorario;
}

export interface DiaSemanaAcceso {
  dia: number;
  nombre: string;
  franjas: Array<{ inicio: string; fin: string }>;
}

export interface EstadoAhora {
  dentro: boolean;
  /** 'YYYY-MM-DD HH:MM' local. */
  termina: string | null;
  proxima: VentanaAcceso | null;
}

export interface DetalleHorarioUsuario {
  usuario: UsuarioHorario;
  /** La semana que se le aplica (la del perfil o la propia). */
  semana: DiaSemanaAcceso[];
  /** Sus franjas propias, aunque tenga perfil (se usan al pasar a horario propio). */
  propias: DiaSemanaAcceso[];
  ahora: EstadoAhora;
}

export interface MiHorario {
  instalado: boolean;
  /** El control por horario está encendido (IAC_SCHEDULE_ENABLED). */
  controlActivo: boolean;
  modo: ModoHorario;
  perfil: string;
  semana: DiaSemanaAcceso[];
  ahora: EstadoAhora | null;
}

const esquemaModo = z.object({
  modo: z.enum(['sin', 'perfil', 'propio']),
  idPerfil: z.number().int().positive().nullable().optional(),
});
const esquemaActivo = z.object({ activo: z.boolean() });
const esquemaFranjas = z.object({
  dias: z.array(z.number().int()).max(7),
  franjas: z.array(z.object({ inicio: z.string(), fin: z.string() })).max(6),
});
const esquemaDias = z.object({ dias: z.array(z.number().int()).min(1).max(7) });

function leer<T>(esquema: z.ZodType<T>, cuerpo: unknown): T {
  const r = esquema.safeParse(cuerpo);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos no válidos.' });
  }
  return r.data;
}

export function modoDe(u: UsuarioHorarioFila): ModoHorario {
  if (u.admin) return 'admin';
  if (!u.conHorario) return 'sin';
  if (!u.activo) return 'inactivo';
  return u.idPerfil ? 'perfil' : 'propio';
}

function semana(franjas: FranjaAcceso[]): DiaSemanaAcceso[] {
  return ORDEN_DIAS.map((dia) => ({
    dia,
    nombre: DIAS_SEMANA[dia] ?? '',
    franjas: franjas
      .filter((f) => f.dia === dia)
      .sort((a, b) => a.inicio.localeCompare(b.inicio))
      .map((f) => ({ inicio: f.inicio, fin: f.fin })),
  }));
}

/**
 * Horarios de usuarios (reemplaza custom/integrosac/admin/users_schedule.php) y «Mi horario»
 * (my_schedule.php): a cada usuario se le asigna un perfil o sus propias franjas, y se puede
 * apagar sin perderlo. Configurar es solo de administradores; «Mi horario» lo ve cada usuario.
 */
@Injectable()
export class HorariosUsuarioService {
  constructor(
    private readonly repo: HorariosUsuarioRepositorio,
    private readonly perfiles: PerfilesHorarioRepositorio,
    private readonly acceso: ControlAccesoRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private async exigir(actor: UsuarioAutenticado): Promise<void> {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo el administrador puede configurar los horarios de los usuarios.',
      });
    }
    if (!(await this.acceso.instalado())) {
      throw new BadRequestException({
        error: `Faltan las tablas del control de acceso: hay que correr ${SCRIPT} en la base.`,
      });
    }
  }

  private async usuarioO404(actor: UsuarioAutenticado, id: number): Promise<UsuarioHorarioFila> {
    const u = await this.repo.usuario(id, actor.entity);
    if (!u) throw new NotFoundException({ error: 'El usuario no existe.' });
    return u;
  }

  private estado(franjas: FranjaAcceso[]): EstadoAhora {
    const e = estadoHorario(franjas, this.reloj.ahora());
    return {
      dentro: e.dentro,
      termina: e.termina ? formatearFechaHora(e.termina).slice(0, 16) : null,
      proxima: e.proxima,
    };
  }

  /** Franjas que se le aplican: las del perfil, o las propias. */
  private async franjasAplicadas(u: UsuarioHorarioFila): Promise<FranjaAcceso[]> {
    if (u.idPerfil) return this.repo.franjasPerfil(u.idPerfil);
    return this.repo.franjasPropias(u.id);
  }

  async listar(
    actor: UsuarioAutenticado,
  ): Promise<{ usuarios: UsuarioHorario[]; perfiles: Array<{ id: number; nombre: string }> }> {
    await this.exigir(actor);
    const [usuarios, perfiles] = await Promise.all([
      this.repo.usuarios(actor.entity),
      this.perfiles.perfiles(),
    ]);
    return {
      usuarios: usuarios.map((u) => ({ ...u, modo: modoDe(u) })),
      perfiles: perfiles.map((p) => ({ id: p.id, nombre: p.nombre })),
    };
  }

  async detalle(actor: UsuarioAutenticado, id: number): Promise<DetalleHorarioUsuario> {
    await this.exigir(actor);
    const u = await this.usuarioO404(actor, id);
    const [aplicadas, propias] = await Promise.all([
      this.franjasAplicadas(u),
      this.repo.franjasPropias(u.id),
    ]);
    return {
      usuario: { ...u, modo: modoDe(u) },
      semana: semana(aplicadas),
      propias: semana(propias),
      ahora: this.estado(aplicadas),
    };
  }

  /**
   * Sin horario, con un perfil o con horario propio. «Sin horario» borra también las franjas
   * propias, como el ERP clásico (removeUserSchedule).
   */
  async asignar(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    await this.exigir(actor);
    const d = leer(esquemaModo, cuerpo);
    const u = await this.usuarioO404(actor, id);
    let nombrePerfil = '';
    if (d.modo === 'perfil') {
      const p = d.idPerfil ? await this.perfiles.perfil(d.idPerfil) : null;
      if (!p) throw new BadRequestException({ error: 'Elija un perfil de horario.' });
      nombrePerfil = p.nombre;
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.repo.bloquearUsuario(tx, u.id);
      if (d.modo === 'sin') await this.repo.quitarHorario(tx, u.id);
      else {
        await this.repo.fijarHorario(tx, u.id, {
          idPerfil: d.modo === 'perfil' ? (d.idPerfil ?? null) : null,
          activo: true,
          ahora,
        });
      }
    });
    const aviso = u.admin ? ' Como es administrador, el horario no lo bloquea.' : '';
    return {
      mensaje:
        (d.modo === 'sin'
          ? `${u.nombre} quedó sin horario.`
          : d.modo === 'perfil'
            ? `${u.nombre} usa el perfil «${nombrePerfil}».`
            : `${u.nombre} usa su propio horario.`) + aviso,
    };
  }

  /** Enciende o apaga el horario del usuario sin perderlo. */
  async activar(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    await this.exigir(actor);
    const { activo } = leer(esquemaActivo, cuerpo);
    const u = await this.usuarioO404(actor, id);
    if (!u.conHorario) {
      throw new BadRequestException({ error: 'Primero asígnele un perfil o un horario propio.' });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.repo.bloquearUsuario(tx, u.id);
      await this.repo.fijarHorario(tx, u.id, { idPerfil: u.idPerfil, activo, ahora });
    });
    return {
      mensaje: activo
        ? `Horario de ${u.nombre} encendido.`
        : `Horario de ${u.nombre} apagado: no se le aplica hasta encenderlo.`,
    };
  }

  /**
   * Franjas propias de uno o varios días, reemplazando las que tenían. Corrige el ERP clásico:
   * las guardaba aunque el usuario tuviera perfil (y entonces no se usaban), una por una y sin
   * revisar que no se cruzaran.
   */
  async guardarDias(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    await this.exigir(actor);
    const r = revisarFranjasUsuario(leer(esquemaFranjas, cuerpo));
    if (!r.ok) throw new BadRequestException({ error: r.error });
    const u = await this.usuarioO404(actor, id);
    if (u.idPerfil) {
      throw new BadRequestException({
        error: `${u.nombre} usa el perfil «${u.perfil}». Cámbielo a horario propio para editar sus franjas.`,
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.repo.bloquearUsuario(tx, u.id);
      await this.repo.quitarDiasPropios(tx, u.id, r.dias);
      await this.repo.crearFranjasPropias(tx, u.id, r.dias, r.franjas);
      // Como el ERP clásico: guardar franjas enciende el horario propio si no tenía.
      if (!u.conHorario)
        await this.repo.fijarHorario(tx, u.id, { idPerfil: null, activo: true, ahora });
    });
    const nombres = ORDEN_DIAS.filter((x) => r.dias.includes(x)).map((x) => DIAS_SEMANA[x]);
    return {
      mensaje: `${nombres.join(', ')}: ${r.franjas.map((f) => `${f.inicio}–${f.fin}`).join(', ')} guardado.`,
    };
  }

  async quitarDias(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    await this.exigir(actor);
    const { dias } = leer(esquemaDias, cuerpo);
    if (dias.some((x) => !(x in DIAS_SEMANA))) {
      throw new BadRequestException({ error: 'Día no válido.' });
    }
    const u = await this.usuarioO404(actor, id);
    const quitadas = await this.transacciones.ejecutar(async (tx) => {
      await this.repo.bloquearUsuario(tx, u.id);
      return this.repo.quitarDiasPropios(tx, u.id, dias);
    });
    const nombres = ORDEN_DIAS.filter((x) => dias.includes(x)).map((x) => DIAS_SEMANA[x]);
    return {
      mensaje:
        quitadas === 0
          ? 'Esos días no tenían franjas.'
          : `${nombres.join(', ')} ${nombres.length === 1 ? 'quedó' : 'quedaron'} sin acceso.`,
    };
  }

  /** «Mi horario»: el horario de quien consulta y si está dentro de él ahora. */
  async miHorario(actor: UsuarioAutenticado): Promise<MiHorario> {
    if (!(await this.acceso.instalado())) {
      return {
        instalado: false,
        controlActivo: false,
        modo: 'sin',
        perfil: '',
        semana: [],
        ahora: null,
      };
    }
    const [u, v] = await Promise.all([
      this.repo.usuario(actor.id, actor.entity),
      this.constantes.valores(['IAC_SCHEDULE_ENABLED']),
    ]);
    const controlActivo = !['', '0', undefined].includes(v.get('IAC_SCHEDULE_ENABLED'));
    if (!u)
      return { instalado: true, controlActivo, modo: 'sin', perfil: '', semana: [], ahora: null };
    const modo = modoDe(u);
    const franjas = modo === 'perfil' || modo === 'propio' ? await this.franjasAplicadas(u) : [];
    return {
      instalado: true,
      controlActivo,
      modo,
      perfil: u.perfil,
      semana: semana(franjas),
      ahora: modo === 'perfil' || modo === 'propio' ? this.estado(franjas) : null,
    };
  }
}
