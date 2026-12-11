import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { MiJornadaService, type TipoMarcacionReglas } from '@erp/domain/control-tiempo';
import { JornadaService } from '@erp/domain/nomina';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { ControlAccesoRepositorio } from './control-acceso.repositorio.js';
import { DIAS_SEMANA, minutosFranja, ORDEN_DIAS, revisarFranja } from './perfiles-horario.js';
import {
  type FranjaFila,
  type PerfilHorarioFila,
  PerfilesHorarioRepositorio,
} from './perfiles-horario.repositorio.js';

const SCRIPT = 'sql/2026-12-11_control-acceso.sql';

export interface TipoMarcacionPerfil {
  id: number;
  codigo: string;
  descripcion: string;
  color: string;
  icono: string;
  /** Hora sugerida del tipo ('HH:MM') o null. */
  hora: string | null;
  toleranciaMin: number;
  toleranciaMarcacionMin: number;
  /** '>=': alerta si llega tarde; '<=': si sale temprano. */
  toleranciaOperador: string;
}

export interface MarcacionDia {
  idTipo: number;
  codigo: string;
  descripcion: string;
  color: string;
  hora: string | null;
  toleranciaMin: number | null;
  toleranciaMarcacionMin: number | null;
}

export interface DiaPerfil {
  dia: number;
  nombre: string;
  franjas: Array<{ id: number; inicio: string; fin: string; marcaciones: MarcacionDia[] }>;
  /** Minutos de trabajo del día (sin almuerzo ni break). */
  minutos: number;
}

export interface DetallePerfil {
  perfil: PerfilHorarioFila;
  dias: DiaPerfil[];
  minutosSemana: number;
  /** Lo usan empleados en su jornada de nómina. */
  jornadasNomina: number;
  /** Es el perfil «Acceso 24 horas» de la configuración. */
  es24Horas: boolean;
}

const esquemaPerfil = z.object({
  nombre: z
    .string()
    .trim()
    .min(1, 'Escriba el nombre del perfil.')
    .max(255, 'El nombre admite hasta 255 caracteres.'),
  descripcion: z.string().trim().max(2000).optional().default(''),
});
const esquemaFranja = z.object({
  dias: z.array(z.number().int()).max(7),
  hastaMedianoche: z.boolean().optional(),
  desde: z.string().optional(),
  marcaciones: z
    .array(
      z.object({
        idTipo: z.number().int(),
        hora: z.string(),
        toleranciaMin: z.number(),
        toleranciaMarcacionMin: z.number(),
      }),
    )
    .max(20),
});
const esquemaDias = z.object({ dias: z.array(z.number().int()).min(1).max(7) });

function leer<T>(esquema: z.ZodType<T>, cuerpo: unknown): T {
  const r = esquema.safeParse(cuerpo);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos no válidos.' });
  }
  return r.data;
}

/**
 * Perfiles de horario (reemplaza custom/integrosac/admin/schedules.php): el horario semanal de
 * acceso de un grupo de usuarios, con las marcaciones que Control de tiempo espera en cada franja
 * (entrada, almuerzo, break, salida). Un día se guarda completo y de una vez, y se puede copiar a
 * varios días. Solo administradores.
 */
@Injectable()
export class PerfilesHorarioService {
  constructor(
    private readonly repo: PerfilesHorarioRepositorio,
    private readonly acceso: ControlAccesoRepositorio,
    private readonly constantes: ConstantesService,
    private readonly jornadas: JornadaService,
    private readonly tiempo: MiJornadaService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private async exigir(actor: UsuarioAutenticado): Promise<void> {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo el administrador puede configurar los perfiles de horario.',
      });
    }
    if (!(await this.acceso.instalado())) {
      throw new BadRequestException({
        error: `Faltan las tablas del control de acceso: hay que correr ${SCRIPT} en la base.`,
      });
    }
  }

  private async tipos(): Promise<TipoMarcacionPerfil[]> {
    return (await this.tiempo.tiposMarcacion()).map((t: TipoMarcacionReglas) => ({
      id: t.id,
      codigo: t.codigo,
      descripcion: t.descripcion,
      color: t.color,
      icono: t.icono,
      hora: t.hora ? t.hora.slice(0, 5) : null,
      toleranciaMin: t.toleranciaMin,
      toleranciaMarcacionMin: t.toleranciaMarcacionMin,
      toleranciaOperador: t.toleranciaOperador,
    }));
  }

  private async id24Horas(): Promise<{ id: number; enUso: boolean }> {
    const v = await this.constantes.valores([
      'IAC_PERFIL_24H_ID',
      'IAC_NUEVOS_USUARIOS_24H',
      'IAC_TODOS_USUARIOS_24H',
    ]);
    const on = (k: string) => !['', '0', undefined].includes(v.get(k));
    return {
      id: Number(v.get('IAC_PERFIL_24H_ID') ?? 0) || 0,
      enUso: on('IAC_NUEVOS_USUARIOS_24H') || on('IAC_TODOS_USUARIOS_24H'),
    };
  }

  async listar(
    actor: UsuarioAutenticado,
  ): Promise<{ perfiles: PerfilHorarioFila[]; tipos: TipoMarcacionPerfil[]; id24Horas: number }> {
    await this.exigir(actor);
    const [perfiles, tipos, h24] = await Promise.all([
      this.repo.perfiles(),
      this.tipos(),
      this.id24Horas(),
    ]);
    return { perfiles, tipos, id24Horas: h24.id };
  }

  async detalle(actor: UsuarioAutenticado, id: number): Promise<DetallePerfil> {
    await this.exigir(actor);
    const perfil = await this.repo.perfil(id);
    if (!perfil) throw new NotFoundException({ error: 'El perfil de horario no existe.' });
    const [franjas, tipos, jornadasNomina, h24] = await Promise.all([
      this.repo.franjas(id),
      this.tipos(),
      this.jornadas.usosPerfilHorario(id),
      this.id24Horas(),
    ]);
    const dias = this.armarDias(franjas, tipos);
    return {
      perfil,
      dias,
      minutosSemana: dias.reduce((a, d) => a + d.minutos, 0),
      jornadasNomina,
      es24Horas: h24.id === id,
    };
  }

  private armarDias(franjas: FranjaFila[], tipos: TipoMarcacionPerfil[]): DiaPerfil[] {
    const porId = new Map(tipos.map((t) => [t.id, t]));
    return ORDEN_DIAS.map((dia) => {
      const delDia = franjas
        .filter((f) => f.dia === dia)
        .map((f) => ({
          id: f.id,
          inicio: f.inicio,
          fin: f.fin,
          marcaciones: f.marcaciones
            .map((m) => {
              const tipo = porId.get(m.idTipo);
              return {
                idTipo: m.idTipo,
                codigo: tipo?.codigo ?? '',
                descripcion: tipo?.descripcion ?? `Tipo ${m.idTipo} (inactivo)`,
                color: tipo?.color ?? '#757575',
                hora: m.hora,
                toleranciaMin: m.toleranciaMin,
                toleranciaMarcacionMin: m.toleranciaMarcacionMin,
              };
            })
            .sort((a, b) => (a.hora ?? '').localeCompare(b.hora ?? '')),
        }));
      return {
        dia,
        nombre: DIAS_SEMANA[dia] ?? '',
        franjas: delDia,
        minutos: delDia.reduce((a, f) => a + minutosFranja(f.inicio, f.fin, f.marcaciones), 0),
      };
    });
  }

  async crear(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ id: number; mensaje: string }> {
    await this.exigir(actor);
    const d = leer(esquemaPerfil, cuerpo);
    if (await this.repo.nombreUsado(d.nombre, 0)) {
      throw new BadRequestException({ error: `Ya hay un perfil llamado «${d.nombre}».` });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const id = await this.transacciones.ejecutar((tx) =>
      this.repo.crear(tx, { ...d, idUsuario: actor.id, ahora }),
    );
    return { id, mensaje: `Perfil «${d.nombre}» creado. Ahora arme su horario de la semana.` };
  }

  async editar(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    await this.exigir(actor);
    const d = leer(esquemaPerfil, cuerpo);
    if (await this.repo.nombreUsado(d.nombre, id)) {
      throw new BadRequestException({ error: `Ya hay un perfil llamado «${d.nombre}».` });
    }
    await this.transacciones.ejecutar(async (tx) => {
      const actual = await this.repo.perfil(id, tx);
      if (!actual || !(await this.repo.bloquearPerfil(tx, id))) {
        throw new NotFoundException({ error: 'El perfil de horario no existe.' });
      }
      await this.repo.editar(tx, id, { ...d, activo: actual.activo });
    });
    return { mensaje: 'Perfil guardado.' };
  }

  /**
   * Borra el perfil con sus franjas. Corrige el ERP clásico: lo borraba aunque tuviera usuarios
   * (quedaban sin horario y, con el control por horario encendido, sin poder entrar) o lo usaran
   * jornadas de nómina.
   */
  async eliminar(actor: UsuarioAutenticado, id: number): Promise<{ mensaje: string }> {
    await this.exigir(actor);
    const perfil = await this.repo.perfil(id);
    if (!perfil) throw new NotFoundException({ error: 'El perfil de horario no existe.' });
    const h24 = await this.id24Horas();
    if (h24.id === id && h24.enUso) {
      throw new BadRequestException({
        error:
          'Este perfil se asigna a los usuarios nuevos. Desactive las opciones de acceso 24 horas antes de eliminarlo.',
      });
    }
    if (perfil.usuarios > 0) {
      throw new BadRequestException({
        error:
          perfil.usuarios === 1
            ? 'Lo tiene 1 usuario: asígnele otro horario antes de eliminarlo.'
            : `Lo tienen ${perfil.usuarios} usuarios: asígneles otro horario antes de eliminarlo.`,
      });
    }
    const jornadas = await this.jornadas.usosPerfilHorario(id);
    if (jornadas > 0) {
      throw new BadRequestException({
        error: `Lo usa${jornadas === 1 ? '' : 'n'} ${jornadas} jornada${jornadas === 1 ? '' : 's'} de nómina: cámbielas antes de eliminarlo.`,
      });
    }
    await this.transacciones.ejecutar(async (tx) => {
      if (!(await this.repo.bloquearPerfil(tx, id))) {
        throw new NotFoundException({ error: 'El perfil de horario no existe.' });
      }
      await this.repo.eliminar(tx, id);
    });
    return { mensaje: `Perfil «${perfil.nombre}» eliminado.` };
  }

  /**
   * Guarda la franja de uno o varios días: reemplaza lo que esos días tenían, todo junto.
   * Corrige el ERP clásico, que borraba y creaba con varias peticiones sueltas (un error a la
   * mitad dejaba el día vacío) y solo editaba un día a la vez.
   */
  async guardarDias(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    await this.exigir(actor);
    const d = leer(esquemaFranja, cuerpo);
    const r = revisarFranja(d, await this.tipos());
    if (!r.ok) throw new BadRequestException({ error: r.error });
    await this.transacciones.ejecutar(async (tx) => {
      if (!(await this.repo.bloquearPerfil(tx, id))) {
        throw new NotFoundException({ error: 'El perfil de horario no existe.' });
      }
      await this.repo.quitarDias(tx, id, r.franja.dias);
      await this.repo.crearFranjas(tx, id, r.franja);
    });
    const nombres = ORDEN_DIAS.filter((x) => r.franja.dias.includes(x)).map((x) => DIAS_SEMANA[x]);
    return {
      mensaje: `${nombres.join(', ')}: ${r.franja.inicio}–${r.franja.fin} guardado.`,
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
    const quitadas = await this.transacciones.ejecutar(async (tx) => {
      if (!(await this.repo.bloquearPerfil(tx, id))) {
        throw new NotFoundException({ error: 'El perfil de horario no existe.' });
      }
      return this.repo.quitarDias(tx, id, dias);
    });
    const nombres = ORDEN_DIAS.filter((x) => dias.includes(x)).map((x) => DIAS_SEMANA[x]);
    return {
      mensaje:
        quitadas === 0
          ? 'Esos días no tenían horario.'
          : `${nombres.join(', ')} ${nombres.length === 1 ? 'quedó' : 'quedaron'} sin horario (sin acceso).`,
    };
  }
}
