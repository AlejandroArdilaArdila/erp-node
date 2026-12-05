import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import {
  type AlcanceLibro,
  type BloqueoGestion,
  BloqueosPeriodosRepositorio,
  type DocumentoFoto,
} from './bloqueos-periodos.repositorio.js';
import {
  describirBloqueo,
  describirRango,
  type Diferencias,
  docTypesDeGrupos,
  ESTADO_BLOQUEO,
  fechaHoraCorta,
  fechaValida,
  GRUPOS_BLOQUEO,
  instanteAHoraBase,
  leerHoraLocal,
  maxHorasReapertura,
  MODOS_BLOQUEO,
  type ModoBloqueo,
  nombreTipo,
  normalizarPeriodo,
  resumenDiferencias,
  resumenRevision,
  type Revision,
  TIPO_CIERRE_ANUAL,
  tramosBloqueo,
} from './bloqueos-periodos.reglas.js';
import { RevisionCierreService } from './revision-cierre.service.js';

const ENTIDAD = 1;
/** Origen con que integros anota en la bitácora las acciones sobre un bloqueo. */
const ORIGEN = 'bloqueos';
/**
 * Toda escritura sobre los bloqueos pasa por este candado: dos personas (o una persona y el trabajo
 * periódico) no pueden crear, reabrir ni rebloquear a la vez el mismo periodo.
 */
const CANDADO = 'bloqueos-periodos';
/** Usuario con que queda un bloqueo que hizo el sistema (el cierre automático). */
export const USUARIO_SISTEMA = 0;

const MSG_FECHAS = 'Revisa las fechas: la fecha inicial debe ser anterior o igual a la final.';
const MSG_GRUPOS = 'Elige al menos un grupo de documentos o bloquea el libro completo.';

export interface DiferenciaDocumento {
  docType: string;
  tipo: string;
  numero: number;
  ref: string | null;
  debitoAntes: string | null;
  creditoAntes: string | null;
  debitoDespues: string | null;
  creditoDespues: string | null;
}

export interface SaldoFotoVsActual {
  cuenta: string;
  debitoFoto: string;
  creditoFoto: string;
  debitoActual: string;
  creditoActual: string;
  diferencia: string;
}

export interface VistaPrevia {
  desde: string;
  hasta: string;
  periodo: string;
  totales: { movimientos: number; documentos: number; debito: string; credito: string };
  revision: Revision;
  resumen: string;
}

const error = (mensaje: string, extra: Record<string, unknown> = {}) =>
  new BadRequestException({ error: mensaje, ...extra });

const texto = (v: unknown): string => (typeof v === 'string' ? v : '');

function objeto(cuerpo: unknown): Record<string, unknown> {
  return cuerpo && typeof cuerpo === 'object' ? (cuerpo as Record<string, unknown>) : {};
}

/** Periodo pedido (modo, fechas, alcance y grupos) como lo leen postPreview y postCrear. */
interface Pedido {
  modo: ModoBloqueo;
  desde: string;
  hasta: string;
  alcance: 'todo' | 'grupos';
  grupos: string[];
}

/**
 * Bloqueos de periodos contables, etapa 2: la operación (periodo_bloqueo_gestion.lib.php de
 * integros; API bloqueosconf: preview, crear, reabrir, rebloquear, cancelar-programado, verificar,
 * saldos y documentos) y los trabajos que integros dejaba al cron (programados, reaperturas
 * vencidas y verificación diaria). Los permisos los exige el controlador.
 *
 * Mientras un bloqueo está vigente tiene filas en llx_integros_periodo_bloqueo_rango, que son las
 * que leen los controles del libro contable; reabrir las borra y rebloquear las vuelve a crear con
 * una foto nueva. Las horas se guardan con el reloj de la base (como integros) y se muestran en
 * hora local.
 *
 * Corrige integros:
 *  - La hora programada se guardaba tal cual la escribía el usuario (hora local) en una columna
 *    que se compara con el reloj de la base (UTC): el bloqueo se ejecutaba 5 horas antes.
 *  - El cruce con otro bloqueo se revisaba fuera de la transacción: dos cierres simultáneos del
 *    mismo periodo podían quedar los dos. Ahora toda escritura va con un candado y se vuelve a
 *    revisar adentro.
 *  - Un programado que choca con otro bloqueo anotaba "no ejecutado" en la bitácora cada 15
 *    minutos; ahora solo cuando cambia el motivo (como ya hacía con la revisión).
 *  - La vista previa aceptaba grupos que no existen; ahora solo los conocidos.
 *  - El cron de integros nunca corrió en este servidor: los programados no se ejecutaban y las
 *    reaperturas no se volvían a bloquear solas. Ahora lo hace TrabajosBloqueosService.
 */
@Injectable()
export class OperacionBloqueosService {
  private readonly logger = new Logger(OperacionBloqueosService.name);

  constructor(
    private readonly repositorio: BloqueosPeriodosRepositorio,
    private readonly revision: RevisionCierreService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  /* ---------- Lectura del pedido ---------- */

  private pedido(cuerpo: unknown, modoPorDefecto: ModoBloqueo | null): Pedido {
    const c = objeto(cuerpo);
    const modo = (MODOS_BLOQUEO as readonly string[]).includes(texto(c.modo))
      ? (texto(c.modo) as ModoBloqueo)
      : modoPorDefecto;
    if (!modo) throw error('Elige si vas a bloquear por mes, por rango o todo hasta una fecha.');
    if (modo === 'periodo13') {
      const h = texto(c.hasta).trim().slice(0, 10);
      if (!fechaValida(h)) throw error('Elige el año que vas a cerrar.');
      const anio = h.slice(0, 4);
      return { modo, desde: `${anio}-01-01`, hasta: `${anio}-12-31`, alcance: 'todo', grupos: [] };
    }
    const p = normalizarPeriodo(modo, texto(c.desde), texto(c.hasta));
    if (!p) throw error(MSG_FECHAS);
    const alcance = c.alcance === 'grupos' ? 'grupos' : 'todo';
    const pedidos = Array.isArray(c.grupos) ? c.grupos.map(texto) : [];
    const grupos =
      alcance === 'grupos' ? Object.keys(GRUPOS_BLOQUEO).filter((g) => pedidos.includes(g)) : [];
    if (alcance === 'grupos' && grupos.length === 0) throw error(MSG_GRUPOS);
    return { modo, ...p, alcance, grupos };
  }

  private alcanceLibro(b: {
    modo: string;
    desde: string;
    hasta: string;
    alcance: string;
    grupos: readonly string[];
  }): AlcanceLibro {
    return {
      entidad: ENTIDAD,
      modo: b.modo,
      desde: b.desde,
      hasta: b.hasta,
      docTypes: b.alcance === 'grupos' ? docTypesDeGrupos(b.grupos) : null,
    };
  }

  /** Vista previa antes de bloquear: totales del periodo y revisión de pendientes (postPreview). */
  async previsualizar(cuerpo: unknown): Promise<VistaPrevia> {
    const p = this.pedido(cuerpo, 'mes');
    const [totales, revision] = await Promise.all([
      this.repositorio.totalesLibro(this.alcanceLibro(p)),
      this.revision.revisarBloqueo(p),
    ]);
    return {
      desde: p.desde,
      hasta: p.hasta,
      periodo: describirBloqueo(p),
      totales,
      revision,
      resumen: resumenRevision(revision),
    };
  }

  /* ---------- Crear ---------- */

  /** Bloqueo vigente o programado que se cruza (integrosPeriodoBloqueoQueSeCruza); grupos null = todo. */
  private async cruce(
    tx: LegacyEjecutor,
    desde: string,
    hasta: string,
    grupos: readonly string[] | null,
    excluirId = 0,
    periodo13 = false,
  ) {
    const candidatos = await this.repositorio.candidatosCruce(
      tx,
      ENTIDAD,
      desde,
      hasta,
      excluirId,
      periodo13,
    );
    return (
      candidatos.find(
        (b) => grupos === null || b.alcance === 'todo' || b.grupos.some((g) => grupos.includes(g)),
      ) ?? null
    );
  }

  /** Bloqueo vigente o programado que cubre el periodo en todo el libro (para la simulación y el cierre automático). */
  async bloqueoQueCubre(
    desde: string,
    hasta: string,
  ): Promise<{ estado: number; desde: string; hasta: string } | null> {
    const b = await this.transacciones.ejecutar((tx) => this.cruce(tx, desde, hasta, null));
    return b ? { estado: b.estado, desde: b.desde, hasta: b.hasta } : null;
  }

  private mensajeCruce(b: { estado: number; desde: string; hasta: string }): string {
    const programado = b.estado === ESTADO_BLOQUEO.programado;
    return (
      (programado
        ? 'Ya hay un bloqueo programado que cubre '
        : 'Ya hay un bloqueo vigente que cubre ') +
      describirRango(b.desde, b.hasta) +
      (programado
        ? '. Cancela esa programación o elige otro periodo.'
        : '. Reábrelo o elige otro periodo.')
    );
  }

  private async revisarCruces(
    tx: LegacyEjecutor,
    tramos: Array<[string, string]>,
    grupos: readonly string[] | null,
  ): Promise<void> {
    for (const [d, h] of tramos) {
      const choque = await this.cruce(tx, d, h, grupos);
      if (choque) throw error(this.mensajeCruce(choque));
    }
  }

  /**
   * Crea uno o varios bloqueos (integrosPeriodoCrearBloqueo). En modo mes, uno por mes, cada uno
   * con su foto para poder reabrirlo por separado. Con hora programada queda en estado 2 y el
   * trabajo periódico lo ejecuta a esa hora.
   */
  async crear(
    actor: UsuarioAutenticado | null,
    cuerpo: unknown,
  ): Promise<{ mensaje: string; ids: number[] }> {
    const c = objeto(cuerpo);
    const p = this.pedido(cuerpo, null);
    // El cierre automático no tiene usuario: las columnas que lo exigen quedan en 0
    const idUsuario = actor?.id ?? USUARIO_SISTEMA;
    const motivo = texto(c.motivo).trim();
    if (p.modo === 'periodo13') {
      if (!actor) throw error('El periodo 13 solo lo cierra una persona.');
      return this.crearPeriodo13(actor, p.hasta, motivo);
    }
    if (motivo === '') {
      throw error('Escribe el motivo del bloqueo (por ejemplo, "Cierre contable de septiembre").');
    }
    let programada: Date | null = null;
    if (texto(c.programada).trim() !== '') {
      programada = leerHoraLocal(texto(c.programada));
      if (!programada) throw error('Revisa la fecha y hora en que se debe bloquear.');
      if (programada.getTime() <= this.reloj.ahora().getTime()) {
        throw error('Esa fecha y hora ya pasó: bloquea de una vez o elige un momento futuro.');
      }
    }
    const tramos = tramosBloqueo(p.modo, p.desde, p.hasta);
    const grupos = p.alcance === 'todo' ? null : p.grupos;

    // Primero los cruces (mismo orden de mensajes que integros); se repiten dentro del candado.
    await this.transacciones.ejecutar((tx) => this.revisarCruces(tx, tramos, grupos));
    // Los pendientes contables impiden el cierre; un programado se revisa al ejecutarse.
    let revision: Revision | null = null;
    if (!programada) {
      revision = await this.revision.revisarCierre(p.desde, p.hasta, grupos);
      if (!revision.puede_cerrar) throw error(resumenRevision(revision), { revision });
    }
    const { ahora, desfase } = await this.repositorio.relojBase();
    const cuando = programada ? fechaHoraCorta(formatearFechaHora(programada)) : '';

    const ids = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      await this.revisarCruces(tx, tramos, grupos);
      const creados: number[] = [];
      for (const [desde, hasta] of tramos) {
        const id = await this.repositorio.insertar(tx, {
          entidad: ENTIDAD,
          modo: p.modo,
          desde,
          hasta,
          alcance: p.alcance,
          estado: programada ? ESTADO_BLOQUEO.programado : ESTADO_BLOQUEO.bloqueado,
          motivo,
          idUsuario,
          programada: programada ? instanteAHoraBase(programada, desfase) : null,
          grupos: p.grupos,
        });
        if (programada) {
          await this.anotar(
            tx,
            id,
            'programado',
            `Se bloqueará el ${cuando}. ${motivo}`,
            actor?.id ?? null,
          );
        } else {
          const b = { ...p, id, entidad: ENTIDAD, desde, hasta };
          await this.repositorio.tomarFoto(tx, id, this.alcanceLibro(b), idUsuario, 'bloqueo');
          await this.repositorio.crearRangos(tx, b, this.tiposRango(b));
          await this.guardarRevision(tx, id, revision, ahora);
          await this.anotar(tx, id, 'bloqueo', motivo, actor?.id ?? null);
        }
        creados.push(id);
      }
      return creados;
    });

    if (programada) {
      return {
        mensaje: `${ids.length > 1 ? `Se programaron ${ids.length} meses` : 'Bloqueo programado'} para el ${cuando}.`,
        ids,
      };
    }
    return {
      mensaje: ids.length > 1 ? `Se bloquearon ${ids.length} meses.` : 'Periodo bloqueado.',
      ids,
    };
  }

  /** Cierra el periodo 13 (cierre anual) del año: sin programar ni grupos. */
  private async crearPeriodo13(
    actor: UsuarioAutenticado,
    hasta: string,
    motivo: string,
  ): Promise<{ mensaje: string; ids: number[] }> {
    if (motivo === '') {
      throw error('Escribe el motivo del bloqueo (por ejemplo, "Cierre anual de 2026").');
    }
    const anio = hasta.slice(0, 4);
    const desde = `${anio}-01-01`;
    const yaCerrado = (tx: LegacyEjecutor) => this.cruce(tx, desde, hasta, null, 0, true);
    if (await this.transacciones.ejecutar(yaCerrado)) {
      throw error(`El periodo 13 de ${anio} ya está cerrado.`);
    }
    const revision = await this.revision.revisarPeriodo13(Number(anio));
    if (!revision.puede_cerrar) throw error(resumenRevision(revision), { revision });
    const { ahora } = await this.repositorio.relojBase();
    const id = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      if (await yaCerrado(tx)) throw error(`El periodo 13 de ${anio} ya está cerrado.`);
      const b = {
        modo: 'periodo13',
        desde,
        hasta,
        alcance: 'todo',
        grupos: [] as string[],
        entidad: ENTIDAD,
      };
      const nuevo = await this.repositorio.insertar(tx, {
        ...b,
        estado: ESTADO_BLOQUEO.bloqueado,
        motivo,
        idUsuario: actor.id,
        programada: null,
      });
      await this.repositorio.tomarFoto(tx, nuevo, this.alcanceLibro(b), actor.id, 'bloqueo');
      await this.repositorio.crearRangos(tx, { ...b, id: nuevo }, this.tiposRango(b));
      await this.guardarRevision(tx, nuevo, revision, ahora);
      await this.anotar(tx, nuevo, 'bloqueo', motivo, actor.id);
      return nuevo;
    });
    return { mensaje: `Periodo 13 de ${anio} cerrado.`, ids: [id] };
  }

  /** doc_type de los rangos: cierre anual, uno por tipo de los grupos, o NULL (libro completo). */
  private tiposRango(b: {
    modo: string;
    alcance: string;
    grupos: readonly string[];
  }): Array<string | null> {
    if (b.modo === 'periodo13') return [TIPO_CIERRE_ANUAL];
    return b.alcance === 'grupos' ? docTypesDeGrupos(b.grupos) : [null];
  }

  private async guardarRevision(
    tx: LegacyEjecutor,
    id: number,
    revision: Revision | null,
    fecha: string,
  ): Promise<void> {
    if (revision === null) return;
    await this.repositorio.guardarRevision(tx, id, JSON.stringify({ fecha, revision }));
  }

  private anotar(
    tx: LegacyEjecutor,
    id: number,
    accion: string,
    detalle: string,
    idUsuario: number | null,
  ): Promise<void> {
    return this.repositorio.registrar(tx, {
      entidad: ENTIDAD,
      idBloqueo: id,
      accion,
      idUsuario,
      origen: ORIGEN,
      detalle,
    });
  }

  /** Carga el bloqueo con la fila bloqueada; 404 si no existe. */
  private async cargar(tx: LegacyEjecutor, id: number): Promise<BloqueoGestion> {
    const b = await this.repositorio.cargar(id, ENTIDAD, tx);
    if (!b) throw new NotFoundException({ error: 'Ese bloqueo no existe.' });
    return b;
  }

  /* ---------- Programados ---------- */

  /**
   * Ejecuta un programado cuya hora llegó (integrosPeriodoActivarProgramado). Con pendientes o con
   * otro bloqueo encima queda programado y se intenta en la siguiente vuelta; el motivo se anota
   * una sola vez mientras no cambie.
   */
  async activarProgramado(id: number): Promise<boolean> {
    const previo = await this.repositorio.cargar(id, ENTIDAD);
    if (!previo || previo.estado !== ESTADO_BLOQUEO.programado) return false;
    const revision = await this.revision.revisarBloqueo(previo);
    const { ahora } = await this.repositorio.relojBase();
    const fallo = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const b = await this.cargar(tx, id);
      if (b.estado !== ESTADO_BLOQUEO.programado) return null;
      const grupos = b.alcance === 'todo' ? null : b.grupos;
      const choque = await this.cruce(tx, b.desde, b.hasta, grupos, b.id);
      const motivo = choque
        ? `Ya había un bloqueo que cubre ${describirRango(choque.desde, choque.hasta)}.`
        : !revision.puede_cerrar
          ? resumenRevision(revision)
          : null;
      if (motivo !== null) {
        const ultima = await this.repositorio.ultimaBitacora(b.id);
        if (ultima?.accion !== 'programado_fallido' || ultima.detalle !== motivo) {
          await this.anotar(tx, b.id, 'programado_fallido', motivo, null);
        }
        return motivo;
      }
      await this.repositorio.tomarFoto(
        tx,
        b.id,
        this.alcanceLibro(b),
        b.idUsuarioBloqueo,
        'bloqueo',
      );
      await this.repositorio.activar(tx, b.id);
      await this.repositorio.crearRangos(tx, b, this.tiposRango(b));
      await this.guardarRevision(tx, b.id, revision, ahora);
      await this.anotar(tx, b.id, 'bloqueo', `Bloqueo programado ejecutado. ${b.motivo}`, null);
      return null;
    });
    if (fallo) this.logger.warn({ idBloqueo: id, motivo: fallo }, 'Bloqueo programado pospuesto');
    return fallo === null;
  }

  /** Cancela un programado que aún no se ha ejecutado (queda en estado 3 para el historial). */
  async cancelarProgramado(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    const motivo = texto(objeto(cuerpo).motivo).trim();
    await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const b = await this.cargar(tx, id);
      if (b.estado !== ESTADO_BLOQUEO.programado) throw error('Ese bloqueo no está programado.');
      await this.repositorio.cancelarProgramado(tx, b.id);
      await this.anotar(
        tx,
        b.id,
        'programado_cancelado',
        motivo !== '' ? motivo : 'Programación cancelada.',
        actor.id,
      );
    });
    return { mensaje: 'Programación cancelada.' };
  }

  /* ---------- Reabrir y rebloquear ---------- */

  /**
   * Reabre un bloqueo por unas horas (integrosPeriodoReabrir): quita sus rangos y anota quién, por
   * qué y hasta cuándo. Al vencer, el trabajo periódico lo vuelve a bloquear.
   */
  async reabrir(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    const c = objeto(cuerpo);
    const motivo = texto(c.motivo).trim();
    const horas = typeof c.horas === 'number' ? c.horas : Number(texto(c.horas) || 0);
    const max = maxHorasReapertura(
      (await this.constantes.valores(['INTEGROS_BLOQUEO_REAPERTURA_MAX_HORAS'])).get(
        'INTEGROS_BLOQUEO_REAPERTURA_MAX_HORAS',
      ),
    );
    await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const b = await this.cargar(tx, id);
      if (b.estado !== ESTADO_BLOQUEO.bloqueado) throw error('Ese periodo no está bloqueado.');
      if (motivo === '') throw error('Escribe por qué reabres el periodo; queda en el historial.');
      // Un mes del año con cierre anual: primero se reabre el periodo 13 y se anula la nota de cierre
      if (b.modo !== 'periodo13') {
        const anios = await this.repositorio.aniosConPeriodo13(
          ENTIDAD,
          Math.max(1901, Number(b.desde.slice(0, 4))),
          Number(b.hasta.slice(0, 4)),
        );
        if (anios.length) {
          throw error(
            `El año ${anios[0]} ya tiene el cierre anual (periodo 13) cerrado. Para corregir un mes, primero reabre el periodo 13` +
              ' y anula la nota de cierre fiscal; después reabre el mes, corrige y vuelve a generar el cierre.',
          );
        }
      }
      // Vencimiento obligatorio y con tope: la reapertura no puede quedar abierta indefinidamente
      if (!Number.isFinite(horas) || horas <= 0) {
        throw error('Elige en cuánto tiempo se vuelve a bloquear el periodo.');
      }
      if (horas > max) {
        throw error(
          `Una reapertura puede durar máximo ${max} h. Si necesitas más tiempo, al vencer pide otra reapertura con su motivo.`,
        );
      }
      await this.repositorio.reabrir(tx, b.id, actor.id, motivo, Math.round(horas * 3600));
      await this.anotar(tx, b.id, 'reapertura', `${motivo} (vence en ${horas} h)`, actor.id);
    });
    return { mensaje: `Periodo reabierto. Se volverá a bloquear solo en ${horas} h.` };
  }

  /**
   * Vuelve a bloquear un periodo reabierto con una foto nueva y la compara con la anterior
   * (integrosPeriodoRebloquear). actor null = el trabajo periódico, al vencer la reapertura.
   */
  async rebloquear(
    actor: UsuarioAutenticado | null,
    id: number,
  ): Promise<{ mensaje: string; diferencias: Diferencias<DiferenciaDocumento> | null }> {
    const previo = await this.repositorio.cargar(id, ENTIDAD);
    if (!previo) throw new NotFoundException({ error: 'Ese bloqueo no existe.' });
    const revision =
      previo.estado === ESTADO_BLOQUEO.reabierto
        ? await this.revision.revisarBloqueo(previo)
        : null;
    const { ahora } = await this.repositorio.relojBase();
    const dif = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const b = await this.cargar(tx, id);
      if (b.estado !== ESTADO_BLOQUEO.reabierto || !revision) {
        throw error('Ese periodo no está reabierto.');
      }
      const idUsuario = actor?.id ?? b.idUsuarioReapertura ?? b.idUsuarioBloqueo;
      const fotoNueva = await this.repositorio.tomarFoto(
        tx,
        b.id,
        this.alcanceLibro(b),
        idUsuario,
        'rebloqueo',
      );
      await this.repositorio.rebloquear(tx, b.id);
      await this.repositorio.crearRangos(tx, b, this.tiposRango(b));
      await this.guardarRevision(tx, b.id, revision, ahora);
      const d = b.fotoVigente
        ? comparar(
            await this.repositorio.documentosFoto(b.fotoVigente, tx),
            await this.repositorio.documentosFoto(fotoNueva, tx),
          )
        : null;
      await this.anotar(
        tx,
        b.id,
        'rebloqueo',
        (actor ? '' : 'Rebloqueo automático al vencer la reapertura. ') +
          (d ? resumenDiferencias(d) : 'Sin foto anterior para comparar.'),
        actor?.id ?? null,
      );
      return d;
    });
    return {
      mensaje: `Periodo bloqueado de nuevo.${dif ? ` ${resumenDiferencias(dif)}` : ''}`,
      diferencias: dif,
    };
  }

  /* ---------- Verificación, saldos y documentos ---------- */

  /**
   * Compara la foto vigente con el libro actual (integrosPeriodoVerificar): guarda el resultado
   * (1 igual, 2 con diferencias) y lo anota en la bitácora solo cuando cambia.
   */
  async verificar(
    actor: UsuarioAutenticado | null,
    id: number,
  ): Promise<{ igual: boolean; mensaje: string; diferencias: Diferencias<DiferenciaDocumento> }> {
    return this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const b = await this.cargar(tx, id);
      if (!b.fotoVigente) throw error('Ese bloqueo no tiene foto para comparar.');
      const d = comparar(
        await this.repositorio.documentosFoto(b.fotoVigente, tx),
        await this.repositorio.documentosLibro(this.alcanceLibro(b), tx),
      );
      const igual = !d.cambiados.length && !d.nuevos.length && !d.eliminados.length;
      const estado = igual ? 1 : 2;
      await this.repositorio.marcarVerificacion(tx, b.id, estado);
      if (b.verificacion !== estado) {
        await this.anotar(
          tx,
          b.id,
          igual ? 'verificacion_ok' : 'verificacion_diferencias',
          resumenDiferencias(d),
          actor?.id ?? null,
        );
      }
      return { igual, mensaje: resumenDiferencias(d), diferencias: d };
    });
  }

  /** Saldos por cuenta: foto vigente contra el libro actual (integrosPeriodoSaldosFotoVsActual). */
  async saldos(id: number): Promise<SaldoFotoVsActual[]> {
    const b = await this.repositorio.cargar(id, ENTIDAD);
    if (!b) throw new NotFoundException({ error: 'Ese bloqueo no existe.' });
    if (!b.fotoVigente) return [];
    const [foto, libro] = await Promise.all([
      this.repositorio.saldosFoto(b.fotoVigente),
      this.repositorio.saldosLibro(this.alcanceLibro(b)),
    ]);
    const cuentas = new Map<string, SaldoFotoVsActual>();
    const fila = (cuenta: string): SaldoFotoVsActual => {
      let f = cuentas.get(cuenta);
      if (!f) {
        f = {
          cuenta,
          debitoFoto: '0',
          creditoFoto: '0',
          debitoActual: '0',
          creditoActual: '0',
          diferencia: '0',
        };
        cuentas.set(cuenta, f);
      }
      return f;
    };
    for (const s of foto)
      Object.assign(fila(s.cuenta), { debitoFoto: s.debito, creditoFoto: s.credito });
    for (const s of libro) {
      Object.assign(fila(s.cuenta), { debitoActual: s.debito, creditoActual: s.credito });
    }
    const d = (x: string) => Decimal.desdeTexto(x);
    for (const f of cuentas.values()) {
      f.diferencia = d(f.debitoActual)
        .restar(d(f.creditoActual))
        .restar(d(f.debitoFoto).restar(d(f.creditoFoto)))
        .redondear(2)
        .toString();
    }
    // ksort(SORT_STRING) de PHP: orden por bytes
    return [...cuentas.values()].sort((a, b) =>
      a.cuenta < b.cuenta ? -1 : a.cuenta > b.cuenta ? 1 : 0,
    );
  }

  /** Documentos que cambiaron, aparecieron o desaparecieron desde la foto (getDocumentos). */
  async documentos(id: number): Promise<Array<DiferenciaDocumento & { cambio: string }>> {
    const b = await this.repositorio.cargar(id, ENTIDAD);
    if (!b) throw new NotFoundException({ error: 'Ese bloqueo no existe.' });
    if (!b.fotoVigente) return [];
    const d = comparar(
      await this.repositorio.documentosFoto(b.fotoVigente),
      await this.repositorio.documentosLibro(this.alcanceLibro(b)),
    );
    return [
      ...d.cambiados.map((f) => ({ ...f, cambio: 'Cambiado' })),
      ...d.nuevos.map((f) => ({ ...f, cambio: 'Nuevo' })),
      ...d.eliminados.map((f) => ({ ...f, cambio: 'Eliminado' })),
    ];
  }

  /* ---------- Trabajos periódicos (los cron de integros) ---------- */

  /** Ejecuta los programados cuya hora llegó. Devuelve cuántos no se pudieron ejecutar. */
  async ejecutarProgramados(): Promise<number> {
    let errores = 0;
    for (const id of await this.repositorio.programadosVencidos(ENTIDAD)) {
      errores += (await this.intentar(() => this.activarProgramado(id), id)) ? 0 : 1;
    }
    return errores;
  }

  /** Vuelve a bloquear las reaperturas vencidas. Devuelve cuántas fallaron. */
  async rebloquearVencidos(): Promise<number> {
    let errores = 0;
    for (const id of await this.repositorio.reaperturasVencidas(ENTIDAD)) {
      errores += (await this.intentar(async () => (await this.rebloquear(null, id), true), id))
        ? 0
        : 1;
    }
    return errores;
  }

  /** Verifica todos los bloqueos vigentes. Devuelve cuántos tienen diferencias. */
  async verificarTodos(): Promise<number> {
    let conDiferencias = 0;
    for (const id of await this.repositorio.vigentes(ENTIDAD)) {
      const igual = await this.intentar(async () => (await this.verificar(null, id)).igual, id);
      conDiferencias += igual ? 0 : 1;
    }
    return conDiferencias;
  }

  /** Un bloqueo que falla no detiene a los demás. */
  private async intentar(trabajo: () => Promise<boolean>, id: number): Promise<boolean> {
    try {
      return await trabajo();
    } catch (err) {
      this.logger.error({ err, idBloqueo: id }, 'Falló un trabajo de bloqueos de periodos');
      return false;
    }
  }
}

/**
 * Diferencias por documento entre dos fotos, o una foto y el libro (integrosPeriodoCompararFotos):
 * cambiado si la huella es distinta, nuevo o eliminado si solo está en un lado.
 */
export function comparar(
  antes: DocumentoFoto[],
  despues: DocumentoFoto[],
): Diferencias<DiferenciaDocumento> {
  const clave = (d: DocumentoFoto) => `${d.docType}|${d.pieceNum}`;
  const a = new Map(antes.map((d) => [clave(d), d]));
  const b = new Map(despues.map((d) => [clave(d), d]));
  const fila = (
    x: DocumentoFoto | undefined,
    y: DocumentoFoto | undefined,
  ): DiferenciaDocumento => {
    const base = (x ?? y) as DocumentoFoto;
    return {
      docType: base.docType,
      tipo: nombreTipo(base.docType),
      numero: base.pieceNum,
      ref: base.docRef,
      debitoAntes: x ? x.debito : null,
      creditoAntes: x ? x.credito : null,
      debitoDespues: y ? y.debito : null,
      creditoDespues: y ? y.credito : null,
    };
  };
  const d: Diferencias<DiferenciaDocumento> = { cambiados: [], nuevos: [], eliminados: [] };
  for (const [k, x] of a) {
    const y = b.get(k);
    if (!y) d.eliminados.push(fila(x, undefined));
    else if (y.hash !== x.hash) d.cambiados.push(fila(x, y));
  }
  for (const [k, y] of b) if (!a.has(k)) d.nuevos.push(fila(undefined, y));
  return d;
}
