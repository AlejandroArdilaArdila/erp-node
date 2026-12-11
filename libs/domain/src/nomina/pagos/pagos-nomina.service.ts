import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyTx, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { CANDADO_EGRESOS, type LineaEgresoMotor, MotorEgresosService } from '@erp/domain/compras';
import {
  CANDADO_NOTAS,
  type LineaNota,
  NotasContablesService,
  NotasGeneradasService,
  type NumeracionNotas,
} from '@erp/domain/contabilidad';
import { formatearFecha, Reloj } from '@erp/shared';
import { OrigenAnticipoVacaciones } from './origen-anticipo-vacaciones.js';
import { OrigenCesantiasFondo } from './origen-cesantias-fondo.js';
import { OrigenPrima } from './origen-prima.js';
import {
  type DocumentosPago,
  errorMediosNeto,
  errorPlan,
  esOrigenPago,
  type LineaPago,
  leerEntradaPago,
  type OrigenPago,
  type OrigenPagoNomina,
  type PlanPago,
} from './pagos-nomina.js';

/**
 * Candados del orquestador, SIEMPRE en este orden: primero el consecutivo de egresos y después el
 * de notas contables (el orden de los demás procesos que toman ambos debe ser el mismo; ver
 * docs/nomina-pagos.md).
 */
export const CANDADOS_PAGOS_NOMINA = [CANDADO_EGRESOS, CANDADO_NOTAS] as const;

/** Origen para el registro de periodos cerrados. */
const ORIGEN_BLOQUEO = 'nomina-pagos';

/**
 * Decisión pendiente del equipo (docs/pendientes-equipo.md): con el periodo cerrado no se anula un
 * pago de nómina (ni por asiento contrario).
 */
export const MENSAJE_PERIODO_CERRADO =
  'El pago está contabilizado en un periodo cerrado: no se puede anular desde Nómina. Pida reabrir el periodo o registre el ajuste con una nota contable.';

export interface PagoNominaRegistrado {
  idEgreso: number;
  refEgreso: string;
  idNota: number | null;
  refNota: string | null;
  /** Neto pagado (recalculado en el servidor), en pesos como texto. */
  neto: string;
  mensaje: string;
}

export interface PagoNominaAnulado {
  idEgreso: number;
  refEgreso: string;
  idNota: number | null;
  mensaje: string;
}

/**
 * Orquestador único de los pagos de nómina: todo egreso de nómina pasa por aquí (fase 1: anticipo
 * de vacaciones y cesantías al fondo; docs/nomina-pagos.md).
 *
 * - El monto lo recalcula el servidor (el origen); los medios de pago deben sumar exactamente ese
 *   neto y cada cuenta bancaria debe tener cuenta contable.
 * - Idempotente por (origen, id): el origen bloquea su fila (FOR UPDATE) y rechaza si ya tiene un
 *   egreso vigente (estado 10); un segundo intento espera el candado y ve el primero.
 * - Nota contable + egreso + vínculo en UNA transacción, con los candados en orden fijo.
 * - Anular solo por la reversa del motor de egresos y de notas, y solo si el banco no está
 *   conciliado y el periodo está abierto.
 */
@Injectable()
export class PagosNominaService {
  private readonly origenes: ReadonlyMap<OrigenPago, OrigenPagoNomina>;

  constructor(
    vacaciones: OrigenAnticipoVacaciones,
    cesantias: OrigenCesantiasFondo,
    prima: OrigenPrima,
    private readonly motor: MotorEgresosService,
    private readonly generadas: NotasGeneradasService,
    private readonly notas: NotasContablesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {
    this.origenes = new Map<OrigenPago, OrigenPagoNomina>([
      [vacaciones.origen, vacaciones],
      [cesantias.origen, cesantias],
      [prima.origen, prima],
    ]);
  }

  private origen(nombre: string, id: number): OrigenPagoNomina {
    const o = esOrigenPago(nombre) ? this.origenes.get(nombre) : undefined;
    if (!o) throw new NotFoundException({ error: `Origen de pago desconocido: ${nombre}.` });
    if (!Number.isInteger(id) || id <= 0) {
      throw new BadRequestException({ error: 'Identificador inválido.' });
    }
    return o;
  }

  /** Registra el pago: nota de causación (si el origen la lleva), egreso y vínculo. */
  async pagar(
    actor: UsuarioAutenticado,
    nombreOrigen: string,
    id: number,
    cuerpo: unknown,
  ): Promise<PagoNominaRegistrado> {
    const o = this.origen(nombreOrigen, id);
    const entrada = leerEntradaPago(cuerpo, formatearFecha(this.reloj.ahora()));
    if ('error' in entrada) throw new BadRequestException({ error: entrada.error });

    // Fuera de la transacción: periodo abierto, máscaras de egresos y notas.
    const previo = await this.motor.previo(actor, entrada.fecha, ORIGEN_BLOQUEO);
    const numeracion = o.conNota
      ? await this.generadas.numeracion('registre el pago desde el ERP clásico')
      : null;
    const empresa = o.conNota ? await this.notas.empresa() : '';

    return this.transacciones.ejecutarConBloqueos(CANDADOS_PAGOS_NOMINA, async (tx) => {
      // 1. El origen bloquea su fila, revisa que no esté pagada y recalcula.
      const plan = await o.preparar(tx, actor, id, entrada);
      const errPlan = errorPlan(plan);
      if (errPlan) throw new ConflictException({ error: errPlan });
      // 2. Los medios suman exactamente el neto del servidor y sus bancos tienen cuenta contable.
      const errMedios = errorMediosNeto(entrada.medios, plan.neto);
      if (errMedios) throw new BadRequestException({ error: errMedios });
      await this.motor.cuentasDeMedios(
        tx,
        actor,
        entrada.medios.map((m) => m.idCuenta),
      );

      // 3. Nota de causación.
      let nota: { idNota: number; ref: string } | null = null;
      if (plan.nota) {
        nota = await this.generadas.crearValidada(tx, actor, {
          numeracion: numeracion as NumeracionNotas,
          fecha: entrada.fecha,
          observacion: plan.nota.observacion,
          lineas: await this.lineasNota(tx, plan.nota.lineas),
          // Sin máscara por tipo (la única que maneja la web) las causaciones quedan sin tipo,
          // como nominaTipoNotaCausacion del PHP.
          tipoNota: null,
          origen: ORIGEN_BLOQUEO,
          accion: 'registrar la causación del pago',
          empresa,
        });
      }

      // 4. Egreso del neto.
      const egreso = await this.motor.registrarLibreEnTx(
        tx,
        actor,
        {
          tipoTercero: plan.tercero.tipo,
          idTercero: plan.tercero.id,
          terceroSinRol: plan.tercero.tipo === 2,
          fecha: entrada.fecha,
          observacion: plan.observacion,
          medios: entrada.medios,
          lineas: plan.lineasEgreso.map((l) => lineaEgreso(l, plan)),
          origen: ORIGEN_BLOQUEO,
        },
        previo,
      );

      // 5. Vínculo con la fila origen.
      const docs: DocumentosPago = {
        idEgreso: egreso.idEgreso,
        refEgreso: egreso.ref,
        idNota: nota?.idNota ?? null,
        refNota: nota?.ref ?? null,
        fecha: entrada.fecha,
      };
      await o.vincular(tx, actor, id, plan, docs);
      return {
        idEgreso: docs.idEgreso,
        refEgreso: docs.refEgreso,
        idNota: docs.idNota,
        refNota: docs.refNota,
        neto: plan.neto.toString(),
        mensaje: [
          plan.nota
            ? 'Nota de causación y egreso generados con éxito.'
            : 'Egreso y asiento contable generados con éxito.',
          ...plan.avisos,
        ].join(' '),
      };
    });
  }

  /**
   * Anula el pago vigente del origen por la reversa del motor (egreso y nota de causación). No
   * cambia estados sueltos: el egreso anulado deja de contar y la fila vuelve a quedar pendiente.
   */
  async anular(
    actor: UsuarioAutenticado,
    nombreOrigen: string,
    id: number,
  ): Promise<PagoNominaAnulado> {
    const o = this.origen(nombreOrigen, id);
    return this.transacciones.ejecutarConBloqueos(CANDADOS_PAGOS_NOMINA, async (tx) => {
      const vigente = await o.vigente(tx, actor, id);
      const r = await this.motor.anularEnTx(tx, actor, vigente.idEgreso, {
        tipos: [3],
        soloPeriodoAbierto: MENSAJE_PERIODO_CERRADO,
        origen: ORIGEN_BLOQUEO,
      });
      if (vigente.idNota) {
        await this.notas.anularGenerada(
          tx,
          actor,
          vigente.idNota,
          ORIGEN_BLOQUEO,
          MENSAJE_PERIODO_CERRADO,
        );
      }
      return {
        idEgreso: r.idEgreso,
        refEgreso: r.ref,
        idNota: vigente.idNota,
        mensaje: [o.mensajeAnulado, ...vigente.avisos].join(' '),
      };
    });
  }

  /** Líneas de la nota con el nombre de su cuenta; cada cuenta existe, está activa y es hoja. */
  private async lineasNota(tx: LegacyTx, lineas: readonly LineaPago[]): Promise<LineaNota[]> {
    const puc = await this.motor.cuentasPuc(tx, [...new Set(lineas.map((l) => l.cuenta))]);
    return lineas.map((l, i) => {
      const c = puc.get(l.cuenta);
      // Corrige Dolibarr: guardarNotaContable no revisaba que la cuenta existiera ni fuera hoja.
      if (!c || !c.activa || !c.hoja) {
        throw new ConflictException({
          error: `Nota de causación, línea ${i + 1}: la cuenta ${l.cuenta || '(vacía)'} no existe en el plan de cuentas, está inactiva o tiene subcuentas.`,
        });
      }
      return {
        cuenta: c.codigo,
        nombreCuenta: c.nombre,
        tipoTercero: l.tercero.tipo,
        idTercero: l.tercero.tipo === 0 ? 0 : l.tercero.id,
        tercero: null,
        idCentroCostos: l.centroCostos,
        centroCostos: null,
        base: '0',
        detalle: l.detalle,
        descripcion: l.descripcion,
        debito: l.debito.toString(),
        credito: l.credito.toString(),
      };
    });
  }
}

/** Línea del egreso para el motor; el tercero propio solo si no es el del encabezado. */
function lineaEgreso(l: LineaPago, plan: PlanPago): LineaEgresoMotor {
  const propio =
    l.tercero.tipo !== 0 &&
    (l.tercero.tipo !== plan.tercero.tipo || l.tercero.id !== plan.tercero.id);
  return {
    cuenta: l.cuenta,
    detalle: l.detalle,
    descripcion: l.descripcion,
    debito: l.debito,
    credito: l.credito,
    centroCostos: l.centroCostos,
    ...(propio ? { tercero: { tipo: l.tercero.tipo as 2 | 3, id: l.tercero.id } } : {}),
  };
}
