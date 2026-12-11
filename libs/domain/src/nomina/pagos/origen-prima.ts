import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { LegacyTx } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import { aPesos, CERO, rangoSemestre, type Semestre } from '../prestaciones/index.js';
import { refPrima } from '../primas/primas.js';
import { PrimasRepositorio } from '../primas/primas.repositorio.js';
import { lineasPagoPrima } from './lineas-pago.js';
import type {
  DocumentosPago,
  EntradaPago,
  OrigenPagoNomina,
  PagoVigente,
  PlanPago,
} from './pagos-nomina.js';
import { EGRESO_VIGENTE, PagosNominaRepositorio } from './pagos-nomina.repositorio.js';

/**
 * Pago con egreso de la prima creada en "Crear Primas" y sin pagar (api_primas registrarEgresoPrima,
 * 31d7b63; en la pantalla, Primas › Anticipos › Pagar con egreso). Paga la prima completa menos lo
 * anticipado en el semestre, con nota de causación (provisión del empleado hasta el valor a pagar y
 * el faltante al gasto, contra salarios por pagar) y egreso del neto a nombre del empleado.
 *
 * - No paga dos veces: rechaza si la prima ya tiene egreso validado o si ya entró en una nómina del
 *   semestre (también en borrador). Con el egreso, la nómina ya no la toma (`primasSinPagar`).
 * - El valor sale de la prima guardada; el neto del navegador se ignora (Corrige Dolibarr: el PHP
 *   aceptaba `totalNeto` con ±1 de diferencia).
 * - El ERP clásico no deja anular este pago; aquí tampoco (decisión pendiente del equipo).
 */
@Injectable()
export class OrigenPrima implements OrigenPagoNomina {
  readonly origen = 'prima' as const;
  readonly conNota = true;
  readonly mensajeAnulado = 'Pago de la prima anulado.';

  constructor(
    private readonly primas: PrimasRepositorio,
    private readonly repo: PagosNominaRepositorio,
  ) {}

  /** nominaErrorCuentaRol: sin rol, decirlo; con rol, el mensaje propio del caso. */
  private async errorCuenta(tx: LegacyTx, idUsuario: number, mensaje: string): Promise<never> {
    const emp = await this.repo.empleadoRol(tx, idUsuario);
    if (!emp?.rol) {
      throw new ConflictException({
        error: `El empleado ${emp?.nombre || `#${idUsuario}`} no tiene Rol de nómina asignado; asígnalo en su ficha de usuario.`,
        sin_rol: true,
        fk_user: idUsuario,
      });
    }
    throw new ConflictException({
      error: mensaje.replace('{rol}', emp.nombreRol ?? `#${emp.rol}`),
    });
  }

  async preparar(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    id: number,
    _entrada: EntradaPago,
  ): Promise<PlanPago> {
    // 1. La prima, bloqueada: dos pagos a la vez de la misma prima esperan aquí.
    const p = await this.repo.primaParaPago(tx, id, actor.entity);
    if (!p)
      throw new NotFoundException({ error: 'La prima no existe o no corresponde al empleado.' });
    const ref = refPrima(p.id);
    if (p.idEgreso > 0 && p.estadoEgreso === EGRESO_VIGENTE) {
      throw new ConflictException({
        error: `Esta prima ya tiene un egreso validado (${p.refEgreso ?? `ID: ${p.idEgreso}`}).`,
      });
    }
    const semestre: Semestre = p.semestre === 1 ? 1 : 2;

    // 2. Saldo a pagar: la prima menos lo pagado por anticipado en el semestre.
    const anticipado = aPesos(
      (await this.primas.anticiposVigentes(p.anio, semestre, [p.idUsuario], tx)).get(p.idUsuario) ??
        CERO,
    );
    const saldo = aPesos(Decimal.desdeValorPhp(p.valor)).restar(anticipado);
    const neto = saldo.mayorQue(CERO) ? saldo : CERO;
    if (!neto.mayorQue(CERO)) {
      throw new ConflictException({
        error: `${ref} no tiene saldo por pagar: lo anticipado en el semestre ya la cubre.`,
      });
    }

    // 3. No pagar dos veces: la prima que ya entró en una nómina del semestre (también borrador).
    const { desde, hasta } = rangoSemestre(p.anio, semestre);
    if ((await this.repo.nominasConPrima(tx, p.idUsuario, desde, hasta)) > 0) {
      throw new ConflictException({
        error: 'Esta prima ya está incluida en una nómina del semestre: se paga allí.',
      });
    }

    // 4. Cuentas del rol. Provisión: crédito de "Prima" (donde la nómina la acumula) y, si es otra
    // cuenta, débito de "Primas consolidadas". Gasto: débito de "Prima".
    const [prima, consolidadas, porPagar] = await Promise.all([
      this.repo.cuentasConceptoEmpleado(tx, p.idUsuario, 'prima'),
      this.repo.cuentasConceptoEmpleado(tx, p.idUsuario, 'primas_consolidadas'),
      this.repo.cuentasConceptoEmpleado(tx, p.idUsuario, 'salarios_por_pagar'),
    ]);
    const cuentasProv = [
      ...new Set([prima?.credito ?? '', consolidadas?.debito ?? ''].filter((c) => c !== '')),
    ];
    const centroCostos = prima ? prima.centroCostos : (consolidadas?.centroCostos ?? null);
    if (cuentasProv.length === 0) {
      await this.errorCuenta(
        tx,
        p.idUsuario,
        `El rol de nómina "{rol}" (de ${p.nombre}) no tiene cuenta crédito para el concepto "Prima"; configúrala en la configuración contable de Nómina.`,
      );
    }
    if (!prima?.debito) {
      throw new ConflictException({
        error:
          'Falta configurar en la contabilidad de nómina del rol del empleado: el concepto "Prima" (cuenta débito del gasto).',
      });
    }
    if (!porPagar?.credito) {
      throw new ConflictException({
        error:
          'Falta configurar en la contabilidad de nómina del rol del empleado: el concepto "Salarios por pagar" (cuenta crédito).',
      });
    }

    // 5. Provisión disponible del empleado en cada cuenta (al peso, como el PHP).
    const provisiones = [];
    for (const cuenta of cuentasProv) {
      const s = await this.repo.saldoProvisionEmpleado(tx, cuenta, p.idUsuario);
      provisiones.push({ cuenta, saldo: aPesos(Decimal.desdeValorPhp(s)) });
    }
    const observacion = `Pago Prima de Servicios - ${ref}`;
    const lineas = lineasPagoPrima({
      neto,
      provisiones,
      cuentaGasto: prima.debito,
      cuentaPorPagar: porPagar.credito,
      idUsuario: p.idUsuario,
      centroCostos,
      observacion,
    });
    return {
      neto,
      tercero: { tipo: 3, id: p.idUsuario },
      observacion,
      nota: {
        observacion: `Causación de pago prima de servicios - ${ref}`,
        lineas: lineas.nota,
      },
      lineasEgreso: lineas.egreso,
      avisos: [],
      detalle: { anticipado, provisionUsada: lineas.provisionUsada, gasto: lineas.gasto },
    };
  }

  async vincular(
    tx: LegacyTx,
    _actor: UsuarioAutenticado,
    id: number,
    _plan: PlanPago,
    docs: DocumentosPago,
  ): Promise<void> {
    await this.repo.vincularPrima(tx, id, docs.idEgreso, docs.idNota);
  }

  vigente(_tx: LegacyTx, _actor: UsuarioAutenticado, _id: number): Promise<PagoVigente> {
    // Como en el ERP clásico, el pago de la prima no se anula desde Nómina: con el egreso anulado la
    // prima seguiría marcada como pagada para la nómina (`primasSinPagar` mira fk_egreso).
    return Promise.reject(
      new ConflictException({
        error:
          'El pago con egreso de la prima no se anula desde Nómina. Si hace falta, pida a contabilidad que lo revise.',
      }),
    );
  }
}
