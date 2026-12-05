import { Injectable, Logger } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import { diaSiguiente } from '@erp/shared';
import { BloqueosPeriodosRepositorio } from './bloqueos-periodos.repositorio.js';
import {
  describirRango,
  diaCorto,
  nombreTipo,
  TIPO_CIERRE_ANUAL,
} from './bloqueos-periodos.reglas.js';

/** Rango cerrado (llx_integros_periodo_bloqueo_rango): doc_type null = todo el libro. */
export interface RangoCerrado {
  idBloqueo: number;
  desde: string;
  hasta: string;
  docType: string | null;
}

/** Prefijo del MESSAGE_TEXT con que los triggers del libro rechazan un periodo cerrado. */
const PREFIJO_ERROR = 'INTEGROS_PERIODO_CERRADO|';

/**
 * integrosPeriodoBloqueado: rango cerrado que cubre la fecha para ese doc_type, o null. El
 * periodo 13 solo cubre el asiento de cierre anual, y los meses no lo cubren a él; un rango por
 * grupos cubre solo sus doc_type (sin doc_type pedido, cualquiera).
 */
export function rangoQueCubre(
  rangos: readonly RangoCerrado[],
  fecha: string,
  docType: string | null,
): RangoCerrado | null {
  const f = fecha.slice(0, 10);
  if (!f) return null;
  for (const r of rangos) {
    if (f < r.desde || f > r.hasta) continue;
    const cubre =
      r.docType === TIPO_CIERRE_ANUAL
        ? docType === TIPO_CIERRE_ANUAL
        : r.docType === null
          ? docType !== TIPO_CIERRE_ANUAL
          : docType === null || r.docType === docType;
    if (cubre) return r;
  }
  return null;
}

/**
 * integrosPeriodoPrimerDiaAbierto: la fecha misma si está abierta, o el día siguiente al rango que
 * la cubre (saltando rangos encadenados: con agosto y septiembre cerrados, el 10/08 cae en el 01/10).
 */
export function primerDiaAbierto(
  rangos: readonly RangoCerrado[],
  fecha: string,
  docType: string | null,
): string {
  let f = fecha.slice(0, 10);
  for (let i = 0, r = rangoQueCubre(rangos, f, docType); r && i < 500; i++) {
    f = diaSiguiente(r.hasta);
    r = rangoQueCubre(rangos, f, docType);
  }
  return f;
}

/** integrosPeriodoMensaje: texto para el usuario cuando la fecha está cerrada. */
export function mensajePeriodoCerrado(
  rangos: readonly RangoCerrado[],
  fecha: string,
  docType: string | null,
  accion = 'modificar la contabilidad de este documento',
): string {
  const f = fecha.slice(0, 10);
  const r = rangoQueCubre(rangos, f, docType);
  if (r?.docType === TIPO_CIERRE_ANUAL) {
    return `No se puede ${accion}: el periodo 13 (cierre anual) de ${r.hasta.slice(0, 4)} está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo 13.`;
  }
  const periodo = r ? describirRango(r.desde, r.hasta) : diaCorto(f);
  const para = docType && r?.docType ? ` para ${nombreTipo(docType)}` : '';
  return `No se puede ${accion}: ${periodo} está cerrado por contabilidad${para}. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.`;
}

/**
 * integrosPeriodoParsearError: si el error de la base lo lanzó un trigger de periodo cerrado, su
 * fecha, doc_type y piece_num. Acepta el error del driver (sqlMessage, también dentro de `cause`)
 * o el texto.
 */
export function errorPeriodoCerrado(
  error: unknown,
): { fecha: string; docType: string; idDoc: number } | null {
  const textos: unknown[] = [error];
  if (error && typeof error === 'object') {
    const e = error as { sqlMessage?: unknown; message?: unknown; cause?: unknown };
    textos.push(e.sqlMessage, e.message);
    if (e.cause && typeof e.cause === 'object') {
      const c = e.cause as { sqlMessage?: unknown; message?: unknown };
      textos.push(c.sqlMessage, c.message);
    }
  }
  for (const t of textos) {
    if (typeof t !== 'string') continue;
    const pos = t.indexOf(PREFIJO_ERROR);
    if (pos < 0) continue;
    const [fecha = '', docType = '', pieza = ''] = t.slice(pos + PREFIJO_ERROR.length).split('|');
    return {
      fecha: fecha.trim().slice(0, 10),
      docType: docType.trim(),
      idDoc: Number.parseInt(pieza, 10) || 0,
    };
  }
  return null;
}

/**
 * Guardia de periodos cerrados por contabilidad para quien escribe en el libro contable
 * (libsIntegros/php/periodo_bloqueo.lib.php). Los triggers del libro rechazan igual cualquier
 * escritura en un periodo cerrado; esto da el mensaje para el usuario, deja el intento en la
 * bitácora del bloqueo y permite cortar antes de escribir nada.
 *
 * La nota de cierre fiscal (periodo 13) se evalúa con el tipo `cierre_anual`
 * (integrosPeriodoTipoGuardia): quien la escriba debe pasar ese tipo.
 */
@Injectable()
export class PeriodosCerradosService {
  private readonly log = new Logger(PeriodosCerradosService.name);

  constructor(
    private readonly repositorio: BloqueosPeriodosRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  /** Rangos cerrados de la entidad. */
  rangos(entidad: number): Promise<RangoCerrado[]> {
    return this.repositorio.rangos(entidad);
  }

  /** integrosPeriodoModoSinContabilizar: 'rechazar' (por defecto) o 'mover' al primer día abierto. */
  async modoSinContabilizar(): Promise<'rechazar' | 'mover'> {
    const v = await this.constantes.valores(['INTEGROS_BLOQUEO_SIN_CONTABILIZAR']);
    return v.get('INTEGROS_BLOQUEO_SIN_CONTABILIZAR') === 'mover' ? 'mover' : 'rechazar';
  }

  /**
   * Mensaje si la fecha está cerrada para ese doc_type (y anota el intento en la bitácora), o null
   * si está abierta. Llamarla antes de escribir.
   */
  async validarFecha(
    entidad: number,
    fecha: string,
    docType: string,
    accion: string,
    intento: { idUsuario: number; origen: string; idDoc?: number | null; docRef?: string | null },
  ): Promise<string | null> {
    const rangos = await this.rangos(entidad);
    const r = rangoQueCubre(rangos, fecha, docType);
    if (!r) return null;
    await this.anotarIntento(entidad, r.idBloqueo, docType, accion, intento);
    return mensajePeriodoCerrado(rangos, fecha, docType, accion);
  }

  /**
   * Fecha con que se contabiliza un documento (moverFechaAPeriodoAbierto de asientos_contables):
   * la suya si está abierta. Cerrada: en modo 'rechazar' el mensaje (y el intento en la bitácora);
   * en modo 'mover' el primer día abierto, anotado en la bitácora dentro de `tx` (si la operación se
   * deshace, no queda constancia de un asiento que no existe).
   */
  async fechaParaContabilizar(
    tx: LegacyEjecutor,
    entidad: number,
    fecha: string,
    docType: string,
    intento: { idUsuario: number; origen: string; idDoc?: number | null; docRef?: string | null },
  ): Promise<{ fecha: string; original: string | null } | { error: string }> {
    const rangos = await this.rangos(entidad);
    const r = rangoQueCubre(rangos, fecha, docType);
    if (!r) return { fecha, original: null };
    const accion = 'contabilizar este documento';
    if ((await this.modoSinContabilizar()) === 'rechazar') {
      await this.anotarIntento(entidad, r.idBloqueo, docType, 'contabilizar', intento);
      return { error: mensajePeriodoCerrado(rangos, fecha, docType, accion) };
    }
    const dia = primerDiaAbierto(rangos, fecha, docType);
    await this.repositorio.registrar(tx, {
      entidad,
      idBloqueo: r.idBloqueo,
      accion: 'contabilizado_mes_abierto',
      idUsuario: intento.idUsuario || null,
      origen: intento.origen,
      detalle: `Fecha del documento ${fecha}, contabilizado el ${dia}`,
      docType,
      idDoc: intento.idDoc ?? null,
      docRef: intento.docRef ?? null,
    });
    return { fecha: dia, original: fecha };
  }

  /**
   * integrosPeriodoAsientoCerrado: la primera de las fechas del asiento que cae en un periodo
   * cerrado para ese doc_type (con la descripción del periodo para el mensaje), o null.
   */
  async asientoCerrado(
    entidad: number,
    fechas: readonly string[],
    docType: string,
  ): Promise<{ fecha: string; idBloqueo: number; periodo: string } | null> {
    if (fechas.length === 0) return null;
    const rangos = await this.rangos(entidad);
    for (const f of fechas) {
      const fecha = f.slice(0, 10);
      const r = rangoQueCubre(rangos, fecha, docType);
      if (r) return { fecha, idBloqueo: r.idBloqueo, periodo: describirRango(r.desde, r.hasta) };
    }
    return null;
  }

  /** integrosPeriodoLog('anulado_por_reversa'): dentro de la transacción de quien anula. */
  async anotarReversa(
    tx: LegacyEjecutor,
    entidad: number,
    e: {
      idBloqueo: number;
      docType: string;
      idUsuario: number;
      origen: string;
      idDoc: number;
      docRef: string | null;
      detalle: string;
    },
  ): Promise<void> {
    await this.repositorio.registrar(tx, {
      entidad,
      idBloqueo: e.idBloqueo,
      accion: 'anulado_por_reversa',
      idUsuario: e.idUsuario || null,
      origen: e.origen,
      detalle: e.detalle,
      docType: e.docType,
      idDoc: e.idDoc,
      docRef: e.docRef,
    });
  }

  /**
   * integrosPeriodoMensajeDesdeError: mensaje para el usuario si el error de la base es el rechazo
   * de un trigger de periodo cerrado; null si es otro error.
   */
  async mensajeDesdeError(
    entidad: number,
    error: unknown,
    accion = 'modificar la contabilidad de este documento',
  ): Promise<string | null> {
    const e = errorPeriodoCerrado(error);
    if (!e) return null;
    return mensajePeriodoCerrado(await this.rangos(entidad), e.fecha, e.docType || null, accion);
  }

  /**
   * integrosPeriodoLog('intento_rechazado'): va en su propia transacción (el llamador suele
   * deshacer la suya) y nunca interrumpe la operación.
   */
  private async anotarIntento(
    entidad: number,
    idBloqueo: number,
    docType: string,
    accion: string,
    intento: { idUsuario: number; origen: string; idDoc?: number | null; docRef?: string | null },
  ): Promise<void> {
    try {
      await this.transacciones.ejecutar((tx) =>
        this.repositorio.registrar(tx, {
          entidad,
          idBloqueo,
          accion: 'intento_rechazado',
          idUsuario: intento.idUsuario || null,
          origen: intento.origen,
          detalle: accion,
          docType,
          idDoc: intento.idDoc ?? null,
          docRef: intento.docRef ?? null,
        }),
      );
    } catch (e) {
      this.log.warn(
        { err: e },
        'No se pudo anotar el intento rechazado en la bitácora del bloqueo',
      );
    }
  }
}
