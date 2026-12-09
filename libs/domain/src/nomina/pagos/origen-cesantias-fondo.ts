import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { LegacyTx } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import { refCesantia } from '../cesantias/cesantias.js';
import { CesantiasRepositorio } from '../cesantias/cesantias.repositorio.js';
import { aPesos, CERO } from '../prestaciones/index.js';
import { decimalDe } from '../vacaciones/vacaciones.js';
import { cuentasCesantias, lineasCesantiasFondo } from './lineas-pago.js';
import {
  type DocumentosPago,
  type EntradaPago,
  type OrigenPagoNomina,
  type PagoVigente,
  type PlanPago,
  pesos,
} from './pagos-nomina.js';
import { EGRESO_VIGENTE, PagosNominaRepositorio } from './pagos-nomina.repositorio.js';

/**
 * Pago de las cesantías al fondo (api_cesantias registrarEgresoCesantias l.485): el egreso va a
 * nombre del fondo de cesantías del empleado y sus líneas (pasivo y ajuste contra el gasto) a
 * nombre del empleado. El valor es el de la cesantía registrada, nunca el del navegador.
 * Corrige Dolibarr: el PHP no tenía forma de anular este pago; aquí se anula por la reversa del
 * motor de egresos (docs/pendientes-equipo.md).
 */
@Injectable()
export class OrigenCesantiasFondo implements OrigenPagoNomina {
  readonly origen = 'cesantias-fondo' as const;
  readonly conNota = false;
  readonly mensajeAnulado = 'Pago al fondo anulado: la cesantía vuelve a quedar pendiente de pago.';

  constructor(
    private readonly cesantias: CesantiasRepositorio,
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
    throw new ConflictException({ error: mensaje });
  }

  private async cesantia(tx: LegacyTx, actor: UsuarioAutenticado, id: number) {
    if (!(await this.cesantias.conEgreso(tx))) {
      throw new ConflictException({
        error:
          'Falta reinicializar el módulo Nómina (la columna de egreso de las cesantías no existe).',
      });
    }
    const c = await this.repo.cesantiaParaPago(tx, id, actor.entity);
    if (!c) throw new NotFoundException({ error: 'La cesantía no existe.' });
    return c;
  }

  async preparar(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    id: number,
    _entrada: EntradaPago,
  ): Promise<PlanPago> {
    // 1. La cesantía, bloqueada, y si ya tiene egreso vigente.
    const c = await this.cesantia(tx, actor, id);
    const ref = refCesantia(id);
    if (c.idEgreso > 0 && c.estadoEgreso === EGRESO_VIGENTE) {
      throw new ConflictException({
        error: `Esta cesantía ya tiene un egreso validado (${c.refEgreso ?? `ID: ${c.idEgreso}`}).`,
      });
    }
    const neto = aPesos(decimalDe(c.valor));
    if (!neto.mayorQue(CERO)) {
      throw new ConflictException({ error: `${ref} no tiene valor de cesantías a pagar.` });
    }
    if (!(await this.repo.lineasEgresoConTercero(tx))) {
      throw new ConflictException({
        error:
          'Falta actualizar el módulo Integros para registrar el pago de cesantías al fondo. Pide al administrador que lo reinicie.',
      });
    }

    // 2. Cuentas del rol: pasivo (clase 2) y ajuste contra el gasto.
    const [consolidadas, cesantias] = await Promise.all([
      this.repo.cuentasConceptoEmpleado(tx, c.idUsuario, 'cesantias_consolidadas'),
      this.repo.cuentasConceptoEmpleado(tx, c.idUsuario, 'cesantias'),
    ]);
    const cuentas = cuentasCesantias({
      consolidadasDebito: consolidadas?.debito ?? '',
      consolidadasCredito: consolidadas?.credito ?? '',
      cesantiasCredito: cesantias?.credito ?? '',
      cesantiasDebito: cesantias?.debito ?? '',
    });
    if (cuentas.pasivo === '') {
      await this.errorCuenta(
        tx,
        c.idUsuario,
        'No se encontró la cuenta de pasivo de las cesantías del empleado (la deuda con él que este pago cancela). ' +
          `Se toma la cuenta débito del concepto "Cesantías consolidadas" (${consolidadas?.debito || 'sin configurar'}) ` +
          `o, si no es de pasivo, la cuenta crédito del concepto "Cesantías" (${cesantias?.credito || 'sin configurar'}), ` +
          'y ninguna es de clase 2. Configura una de las dos con la cuenta de cesantías por pagar (clase 2) en la configuración contable de Nómina.',
      );
    }

    // 3. Fondo del empleado: a su nombre va el egreso.
    if (c.idFondo <= 0) {
      throw new ConflictException({
        error: c.fondo
          ? `El fondo de cesantías "${c.fondo}" no tiene un tercero relacionado; relaciónalo en la configuración de seguridad social de Nómina.`
          : 'El empleado no tiene fondo de cesantías asignado; asígnalo en su ficha.',
      });
    }

    // 4. Lo provisionado a nombre del empleado hasta el corte (sin anulados) y el ajuste.
    const corte = c.fecha ?? `${c.anio}-12-31`;
    const saldo = aPesos(
      Decimal.desdeTexto(
        await this.repo.saldoPasivoCesantias(tx, cuentas.pasivo, c.idUsuario, corte),
      ),
    );
    const provision = saldo.mayorQue(CERO) ? saldo : CERO;
    if (provision.restar(neto).absoluto().mayorQue(CERO) && cuentas.ajuste === '') {
      await this.errorCuenta(
        tx,
        c.idUsuario,
        `Lo provisionado (${pesos(provision)}) y lo que se consigna (${pesos(neto)}) no coinciden y no hay cuenta para el ajuste: configura la cuenta crédito del concepto "Cesantías consolidadas" o la cuenta débito del concepto "Cesantías" en la configuración contable de Nómina.`,
      );
    }
    const observacion = `Pago Cesantías ${c.anio} - ${ref}`;
    return {
      neto,
      tercero: { tipo: 2, id: c.idFondo },
      observacion,
      nota: null,
      lineasEgreso: lineasCesantiasFondo({
        provision,
        neto,
        cuentaPasivo: cuentas.pasivo,
        cuentaAjuste: cuentas.ajuste,
        idUsuario: c.idUsuario,
        centroCostos: consolidadas?.centroCostos ?? cesantias?.centroCostos ?? null,
        observacion,
      }),
      avisos: [],
    };
  }

  async vincular(
    tx: LegacyTx,
    _actor: UsuarioAutenticado,
    id: number,
    _plan: PlanPago,
    docs: DocumentosPago,
  ): Promise<void> {
    await this.repo.vincularCesantia(tx, id, docs.idEgreso);
  }

  async vigente(tx: LegacyTx, actor: UsuarioAutenticado, id: number): Promise<PagoVigente> {
    const c = await this.cesantia(tx, actor, id);
    if (!(c.idEgreso > 0 && c.estadoEgreso === EGRESO_VIGENTE)) {
      throw new ConflictException({ error: 'Esta cesantía no tiene un pago al fondo vigente.' });
    }
    return { idEgreso: c.idEgreso, idNota: null, avisos: [] };
  }
}
