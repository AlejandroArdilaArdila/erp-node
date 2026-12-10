import { Injectable } from '@nestjs/common';
import type { LegacyEjecutor } from '@erp/database';
import {
  copiaParaClasico,
  type CuentaPagoEmpleado,
  type CuentaRrhh,
  resolverCuentaPago,
} from './cuenta-pago-empleado.js';
import { CuentaPagoEmpleadoRepositorio } from './cuenta-pago-empleado.repositorio.js';

/**
 * Punto único de la cuenta bancaria del empleado en nómina: su cuenta de RRHH y Banco (ver la regla
 * y el respaldo en cuenta-pago-empleado.ts). Todo lo que necesite el banco, el tipo o el número de
 * cuenta del empleado lo pide aquí, nunca a llx_user_extrafields.
 *
 * Mientras conviva el ERP clásico, `sincronizarClasico` copia la cuenta a
 * llx_user_extrafields.account_number / account_type dentro de la transacción de quien cambia las
 * cuentas (el liquidador PHP lee de ahí). Se quita cuando se apague (docs/pendientes-equipo.md).
 */
@Injectable()
export class CuentaPagoEmpleadoService {
  constructor(private readonly repositorio: CuentaPagoEmpleadoRepositorio) {}

  /** Cuenta de pago de varios empleados (todos los ids tienen entrada). */
  async deEmpleados(
    ids: readonly number[],
    ej: LegacyEjecutor = this.repositorio.ejecutorLectura(),
  ): Promise<Map<number, CuentaPagoEmpleado>> {
    const unicos = [...new Set(ids)];
    const [rrhh, clasicas] = await Promise.all([
      this.repositorio.cuentasRrhh(ej, unicos),
      this.repositorio.cuentasClasicas(ej, unicos),
    ]);
    return new Map(
      unicos.map((id) => [id, resolverCuentaPago(rrhh.get(id) ?? [], clasicas.get(id) ?? null)]),
    );
  }

  async deEmpleado(
    id: number,
    ej: LegacyEjecutor = this.repositorio.ejecutorLectura(),
  ): Promise<CuentaPagoEmpleado> {
    const m = await this.deEmpleados([id], ej);
    return m.get(id) ?? resolverCuentaPago([], null);
  }

  /** Cuenta de pago del empleado y todas sus cuentas de RRHH y Banco (por id). */
  async detalle(id: number): Promise<{ cuentaPago: CuentaPagoEmpleado; cuentas: CuentaRrhh[] }> {
    const ej = this.repositorio.ejecutorLectura();
    const [rrhh, clasicas] = await Promise.all([
      this.repositorio.cuentasRrhh(ej, [id]),
      this.repositorio.cuentasClasicas(ej, [id]),
    ]);
    const cuentas = rrhh.get(id) ?? [];
    return { cuentaPago: resolverCuentaPago(cuentas, clasicas.get(id) ?? null), cuentas };
  }

  /**
   * Compatibilidad con el ERP clásico: deja en llx_user_extrafields el número y el tipo de la
   * cuenta de RRHH y Banco que manda. Se llama dentro de la transacción que cambió las cuentas (con
   * el usuario ya bloqueado). Si el empleado no tiene cuenta en RRHH y Banco no toca nada.
   */
  async sincronizarClasico(tx: LegacyEjecutor, idUsuario: number): Promise<void> {
    const rrhh = await this.repositorio.cuentasRrhh(tx, [idUsuario]);
    const clasicas = await this.repositorio.cuentasClasicas(tx, [idUsuario]);
    const actual = clasicas.get(idUsuario) ?? null;
    const copia = copiaParaClasico(resolverCuentaPago(rrhh.get(idUsuario) ?? [], actual));
    if (!copia) return;
    if (actual && actual.numero === copia.numero && actual.tipo === copia.tipo) return;
    await this.repositorio.copiarAlClasico(tx, idUsuario, copia);
  }
}
