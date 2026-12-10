import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { LegacyTx } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { refVacacion } from '../novedades/novedades.js';
import { avisoBorrador, nominasEnBorrador } from '../vacaciones/vacaciones.js';
import { VacacionesRepositorio } from '../vacaciones/vacaciones.repositorio.js';
import {
  type CalculoAnticipoVacaciones,
  VacacionesService,
} from '../vacaciones/vacaciones.service.js';
import { lineasAnticipoVacaciones } from './lineas-pago.js';
import type {
  DocumentosPago,
  EntradaPago,
  OrigenPagoNomina,
  PagoVigente,
  PlanPago,
} from './pagos-nomina.js';
import { EGRESO_VIGENTE, PagosNominaRepositorio } from './pagos-nomina.repositorio.js';

/**
 * Pago anticipado de vacaciones (api_vacaciones registrarEgresoVacaciones l.878 y
 * anularAnticipoVacaciones l.1081): nota de causación + egreso del neto, a nombre del empleado.
 * El valor sale de la vacación guardada y se liquida en el servidor (VacacionesService); el neto
 * que mande el navegador se ignora (Corrige Dolibarr: el PHP confiaba en `totalNeto` ±1).
 */
@Injectable()
export class OrigenAnticipoVacaciones implements OrigenPagoNomina {
  readonly origen = 'anticipo-vacaciones' as const;
  readonly conNota = true;
  readonly mensajeAnulado =
    'Pago anticipado anulado: la vacación vuelve a quedar pendiente de pago.';

  constructor(
    private readonly vacaciones: VacacionesService,
    private readonly repoVacaciones: VacacionesRepositorio,
    private readonly repo: PagosNominaRepositorio,
  ) {}

  async preparar(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    id: number,
    entrada: EntradaPago,
  ): Promise<PlanPago> {
    const { egresos, pagos } = await this.repoVacaciones.tablasPago(tx);
    if (!egresos || !pagos || !(await this.repoVacaciones.columnasAnticipo(tx))) {
      throw new ConflictException({
        error: 'Falta reinicializar el módulo Nómina (tabla de pagos de vacaciones).',
      });
    }
    // 1. La vacación, bloqueada: dos pagos a la vez de la misma vacación esperan aquí.
    const v = await this.repoVacaciones.vacacion(tx, id, true);
    if (!v) throw new NotFoundException({ error: 'La vacación no existe.' });
    const ref = refVacacion(id);

    // 2. ¿Quién pagó primero? Egreso validado de antes de la tabla de pagos, anticipo vigente o
    // una nómina validada.
    if (v.fkEgreso > 0 && v.egresoEstado === EGRESO_VIGENTE) {
      const r = await this.repo.refEgreso(tx, v.fkEgreso);
      throw new ConflictException({
        error: `${ref} ya tiene un egreso validado (${r ?? `ID: ${v.fkEgreso}`}).`,
      });
    }
    const vigente = await this.repo.anticipoVigente(tx, id);
    if (vigente) {
      throw new ConflictException({
        error: `${ref} ya tiene un egreso validado (${vigente.refEgreso ?? `ID: ${vigente.idEgreso}`}).`,
      });
    }
    const pagosNomina = await this.repoVacaciones.pagosNomina(tx, id);
    const validada = pagosNomina.find((p) => p.status === 2);
    if (validada) {
      throw new ConflictException({
        error: `${ref} ya se pagó en la nómina validada ${validada.ref ?? ''} (${Number(validada.dias)} día(s)). No se puede pagar por anticipado.`,
      });
    }

    // 3. Liquidación en el servidor (también revisa la nómina validada solapada y las cuentas).
    const calculo = await this.vacaciones.calcularAnticipo(tx, actor, id, {
      retencion: entrada.retencion,
    });
    const { nota, egreso } = lineasAnticipoVacaciones(calculo, ref);
    const rango = `${v.inicio} a ${v.fin}`;
    const borrador = nominasEnBorrador(pagosNomina);
    return {
      neto: calculo.liquidacion.neto,
      tercero: { tipo: 3, id: v.idUsuario },
      observacion: `Pago anticipado de vacaciones - ${ref} (${rango})`,
      nota: {
        observacion: `Causación de vacaciones anticipadas - ${ref} (${rango})`,
        lineas: nota,
      },
      lineasEgreso: egreso,
      avisos: borrador.length
        ? [
            avisoBorrador(
              borrador,
              'incluye esta vacación: vuelve a guardarla para que no la pague otra vez.',
            ).trim(),
          ]
        : [],
      detalle: calculo,
    };
  }

  async vincular(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    id: number,
    plan: PlanPago,
    docs: DocumentosPago,
  ): Promise<void> {
    const c = plan.detalle as CalculoAnticipoVacaciones;
    const l = c.liquidacion;
    // El registro le dice a la nómina del disfrute que esta vacación ya se pagó (descuenta los días
    // sin volver a pagarlos) y a la nómina electrónica en qué mes se pagó.
    await this.repo.vincularVacacion(tx, id, docs.idEgreso);
    await this.repo.registrarPagoVacacion(tx, {
      idUsuarioCrea: actor.id,
      idVacacion: id,
      idUsuario: c.vacacion.idUsuario,
      idEgreso: docs.idEgreso,
      idNota: docs.idNota,
      fecha: docs.fecha,
      desde: c.vacacion.inicio,
      hasta: c.vacacion.fin,
      dias: c.vacacion.dias,
      valor: l.valor.toString(),
      provisionUsada: c.provisionUsada.toString(),
      gasto: c.gasto.toString(),
      salud: l.salud.toString(),
      pension: l.pension.toString(),
      fondoSolidaridad: l.fondoSolidaridad.toString(),
      retencion: l.retencion.toString(),
      neto: l.neto.toString(),
      aportePensionEmpresa: l.aportePensionEmpresa.toString(),
      aporteCaja: l.aporteCaja.toString(),
      diasDescanso: l.diasDescanso,
      valorDescanso: l.valorDescanso.toString(),
    });
  }

  async vigente(tx: LegacyTx, actor: UsuarioAutenticado, id: number): Promise<PagoVigente> {
    const v = await this.repoVacaciones.vacacion(tx, id, true);
    const emp = v ? await this.repoVacaciones.empleado(tx, v.idUsuario, actor.entity) : null;
    if (!v || !emp) throw new NotFoundException({ error: 'La vacación no existe.' });
    const anticipo = await this.repo.anticipoVigente(tx, id);
    if (!anticipo) {
      throw new ConflictException({
        error: 'Esta vacación no tiene un pago anticipado vigente.',
      });
    }
    // Solo bloquea la nómina validada que descontó días de vacaciones (sin pagarlos, porque estaban
    // anticipados). Una validada antes de crear la vacación pagó esos días como trabajados.
    const ref = await this.repo.nominaValidadaConVacaciones(tx, v.idUsuario, v.inicio, v.fin);
    if (ref) {
      throw new ConflictException({
        error: `No se puede anular: la nómina validada ${ref} ya descontó los días de esta vacación por estar pagada por anticipado.`,
      });
    }
    const borrador = nominasEnBorrador(await this.repoVacaciones.pagosNomina(tx, id));
    return {
      idEgreso: anticipo.idEgreso,
      idNota: anticipo.idNota,
      avisos: borrador.length
        ? [avisoBorrador(borrador, 'la incluye: vuelve a guardarla para que la pague.').trim()]
        : [],
    };
  }
}
