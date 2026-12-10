import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyTx, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { CANDADO_EGRESOS, MotorEgresosService } from '@erp/domain/compras';
import { ConstantesService } from '@erp/domain/configuracion';
import { CANDADO_RECIBOS, MotorRecibosCajaService } from '@erp/domain/facturacion';
import { DeduccionesProgramadasService, type EstadoDeduccion } from '@erp/domain/nomina';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type BancoViatico,
  PAGO_ANULADO,
  PagosViaticoRepositorio,
  type ViaticoParaPago,
} from './pagos-viatico.repositorio.js';
import { ViaticosRepositorio } from './viaticos.repositorio.js';
import { permisoViatico, pesosViatico, type TienePermisoViatico } from './viaticos.service.js';

const APROBADO = 2;
const DESEMBOLSADO = 3;
const LEGALIZADO = 4;
const CUENTA_ANTICIPO = 'GASTOSVIATICOS_CUENTA_ANTICIPO';
const CUENTA_EXCESO = 'GASTOSVIATICOS_CUENTA_EXCESO';
const CUENTA_CXC = 'GASTOSVIATICOS_CUENTA_CXC';
/** Origen para el registro de periodos cerrados. */
const ORIGEN = 'gastosviaticos';
const MSG_REINIT =
  'Falta reinicializar el módulo Gastos y viáticos para legalizar con nota contable y cerrar el saldo con el empleado.';
/**
 * El ERP actual no anula el desembolso si el asiento del egreso cae en un periodo cerrado
 * (integrosPeriodoValidarDocumento en anularDesembolso).
 */
export const MSG_DESEMBOLSO_PERIODO_CERRADO =
  'El egreso del desembolso está contabilizado en un periodo cerrado: no se puede anular el desembolso. Pide reabrir el periodo o registra el ajuste con una nota contable.';

const ESQUEMA = z.object({
  fecha: z
    .string({ error: 'La fecha no es válida.' })
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha no es válida.')
    .refine((f) => {
      const d = new Date(`${f}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
    }, 'La fecha no es válida.'),
  medios: z
    .array(
      z.object({
        idCuenta: z.coerce.number().int().min(0),
        valor: z.preprocess(
          (v) => (typeof v === 'number' && Number.isInteger(v) ? String(v) : v),
          z
            .string({ error: 'Cada valor debe ir en pesos, sin decimales.' })
            .trim()
            .regex(/^\d{0,12}$/, 'Cada valor debe ir en pesos, sin decimales.'),
        ),
      }),
      { error: 'Elige al menos un medio de pago con valor.' },
    )
    .max(10, 'Máximo 10 medios de pago.'),
});

export interface EntradaPagoViatico {
  fecha: string;
  medios: Array<{ idCuenta: number; valor: string }>;
}

/** Fecha y medios de pago; quita los medios sin cuenta o sin valor (normalizarMetodos). */
export function leerPagoViatico(cuerpo: unknown): EntradaPagoViatico {
  const r = ESQUEMA.safeParse(cuerpo ?? {});
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
  }
  const medios = r.data.medios
    .map((m) => ({ idCuenta: m.idCuenta, valor: m.valor.replace(/^0+(?=\d)/, '') }))
    .filter((m) => m.idCuenta > 0 && m.valor !== '' && BigInt(m.valor) > 0n);
  if (medios.length === 0) {
    throw new BadRequestException({ error: 'Elige al menos un medio de pago con valor.' });
  }
  return { fecha: r.data.fecha, medios };
}

/** '…' como dol_trunc($texto, $tamano): solo si pasa del tamaño más 3. */
export function truncarComoDolibarr(texto: string, tamano: number): string {
  const c = [...texto];
  return c.length > tamano + 3 ? `${c.slice(0, tamano).join('')}…` : texto;
}

export interface PagoViaticoHecho {
  mensaje: string;
  idDoc: number;
  ref: string;
}

/**
 * Desembolso del viático y pago de lo que el empleado gastó de más, y sus anulaciones
 * (ViaticosContabilidad: desembolsar, anularDesembolso, pagarExceso y anularExceso), y el
 * reintegro del saldo con recibo de caja (generarReintegro y anularReintegro). El egreso
 * libre (tipo 3, a nombre del solicitante) lo registra, valida y anula el motor de egresos dentro
 * de la misma transacción que cambia el viático y deja el historial.
 *
 * Corrige gastosviaticos:
 *  - la hora de entrega del dinero era la UTC del servidor: ahora es la de Colombia;
 *  - los medios de pago debían sumar el monto con media peseta de tolerancia y aceptaban
 *    centavos: ahora en pesos y exacto (las columnas de monto son enteras);
 *  - un segundo clic o dos personas a la vez podían desembolsar dos veces (la revisión del
 *    egreso vigente iba fuera de la transacción): ahora el viático se bloquea y se revisa dentro;
 *  - el viático de otra entidad se podía desembolsar o anular.
 */
@Injectable()
export class PagosViaticoService {
  constructor(
    private readonly repo: PagosViaticoRepositorio,
    private readonly viaticos: ViaticosRepositorio,
    private readonly motor: MotorEgresosService,
    private readonly recibos: MotorRecibosCajaService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly deducciones: DeduccionesProgramadasService,
  ) {}

  private puede(actor: UsuarioAutenticado, tiene: TienePermisoViatico, clave: string): boolean {
    return actor.admin || tiene(permisoViatico(clave));
  }

  private exigir(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    clave: string,
    texto: string,
  ): void {
    if (!this.puede(actor, tiene, clave)) {
      throw new ForbiddenException({ error: `No tienes permiso para ${texto}.` });
    }
  }

  /** El viático de la entidad y que el actor pueda trabajar con él (motivoSinAcceso). */
  private async viatico(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    id: number,
    cols: Set<string>,
    tx?: LegacyTx,
  ): Promise<ViaticoParaPago> {
    const v = await this.repo.viatico(id, actor.entity, cols, tx);
    if (!v) throw new NotFoundException({ error: 'El viático no existe.' });
    if (!this.puede(actor, tiene, 'ver_todos_viaticos') && v.idSolicitante !== actor.id) {
      throw new ForbiddenException({ error: 'Solo puedes trabajar con tus propios viáticos.' });
    }
    return v;
  }

  /** Cuenta configurada, existente, activa y de movimiento (cuentaConfigurada). */
  private async cuenta(constante: string, uso: string): Promise<string> {
    const codigo = ((await this.constantes.valores([constante])).get(constante) ?? '').trim();
    const error = (e: string) => new ConflictException({ error: e });
    if (!codigo) {
      throw error(`Falta configurar la cuenta de ${uso} en la configuración de Gastos y viáticos.`);
    }
    const c = await this.viaticos.cuenta(codigo);
    if (!c) {
      throw error(`La cuenta ${codigo} configurada para ${uso} no existe en el plan de cuentas.`);
    }
    if (!c.activa) throw error(`La cuenta ${codigo} configurada para ${uso} está inactiva.`);
    if (c.hijas > 0) {
      throw error(
        `La cuenta ${codigo} configurada para ${uso} tiene subcuentas: elige una cuenta de movimiento.`,
      );
    }
    return c.codigo;
  }

  private async vigente(tipo: 0 | 1, id: number | null, tx?: LegacyTx): Promise<string | null> {
    if (id === null) return null;
    const p = await this.repo.pago(tipo, id, tx);
    return p && p.estado !== PAGO_ANULADO ? p.ref : null;
  }

  /** Fecha no futura, no anterior a `desde` y medios que suman exactamente `monto`. */
  private revisarPago(
    e: EntradaPagoViatico,
    monto: string,
    desde: { fecha: string | null; texto: string },
    textoMonto: string,
    prefijoFecha: string,
  ): void {
    const hoy = formatearFechaHora(this.reloj.ahora()).slice(0, 10);
    if (e.fecha > hoy) {
      throw new BadRequestException({ error: `${prefijoFecha} no puede ser futura.` });
    }
    const dia = desde.fecha?.slice(0, 10) ?? null;
    if (dia && e.fecha < dia) {
      const [a, m, d] = dia.split('-');
      throw new BadRequestException({
        error: `${prefijoFecha} no puede ser anterior ${desde.texto} (${d}/${m}/${a}).`,
      });
    }
    const suma = e.medios.reduce((s, m) => s + BigInt(m.valor), 0n);
    if (suma !== BigInt(monto)) {
      throw new BadRequestException({
        error: `Los medios de pago suman ${pesosViatico(suma.toString())} y ${textoMonto} es ${pesosViatico(monto)}.`,
      });
    }
  }

  /** Bancos para pagar (mediosPago): abiertos y con cuenta contable. */
  async bancos(actor: UsuarioAutenticado, tiene: TienePermisoViatico): Promise<BancoViatico[]> {
    this.exigir(actor, tiene, 'desembolsar_viatico', 'desembolsar viáticos');
    return this.repo.bancos(actor.entity);
  }

  /** Revisiones del desembolso que no dependen del cuerpo (también dentro de la transacción). */
  private async revisarDesembolso(v: ViaticoParaPago, tx?: LegacyTx): Promise<void> {
    const c = (e: string) => new ConflictException({ error: e });
    if (v.estado !== APROBADO) {
      throw c(`Solo se desembolsa un viático aprobado; ${v.ref} no lo está.`);
    }
    if (!(BigInt(v.montoAprobado) > 0n)) throw c('El viático no tiene monto aprobado.');
    if (!v.solicitanteExiste) {
      throw c('El solicitante del viático no existe: corrígelo antes de desembolsar.');
    }
    if (await this.vigente(1, v.idEgreso, tx)) throw c(`${v.ref} ya tiene un egreso vigente.`);
  }

  /**
   * Desembolsa un viático aprobado: egreso libre validado (débito a anticipos de viáticos, crédito
   * a los bancos) y el viático en Desembolsado. Todo o nada.
   */
  async desembolsar(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
    tiene: TienePermisoViatico,
  ): Promise<PagoViaticoHecho> {
    this.exigir(actor, tiene, 'desembolsar_viatico', 'desembolsar viáticos');
    const cols = await this.viaticos.columnas();
    const antes = await this.viatico(actor, tiene, id, cols);
    await this.revisarDesembolso(antes);
    const e = leerPagoViatico(cuerpo);
    this.revisarPago(
      e,
      antes.montoAprobado,
      { fecha: antes.fechaAprobacion, texto: 'a la aprobación' },
      'el monto aprobado',
      'La fecha del desembolso',
    );
    const cuenta = await this.cuenta(CUENTA_ANTICIPO, 'anticipos de viáticos');
    const previo = await this.motor.previo(actor, e.fecha, ORIGEN);

    return this.transacciones.ejecutarConBloqueos([CANDADO_EGRESOS], async (tx) => {
      const v = await this.viatico(actor, tiene, id, cols, tx);
      await this.revisarDesembolso(v, tx);
      if (v.montoAprobado !== antes.montoAprobado) {
        throw new ConflictException({
          error: `El monto aprobado de ${v.ref} cambió: vuelve a abrir el viático.`,
        });
      }
      const monto = Decimal.desdeTexto(v.montoAprobado);
      const eg = await this.motor.registrarLibreEnTx(
        tx,
        actor,
        {
          tipoTercero: 3,
          idTercero: v.idSolicitante,
          fecha: e.fecha,
          observacion:
            `Desembolso del viático ${v.ref}` +
            (v.descripcion ? ` - ${truncarComoDolibarr(v.descripcion, 180)}` : ''),
          medios: e.medios,
          lineas: [
            {
              cuenta,
              detalle: `Anticipo viático ${v.ref}`,
              descripcion: `Anticipo viático ${v.ref} - ${v.solicitante}`,
              debito: monto,
              credito: Decimal.CERO,
            },
          ],
          origen: ORIGEN,
        },
        previo,
      );
      const ahora = formatearFechaHora(this.reloj.ahora());
      if (!(await this.repo.desembolsar(tx, v.id, eg.idEgreso, `${e.fecha} ${ahora.slice(11)}`))) {
        throw new ConflictException({
          error: `Solo se desembolsa un viático aprobado; ${v.ref} no lo está.`,
        });
      }
      await this.repo.historial(tx, {
        entity: actor.entity,
        idViatico: v.id,
        fecha: ahora,
        idUsuario: actor.id,
        accion: 'desembolso',
        detalle: `Desembolso por ${pesosViatico(v.montoAprobado)} con el egreso ${eg.ref}`,
        tipoDoc: 'egreso',
        idDoc: eg.idEgreso,
      });
      return {
        mensaje: `Viático desembolsado. Se generó y validó el egreso ${eg.ref}.`,
        idDoc: eg.idEgreso,
        ref: eg.ref,
      };
    });
  }

  /**
   * Anula el desembolso: anula el egreso (con su asiento y el banco) y el viático vuelve a
   * Aprobado. No con gastos registrados ni con recibo de reintegro.
   */
  async anularDesembolso(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoViatico,
  ): Promise<{ mensaje: string }> {
    this.exigir(actor, tiene, 'anular_desembolso_viatico', 'anular desembolsos de viáticos');
    const cols = await this.viaticos.columnas();
    await this.viatico(actor, tiene, id, cols);
    return this.transacciones.ejecutarConBloqueos([CANDADO_EGRESOS], async (tx) => {
      const v = await this.viatico(actor, tiene, id, cols, tx);
      const c = (e: string) => new ConflictException({ error: e });
      if (v.estado !== DESEMBOLSADO) {
        throw c(`Solo se anula el desembolso de un viático desembolsado; ${v.ref} no lo está.`);
      }
      if (v.cantGastos > 0) {
        throw c(
          `${v.ref} ya tiene ${v.cantGastos} gasto(s) registrado(s): elimínalos antes de anular el desembolso.`,
        );
      }
      if (await this.vigente(0, v.idReciboReintegro, tx)) {
        throw c(`${v.ref} tiene recibo de reintegro: anúlalo antes de anular el desembolso.`);
      }
      let ref = '';
      if (v.idEgreso !== null && (await this.vigente(1, v.idEgreso, tx))) {
        const r = await this.motor.anularEnTx(tx, actor, v.idEgreso, {
          tipos: [2, 3],
          soloPeriodoAbierto: MSG_DESEMBOLSO_PERIODO_CERRADO,
          origen: ORIGEN,
        });
        ref = r.ref;
      }
      if (!(await this.repo.anularDesembolso(tx, v.id))) {
        throw c(`Solo se anula el desembolso de un viático desembolsado; ${v.ref} no lo está.`);
      }
      await this.repo.historial(tx, {
        entity: actor.entity,
        idViatico: v.id,
        fecha: formatearFechaHora(this.reloj.ahora()),
        idUsuario: actor.id,
        accion: 'anula_desembolso',
        detalle:
          ref !== ''
            ? `Anuló el desembolso y el egreso ${ref}`
            : 'Anuló el desembolso (el egreso ya no estaba vigente)',
        tipoDoc: 'egreso',
        idDoc: v.idEgreso,
      });
      return {
        mensaje:
          ref !== ''
            ? `Desembolso anulado: el egreso ${ref} quedó anulado y el viático volvió a Aprobado.`
            : 'Desembolso anulado: el viático volvió a Aprobado.',
      };
    });
  }

  /** Revisiones del pago del exceso; devuelve lo que gastó de más (en pesos). */
  private async revisarExceso(v: ViaticoParaPago, tx?: LegacyTx): Promise<string> {
    const c = (e: string) => new ConflictException({ error: e });
    if (v.estado !== LEGALIZADO) {
      throw c('El exceso se paga con el viático legalizado (ahí se registra lo que se le debe).');
    }
    if (await this.vigente(1, v.idEgresoComplemento, tx)) {
      throw c(`${v.ref} ya tiene el egreso del exceso.`);
    }
    const exceso = BigInt(v.gastado) - BigInt(v.montoAprobado);
    if (exceso <= 0n) throw c('El empleado no gastó más de lo aprobado.');
    return exceso.toString();
  }

  /**
   * Paga al empleado lo que gastó de más: egreso libre validado (débito a la cuenta por pagar al
   * empleado, crédito a los bancos), amarrado al viático legalizado.
   */
  async pagarExceso(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
    tiene: TienePermisoViatico,
  ): Promise<PagoViaticoHecho> {
    this.exigir(actor, tiene, 'desembolsar_viatico', 'pagar excesos');
    const cols = await this.viaticos.columnas();
    if (!cols.has('fk_egreso_complemento')) throw new ConflictException({ error: MSG_REINIT });
    const antes = await this.viatico(actor, tiene, id, cols);
    const exceso = await this.revisarExceso(antes);
    const e = leerPagoViatico(cuerpo);
    this.revisarPago(
      e,
      exceso,
      { fecha: antes.fechaEntrega, texto: 'al desembolso' },
      'el valor',
      'La fecha',
    );
    const cuenta = await this.cuenta(CUENTA_EXCESO, 'cuenta por pagar al empleado');
    const previo = await this.motor.previo(actor, e.fecha, ORIGEN);

    return this.transacciones.ejecutarConBloqueos([CANDADO_EGRESOS], async (tx) => {
      const v = await this.viatico(actor, tiene, id, cols, tx);
      if ((await this.revisarExceso(v, tx)) !== exceso) {
        throw new ConflictException({
          error: `Los gastos de ${v.ref} cambiaron: vuelve a abrir el viático.`,
        });
      }
      const observacion = `Pago del exceso del viático ${v.ref}`;
      const eg = await this.motor.registrarLibreEnTx(
        tx,
        actor,
        {
          tipoTercero: 3,
          idTercero: v.idSolicitante,
          fecha: e.fecha,
          observacion,
          medios: e.medios,
          lineas: [
            {
              cuenta,
              detalle: `Exceso viático ${v.ref}`,
              descripcion: `Pago del exceso del viático ${v.ref} - ${v.solicitante}`,
              debito: Decimal.desdeTexto(exceso),
              credito: Decimal.CERO,
            },
          ],
          origen: ORIGEN,
        },
        previo,
      );
      await this.repo.fijarComplemento(tx, v.id, eg.idEgreso);
      await this.repo.historial(tx, {
        entity: actor.entity,
        idViatico: v.id,
        fecha: formatearFechaHora(this.reloj.ahora()),
        idUsuario: actor.id,
        accion: 'pago_exceso',
        detalle: `${observacion}: ${eg.ref} por ${pesosViatico(exceso)}`,
        tipoDoc: 'egreso_complemento',
        idDoc: eg.idEgreso,
      });
      return {
        mensaje: `Se generó y validó el egreso ${eg.ref} por ${pesosViatico(exceso)}.`,
        idDoc: eg.idEgreso,
        ref: eg.ref,
      };
    });
  }

  /** Anula el egreso del exceso (con su asiento); la deuda con el empleado vuelve a quedar pendiente. */
  async anularExceso(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoViatico,
  ): Promise<{ mensaje: string }> {
    this.exigir(actor, tiene, 'anular_desembolso_viatico', 'anular pagos de exceso');
    const cols = await this.viaticos.columnas();
    if (!cols.has('fk_egreso_complemento')) throw new ConflictException({ error: MSG_REINIT });
    await this.viatico(actor, tiene, id, cols);
    return this.transacciones.ejecutarConBloqueos([CANDADO_EGRESOS], async (tx) => {
      const v = await this.viatico(actor, tiene, id, cols, tx);
      const idPago = v.idEgresoComplemento;
      if (idPago === null || !(await this.vigente(1, idPago, tx))) {
        throw new ConflictException({ error: `${v.ref} no tiene el egreso del exceso vigente.` });
      }
      const r = await this.motor.anularEnTx(tx, actor, idPago, { tipos: [3], origen: ORIGEN });
      await this.repo.fijarComplemento(tx, v.id, null);
      await this.repo.historial(tx, {
        entity: actor.entity,
        idViatico: v.id,
        fecha: formatearFechaHora(this.reloj.ahora()),
        idUsuario: actor.id,
        accion: 'anula_pago_exceso',
        detalle: `Anuló el egreso del exceso ${r.ref}`,
        tipoDoc: 'egreso_complemento',
        idDoc: idPago,
      });
      return { mensaje: `El egreso del exceso ${r.ref} quedó anulado.` };
    });
  }
  /**
   * Revisiones del reintegro; devuelve el saldo que el empleado devuelve (en pesos), descontado lo
   * que ya pagó por nómina, y el cobro por nómina vigente (si lo hay, el recibo paga el resto).
   */
  private async revisarReintegro(
    v: ViaticoParaPago,
    tx: LegacyTx,
  ): Promise<{ saldo: string; cobro: EstadoDeduccion | null }> {
    const c = (e: string) => new ConflictException({ error: e });
    if (v.estado !== LEGALIZADO) {
      throw c('Primero legaliza el viático: ahí queda el saldo que el empleado debe.');
    }
    if (await this.vigente(0, v.idReciboReintegro, tx)) {
      throw c(`${v.ref} ya tiene recibo de reintegro.`);
    }
    const ded =
      v.idDeduccionNomina !== null ? await this.deducciones.estado(tx, v.idDeduccionNomina) : null;
    let saldo = Decimal.desdeTexto(v.montoAprobado).restar(Decimal.desdeTexto(v.gastado));
    if (ded) saldo = saldo.restar(ded.aplicado);
    saldo = saldo.redondear(0);
    if (!saldo.mayorQue(Decimal.CERO)) throw c('No hay saldo por cobrar al empleado.');
    return { saldo: saldo.toString(), cobro: ded?.activa ? ded : null };
  }

  /**
   * Recibo de caja por el saldo que el empleado devuelve: débito a los bancos, crédito a la cuenta
   * por cobrar (o a anticipos si el viático se legalizó antes de la nota contable). Viático
   * legalizado.
   */
  async reintegro(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
    tiene: TienePermisoViatico,
  ): Promise<PagoViaticoHecho> {
    this.exigir(actor, tiene, 'desembolsar_viatico', 'registrar reintegros');
    const cols = await this.viaticos.columnas();
    if (!cols.has('fk_deduccion_nomina')) throw new ConflictException({ error: MSG_REINIT });
    const antes = await this.viatico(actor, tiene, id, cols);
    const { saldo } = await this.transacciones.ejecutar(async (tx) =>
      this.revisarReintegro(await this.viatico(actor, tiene, id, cols, tx), tx),
    );
    const e = leerPagoViatico(cuerpo);
    this.revisarPago(
      e,
      saldo,
      { fecha: antes.fechaEntrega, texto: 'al desembolso' },
      'el valor',
      'La fecha',
    );
    const cuenta =
      antes.idNotaLegalizacion !== null
        ? await this.cuenta(CUENTA_CXC, 'cuenta por cobrar al empleado')
        : await this.cuenta(CUENTA_ANTICIPO, 'anticipos de viáticos');
    const previo = await this.recibos.previo(actor, e.fecha, ORIGEN);

    return this.transacciones.ejecutarConBloqueos([CANDADO_RECIBOS], async (tx) => {
      const v = await this.viatico(actor, tiene, id, cols, tx);
      const { saldo: ahoraSaldo, cobro } = await this.revisarReintegro(v, tx);
      if (ahoraSaldo !== saldo) {
        throw new ConflictException({
          error: `Los gastos de ${v.ref} cambiaron: vuelve a abrir el viático.`,
        });
      }
      if ((v.idNotaLegalizacion !== null) !== (antes.idNotaLegalizacion !== null)) {
        throw new ConflictException({
          error: `La legalización de ${v.ref} cambió: vuelve a abrir el viático.`,
        });
      }
      const observacion = cobro
        ? `Pago del resto del saldo del viático ${v.ref}`
        : `Reintegro del saldo del viático ${v.ref}`;
      const rc = await this.recibos.registrarLibreEnTx(
        tx,
        actor,
        {
          idUsuarioTercero: v.idSolicitante,
          fecha: e.fecha,
          observacion,
          medios: e.medios,
          lineas: [
            {
              cuenta,
              detalle: `Reintegro viático ${v.ref}`,
              descripcion: `Reintegro viático ${v.ref} - ${v.solicitante}`,
              debito: Decimal.CERO,
              credito: Decimal.desdeTexto(saldo),
            },
          ],
          origen: ORIGEN,
        },
        previo,
      );
      await this.repo.fijarReintegro(tx, v.id, rc.idRecibo);
      await this.repo.historial(tx, {
        entity: actor.entity,
        idViatico: v.id,
        fecha: formatearFechaHora(this.reloj.ahora()),
        idUsuario: actor.id,
        accion: 'reintegro',
        detalle: `${observacion}: ${rc.ref} por ${pesosViatico(saldo)}`,
        tipoDoc: 'recibo',
        idDoc: rc.idRecibo,
      });
      if (cobro) {
        // El empleado pagó el resto: se quitan de nómina las cuotas que faltaban.
        const quitadas = await this.deducciones.quitarPendientes(tx, cobro);
        await this.repo.historial(tx, {
          entity: actor.entity,
          idViatico: v.id,
          fecha: formatearFechaHora(this.reloj.ahora()),
          idUsuario: actor.id,
          accion: 'cierra_cobro_nomina',
          detalle: `Pagó el resto con el recibo ${rc.ref}: se quitaron ${quitadas} cuota(s) pendientes de nómina`,
          tipoDoc: 'deduccion_nomina',
          idDoc: cobro.id,
        });
        return {
          mensaje:
            `El empleado pagó el resto: se generó y validó el recibo ${rc.ref} por ${pesosViatico(saldo)} y se quitaron de nómina las cuotas que faltaban.` +
            (cobro.cuotas.some((q) => q.estado === 'en_borrador')
              ? ' Hay una nómina en borrador que ya traía una cuota: vuelve a guardarla para que no la descuente.'
              : ''),
          idDoc: rc.idRecibo,
          ref: rc.ref,
        };
      }
      return {
        mensaje: `Se generó y validó el recibo de reintegro ${rc.ref} por ${pesosViatico(saldo)}.`,
        idDoc: rc.idRecibo,
        ref: rc.ref,
      };
    });
  }

  /** Anula el recibo de reintegro (y su asiento); el saldo vuelve a quedar pendiente. */
  async anularReintegro(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoViatico,
  ): Promise<{ mensaje: string }> {
    this.exigir(actor, tiene, 'anular_desembolso_viatico', 'anular reintegros');
    const cols = await this.viaticos.columnas();
    if (!cols.has('fk_deduccion_nomina')) throw new ConflictException({ error: MSG_REINIT });
    await this.viatico(actor, tiene, id, cols);
    return this.transacciones.ejecutarConBloqueos([CANDADO_RECIBOS], async (tx) => {
      const v = await this.viatico(actor, tiene, id, cols, tx);
      const idPago = v.idReciboReintegro;
      if (idPago === null || !(await this.vigente(0, idPago, tx))) {
        throw new ConflictException({
          error: `${v.ref} no tiene el recibo de reintegro vigente.`,
        });
      }
      const r = await this.recibos.anularEnTx(tx, actor, idPago, ORIGEN);
      await this.repo.fijarReintegro(tx, v.id, null);
      await this.repo.historial(tx, {
        entity: actor.entity,
        idViatico: v.id,
        fecha: formatearFechaHora(this.reloj.ahora()),
        idUsuario: actor.id,
        accion: 'anula_reintegro',
        detalle: `Anuló el recibo de reintegro ${r.ref}`,
        tipoDoc: 'recibo',
        idDoc: idPago,
      });
      return { mensaje: `El recibo de reintegro ${r.ref} quedó anulado.` };
    });
  }
}
