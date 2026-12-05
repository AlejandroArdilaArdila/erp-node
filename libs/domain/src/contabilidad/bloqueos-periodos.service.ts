import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { z } from 'zod';
import {
  BloqueosPeriodosRepositorio,
  type ExcepcionNaturaleza,
  type FilaBloqueo,
} from './bloqueos-periodos.repositorio.js';
import {
  accionLegible,
  cuentasRevisionTercero,
  describirBloqueo,
  diaCierreAutomatico,
  diasAvisoCierre,
  GRUPOS_BLOQUEO,
  type GrupoBloqueo,
  horaBaseALocal,
  maxHorasReapertura,
  PREFIJOS_CUENTA,
} from './bloqueos-periodos.reglas.js';

const ENTIDAD = 1;
/** Origen con que integros anota en la bitácora los cambios hechos en la pantalla de bloqueos. */
const ORIGEN = 'confBloqueos';
/**
 * Valor guardado cuando no se revisa ninguna cuenta por tercero: no es un prefijo, así que integros
 * (integrosPeriodoCuentasRevisionTercero) lo lee como lista vacía. Vacío borraría la constante y
 * volverían los prefijos por defecto.
 */
const SIN_CUENTAS_TERCERO = '-';

const C = {
  autoActivo: 'INTEGROS_BLOQUEO_AUTO_ACTIVO',
  autoDia: 'INTEGROS_BLOQUEO_AUTO_DIA',
  autoAviso: 'INTEGROS_BLOQUEO_AUTO_AVISO_DIAS',
  autoUsuarios: 'INTEGROS_BLOQUEO_AUTO_USUARIOS',
  sinContabilizar: 'INTEGROS_BLOQUEO_SIN_CONTABILIZAR',
  maxHoras: 'INTEGROS_BLOQUEO_REAPERTURA_MAX_HORAS',
  volteadas: 'INTEGROS_BLOQUEO_VOLTEADAS',
  cuentasTercero: 'INTEGROS_BLOQUEO_CUENTAS_TERCERO',
  errorBd: 'INTEGROS_BLOQUEO_BD_ERROR',
} as const;

export const NATURALEZAS = ['debito', 'credito', 'ambas'] as const;
const NOMBRE_NATURALEZA: Record<(typeof NATURALEZAS)[number], string> = {
  debito: 'débito',
  credito: 'crédito',
  ambas: 'débito o crédito',
};

export interface PeriodoBloqueado {
  id: number;
  modo: string;
  desde: string;
  hasta: string;
  periodo: string;
  alcance: string;
  grupos: string[];
  alcanceTexto: string;
  estado: number;
  motivo: string;
  bloqueadoPor: string;
  fechaBloqueo: string;
  reabiertoPor: string;
  fechaReapertura: string | null;
  motivoReapertura: string | null;
  reaperturaVence: string | null;
  fechaProgramada: string | null;
  totalDebito: string;
  totalCredito: string;
  movimientos: number;
  documentos: number;
  huella: string;
  verificacion: number | null;
  fechaVerificacion: string | null;
}

export interface CierreAutomatico {
  activo: boolean;
  dia: number;
  diasAviso: number;
  usuarios: number[];
}

export interface ReglasCierre {
  sinContabilizar: 'rechazar' | 'mover';
  maxHorasReapertura: number;
  volteadas: 'avisar' | 'bloquear';
  cuentasTercero: string;
}

export interface PantallaBloqueos {
  periodos: PeriodoBloqueado[];
  grupos: Array<{ clave: string; etiqueta: string }>;
  /** Controles del libro contable instalados (3 = insertar, modificar y borrar). */
  proteccion: { controles: number; activa: boolean; error: string };
  cierreAutomatico: CierreAutomatico;
  reglas: ReglasCierre;
  excepciones: ExcepcionNaturaleza[];
  usuarios: Array<{ id: number; nombre: string }>;
}

export interface EntradaHistorial {
  fecha: string;
  accion: string;
  codigo: string;
  usuario: string;
  documento: string;
  detalle: string;
}

const entero = z.coerce.number().int();
const esquemaCierre = z.object({
  activo: z.boolean(),
  dia: entero
    .min(1, 'El día del mes debe estar entre 1 y 28.')
    .max(28, 'El día del mes debe estar entre 1 y 28.'),
  diasAviso: entero
    .min(0, 'Los días de anticipación deben estar entre 0 y 10.')
    .max(10, 'Los días de anticipación deben estar entre 0 y 10.'),
  usuarios: z.array(entero.positive()).default([]),
});
const esquemaReglas = z.object({
  sinContabilizar: z.enum(['rechazar', 'mover'], {
    message: 'Elige qué hacer con los documentos sin contabilizar de un mes cerrado.',
  }),
  maxHorasReapertura: entero
    .min(1, 'La duración máxima de una reapertura debe estar entre 1 y 24 horas.')
    .max(24, 'La duración máxima de una reapertura debe estar entre 1 y 24 horas.'),
  volteadas: z.enum(['avisar', 'bloquear']).default('avisar'),
  cuentasTercero: z
    .string()
    .default('')
    .transform((v) => v.replace(/\s+/g, ''))
    .refine((v) => v === '' || PREFIJOS_CUENTA.test(v), {
      message:
        'Las cuentas que se revisan por tercero deben ser prefijos numéricos separados por coma (por ejemplo 13,22,23,2805).',
    }),
});
const esquemaExcepcion = z.object({
  prefijo: z
    .string()
    .transform((v) => v.trim())
    .refine((v) => /^\d{1,10}$/.test(v), {
      message: 'El prefijo debe tener solo números, de 1 a 10 dígitos.',
    }),
  naturaleza: z.enum(NATURALEZAS, {
    message: 'Elige qué saldo puede tener la cuenta: débito, crédito o cualquiera.',
  }),
  descripcion: z
    .string()
    .nullish()
    .transform((v) => (v ?? '').trim())
    .refine((v) => v.length <= 255, { message: 'La descripción admite máximo 255 caracteres.' }),
});

function validar<T>(esquema: z.ZodType<T>, cuerpo: unknown): T {
  const r = esquema.safeParse(cuerpo ?? {});
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
  }
  return r.data;
}

/**
 * Bloqueos de periodos contables, etapa 1: consulta y configuración (reemplaza la lista, el
 * historial y las secciones Cierre automático, Reglas del cierre y Cuentas con saldo contrario
 * permitido de custom/integros/src/configuracion/bloqueos_conf.php; API bloqueosconf: periodos,
 * historial, estado-bd, grupos, usuarios, config-auto, config-reglas y excepciones-naturaleza).
 * Los permisos (integros.bloqueoperiodos.leer / bloquear) los exige el controlador.
 *
 * Corrige integros:
 *  - Los cambios de configuración quedaban en la bitácora del bloqueo que cubriera el día de hoy
 *    (integrosPeriodoLog busca el bloqueo por la fecha): ahora van sin bloqueo.
 *  - Vaciar "cuentas que se revisan por tercero" borraba la constante y volvían los prefijos por
 *    defecto (13,22,23,2805): no se podía dejar sin ninguna. Ahora se guarda '-', que integros lee
 *    como ninguna.
 *  - Los avisos del cierre automático aceptaban cualquier id de usuario: ahora solo usuarios activos.
 *  - Dos excepciones con el mismo prefijo creadas a la vez: la segunda daba un error de base de
 *    datos; ahora se revisa con la fila bloqueada. Una descripción de más de 255 caracteres se
 *    rechaza en vez de fallar al guardar.
 *  - Solo se escriben las constantes que cambian.
 *  - Las fechas se mostraban con el reloj de la base (UTC); ahora en hora local.
 */
@Injectable()
export class BloqueosPeriodosService {
  constructor(
    private readonly repositorio: BloqueosPeriodosRepositorio,
    private readonly constantes: ConstantesService,
    private readonly directorio: DirectorioUsuariosService,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  async pantalla(): Promise<PantallaBloqueos> {
    const [periodos, controles, valores, excepciones, usuarios] = await Promise.all([
      this.periodos(),
      this.repositorio.controlesLibro(),
      this.constantes.valores(Object.values(C)),
      this.repositorio.excepciones(ENTIDAD),
      this.usuariosActivos(),
    ]);
    return {
      periodos,
      grupos: Object.entries(GRUPOS_BLOQUEO).map(([clave, g]) => ({ clave, etiqueta: g.etiqueta })),
      proteccion: { controles, activa: controles === 3, error: valores.get(C.errorBd) ?? '' },
      cierreAutomatico: this.cierre(valores),
      reglas: this.reglas(valores),
      excepciones,
      usuarios,
    };
  }

  private async periodos(): Promise<PeriodoBloqueado[]> {
    const [filas, { desfase }] = await Promise.all([
      this.repositorio.bloqueos(ENTIDAD),
      this.repositorio.relojBase(),
    ]);
    const ids = filas.map((f) => f.id);
    const usuarios = filas.flatMap((f) =>
      f.idUsuarioReapertura ? [f.idUsuarioBloqueo, f.idUsuarioReapertura] : [f.idUsuarioBloqueo],
    );
    const [grupos, nombres] = await Promise.all([
      this.repositorio.grupos(ids),
      this.nombres(usuarios),
    ]);
    return filas.map((f) => this.periodo(f, grupos.get(f.id) ?? [], nombres, desfase));
  }

  /** Las horas guardadas con el reloj de la base se entregan en hora local. */
  private periodo(
    f: FilaBloqueo,
    claves: string[],
    nombres: Map<number, string>,
    desfase: number,
  ): PeriodoBloqueado {
    const local = (x: string | null) => horaBaseALocal(x, desfase);
    const etiquetas = claves.map((c) => GRUPOS_BLOQUEO[c as GrupoBloqueo]?.etiqueta ?? c);
    const esTodo = f.alcance !== 'grupos' || etiquetas.length === 0;
    const gruposTexto = esTodo ? 'Libro completo' : etiquetas.join(', ');
    return {
      id: f.id,
      modo: f.modo,
      desde: f.desde,
      hasta: f.hasta,
      periodo: describirBloqueo(f),
      alcance: f.alcance,
      grupos: esTodo ? [] : etiquetas,
      alcanceTexto: f.modo === 'periodo13' ? 'Asiento de cierre anual' : gruposTexto,
      estado: f.estado,
      motivo: f.motivo,
      bloqueadoPor:
        f.idUsuarioBloqueo === 0 ? 'Cierre automático' : (nombres.get(f.idUsuarioBloqueo) ?? ''),
      fechaBloqueo: local(f.fechaBloqueo) ?? '',
      reabiertoPor: f.idUsuarioReapertura ? (nombres.get(f.idUsuarioReapertura) ?? '') : '',
      fechaReapertura: local(f.fechaReapertura),
      motivoReapertura: f.motivoReapertura,
      reaperturaVence: local(f.reaperturaVence),
      fechaProgramada: local(f.fechaProgramada),
      totalDebito: f.totalDebito,
      totalCredito: f.totalCredito,
      movimientos: f.movimientos,
      documentos: f.documentos,
      huella: f.huella,
      verificacion: f.verificacion,
      fechaVerificacion: local(f.fechaVerificacion),
    };
  }

  /** Nombre y apellido, o el login si no tiene (nombreUsuario de api_bloqueosconf). */
  private async nombres(ids: number[]): Promise<Map<number, string>> {
    const usuarios = await this.directorio.nombresPorIds(ids.filter((id) => id > 0));
    return new Map(
      [...usuarios].map(([id, u]) => [
        id,
        `${u.nombre ?? ''} ${u.apellido ?? ''}`.trim() || u.login,
      ]),
    );
  }

  /** Usuarios activos para los avisos: "Nombre Apellido (login)" o el login (getUsuarios). */
  private async usuariosActivos(): Promise<Array<{ id: number; nombre: string }>> {
    const activos = await this.directorio.activos(ENTIDAD);
    return activos
      .map((u) => {
        const nombre = `${u.nombre ?? ''} ${u.apellido ?? ''}`.trim();
        return {
          id: u.id,
          orden: nombre,
          login: u.login,
          nombre: nombre ? `${nombre} (${u.login})` : u.login,
        };
      })
      .sort((a, b) => a.orden.localeCompare(b.orden, 'es') || a.login.localeCompare(b.login, 'es'))
      .map(({ id, nombre }) => ({ id, nombre }));
  }

  private cierre(v: Map<string, string>): CierreAutomatico {
    return {
      activo: Number.parseInt(v.get(C.autoActivo) ?? '0', 10) === 1,
      dia: diaCierreAutomatico(v.get(C.autoDia)),
      diasAviso: diasAvisoCierre(v.get(C.autoAviso)),
      usuarios: (v.get(C.autoUsuarios) ?? '')
        .split(',')
        .map((x) => Number.parseInt(x, 10))
        .filter((x) => Number.isInteger(x) && x !== 0),
    };
  }

  private reglas(v: Map<string, string>): ReglasCierre {
    return {
      sinContabilizar: v.get(C.sinContabilizar) === 'mover' ? 'mover' : 'rechazar',
      maxHorasReapertura: maxHorasReapertura(v.get(C.maxHoras)),
      volteadas: v.get(C.volteadas) === 'bloquear' ? 'bloquear' : 'avisar',
      cuentasTercero: cuentasRevisionTercero(v.get(C.cuentasTercero)).join(','),
    };
  }

  /** Bitácora de un bloqueo (getHistorial). */
  async historial(id: number): Promise<EntradaHistorial[]> {
    if (!(await this.repositorio.existeBloqueo(id, ENTIDAD))) {
      throw new NotFoundException({ error: 'Ese bloqueo no existe.' });
    }
    const [filas, { desfase }] = await Promise.all([
      this.repositorio.bitacora(id),
      this.repositorio.relojBase(),
    ]);
    const nombres = await this.nombres(filas.flatMap((f) => (f.idUsuario ? [f.idUsuario] : [])));
    return filas.map((f) => ({
      fecha: horaBaseALocal(f.fecha, desfase),
      accion: accionLegible(f.accion),
      codigo: f.accion,
      usuario: f.idUsuario ? (nombres.get(f.idUsuario) ?? '') : '',
      documento: f.documento,
      detalle: f.detalle,
    }));
  }

  /** Guarda las constantes que cambiaron y las entradas de la bitácora, en una transacción. */
  private async guardar(
    actor: UsuarioAutenticado,
    nuevas: Record<string, string>,
    bitacora: Array<{ accion: string; detalle: string }>,
  ): Promise<void> {
    const actuales = await this.constantes.deEntidad(Object.keys(nuevas), ENTIDAD);
    const antes = new Map(actuales.map((c) => [c.nombre, c.valor]));
    const cambiadas = Object.entries(nuevas).filter(([k, v]) => antes.get(k) !== v);
    if (cambiadas.length === 0 && bitacora.length === 0) return;
    await this.transacciones.ejecutar(async (tx) => {
      for (const [k, v] of cambiadas) await this.constantes.guardar(tx, k, v, ENTIDAD);
      for (const b of bitacora) {
        await this.repositorio.registrar(tx, {
          entidad: ENTIDAD,
          idBloqueo: null,
          accion: b.accion,
          idUsuario: actor.id,
          origen: ORIGEN,
          detalle: b.detalle,
        });
      }
    });
  }

  /** Cierre automático del mes anterior (postConfigAuto). */
  async guardarCierreAutomatico(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<CierreAutomatico> {
    const d = validar(esquemaCierre, cuerpo);
    const usuarios = [...new Set(d.usuarios)];
    const activos = new Set((await this.directorio.activos(ENTIDAD)).map((u) => u.id));
    if (usuarios.some((id) => !activos.has(id))) {
      throw new BadRequestException({
        error: 'Los avisos solo se pueden enviar a usuarios activos.',
      });
    }
    await this.guardar(
      actor,
      {
        [C.autoActivo]: d.activo ? '1' : '0',
        [C.autoDia]: String(d.dia),
        [C.autoAviso]: String(d.diasAviso),
        [C.autoUsuarios]: usuarios.join(','),
      },
      [],
    );
    return this.cierre(await this.constantes.valores(Object.values(C)));
  }

  /** Reglas para documentos de un mes cerrado y revisión del cierre (postConfigReglas). */
  async guardarReglas(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ReglasCierre> {
    const d = validar(esquemaReglas, cuerpo);
    const antes = this.reglas(await this.constantes.valores(Object.values(C)));
    const bitacora: Array<{ accion: string; detalle: string }> = [];
    if (antes.sinContabilizar !== d.sinContabilizar) {
      bitacora.push({
        accion: 'config_sin_contabilizar',
        detalle: `De ${antes.sinContabilizar} a ${d.sinContabilizar}`,
      });
    }
    if (`${antes.volteadas} | ${antes.cuentasTercero}` !== `${d.volteadas} | ${d.cuentasTercero}`) {
      bitacora.push({
        accion: 'config_revision',
        detalle: `Saldo contrario: ${d.volteadas}; cuentas por tercero: ${d.cuentasTercero !== '' ? d.cuentasTercero : 'ninguna'}`,
      });
    }
    if (antes.maxHorasReapertura !== d.maxHorasReapertura) {
      bitacora.push({
        accion: 'config_reapertura',
        detalle: `Máximo de reapertura de ${antes.maxHorasReapertura} h a ${d.maxHorasReapertura} h`,
      });
    }
    await this.guardar(
      actor,
      {
        [C.sinContabilizar]: d.sinContabilizar,
        [C.maxHoras]: String(d.maxHorasReapertura),
        [C.volteadas]: d.volteadas,
        [C.cuentasTercero]: d.cuentasTercero !== '' ? d.cuentasTercero : SIN_CUENTAS_TERCERO,
      },
      bitacora,
    );
    return this.reglas(await this.constantes.valores(Object.values(C)));
  }

  /** Crea (id null) o edita una excepción de naturaleza (postExcepcionesNaturaleza). */
  async guardarExcepcion(
    actor: UsuarioAutenticado,
    id: number | null,
    cuerpo: unknown,
  ): Promise<ExcepcionNaturaleza[]> {
    const d = validar(esquemaExcepcion, cuerpo);
    await this.transacciones.ejecutar(async (tx) => {
      if (id !== null && !(await this.repositorio.excepcion(tx, id, ENTIDAD))) {
        throw new NotFoundException({ error: 'Esa excepción ya no existe.' });
      }
      if (await this.repositorio.prefijoOcupado(tx, ENTIDAD, d.prefijo, id ?? 0)) {
        throw new BadRequestException({
          error: `Ya hay una excepción para el prefijo ${d.prefijo}.`,
        });
      }
      if (id === null) {
        await this.repositorio.crearExcepcion(tx, {
          entidad: ENTIDAD,
          prefijo: d.prefijo,
          naturaleza: d.naturaleza,
          descripcion: d.descripcion,
          idUsuario: actor.id,
        });
      } else {
        await this.repositorio.editarExcepcion(tx, { id, entidad: ENTIDAD, ...d });
      }
      await this.repositorio.registrar(tx, {
        entidad: ENTIDAD,
        idBloqueo: null,
        accion: 'config_excepcion',
        idUsuario: actor.id,
        origen: ORIGEN,
        detalle: `Prefijo ${d.prefijo}: saldo ${NOMBRE_NATURALEZA[d.naturaleza]}`,
      });
    });
    return this.repositorio.excepciones(ENTIDAD);
  }

  /** Elimina una excepción de naturaleza (postEliminarExcepcionNaturaleza). */
  async eliminarExcepcion(actor: UsuarioAutenticado, id: number): Promise<ExcepcionNaturaleza[]> {
    await this.transacciones.ejecutar(async (tx) => {
      const e = await this.repositorio.excepcion(tx, id, ENTIDAD);
      if (!e) throw new NotFoundException({ error: 'Esa excepción ya no existe.' });
      await this.repositorio.eliminarExcepcion(tx, id, ENTIDAD);
      await this.repositorio.registrar(tx, {
        entidad: ENTIDAD,
        idBloqueo: null,
        accion: 'config_excepcion',
        idUsuario: actor.id,
        origen: ORIGEN,
        detalle: `Prefijo ${e.prefijo} eliminado`,
      });
    });
    return this.repositorio.excepciones(ENTIDAD);
  }
}
