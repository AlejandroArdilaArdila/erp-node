import { Injectable } from '@nestjs/common';
import { type LegacyEjecutor } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { type ProvisionFila } from '../prestaciones/index.js';
import { type EntidadMes } from './pagos-entidades.js';
import { type ConfigProvisiones } from './provisiones.js';
import { ResultadoRecalculo, type EsperadoMes } from './provisiones.tipos.js';
import { ProvisionesCalculoService } from './provisiones-calculo.service.js';
import { ProvisionesConsultaService } from './provisiones-consulta.service.js';
import { ProvisionesEntidadesService } from './provisiones-entidades.service.js';

/**
 * Provisiones mensuales del empleador (reemplaza api_provisiones, ProvisionesNomina,
 * ProvisionesPagosEntidades (lectura) y supplies / updateSupplies de api_nomina en
 * custom/nomina). Las fórmulas son las de `prestaciones` (provisionFila / provisionMes): la fila
 * APR-AAAA-MM se RECALCULA completa desde las nóminas del mes, igual que los asientos.
 *
 * Corrige Dolibarr:
 * - listProvisiones, stats y pagoEntidades no pedían permiso de lectura (o lo pedían con
 *   `pos->backend`); los filtros y el orden de la grilla se pegaban al SQL.
 * - recalcularMes calculaba lo esperado FUERA de la transacción y sin bloquear la fila del mes:
 *   dos recálculos a la vez (guardar y borrar nóminas del mismo mes) podían insertar dos filas
 *   APR. Ahora: candado por mes, la fila del mes con FOR UPDATE y todo en una transacción corta.
 * - `tms` y `datec` del historial con hora local (Reloj).
 * - Montos con Decimal (provisionFila); la fila se guarda al peso con provisionMes.
 *
 * Fachada que usan el controlador y los otros servicios: el cálculo y recálculo, las pantallas y
 * el pago a entidades (lectura) viven en sus servicios.
 */
@Injectable()
export class ProvisionesService {
  constructor(
    private readonly calculo: ProvisionesCalculoService,
    private readonly consulta: ProvisionesConsultaService,
    private readonly entidades: ProvisionesEntidadesService,
  ) {}

  esperado(
    ej: LegacyEjecutor,
    anio: number,
    mes: number,
    cfg: ConfigProvisiones,
    explicar = false,
  ): Promise<EsperadoMes> {
    return this.calculo.esperado(ej, anio, mes, cfg, explicar);
  }

  provisionesLiquidacion(
    ej: LegacyEjecutor,
    idLiquidacion: number,
  ): Promise<Map<number, ProvisionFila>> {
    return this.calculo.provisionesLiquidacion(ej, idLiquidacion);
  }

  recalcularMes(
    anio: number,
    mes: number,
    idUsuario: number,
    origen: string,
  ): Promise<ResultadoRecalculo> {
    return this.calculo.recalcularMes(anio, mes, idUsuario, origen);
  }

  recalcular(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{
    status: 0 | 1;
    msg: string;
    resultados: Array<{ ref: string; status: boolean; msg: string }>;
  }> {
    return this.calculo.recalcular(actor, cuerpo);
  }

  recalcularPorNomina(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ message: string; status: 200 | 300 }> {
    return this.calculo.recalcularPorNomina(actor, cuerpo);
  }

  recalcularPorId(
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<{ msg: string; message: string; status: 200 | 300 }> {
    return this.calculo.recalcularPorId(actor, id);
  }

  vistaPrevia(id: number): Promise<{
    ref: string;
    conceptos: Array<{ concepto: string; label: string; valor: string }>;
  }> {
    return this.calculo.vistaPrevia(id);
  }

  listar(cuerpo: unknown): Promise<{ count: number; rowData: Array<Record<string, unknown>> }> {
    return this.consulta.listar(cuerpo);
  }

  estadisticas(anio: unknown): Promise<Record<string, unknown>> {
    return this.consulta.estadisticas(anio);
  }

  detalle(anio: unknown, mes: unknown, liquidacion: unknown): Promise<Record<string, unknown>> {
    return this.consulta.detalle(anio, mes, liquidacion);
  }

  auditoria(anio: unknown, mes: unknown): Promise<Record<string, unknown>> {
    return this.consulta.auditoria(anio, mes);
  }

  entidadesDelMes(anio: number, mes: number): Promise<EntidadMes[]> {
    return this.entidades.entidadesDelMes(anio, mes);
  }

  pagoEntidades(
    actor: UsuarioAutenticado,
    anio: unknown,
    mes: unknown,
    puedePagar: boolean,
  ): Promise<Record<string, unknown>> {
    return this.entidades.pagoEntidades(actor, anio, mes, puedePagar);
  }

  consolidado(anio: unknown, puedePagar: boolean): Promise<Record<string, unknown>> {
    return this.entidades.consolidado(anio, puedePagar);
  }
}
