import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  ControlAccesoRepositorio,
  type IntentoAcceso,
  type IpAutorizadaFila,
  type RegistroAccesoFila,
  type UsuarioAccesoFila,
} from './control-acceso.repositorio.js';
import { ControlHorarioService } from './control-horario.service.js';
import { ipAutorizada, normalizarIp, revisarReglaIp } from './ip.js';

/** Constantes del módulo (modIntegrosac::const). */
export const IAC = {
  activo: 'IAC_ENABLED',
  registrar: 'IAC_LOG_ATTEMPTS',
  mensaje: 'IAC_BLOCK_MESSAGE',
} as const;

const SCRIPT = 'sql/2026-12-11_control-acceso.sql';
const MAX_REGISTROS = 5000;
const MAX_DIAS_REGISTROS = 366;
const MAX_MENSAJE = 255;

/** Como `empty()` de PHP sobre la constante: '' y '0' son apagado. */
const encendida = (v: string | undefined) => v !== undefined && v !== '' && v !== '0';

export interface ConfiguracionAcceso {
  instalado: boolean;
  script: string;
  activo: boolean;
  registrar: boolean;
  mensaje: string;
  miIp: string;
  miIpAutorizada: boolean;
  ips: IpAutorizadaFila[];
  usuarios: UsuarioAccesoFila[];
}

export interface RegistrosAcceso {
  filas: RegistroAccesoFila[];
  total: number;
  conteos: Record<string, number>;
  limite: number;
}

export type VerificacionInicio =
  { ok: true; venceAntes?: Date | null } | { ok: false; error: string };

const esquemaConfig = z.object({
  activo: z.boolean(),
  registrar: z.boolean(),
  mensaje: z.string().trim().max(MAX_MENSAJE, `El mensaje admite hasta ${MAX_MENSAJE} caracteres.`),
});
const esquemaNuevaIp = z.object({
  ip: z.string().max(60),
  etiqueta: z.string().trim().max(255).optional().default(''),
});
const esquemaEditarIp = z.object({
  etiqueta: z.string().trim().max(255),
  activa: z.boolean(),
});
const fechaDia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha no válida (AAAA-MM-DD).');

function leer<T>(esquema: z.ZodType<T>, cuerpo: unknown): T {
  const r = esquema.safeParse(cuerpo);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos no válidos.' });
  }
  return r.data;
}

const diaSiguiente = (dia: string) => {
  const d = new Date(`${dia}T12:00:00`);
  d.setDate(d.getDate() + 1);
  return formatearFecha(d);
};

/**
 * Control de acceso (reemplaza custom/integrosac): IPs y rangos autorizados, usuarios que entran
 * desde cualquier IP, registro de accesos y la revisión al iniciar sesión en la web. Todo queda
 * apagado hasta que el administrador lo enciende (IAC_ENABLED), y no se deja encender sin al
 * menos una IP activa.
 */
@Injectable()
export class ControlAccesoService {
  private readonly logger = new Logger(ControlAccesoService.name);

  constructor(
    private readonly repo: ControlAccesoRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly horario: ControlHorarioService,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo el administrador puede configurar el control de acceso.',
      });
    }
  }

  private async exigirInstalado(): Promise<void> {
    if (!(await this.repo.instalado())) {
      throw new BadRequestException({
        error: `Faltan las tablas del control de acceso: hay que correr ${SCRIPT} en la base.`,
      });
    }
  }

  private async valores(): Promise<{ activo: boolean; registrar: boolean; mensaje: string }> {
    const v = await this.constantes.valores(Object.values(IAC));
    return {
      activo: encendida(v.get(IAC.activo)),
      // Sin la constante vale lo que deja el módulo al activarse en el ERP clásico: registrar.
      registrar: v.has(IAC.registrar) ? encendida(v.get(IAC.registrar)) : true,
      mensaje: (v.get(IAC.mensaje) ?? '').trim(),
    };
  }

  async leer(actor: UsuarioAutenticado, ipActor: string | null): Promise<ConfiguracionAcceso> {
    this.exigirAdmin(actor);
    const c = await this.valores();
    const miIp = normalizarIp(ipActor);
    const base = { ...c, script: SCRIPT, miIp };
    if (!(await this.repo.instalado())) {
      return { ...base, instalado: false, miIpAutorizada: false, ips: [], usuarios: [] };
    }
    const [ips, usuarios] = await Promise.all([this.repo.ips(), this.repo.usuarios(actor.entity)]);
    return {
      ...base,
      instalado: true,
      miIpAutorizada: ipAutorizada(
        miIp,
        ips.filter((i) => i.activa).map((i) => i.ip),
      ),
      ips,
      usuarios,
    };
  }

  async guardar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ mensaje: string }> {
    this.exigirAdmin(actor);
    const d = leer(esquemaConfig, cuerpo);
    await this.exigirInstalado();
    await this.transacciones.ejecutar(async (tx) => {
      if (d.activo && (await this.repo.contarActivasBloqueando(tx)) === 0) {
        throw new BadRequestException({
          error:
            'Agregue y active al menos una IP autorizada antes de encender el control por IP: sin ninguna, nadie fuera de los administradores podría entrar.',
        });
      }
      await this.constantes.guardar(tx, IAC.activo, d.activo ? '1' : '0', actor.entity);
      await this.constantes.guardar(tx, IAC.registrar, d.registrar ? '1' : '0', actor.entity);
      await this.constantes.guardar(tx, IAC.mensaje, d.mensaje, actor.entity);
    });
    return {
      mensaje: d.activo
        ? 'Configuración guardada. El control por IP está encendido.'
        : 'Configuración guardada. El control por IP está apagado.',
    };
  }

  async crearIp(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ id: number; mensaje: string }> {
    this.exigirAdmin(actor);
    const d = leer(esquemaNuevaIp, cuerpo);
    const r = revisarReglaIp(d.ip);
    if (!r.ok) throw new BadRequestException({ error: r.error });
    await this.exigirInstalado();
    const ahora = formatearFechaHora(this.reloj.ahora());
    const id = await this.transacciones.ejecutar(async (tx) => {
      if (await this.repo.existeRegla(r.regla, tx)) {
        throw new BadRequestException({ error: `${r.regla} ya está en la lista.` });
      }
      return this.repo.crearIp(tx, {
        regla: r.regla,
        etiqueta: d.etiqueta,
        idUsuario: actor.id,
        ahora,
      });
    });
    return { id, mensaje: `${r.regla} quedó autorizada.` };
  }

  /**
   * Cambia la descripción o activa/desactiva. Con el control encendido no se puede desactivar la
   * última IP activa (corrige el ERP clásico, que dejaba a todos por fuera).
   */
  async editarIp(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    this.exigirAdmin(actor);
    const d = leer(esquemaEditarIp, cuerpo);
    await this.exigirInstalado();
    const { activo } = await this.valores();
    const ahora = formatearFechaHora(this.reloj.ahora());
    const ip = await this.transacciones.ejecutar(async (tx) => {
      const activas = await this.repo.contarActivasBloqueando(tx);
      const actual = await this.repo.ip(id, tx);
      if (!actual) throw new NotFoundException({ error: 'La IP no existe.' });
      if (activo && actual.activa && !d.activa && activas <= 1) {
        throw new BadRequestException({
          error:
            'Es la única IP activa y el control por IP está encendido: apáguelo antes o active otra IP.',
        });
      }
      await this.repo.editarIp(tx, id, { ...d, idUsuario: actor.id, ahora });
      return actual.ip;
    });
    return { mensaje: `${ip} quedó ${d.activa ? 'activa' : 'inactiva'}.` };
  }

  async eliminarIp(actor: UsuarioAutenticado, id: number): Promise<{ mensaje: string }> {
    this.exigirAdmin(actor);
    await this.exigirInstalado();
    const { activo } = await this.valores();
    const ip = await this.transacciones.ejecutar(async (tx) => {
      const activas = await this.repo.contarActivasBloqueando(tx);
      const actual = await this.repo.ip(id, tx);
      if (!actual) throw new NotFoundException({ error: 'La IP no existe.' });
      if (activo && actual.activa && activas <= 1) {
        throw new BadRequestException({
          error:
            'Es la única IP activa y el control por IP está encendido: apáguelo antes o active otra IP.',
        });
      }
      await this.repo.eliminarIp(tx, id);
      return actual.ip;
    });
    return { mensaje: `${ip} se quitó de la lista.` };
  }

  /**
   * Entrar desde cualquier IP. Corrige el ERP clásico: solo dejaba marcarlo a administradores,
   * que de todos modos nunca se bloquean, así que no servía para nadie.
   */
  async cualquierIp(
    actor: UsuarioAutenticado,
    idUsuario: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    this.exigirAdmin(actor);
    const { valor } = leer(z.object({ valor: z.boolean() }), cuerpo);
    await this.exigirInstalado();
    if (!(await this.repo.usuarioExiste(idUsuario, actor.entity))) {
      throw new NotFoundException({ error: 'El usuario no existe.' });
    }
    await this.repo.fijarCualquierIp(idUsuario, valor);
    return {
      mensaje: valor
        ? 'El usuario podrá entrar desde cualquier IP.'
        : 'El usuario solo podrá entrar desde las IPs autorizadas.',
    };
  }

  async registros(
    actor: UsuarioAutenticado,
    desde: unknown,
    hasta: unknown,
  ): Promise<RegistrosAcceso> {
    this.exigirAdmin(actor);
    const d = leer(fechaDia, desde);
    const h = leer(fechaDia, hasta);
    if (h < d) throw new BadRequestException({ error: 'La fecha final es anterior a la inicial.' });
    const dias = (Date.parse(`${h}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000;
    if (dias > MAX_DIAS_REGISTROS) {
      throw new BadRequestException({ error: 'Consulte como máximo un año a la vez.' });
    }
    await this.exigirInstalado();
    const r = await this.repo.registros(
      `${d} 00:00:00`,
      `${diaSiguiente(h)} 00:00:00`,
      MAX_REGISTROS,
    );
    return { ...r, limite: MAX_REGISTROS };
  }

  /**
   * Borra los registros anteriores a un día. Corrige el ERP clásico, que solo podía vaciar todo
   * el registro (TRUNCATE) sin dejar lo reciente.
   */
  async borrarRegistros(actor: UsuarioAutenticado, antesDe: unknown): Promise<{ mensaje: string }> {
    this.exigirAdmin(actor);
    const dia = leer(fechaDia, antesDe);
    await this.exigirInstalado();
    const cantidad = await this.repo.borrarRegistros(`${dia} 00:00:00`);
    return {
      mensaje:
        cantidad === 0
          ? 'No había registros anteriores a esa fecha.'
          : `Se borraron ${cantidad.toLocaleString('es-CO')} registros anteriores al ${dia}.`,
    };
  }

  private async anotarIntento(registrar: boolean, i: Omit<IntentoAcceso, 'fecha'>): Promise<void> {
    if (!registrar) return;
    try {
      await this.repo.registrar({ ...i, fecha: formatearFechaHora(this.reloj.ahora()) });
    } catch (e) {
      // El registro no debe impedir ni permitir el ingreso.
      this.logger.warn({ err: e }, 'No se pudo guardar el registro de acceso');
    }
  }

  /**
   * Revisión al iniciar sesión en la web (afterLogin del ERP clásico), después de comprobar la
   * clave. Dos controles independientes:
   * - IP (IAC_ENABLED): los administradores y quien puede entrar desde cualquier IP pasan; los
   *   demás, solo desde una IP o un rango autorizado.
   * - Horario (IAC_SCHEDULE_ENABLED): los que no son administradores, solo dentro de su horario;
   *   la sesión vence al terminar la franja (`venceAntes`).
   * Corrige el ERP clásico: el horario solo se revisaba con el control por IP encendido, y
   * «cualquier IP» saltaba también el horario.
   */
  async verificarInicio(
    usuario: { id: number; login: string; admin: boolean },
    ipCruda: string | null,
    navegador: string,
  ): Promise<VerificacionInicio> {
    const c = await this.valores();
    const ip = normalizarIp(ipCruda) || '0.0.0.0';
    const base = { ip, login: usuario.login, navegador };
    let bypass = usuario.admin;
    if (c.activo) {
      if (!(await this.repo.instalado())) {
        // Encendido sin tablas solo pasa si alguien borró las tablas: no se deja a todos por fuera.
        this.logger.warn('Control de acceso encendido sin sus tablas: no se revisa la IP');
      } else {
        bypass = bypass || (await this.repo.tieneCualquierIp(usuario.id));
        if (!bypass && !ipAutorizada(ip, await this.repo.reglasActivas())) {
          await this.anotarIntento(c.registrar, {
            ...base,
            resultado: 'BLOCKED',
            motivo: 'IP_BLOCKED',
          });
          return {
            ok: false,
            // Corrige el ERP clásico: guardaba IAC_BLOCK_MESSAGE pero nunca lo mostraba.
            error: c.mensaje || `Tu dirección IP (${ip}) no está autorizada para acceder.`,
          };
        }
      }
    }
    const h = await this.horario.revisar(usuario, true);
    if (!h.ok) {
      await this.anotarIntento(c.registrar, { ...base, resultado: 'BLOCKED', motivo: h.motivo });
      return { ok: false, error: h.error };
    }
    if (c.activo || h.controlado) {
      await this.anotarIntento(c.registrar, {
        ...base,
        resultado: bypass ? 'BYPASS' : 'ALLOWED',
        motivo: null,
      });
    }
    return { ok: true, venceAntes: h.vence };
  }

  /**
   * Revisión periódica de la sesión abierta (check_session.php del ERP clásico): si el usuario
   * salió de su horario, la sesión se cierra; si no, dice cuándo vence y con cuántos minutos avisar.
   */
  async revisarSesion(
    usuario: { id: number; login: string; admin: boolean },
    ipCruda: string | null,
    navegador: string,
  ): Promise<
    { ok: true; vence: Date | null; avisoMinutos: number } | { ok: false; error: string }
  > {
    const [h, aviso] = await Promise.all([
      this.horario.revisar(usuario, false),
      this.horario.aviso(),
    ]);
    if (!h.ok) {
      const c = await this.valores();
      await this.anotarIntento(c.registrar, {
        ip: normalizarIp(ipCruda) || '0.0.0.0',
        login: usuario.login,
        navegador,
        resultado: 'FORCED_LOGOUT',
        motivo: h.motivo,
      });
      return { ok: false, error: h.error };
    }
    return { ok: true, vence: h.vence, avisoMinutos: aviso.avisoMinutos };
  }
}
