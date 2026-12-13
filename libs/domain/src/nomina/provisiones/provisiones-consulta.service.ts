import { validarConsulta } from '@erp/database';
import { Decimal, Reloj } from '@erp/shared';
import { BadRequestException, Injectable } from '@nestjs/common';
import { entero, texto } from '../comun/valores.js';
import { CERO, type ConceptoProvisionMes, CONCEPTOS_PROVISION_MES } from '../prestaciones/index.js';
import { resumenMes } from './pagos-entidades.js';
import {
  auditoriaConceptos,
  conceptosDetalle,
  type Contabilizado,
  difiereGuardado,
} from './provisiones-auditoria.reglas.js';
import { ProvisionesCalculoService } from './provisiones-calculo.service.js';
import { ProvisionesEntidadesService } from './provisiones-entidades.service.js';
import { totalesTexto } from './provisiones-esperado.reglas.js';
import { explicacionTexto } from './provisiones-explicacion.reglas.js';
import {
  contratoTexto,
  enteroPhp,
  flotante,
  guardadoDe,
  mesPedido,
  obj,
} from './provisiones-lectura.reglas.js';
import { type ConfigProvisiones, encabezados, refProvision, txt } from './provisiones.js';
import { ProvisionesRepositorio } from './provisiones.repositorio.js';
import { CAMPOS_PROVISIONES, TABLAS_PROVISIONES } from './provisiones.sql.js';
import { type EsperadoMes } from './provisiones.tipos.js';

/**
 * Pantallas de provisiones: listado con sus tarjetas, estadísticas del año, detalle explicado de
 * un mes y auditoría contra lo contabilizado.
 */
@Injectable()
export class ProvisionesConsultaService {
  constructor(
    private readonly repo: ProvisionesRepositorio,
    private readonly calculo: ProvisionesCalculoService,
    private readonly entidades: ProvisionesEntidadesService,
    private readonly reloj: Reloj,
  ) {}

  // ─── Listado, tarjetas, detalle y auditoría ──────────────────────────────

  /** listProvisiones: filas APR con el estado de la nómina y el pago a entidades del mes. */
  async listar(
    cuerpo: unknown,
  ): Promise<{ count: number; rowData: Array<Record<string, unknown>> }> {
    const { year, month, ...resto } = obj(cuerpo);
    const c = validarConsulta(CAMPOS_PROVISIONES, { cantidad: 100, ...resto });
    const { filas, total } = await this.repo.listar(enteroPhp(year), enteroPhp(month), c);
    const estados = new Map<string, { status: number; refs: string[] }>();
    const pagos = new Map<string, Record<string, unknown>>();
    const disponible = (await this.repo.tablas([TABLAS_PROVISIONES.pagosEntidades])).has(
      TABLAS_PROVISIONES.pagosEntidades,
    );
    const rowData: Array<Record<string, unknown>> = [];
    for (const o of filas) {
      const clave = (texto(o.fecha) ?? '').slice(0, 7);
      const a = Number(clave.slice(0, 4));
      const m = Number(clave.slice(5, 7));
      if (!estados.has(clave)) estados.set(clave, await this.repo.estadoNominaMes(a, m));
      if (!pagos.has(clave)) {
        const r = resumenMes(await this.entidades.entidadesDelMes(a, m));
        pagos.set(clave, {
          causado: r.causado.toString(),
          pagado: r.pagado.toString(),
          pendiente: r.pendiente.toString(),
          entidades: r.entidades,
          pendientes: r.pendientes,
          disponible: disponible ? 1 : 0,
        });
      }
      const e = estados.get(clave) as { status: number; refs: string[] };
      rowData.push({
        pago_entidades: pagos.get(clave),
        nomina_estado: e.status,
        nomina_validada: e.status === 2 ? 1 : 0,
        refs_borrador: e.refs,
        lpe_ref: texto(o.ref),
        lpe_fecha: texto(o.fecha),
        lpe_rowid: entero(o.rowid),
        lpe_pension: texto(o.pension),
        lpe_riesgos_laborales: texto(o.riesgos_laborales),
        lpe_total_neto: texto(o.total_neto),
        lpe_provision_vacaciones: texto(o.provision_vacaciones),
        lpe_sena: texto(o.sena),
        lpe_icbf: texto(o.icbf),
        lpe_salud: texto(o.salud),
        lpe_caja_compensacion: texto(o.caja_compensacion),
        lpe_prima_servicios: texto(o.prima_servicios),
        lpe_cesantias: texto(o.cesantias),
        lpe_interes_cesantias: texto(o.interes_cesantias),
        lpe_total: texto(o.total),
        lpe_tms: texto(o.tms),
        lpe_fk_user_creat: o.fk_user_creat === null ? null : entero(o.fk_user_creat),
        lpe_fk_user_modif: o.fk_user_modif === null ? null : entero(o.fk_user_modif),
      });
    }
    return { count: total, rowData };
  }

  /** stats: resumen del año para las tarjetas del listado (año actual si no viene). */
  async estadisticas(anio: unknown): Promise<Record<string, unknown>> {
    const y = enteroPhp(anio) || this.reloj.ahora().getFullYear();
    if (y < 1 || y > 9999) throw new BadRequestException({ error: 'Año inválido.' });
    const o = await this.repo.estadisticas(y);
    return {
      status: 1,
      year: y,
      meses: entero(o?.meses),
      prestaciones: flotante(o?.prestaciones).toString(),
      aportes: flotante(o?.aportes).toString(),
      devengado: flotante(o?.devengado).toString(),
      ultimo: texto(o?.ultimo) ?? '',
    };
  }

  /**
   * detalle: provisiones de un mes o de una de sus liquidaciones (quincena), con la explicación
   * de cada valor (fórmula con los números reales y motivo).
   */
  async detalle(
    anio: unknown,
    mes: unknown,
    liquidacion: unknown,
  ): Promise<Record<string, unknown>> {
    const p = mesPedido(anio, mes);
    const cfg = await this.calculo.config();
    const ej = this.repo.ejecutorLectura();
    const esp = await this.calculo.esperado(ej, p.anio, p.mes, cfg, true);
    let sel: number | null = enteroPhp(liquidacion) || null;
    if (sel !== null && !esp.liquidaciones.some((l) => l.id === sel)) sel = null;
    const filas =
      sel === null ? esp.empleados : esp.empleados.filter((e) => e.fk_liquidacion === sel);
    const conceptos = conceptosDetalle(esp, filas, sel, cfg);
    const g = guardadoDe(await this.repo.guardado(ej, p.anio, p.mes));
    return {
      status: 1,
      year: p.anio,
      month: p.mes,
      liquidaciones: esp.liquidaciones,
      seleccion: sel,
      conceptos: Object.fromEntries(
        Object.entries(conceptos).map(([k, c]) => [
          k,
          {
            valor: c.valor.toString(),
            formula: c.formula,
            nota: c.nota,
            motivo_codigo: c.motivo_codigo,
            motivo_texto: c.motivo_texto,
            ...(c.desglose
              ? {
                  desglose: {
                    nomina: c.desglose.nomina.toString(),
                    liquidaciones: c.desglose.liquidaciones.toString(),
                  },
                }
              : {}),
          },
        ]),
      ),
      encabezados: encabezados(cfg),
      difiere_guardado:
        sel === null && g !== null && difiereGuardado(g, esp.totales, cfg.tolerancia),
      empleados: filas.map((f) => ({
        fk_user: f.fk_user,
        nombre: f.nombre,
        liquidacion: f.liquidacion,
        base_prestaciones: f.base_prestaciones.toString(),
        base_aportes: f.base_aportes.toString(),
        conceptos: f.explicacion ? explicacionTexto(f.explicacion) : {},
      })),
      liquidaciones_contrato: sel === null ? esp.liquidacionesContrato.map(contratoTexto) : [],
      avisos: esp.avisos,
      // El cuadre contra la PILA del mes (PilaArchivo) es de la etapa 5: todavía sin avisos
      avisos_pila: [],
    };
  }

  /** auditoria (Modo Dev): un mes con el detalle por empleado, o todos los meses auditables. */
  async auditoria(anio: unknown, mes: unknown): Promise<Record<string, unknown>> {
    const cfg = await this.calculo.config();
    if (enteroPhp(anio) > 0 && enteroPhp(mes) > 0) {
      const p = mesPedido(anio, mes);
      return { status: 1, mes: await this.auditoriaMes(p.anio, p.mes, cfg, true) };
    }
    const meses: Array<Record<string, unknown>> = [];
    for (const [y, m] of await this.repo.mesesAuditables()) {
      meses.push(await this.auditoriaMes(y, m, cfg, false));
    }
    return { status: 1, meses, tolerancia: cfg.tolerancia.toString() };
  }

  private async auditoriaMes(
    anio: number,
    mes: number,
    cfg: ConfigProvisiones,
    detalle: boolean,
  ): Promise<Record<string, unknown>> {
    const ej = this.repo.ejecutorLectura();
    const filaG = await this.repo.guardado(ej, anio, mes);
    const g = guardadoDe(filaG);
    const esp = await this.calculo.esperado(ej, anio, mes, cfg);
    const cont = await this.contabilizado(esp, anio, mes);
    const a = auditoriaConceptos(g, esp.totales, cont, cfg.tolerancia);
    return {
      year: anio,
      month: mes,
      ref: refProvision(anio, mes),
      fk_provision: g ? g.id : null,
      tolerancia: cfg.tolerancia.toString(),
      liquidaciones: esp.liquidaciones,
      conceptos: a.conceptos.map((c) => ({
        concepto: c.concepto,
        label: c.label,
        guardado: c.guardado.toString(),
        esperado: c.esperado.toString(),
        contabilizado: txt(c.contabilizado),
        dif_guardado: c.dif_guardado.toString(),
        dif_contable: txt(c.dif_contable),
      })),
      alerta_guardado: a.alertaGuardado,
      alerta_contable: a.alertaContable,
      ...(detalle
        ? {
            empleados: esp.empleados.map((e) => ({
              fk_user: e.fk_user,
              nombre: e.nombre,
              fk_liquidacion: e.fk_liquidacion,
              liquidacion: e.liquidacion,
              base_prestaciones: e.base_prestaciones.toString(),
              base_aportes: e.base_aportes.toString(),
              ...totalesTexto(e.valores),
            })),
          }
        : {}),
    };
  }

  /**
   * calcularContabilizado: lo que quedó en los asientos de las nóminas del mes por cuenta y
   * etiqueta, más los aportes de las notas de liquidación de contrato. Salud empresa, SENA, ICBF y
   * total devengado no se contabilizan en la nómina: null.
   */
  private async contabilizado(esp: EsperadoMes, anio: number, mes: number): Promise<Contabilizado> {
    const ids = esp.liquidaciones.map((l) => l.id);
    const tot: Contabilizado = Object.fromEntries(
      CONCEPTOS_PROVISION_MES.map((k) => [k, CERO]),
    ) as Contabilizado;
    tot.total_neto = null;
    const MAP: Record<string, ConceptoProvisionMes> = {
      cesantias: 'cesantias',
      intereses_cesantias: 'interes_cesantias',
      prima: 'prima_servicios',
      vacaciones: 'provision_vacaciones',
    };
    const porConcepto = new Map<string, { label: string; cuentas: string[] }>();
    for (const f of await this.repo.cuentasConceptos(Object.keys(MAP))) {
      const cod = texto(f.codigo_concepto) ?? '';
      const x = porConcepto.get(cod) ?? { label: texto(f.label_interfaz) ?? '', cuentas: [] };
      x.label = texto(f.label_interfaz) ?? '';
      x.cuentas.push(texto(f.cuenta_credito) ?? '');
      porConcepto.set(cod, x);
    }
    for (const [cod, cfg] of porConcepto) {
      const k = MAP[cod];
      if (k)
        tot[k] = flotante(await this.repo.sumaCreditos(ids, cfg.cuentas, { exacta: cfg.label }));
    }
    const cuentasSs = new Map<string, string[]>();
    for (const f of await this.repo.cuentasEntidadesSs(['AFP', 'CAJA', 'ARL'])) {
      const code = texto(f.code) ?? '';
      cuentasSs.set(code, [...(cuentasSs.get(code) ?? []), texto(f.cuenta_credito) ?? '']);
    }
    const porPagarDe = async (code: string, prefijo: string) =>
      flotante(await this.repo.sumaCreditos(ids, cuentasSs.get(code) ?? [], { prefijo }));
    const notas = { afp: CERO, caja: CERO, arl: CERO } as Record<string, Decimal>;
    for (const f of await this.repo.aportesNotasContrato(anio, mes)) {
      const tipo = texto(f.tipo) ?? '';
      if (tipo in notas) notas[tipo] = notas[tipo].sumar(flotante(f.valor));
    }
    tot.pension = (await porPagarDe('AFP', 'Pensión Pat. por pagar: ')).sumar(notas.afp);
    tot.caja_compensacion = (await porPagarDe('CAJA', 'Caja por pagar: ')).sumar(notas.caja);
    tot.riesgos_laborales = (await porPagarDe('ARL', 'ARL por pagar: ')).sumar(notas.arl);
    tot.total = (tot.cesantias as Decimal)
      .sumar(tot.interes_cesantias as Decimal)
      .sumar(tot.prima_servicios as Decimal)
      .sumar(tot.provision_vacaciones as Decimal);
    tot.salud = null;
    tot.sena = null;
    tot.icbf = null;
    return tot;
  }
}
