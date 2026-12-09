import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, type LegacyEjecutor } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  conceptoDepreciacion,
  DOC_TYPE_DEPRECIACION,
  estadoDepreciacion,
  type EstadoDepreciacion,
  etiquetaMetodo,
  fotoDepreciacion,
  type PeriodoDepreciacion,
  primeraContabilizable,
  primeraSinUnidades,
  recalcularUnidades,
  refAsientoDepreciacion,
  ultimaRevertible,
} from './depreciaciones.reglas.js';
import {
  type ActivoDepreciable,
  type ActivoResumen,
  DepreciacionesRepositorio,
} from './depreciaciones.repositorio.js';
import { diferencias } from './informacion-tributaria.reglas.js';
import { dosDecimales } from './notas-contables.reglas.js';
import { NotasContablesRepositorio } from './notas-contables.repositorio.js';
import { PeriodosCerradosService } from './periodos-cerrados.service.js';

const ORIGEN = 'depreciaciones-web';

const ESQUEMA_ANIO = z.coerce.number().int().min(2000).max(2100);
const ESQUEMA_UNIDADES = z
  .object({
    unidades: z.union([
      z.number().finite(),
      z
        .string()
        .trim()
        .regex(/^\d+(\.\d+)?$/, 'Número inválido'),
    ]),
    descripcion: z.string().trim().max(5000).default(''),
  })
  .strict();

function validar<T>(esquema: z.ZodType<T>, entrada: unknown, campo = 'Datos'): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({
      error: p ? `${p.path.join('.') || campo}: ${p.message}.` : 'Datos inválidos.',
    });
  }
  return r.data;
}

const dinero = (v: string | null): string | null =>
  v === null ? null : dosDecimales(Decimal.desdeTexto(v));
const sumar = (vs: readonly string[]) =>
  dosDecimales(vs.reduce((s, v) => s.sumar(Decimal.desdeTexto(v)), Decimal.CERO));

export interface ActivoDepreciacion {
  id: number;
  ref: string;
  label: string;
  metodo: string;
  metodoTexto: string;
  unidadProduccion: string;
  periodos: number;
  pendientes: number;
  contabilizados: number;
  montoPendiente: string;
  montoContabilizado: string;
  estado: EstadoDepreciacion;
}

export interface ResumenDepreciacion {
  activos: number;
  total: string;
  contabilizado: string;
  pendiente: string;
}

export interface AnioDepreciacion {
  anio: number;
  activos: number;
  periodos: number;
  pendientes: number;
  contabilizados: number;
  montoPendiente: string;
  montoContabilizado: string;
  anioYaPaso: boolean;
  estado: EstadoDepreciacion;
}

export type PeriodoCronograma = PeriodoDepreciacion & {
  puedeContabilizar: boolean;
  puedeRevertir: boolean;
  pideUnidades: boolean;
};

export interface CronogramaActivo {
  activo: {
    id: number;
    ref: string;
    label: string;
    metodo: string;
    metodoTexto: string;
    unidadProduccion: string;
    capacidad: string | null;
  };
  periodos: PeriodoCronograma[];
  /** La cuota que sigue por contabilizar y la última contabilizada, de cualquier año. */
  siguiente: { id: number; periodo: number; fechaFin: string } | null;
  ultima: { id: number; periodo: number; fechaFin: string } | null;
  /** Por producción: el primer período pendiente sin unidades, de cualquier año. */
  sinUnidades: { id: number; periodo: number; fechaFin: string } | null;
}

/**
 * Depreciaciones del cierre fiscal (la pestaña Depreciaciones de cierreFiscal.php y sus
 * endpoints depreciacion-* de api_cierrefiscal): resumen de cuotas por activo hasta un año,
 * historial por año y por activo, cronograma del activo, contabilizar o revertir una cuota y las
 * unidades de los activos por producción. Los activos y sus cronogramas se crean en integros.
 *
 * Corrige integros: permiso integros.cierreFiscal.write en las escrituras (integros no revisaba
 * permisos); el cronograma, las cuotas y las unidades solo de activos de la entidad; montos en
 * decimal exacto; las cuotas se contabilizan en orden y se revierten de la última hacia atrás
 * también en la API (antes solo la pantalla lo imponía al contabilizar); dos usuarios sobre el
 * mismo activo no duplican el asiento (cuotas bloqueadas y cambio de estado condicionado); cuotas
 * en un periodo cerrado se rechazan con el mensaje del cierre (también al revertir); las cuentas
 * del activo deben existir en el plan de cuentas; el asiento lleva la entidad del usuario (integros
 * escribía 1). Sin auditoría «foto» completa del activo: se registra lo que cambia (cronograma,
 * períodos y asientos), igual que la diferencia de integros.
 */
@Injectable()
export class DepreciacionesService {
  constructor(
    private readonly repositorio: DepreciacionesRepositorio,
    private readonly notasRepo: NotasContablesRepositorio,
    private readonly periodos: PeriodosCerradosService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private hoy(): string {
    return formatearFechaHora(this.reloj.ahora()).slice(0, 10);
  }

  private aVista(a: ActivoResumen, anioYaPaso = false): ActivoDepreciacion {
    return {
      id: a.id,
      ref: a.ref,
      label: a.label,
      metodo: a.metodo,
      metodoTexto: etiquetaMetodo(a.metodo),
      unidadProduccion: a.unidadProduccion,
      periodos: a.total,
      pendientes: a.pendientes,
      contabilizados: a.contabilizados,
      montoPendiente: sumar([a.montoPendiente]),
      montoContabilizado: sumar([a.montoContabilizado]),
      estado: estadoDepreciacion(a.pendientes, a.contabilizados, anioYaPaso),
    };
  }

  private resumen(activos: readonly ActivoDepreciacion[]): ResumenDepreciacion {
    const contabilizado = sumar(activos.map((a) => a.montoContabilizado));
    const pendiente = sumar(activos.map((a) => a.montoPendiente));
    return {
      activos: activos.length,
      total: sumar([contabilizado, pendiente]),
      contabilizado,
      pendiente,
    };
  }

  /** depreciacion-preview: cuotas de cada activo que terminan hasta el 31/12 del año. */
  async vistaPrevia(
    actor: UsuarioAutenticado,
    anio: unknown,
  ): Promise<{ anio: number; activos: ActivoDepreciacion[]; resumen: ResumenDepreciacion }> {
    const a = validar(ESQUEMA_ANIO, anio ?? this.hoy().slice(0, 4), 'anio');
    const activos = (await this.repositorio.resumenHasta(actor.entity, `${a}-12-31`)).map((x) =>
      this.aVista(x),
    );
    return { anio: a, activos, resumen: this.resumen(activos) };
  }

  /** depreciacion-historico: cuotas de cada activo que terminan en el año. */
  async historial(
    actor: UsuarioAutenticado,
    anio: unknown,
  ): Promise<{
    anio: number;
    anioYaPaso: boolean;
    activos: ActivoDepreciacion[];
    resumen: ResumenDepreciacion;
  }> {
    const a = validar(ESQUEMA_ANIO, anio ?? this.hoy().slice(0, 4), 'anio');
    const yaPaso = a < Number(this.hoy().slice(0, 4));
    const activos = (await this.repositorio.resumenAnio(actor.entity, a)).map((x) =>
      this.aVista(x, yaPaso),
    );
    return { anio: a, anioYaPaso: yaPaso, activos, resumen: this.resumen(activos) };
  }

  /** depreciacion-historico-anios. */
  async anios(actor: UsuarioAutenticado): Promise<AnioDepreciacion[]> {
    const actual = Number(this.hoy().slice(0, 4));
    return (await this.repositorio.resumenAnios(actor.entity)).map((x) => ({
      anio: x.anio,
      activos: x.activos,
      periodos: x.total,
      pendientes: x.pendientes,
      contabilizados: x.contabilizados,
      montoPendiente: sumar([x.montoPendiente]),
      montoContabilizado: sumar([x.montoContabilizado]),
      anioYaPaso: x.anio < actual,
      estado: estadoDepreciacion(x.pendientes, x.contabilizados, x.anio < actual),
    }));
  }

  private async activoDe(actor: UsuarioAutenticado, id: number): Promise<ActivoDepreciable> {
    const a = await this.repositorio.activo(actor.entity, id);
    if (!a) throw new NotFoundException({ error: 'Activo fijo no encontrado.' });
    return a;
  }

  /**
   * depreciacion-cronograma-activo: las cuotas del activo que terminan en el año, con lo que se
   * puede hacer en cada una (contabilizar, revertir, registrar unidades) según todo el cronograma.
   */
  async cronograma(
    actor: UsuarioAutenticado,
    idActivo: number,
    anio: unknown,
  ): Promise<CronogramaActivo> {
    const a = validar(ESQUEMA_ANIO, anio ?? this.hoy().slice(0, 4), 'anio');
    const activo = await this.activoDe(actor, idActivo);
    const todos = await this.repositorio.cronograma(activo.id);
    const contabilizable = primeraContabilizable(todos);
    const revertible = ultimaRevertible(todos);
    const sinUnidades = primeraSinUnidades(todos);
    const porProduccion = activo.metodo === 'por_produccion';
    const ultimaCont = todos.reduce((m, p) => (p.estado === 1 ? Math.max(m, p.periodo) : m), 0);
    const resumen = (id: number | null) => {
      const p = todos.find((x) => x.id === id);
      return p ? { id: p.id, periodo: p.periodo, fechaFin: p.fechaFin } : null;
    };
    return {
      siguiente: resumen(contabilizable),
      ultima: resumen(revertible),
      sinUnidades: porProduccion ? resumen(sinUnidades) : null,
      activo: {
        id: activo.id,
        ref: activo.ref,
        label: activo.label,
        metodo: activo.metodo,
        metodoTexto: etiquetaMetodo(activo.metodo),
        unidadProduccion: activo.unidadProduccion,
        capacidad: activo.capacidad,
      },
      periodos: todos
        .filter((p) => p.fechaFin.startsWith(`${a}-`))
        .map((p) => ({
          ...p,
          valorLibrosInicio: dinero(p.valorLibrosInicio),
          depreciacionPeriodo: dinero(p.depreciacionPeriodo),
          depreciacionAcumulada: dinero(p.depreciacionAcumulada),
          valorLibrosFin: dinero(p.valorLibrosFin),
          puedeContabilizar: p.id === contabilizable,
          puedeRevertir: p.id === revertible,
          pideUnidades:
            porProduccion &&
            p.estado === 0 &&
            p.periodo > ultimaCont &&
            (p.unidades !== null || p.id === sinUnidades),
        })),
    };
  }

  /** Activo y cronograma de una cuota de la entidad (404 si no es suya). */
  private async deCuota(
    actor: UsuarioAutenticado,
    idPeriodo: number,
  ): Promise<{ activo: ActivoDepreciable; cuota: PeriodoDepreciacion }> {
    const idActivo = await this.repositorio.activoDePeriodo(actor.entity, idPeriodo);
    const activo = idActivo === null ? null : await this.repositorio.activo(actor.entity, idActivo);
    const cuota = activo
      ? (await this.repositorio.cronograma(activo.id)).find((p) => p.id === idPeriodo)
      : undefined;
    if (!activo || !cuota) throw new NotFoundException({ error: 'Período no encontrado.' });
    return { activo, cuota };
  }

  /** Foto de lo que cambia en el activo (cronograma y asientos de sus cuotas contabilizadas). */
  private async foto(tx: LegacyEjecutor, idActivo: number) {
    const cuotas = await this.repositorio.cronograma(idActivo, tx);
    const asientos = await this.repositorio.asientosPorCuenta(
      cuotas.filter((c) => c.estado === 1).map((c) => c.id),
      tx,
    );
    return fotoDepreciacion(cuotas, asientos);
  }

  private async auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    idActivo: number,
    antes: ReturnType<typeof fotoDepreciacion>,
  ): Promise<void> {
    const cambios = diferencias(antes, await this.foto(tx, idActivo));
    if (cambios.length === 0) return;
    await this.repositorio.registrarAuditoria(tx, {
      idActivo,
      idUsuario: actor.id,
      ahora: formatearFechaHora(this.reloj.ahora()),
      cambios,
    });
  }

  /** Corre la escritura y traduce el rechazo del trigger de periodo cerrado. */
  private async escribir<T>(
    actor: UsuarioAutenticado,
    accion: string,
    trabajo: (tx: LegacyEjecutor) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.transacciones.ejecutar(trabajo);
    } catch (err) {
      const msg = await this.periodos.mensajeDesdeError(actor.entity, err, accion);
      if (msg) throw new ConflictException({ error: msg });
      throw err;
    }
  }

  /** depreciacion-contabilizar-periodo: asiento de la cuota con fecha de su último día. */
  async contabilizar(actor: UsuarioAutenticado, idPeriodo: number): Promise<{ mensaje: string }> {
    const { activo, cuota } = await this.deCuota(actor, idPeriodo);
    for (const [cuenta, nombre] of [
      [activo.cuentaGasto, 'gasto de depreciación'],
      [activo.cuentaActivo, 'depreciación acumulada'],
    ] as const) {
      if (cuenta === '') {
        throw new ConflictException({
          error: `El activo ${activo.ref} no tiene configurada la cuenta de ${nombre}.`,
        });
      }
    }
    const puc = await this.notasRepo.cuentas([activo.cuentaGasto, activo.cuentaActivo]);
    for (const c of [activo.cuentaGasto, activo.cuentaActivo]) {
      if (!puc.has(c)) {
        throw new ConflictException({
          error: `La cuenta ${c} del activo ${activo.ref} no está en el plan de cuentas.`,
        });
      }
    }
    const ref = refAsientoDepreciacion(cuota.fechaFin, cuota.periodo, activo.id);
    const cerrado = await this.periodos.validarFecha(
      actor.entity,
      cuota.fechaFin,
      DOC_TYPE_DEPRECIACION,
      'contabilizar esta depreciación',
      { idUsuario: actor.id, origen: ORIGEN, idDoc: cuota.id, docRef: ref },
    );
    if (cerrado) throw new ConflictException({ error: cerrado });
    const cc =
      (await this.constantes.valores(['MAIN_INFO_COSTCENTER'])).get('MAIN_INFO_COSTCENTER') ?? '';
    const usaCentro = !['', '0'].includes(cc.trim());

    await this.escribir(actor, 'contabilizar esta depreciación', async (tx) => {
      const cuotas = await this.repositorio.cronograma(activo.id, tx, true);
      const p = cuotas.find((c) => c.id === idPeriodo);
      if (!p) throw new NotFoundException({ error: 'Período no encontrado.' });
      if (p.estado === 1)
        throw new ConflictException({ error: 'El período ya fue contabilizado.' });
      if (
        p.depreciacionPeriodo === null ||
        !Decimal.desdeTexto(p.depreciacionPeriodo).mayorQue(Decimal.CERO)
      ) {
        throw new ConflictException({
          error: 'No se puede contabilizar: registre las unidades de producción primero.',
        });
      }
      const primera = primeraContabilizable(cuotas);
      if (primera !== p.id) {
        const x = cuotas.find((c) => c.id === primera);
        throw new ConflictException({
          error: `Contabilice primero el período ${x?.periodo ?? ''} (${x?.fechaFin ?? ''}): las cuotas se contabilizan en orden.`,
        });
      }
      const antes = await this.foto(tx, activo.id);
      await this.repositorio.insertarAsiento(tx, {
        entidad: actor.entity,
        idPeriodo: p.id,
        fecha: p.fechaFin,
        ref,
        concepto: conceptoDepreciacion(p.periodo, activo.ref, activo.label),
        monto: dosDecimales(Decimal.desdeTexto(p.depreciacionPeriodo)),
        idUsuario: actor.id,
        gasto: {
          cuenta: activo.cuentaGasto,
          nombre: puc.get(activo.cuentaGasto)?.nombre || activo.cuentaGasto,
          idCentroCosto: usaCentro ? activo.idCentroCosto : null,
        },
        activo: {
          cuenta: activo.cuentaActivo,
          nombre: puc.get(activo.cuentaActivo)?.nombre || activo.cuentaActivo,
        },
      });
      if (!(await this.repositorio.cambiarEstado(tx, p.id, 0, 1))) {
        throw new ConflictException({ error: 'El período ya fue contabilizado.' });
      }
      await this.auditar(tx, actor, activo.id, antes);
    });
    return { mensaje: `Período ${cuota.periodo} contabilizado correctamente.` };
  }

  /** depreciacion-revertir-periodo: borra el asiento de la última cuota contabilizada. */
  async revertir(actor: UsuarioAutenticado, idPeriodo: number): Promise<{ mensaje: string }> {
    const { activo, cuota } = await this.deCuota(actor, idPeriodo);
    const ref = refAsientoDepreciacion(cuota.fechaFin, cuota.periodo, activo.id);
    for (const f of new Set([
      cuota.fechaFin,
      ...(await this.repositorio.fechasAsiento(cuota.id)),
    ])) {
      const cerrado = await this.periodos.validarFecha(
        actor.entity,
        f,
        DOC_TYPE_DEPRECIACION,
        'revertir esta depreciación',
        { idUsuario: actor.id, origen: ORIGEN, idDoc: cuota.id, docRef: ref },
      );
      if (cerrado) throw new ConflictException({ error: cerrado });
    }
    await this.escribir(actor, 'revertir esta depreciación', async (tx) => {
      const cuotas = await this.repositorio.cronograma(activo.id, tx, true);
      const p = cuotas.find((c) => c.id === idPeriodo);
      if (!p) throw new NotFoundException({ error: 'Período no encontrado.' });
      if (p.estado !== 1)
        throw new ConflictException({ error: 'El período no está contabilizado.' });
      if (ultimaRevertible(cuotas) !== p.id) {
        const posteriores = cuotas.filter(
          (c) =>
            c.estado === 1 &&
            (c.fechaFin > p.fechaFin || (c.fechaFin === p.fechaFin && c.id > p.id)),
        ).length;
        throw new ConflictException({
          error: `No es posible revertir este período porque existen ${posteriores} período(s) posteriores ya contabilizados. Debe revertir desde el más reciente hacia atrás.`,
        });
      }
      const antes = await this.foto(tx, activo.id);
      await this.repositorio.borrarAsiento(tx, p.id);
      if (!(await this.repositorio.cambiarEstado(tx, p.id, 1, 0))) {
        throw new ConflictException({ error: 'El período no está contabilizado.' });
      }
      await this.auditar(tx, actor, activo.id, antes);
    });
    return { mensaje: 'Período revertido correctamente.' };
  }

  /** depreciacion-guardar-unidades: unidades reales de una cuota de un activo por producción. */
  async guardarUnidades(
    actor: UsuarioAutenticado,
    idPeriodo: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string; periodo: PeriodoDepreciacion }> {
    const e = validar(ESQUEMA_UNIDADES, cuerpo);
    const unidades = Decimal.desdeTexto(String(e.unidades)).redondear(2);
    if (!unidades.mayorQue(Decimal.CERO)) {
      throw new BadRequestException({ error: 'Las unidades deben ser mayores que cero.' });
    }
    if (unidades.mayorQue(Decimal.desdeTexto('9999999999999'))) {
      throw new BadRequestException({ error: 'Las unidades son demasiado grandes.' });
    }
    const { activo, cuota } = await this.deCuota(actor, idPeriodo);
    if (activo.metodo !== 'por_produccion') {
      throw new ConflictException({
        error: `El activo ${activo.ref} no se deprecia por producción: sus cuotas no llevan unidades.`,
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const cuotas = await this.repositorio.cronograma(activo.id, tx, true);
      const r = recalcularUnidades(
        cuotas,
        idPeriodo,
        unidades,
        Decimal.desdeTexto(activo.costo),
        Decimal.desdeTexto(activo.salvamento),
      );
      if ('error' in r) throw new ConflictException({ error: r.error });
      const antes = await this.foto(tx, activo.id);
      await this.repositorio.guardarValores(tx, r);
      await this.repositorio.registrarUnidades(tx, {
        idActivo: activo.id,
        idPeriodo,
        fecha: cuota.fechaFin,
        unidades: unidades.toString(),
        descripcion: e.descripcion,
        entidad: actor.entity,
        ahora,
        idUsuario: actor.id,
      });
      await this.auditar(tx, actor, activo.id, antes);
    });
    const periodo = (await this.repositorio.cronograma(activo.id)).find((p) => p.id === idPeriodo);
    if (!periodo) throw new NotFoundException({ error: 'Período no encontrado.' });
    return { mensaje: `Unidades del período ${periodo.periodo} guardadas.`, periodo };
  }
}
