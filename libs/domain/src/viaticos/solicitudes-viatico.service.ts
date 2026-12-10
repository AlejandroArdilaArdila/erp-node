import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { armarConsecutivo } from '@erp/dolibarr';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type SolicitudEscritura,
  SolicitudesViaticoRepositorio,
  type ViaticoGuardado,
} from './solicitudes-viatico.repositorio.js';
import { permisoViatico, type TienePermisoViatico } from './viaticos.service.js';

export const CONST_MASCARA_VIATICOS = 'GASTOS_VIATICOS_MASCARA';
const CANDADO = 'viaticos-consecutivo';
const DESEMBOLSADO = 3;

const fecha = z.preprocess(
  (v) => (v === '' ? null : v),
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida')
    .refine((f) => {
      const d = new Date(`${f}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
    }, 'Fecha inválida')
    .nullable(),
);
/** Pesos enteros (las columnas de montos son INT), sin pasar por float. */
const monto = (campo: string) =>
  z.preprocess(
    (v) => (typeof v === 'number' && Number.isInteger(v) ? String(v) : v),
    z
      .string({ error: `${campo}: escriba un valor en pesos` })
      .trim()
      .regex(/^\d{1,9}$/, `${campo}: escriba un valor en pesos, sin decimales`),
  );
const ESQUEMA = z.object({
  idSolicitante: z.coerce.number().int().positive().optional(),
  montoSolicitado: monto('Monto solicitado').optional(),
  montoAprobado: monto('Monto aprobado').optional(),
  descripcion: z.string().max(5000, 'La descripción es demasiado larga').optional(),
  fechaSolicitud: fecha.optional(),
  fechaAprobacion: fecha.optional(),
  estado: z.coerce
    .number({ error: 'Estado no válido' })
    .int('Estado no válido')
    .min(0, 'Estado no válido')
    .max(5, 'Estado no válido')
    .optional(),
});
type Entrada = z.infer<typeof ESQUEMA>;

function validar(entrada: unknown): Entrada {
  const r = ESQUEMA.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({ error: p ? `${p.message}.` : 'Datos inválidos.' });
  }
  return r.data;
}

const conflicto = (error: string) => new ConflictException({ error });
const big = (v: string) => BigInt(v);
const dia = (f: string | null) => (f ? f.slice(0, 10) : null);

/** validarFechasLogicas, por día: con la hora, aprobar el mismo día podía quedar «antes». */
function validarFechas(s: SolicitudEscritura): void {
  const [sol, apr, ent, cie] = [
    s.fechaSolicitud,
    s.fechaAprobacion,
    s.fechaEntrega,
    s.fechaCierre,
  ].map(dia);
  if (apr && sol && apr < sol) {
    throw conflicto('La fecha de aprobación no puede ser anterior a la solicitud.');
  }
  if (ent && apr && ent < apr) {
    throw conflicto('La fecha de entrega no puede ser anterior a la aprobación.');
  }
  if (cie && ent && cie < ent) {
    throw conflicto('La fecha de cierre no puede ser anterior a la entrega.');
  }
}

export interface OpcionesSolicitudViatico {
  /** Solicitantes que puede elegir (sin «a nombre de otros», solo él mismo). */
  solicitantes: Array<{ id: number; nombre: string }>;
  elegirSolicitante: boolean;
  aprobar: boolean;
  anular: boolean;
}

/**
 * Solicitud de viático (gastosviaticos.lib.php: newViatico, updateViatico y deleteViatico, con las
 * reglas de api_viaticos y ViaticosPermisos): crear en borrador, solicitado o aprobado; editar,
 * solicitar, aprobar y anular; eliminar si no se ha desembolsado.
 *
 * Corrige gastosviaticos:
 *  - un borrador no se podía editar sin cambiarle el estado («Estado no válido»);
 *  - el borrador nuevo quedaba con fecha de aprobación, entrega y cierre de hoy; ahora vacías;
 *  - al crearlo aprobado no se revisaba que el aprobado fuera mayor a cero ni mayor al solicitado;
 *  - el estado se guardaba antes de validar el resto: si algo fallaba, quedaba a medias;
 *  - anular dejaba la fecha de cierre vacía (se borraba después de ponerla);
 *  - el aprobador cambiaba en cada edición de un aprobado; ahora solo al aprobar;
 *  - no se guardaba la entidad del viático nuevo ni se revisaba al editar o eliminar;
 *  - el solicitante podía ser un usuario inexistente o inactivo;
 *  - el consecutivo se tomaba sin candado (dos a la vez podían repetirlo).
 */
@Injectable()
export class SolicitudesViaticoService {
  constructor(
    private readonly repositorio: SolicitudesViaticoRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  private puede(actor: UsuarioAutenticado, tiene: TienePermisoViatico, clave: string): boolean {
    return actor.admin || tiene(permisoViatico(clave));
  }

  private exigir(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    clave: string,
    mensaje: string,
  ): void {
    if (!this.puede(actor, tiene, clave)) throw new ForbiddenException({ error: mensaje });
  }

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  /** formatearFechaConHoraActual: el día elegido con la hora de ahora; sin día, ahora. */
  private conHora(f: string | null | undefined): string {
    const ahora = this.ahora();
    return f ? `${f} ${ahora.slice(11)}` : ahora;
  }

  /** agregarHoraSiCambio: si cambió el día, ese día con la hora de ahora; si no, la guardada. */
  private siCambio(nueva: string | null | undefined, vieja: string | null): string | null {
    if (nueva === undefined) return vieja;
    if (nueva === null) return null;
    return nueva === dia(vieja) ? vieja : `${nueva} ${this.ahora().slice(11)}`;
  }

  private async solicitante(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    pedido: number | undefined,
    actual: number,
  ): Promise<number> {
    if (pedido === undefined || !this.puede(actor, tiene, 'crear_viatico_otros')) return actual;
    if (pedido !== actual && !(await this.repositorio.usuarioActivo(pedido))) {
      throw new BadRequestException({ error: 'El solicitante no existe o está inactivo.' });
    }
    return pedido;
  }

  async opciones(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
  ): Promise<OpcionesSolicitudViatico> {
    const elegir = this.puede(actor, tiene, 'crear_viatico_otros');
    const todos = await this.repositorio.usuarios();
    return {
      solicitantes: elegir ? todos : todos.filter((u) => u.id === actor.id),
      elegirSolicitante: elegir,
      aprobar: this.puede(actor, tiene, 'aprobar_viatico'),
      anular: this.puede(actor, tiene, 'anular_viatico'),
    };
  }

  async crear(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoViatico,
  ): Promise<{ id: number; ref: string; mensaje: string }> {
    this.exigir(actor, tiene, 'create_viatico', 'No tiene permiso para crear viáticos.');
    const d = validar(entrada);
    const estado = d.estado ?? 1;
    if (estado > 2) {
      throw conflicto(
        'Un viático nuevo se crea como borrador, solicitado o aprobado. El desembolso se hace después con el botón Desembolsar.',
      );
    }
    if (estado === 2 && !this.puede(actor, tiene, 'aprobar_viatico')) {
      throw new ForbiddenException({
        error: 'No tienes permiso para aprobar viáticos: créalo como solicitado.',
      });
    }
    const idSolicitante = await this.solicitante(actor, tiene, d.idSolicitante, actor.id);
    const sol = d.montoSolicitado ?? '0';
    const s: SolicitudEscritura = {
      idSolicitante,
      montoSolicitado: sol,
      montoAprobado: '0',
      montoExtendido: '0',
      descripcion: (d.descripcion ?? '').trim(),
      fechaSolicitud: this.conHora(d.fechaSolicitud),
      fechaAprobacion: null,
      fechaEntrega: null,
      fechaCierre: null,
      estado,
    };
    if (estado === 1 && big(sol) <= 0n) {
      throw conflicto('El monto solicitado debe ser mayor a cero.');
    }
    if (estado === 2) {
      const apr = d.montoAprobado ?? '0';
      if (big(sol) <= 0n) {
        throw conflicto(
          'Debe especificar un monto solicitado mayor a cero para aprobar el viático.',
        );
      }
      if (big(apr) <= 0n) throw conflicto('Debe especificar un monto aprobado mayor a cero.');
      if (big(apr) > big(sol)) {
        throw conflicto('El monto aprobado no puede ser mayor al solicitado.');
      }
      s.montoAprobado = apr;
      s.fechaAprobacion = this.conHora(d.fechaAprobacion);
    }
    validarFechas(s);

    const mascara = (
      (await this.constantes.valores([CONST_MASCARA_VIATICOS])).get(CONST_MASCARA_VIATICOS) ?? ''
    ).trim();
    const hoy = this.ahora().slice(0, 10);
    const prueba = mascara ? armarConsecutivo(mascara, hoy, []) : null;
    if (!mascara) {
      throw conflicto(
        `Configure la numeración de los viáticos (${CONST_MASCARA_VIATICOS}, por ejemplo VT{yy}{mm}-{0000}).`,
      );
    }
    if (!prueba) {
      throw conflicto(
        `La máscara de numeración ${mascara} no la maneja aún la aplicación web: cree el viático en el ERP actual.`,
      );
    }
    return this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const existentes = await this.repositorio.refs(tx, prueba.like);
      const ref = (armarConsecutivo(mascara, hoy, existentes) ?? prueba).ref;
      const id = await this.repositorio.insertar(tx, {
        ...s,
        ref,
        entity: actor.entity,
        idAprobador: estado >= 2 ? actor.id : null,
      });
      return { id, ref, mensaje: 'Viático guardado exitosamente.' };
    });
  }

  private revisar(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    v: ViaticoGuardado | null,
  ): ViaticoGuardado {
    if (!v) throw new NotFoundException({ error: 'El viático no existe.' });
    if (!this.puede(actor, tiene, 'ver_todos_viaticos') && v.idSolicitante !== actor.id) {
      throw new ForbiddenException({ error: 'Solo puedes trabajar con tus propios viáticos.' });
    }
    return v;
  }

  async editar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoViatico,
  ): Promise<{ id: number; ref: string; mensaje: string }> {
    this.exigir(actor, tiene, 'edit_viatico', 'No tiene permiso para editar viáticos.');
    const d = validar(entrada);
    const puedeAprobar = this.puede(actor, tiene, 'aprobar_viatico');
    return this.transacciones.ejecutar(async (tx) => {
      const v = this.revisar(actor, tiene, await this.repositorio.viatico(id, actor.entity, tx));
      const actual = v.estado;
      if (actual === 4) throw conflicto('El viático ya fue legalizado y no se puede modificar.');
      if (actual === 5) throw conflicto('El viático ya fue anulado y no se puede modificar.');
      const nuevo = d.estado ?? actual;
      if (nuevo !== actual) {
        if (nuevo === 2 && !puedeAprobar) {
          throw new ForbiddenException({ error: 'No tienes permiso para aprobar viáticos.' });
        }
        if (nuevo === 5 && !this.puede(actor, tiene, 'anular_viatico')) {
          throw new ForbiddenException({ error: 'No tienes permiso para anular viáticos.' });
        }
        if (nuevo < actual) throw conflicto('No se puede cambiar el estado a uno anterior.');
        if (actual < DESEMBOLSADO && (nuevo === 3 || nuevo === 4)) {
          throw conflicto('Para desembolsar usa el botón Desembolsar: genera y valida el egreso.');
        }
        if (actual === DESEMBOLSADO && nuevo === 4) {
          throw conflicto('Para legalizar usa el botón Legalizar: genera la nota contable.');
        }
        if (actual === DESEMBOLSADO && nuevo === 5) {
          throw conflicto(
            'El viático tiene un desembolso vigente: anúlalo primero desde el listado.',
          );
        }
      }
      const idSolicitante = await this.solicitante(actor, tiene, d.idSolicitante, v.idSolicitante);
      const s: SolicitudEscritura = {
        idSolicitante,
        montoSolicitado: d.montoSolicitado ?? v.montoSolicitado,
        montoAprobado: puedeAprobar ? (d.montoAprobado ?? v.montoAprobado) : v.montoAprobado,
        montoExtendido: '0',
        descripcion: d.descripcion === undefined ? v.descripcion : d.descripcion.trim(),
        fechaSolicitud: puedeAprobar
          ? this.siCambio(d.fechaSolicitud, v.fechaSolicitud)
          : v.fechaSolicitud,
        fechaAprobacion: puedeAprobar
          ? this.siCambio(d.fechaAprobacion, v.fechaAprobacion)
          : v.fechaAprobacion,
        fechaEntrega: v.fechaEntrega,
        fechaCierre: v.fechaCierre,
        estado: nuevo,
      };
      if (actual === DESEMBOLSADO) {
        if (big(s.montoAprobado) !== big(v.montoAprobado)) {
          throw conflicto(
            'El viático ya fue desembolsado: para cambiar el monto aprobado anula primero el desembolso.',
          );
        }
        if (s.idSolicitante !== v.idSolicitante) {
          throw conflicto(
            'El viático ya fue desembolsado: para cambiar el solicitante anula primero el desembolso.',
          );
        }
      }
      const sol = big(s.montoSolicitado);
      const apr = big(s.montoAprobado);
      switch (nuevo) {
        case 0:
        case 1:
          if (nuevo === 1 && sol <= 0n) {
            throw conflicto('Debe especificar un monto solicitado mayor a cero.');
          }
          s.montoAprobado = '0';
          s.fechaAprobacion = s.fechaEntrega = s.fechaCierre = null;
          break;
        case 2:
        case 3:
          if (sol <= 0n) {
            throw conflicto(
              `Debe especificar un monto solicitado mayor a cero para ${nuevo === 2 ? 'aprobar' : 'desembolsar'} el viático.`,
            );
          }
          if (apr <= 0n) throw conflicto('Debe especificar un monto aprobado mayor a cero.');
          if (apr > sol) throw conflicto('El monto aprobado no puede ser mayor al solicitado.');
          if (nuevo === 2) {
            s.fechaAprobacion ??= this.ahora();
            s.fechaEntrega = null;
          }
          s.fechaCierre = null;
          break;
        default:
          // 5, anulado: se cierra hoy.
          s.fechaCierre = v.fechaCierre ?? this.ahora();
      }
      validarFechas(s);
      const extendido = big(v.montoGastado) - big(s.montoAprobado);
      s.montoExtendido = extendido > 0n ? extendido.toString() : '0';
      await this.repositorio.actualizar(tx, id, {
        ...s,
        ...(nuevo === 2 && actual !== 2 ? { idAprobador: actor.id } : {}),
      });
      return { id, ref: v.ref, mensaje: 'Viático actualizado correctamente.' };
    });
  }

  async eliminar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoViatico,
  ): Promise<{ ok: true; ref: string; mensaje: string }> {
    this.exigir(actor, tiene, 'delete_viatico', 'No tiene permiso para eliminar viáticos.');
    return this.transacciones.ejecutar(async (tx) => {
      const v = this.revisar(actor, tiene, await this.repositorio.viatico(id, actor.entity, tx));
      if (v.estado === 3) {
        throw conflicto('No se puede eliminar un viático que ya fue desembolsado.');
      }
      if (v.estado === 4) throw conflicto('No se puede eliminar un viático que ya fue legalizado.');
      if (v.estado === 5) throw conflicto('No se puede eliminar un viático que ya fue anulado.');
      await this.repositorio.borrar(tx, id);
      return { ok: true, ref: v.ref, mensaje: 'Registro eliminado correctamente.' };
    });
  }
}
