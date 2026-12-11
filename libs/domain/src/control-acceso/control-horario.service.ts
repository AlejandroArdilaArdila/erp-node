import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { ControlAccesoRepositorio } from './control-acceso.repositorio.js';
import { estadoHorario, type FranjaAcceso } from './horario-acceso.js';
import { HorariosUsuarioRepositorio } from './horarios-usuario.repositorio.js';
import { PerfilesHorarioRepositorio } from './perfiles-horario.repositorio.js';

const SCRIPT = 'sql/2026-12-11_control-acceso.sql';

/** Constantes del control por horario (modIntegrosac::const). */
export const IAC_HORARIO = {
  activo: 'IAC_SCHEDULE_ENABLED',
  aviso: 'IAC_WARN_MINUTES',
  nuevos24h: 'IAC_NUEVOS_USUARIOS_24H',
  todos24h: 'IAC_TODOS_USUARIOS_24H',
  perfil24h: 'IAC_PERFIL_24H_ID',
} as const;

const AVISO_POR_DEFECTO = 10;
const NOMBRE_24H = 'Acceso 24 horas';

export interface ConfiguracionHorario {
  instalado: boolean;
  activo: boolean;
  avisoMinutos: number;
  /** Quien no tenga horario entra con el perfil «Acceso 24 horas» (se le asigna al entrar). */
  nuevos24h: boolean;
  idPerfil24h: number | null;
  /** Usuarios activos sin administración y sin horario. */
  sinHorario: number;
  /** Usuarios que cambiarían al pasar a todos a «Acceso 24 horas». */
  fueraDe24h: number;
}

/** Resultado de revisar el horario de un usuario. */
export type RevisionHorario =
  | { ok: true; vence: Date | null; controlado: boolean }
  | { ok: false; error: string; motivo: 'SCHEDULE_BLOCKED' | 'SESSION_EXPIRED' };

const esquemaConfig = z.object({
  activo: z.boolean(),
  avisoMinutos: z
    .number()
    .int()
    .min(1, 'El aviso va de 1 a 60 minutos.')
    .max(60, 'El aviso va de 1 a 60 minutos.'),
  nuevos24h: z.boolean(),
});

const encendida = (v: string | undefined) => !['', '0', undefined].includes(v);

/**
 * Control de acceso por horario (integrosac: afterLogin, check_session.php y las opciones de
 * «Acceso 24 horas» de setup.php): al entrar a la web y mientras se está dentro, cada usuario
 * sin administración debe estar dentro de su horario; la sesión vence al terminar la franja.
 */
@Injectable()
export class ControlHorarioService {
  constructor(
    private readonly horarios: HorariosUsuarioRepositorio,
    private readonly perfiles: PerfilesHorarioRepositorio,
    private readonly acceso: ControlAccesoRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private async valores(): Promise<{
    activo: boolean;
    avisoMinutos: number;
    nuevos24h: boolean;
    idPerfil24h: number | null;
  }> {
    const v = await this.constantes.valores(Object.values(IAC_HORARIO));
    const aviso = Number(v.get(IAC_HORARIO.aviso));
    const id = Number(v.get(IAC_HORARIO.perfil24h) ?? 0);
    return {
      activo: encendida(v.get(IAC_HORARIO.activo)),
      avisoMinutos:
        Number.isInteger(aviso) && aviso >= 1 && aviso <= 60 ? aviso : AVISO_POR_DEFECTO,
      // «Todos con 24 horas» del ERP clásico también asigna el perfil a los nuevos.
      nuevos24h: encendida(v.get(IAC_HORARIO.nuevos24h)) || encendida(v.get(IAC_HORARIO.todos24h)),
      idPerfil24h: id > 0 ? id : null,
    };
  }

  private async exigir(actor: UsuarioAutenticado): Promise<void> {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo el administrador puede configurar el control por horario.',
      });
    }
    if (!(await this.acceso.instalado())) {
      throw new BadRequestException({
        error: `Faltan las tablas del control de acceso: hay que correr ${SCRIPT} en la base.`,
      });
    }
  }

  async leer(actor: UsuarioAutenticado): Promise<ConfiguracionHorario> {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo el administrador puede configurar el control por horario.',
      });
    }
    const c = await this.valores();
    if (!(await this.acceso.instalado())) {
      return { instalado: false, ...c, sinHorario: 0, fueraDe24h: 0 };
    }
    const perfil24h = c.idPerfil24h ? await this.perfiles.perfil(c.idPerfil24h) : null;
    const [sinHorario, fueraDe24h] = await Promise.all([
      this.horarios.contarSinHorario(actor.entity),
      perfil24h
        ? this.horarios.contarFueraDePerfil(actor.entity, perfil24h.id)
        : this.horarios.contarSinHorario(actor.entity),
    ]);
    return { instalado: true, ...c, idPerfil24h: perfil24h?.id ?? null, sinHorario, fueraDe24h };
  }

  /**
   * Crea el perfil «Acceso 24 horas» (7 días de 00:00 a 24:00) si no existe o lo borraron, y
   * guarda su id en IAC_PERFIL_24H_ID para encontrarlo aunque le cambien el nombre.
   */
  private async asegurarPerfil24h(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    idActual: number | null,
  ): Promise<number> {
    if (idActual && (await this.perfiles.perfil(idActual, tx))) return idActual;
    const ahora = formatearFechaHora(this.reloj.ahora());
    let nombre = NOMBRE_24H;
    for (let i = 2; await this.perfiles.nombreUsado(nombre, 0); i++)
      nombre = `${NOMBRE_24H} (${i})`;
    const id = await this.perfiles.crear(tx, {
      nombre,
      descripcion: 'Acceso todos los días a cualquier hora.',
      idUsuario: actor.id,
      ahora,
    });
    await this.perfiles.crearFranjas(tx, id, {
      dias: [0, 1, 2, 3, 4, 5, 6],
      inicio: '00:00',
      fin: '24:00',
      marcaciones: [],
    });
    await this.constantes.guardar(tx, IAC_HORARIO.perfil24h, String(id), actor.entity);
    return id;
  }

  /**
   * Guarda el interruptor, los minutos de aviso y «Acceso 24 horas para quien no tenga horario».
   * Corrige el ERP clásico: dejaba encender el control con usuarios sin horario, y todos ellos
   * quedaban por fuera desde ese momento.
   */
  async guardar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ mensaje: string }> {
    await this.exigir(actor);
    const r = esquemaConfig.safeParse(cuerpo);
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos no válidos.' });
    }
    const d = r.data;
    if (d.activo && !d.nuevos24h) {
      const sin = await this.horarios.contarSinHorario(actor.entity);
      if (sin > 0) {
        throw new BadRequestException({
          error: `${sin} usuario${sin === 1 ? ' no tiene' : 's no tienen'} horario y no podría${sin === 1 ? '' : 'n'} entrar. Asígneles uno o encienda «Acceso 24 horas para quien no tenga horario».`,
        });
      }
    }
    const actual = await this.valores();
    await this.transacciones.ejecutar(async (tx) => {
      if (d.nuevos24h) await this.asegurarPerfil24h(tx, actor, actual.idPerfil24h);
      await this.constantes.guardar(tx, IAC_HORARIO.activo, d.activo ? '1' : '0', actor.entity);
      await this.constantes.guardar(tx, IAC_HORARIO.aviso, String(d.avisoMinutos), actor.entity);
      await this.constantes.guardar(
        tx,
        IAC_HORARIO.nuevos24h,
        d.nuevos24h ? '1' : '0',
        actor.entity,
      );
      // La opción «todos» del ERP clásico pasa a ser una acción (pasarTodosA24h).
      await this.constantes.guardar(tx, IAC_HORARIO.todos24h, '0', actor.entity);
    });
    return {
      mensaje: d.activo
        ? `Control por horario encendido: aviso ${d.avisoMinutos} minutos antes del cierre.`
        : 'Control por horario apagado.',
    };
  }

  /**
   * Pasa a todos los usuarios activos (sin administración) al perfil «Acceso 24 horas»,
   * encendido. Es definitivo, como en el ERP clásico: no guarda lo que tenían.
   */
  async pasarTodosA24h(actor: UsuarioAutenticado): Promise<{ mensaje: string }> {
    await this.exigir(actor);
    const actual = await this.valores();
    const ahora = formatearFechaHora(this.reloj.ahora());
    const cambiados = await this.transacciones.ejecutar(async (tx) => {
      const id = await this.asegurarPerfil24h(tx, actor, actual.idPerfil24h);
      return this.horarios.aplicarPerfilATodos(tx, actor.entity, id, ahora);
    });
    return {
      mensaje:
        cambiados === 0
          ? 'Todos los usuarios ya tenían «Acceso 24 horas».'
          : 'Todos los usuarios quedaron con «Acceso 24 horas».',
    };
  }

  /** Minutos de aviso antes del cierre y si el control está encendido (para la web). */
  async aviso(): Promise<{ activo: boolean; avisoMinutos: number }> {
    const c = await this.valores();
    return { activo: c.activo, avisoMinutos: c.avisoMinutos };
  }

  /**
   * ¿Puede estar dentro ahora? Al entrar y cada vez que la web lo pregunta. Los administradores
   * nunca se bloquean; un horario apagado no se aplica. Sin horario: con «Acceso 24 horas para
   * quien no tenga horario» se le asigna ese perfil; si no, no entra.
   */
  async revisar(
    usuario: { id: number; admin: boolean },
    alEntrar: boolean,
  ): Promise<RevisionHorario> {
    const c = await this.valores();
    if (!c.activo || usuario.admin) return { ok: true, vence: null, controlado: false };
    if (!(await this.acceso.instalado())) return { ok: true, vence: null, controlado: false };
    let fila = await this.horarios.horarioDe(usuario.id);
    if (!fila && c.nuevos24h && c.idPerfil24h && (await this.perfiles.perfil(c.idPerfil24h))) {
      const id24 = c.idPerfil24h;
      const ahora = formatearFechaHora(this.reloj.ahora());
      await this.transacciones.ejecutar(async (tx) => {
        await this.horarios.bloquearUsuario(tx, usuario.id);
        await this.horarios.fijarHorario(tx, usuario.id, { idPerfil: id24, activo: true, ahora });
      });
      fila = { activo: true, idPerfil: id24 };
    }
    const motivo = alEntrar ? 'SCHEDULE_BLOCKED' : 'SESSION_EXPIRED';
    if (!fila) {
      return {
        ok: false,
        motivo,
        error:
          'No tienes un horario de acceso configurado. Pide al administrador que te asigne uno.',
      };
    }
    // Corrige el ERP clásico: un horario apagado bloqueaba al usuario (checkAccess no
    // encontraba fila activa); ahora apagado significa «sin restricción de horario».
    if (!fila.activo) return { ok: true, vence: null, controlado: true };
    const franjas: FranjaAcceso[] = fila.idPerfil
      ? await this.horarios.franjasPerfil(fila.idPerfil)
      : await this.horarios.franjasPropias(usuario.id);
    const e = estadoHorario(franjas, this.reloj.ahora());
    if (e.dentro) return { ok: true, vence: e.termina, controlado: true };
    const p = e.proxima;
    const proxima = p
      ? ` Próximo acceso: ${
          p.enDias === 0
            ? 'hoy'
            : p.enDias === 1
              ? 'mañana'
              : p.enDias === 7
                ? `el próximo ${p.dia.toLowerCase()}`
                : p.dia.toLowerCase()
        } de ${p.inicio} a ${p.fin}.`
      : '';
    return {
      ok: false,
      motivo,
      error: alEntrar
        ? `Estás fuera de tu horario de acceso.${proxima}`
        : `Terminó tu horario de acceso.${proxima}`,
    };
  }
}
