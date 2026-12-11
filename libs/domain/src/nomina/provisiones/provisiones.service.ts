import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { entero, texto } from '../comun/valores.js';
import {
  cajaLiquidacionContrato,
  CERO,
  CONCEPTOS_PROVISION_MES,
  type ConceptoProvisionMes,
  type ProvisionFila,
} from '../prestaciones/index.js';
import {
  cuentasEntidades,
  type EntidadMes,
  entidadesMes,
  entidadTexto,
  etiquetaMes,
  detalleDocumento,
  porPagar,
  resumenMes,
  TIPOS_ENTIDAD,
} from './pagos-entidades.js';
import {
  auditoriaConceptos,
  CONCEPTOS,
  conceptosDetalle,
  type ConfigProvisiones,
  configDe,
  CONSTANTES_PROVISIONES,
  type Contabilizado,
  crucesLiquidacionContrato,
  difiereGuardado,
  encabezados,
  type EsperadoMes,
  esperadoMes,
  explicacionTexto,
  type FilaNominaMes,
  type Guardado,
  hayMovimiento,
  type LiquidacionContratoFila,
  primaPagadaConEgreso,
  provisionDeFila,
  refProvision,
  semestrePrimaDeNomina,
  totalesTexto,
  txt,
} from './provisiones.js';
import {
  CAMPOS_PROVISIONES,
  type Fila,
  ProvisionesRepositorio,
  rangoMes,
  TABLAS_PROVISIONES,
} from './provisiones.repositorio.js';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
const flotante = (v: unknown): Decimal => Decimal.desdeValorPhp(v);
/** `(int)` de PHP para los parámetros (año, mes, id). */
const enteroPhp = (v: unknown): number => {
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(Decimal.desdeValorPhp(v).toString().split('.')[0]);
  return Object.is(n, -0) ? 0 : n;
};

/** Resultado del recálculo de un mes (recalcularMes). */
export interface ResultadoRecalculo {
  status: boolean;
  msg: string;
  antes?: Record<string, string | null> | null;
  despues?: Record<string, number> | null;
}

/** Mes pedido; 400 si falta o no es válido. */
function mesPedido(anio: unknown, mes: unknown): { anio: number; mes: number } {
  const a = enteroPhp(anio);
  const m = enteroPhp(mes);
  if (a <= 0 || a > 9999 || m < 1 || m > 12) {
    throw new BadRequestException({ error: 'Indica el año y el mes.' });
  }
  return { anio: a, mes: m };
}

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
 */
@Injectable()
export class ProvisionesService {
  constructor(
    private readonly repo: ProvisionesRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  private async config(): Promise<ConfigProvisiones> {
    return configDe(await this.constantes.valores([...CONSTANTES_PROVISIONES]));
  }

  // ─── Lo esperado ─────────────────────────────────────────────────────────

  /** calcularEsperado: lo que corresponde al mes según sus nóminas y liquidaciones de contrato. */
  async esperado(
    ej: LegacyEjecutor,
    anio: number,
    mes: number,
    cfg: ConfigProvisiones,
    explicar = false,
  ): Promise<EsperadoMes> {
    const liqs = (await this.repo.liquidacionesMes(ej, anio, mes)).map((f) => ({
      id: entero(f.rowid),
      ref: texto(f.ref) ?? '',
      status: entero(f.status),
    }));
    const crudas = await this.repo.filasNomina(
      ej,
      liqs.map((l) => l.id),
    );
    const ids = [...new Set(crudas.map((f) => entero(f.fk_user)))];
    const filas = await this.armarFilas(ej, crudas, ids);
    const contrato = (await this.repo.liquidacionesContrato(ej, anio, mes)).map(filaContrato);
    const { desde } = rangoMes(anio, mes);
    const retirados = (await this.repo.retiradosAntes(ej, ids, desde)).map((f) => ({
      nombre: texto(f.nombre) ?? '',
      fechaRetiro: texto(f.fr) ?? '',
    }));
    return esperadoMes({
      filas,
      liquidaciones: liqs,
      liquidacionesContrato: contrato,
      retiradosAntes: retirados,
      config: cfg,
      explicar,
    });
  }

  /**
   * Provisiones y aportes del empleador de cada fila (status 1 y 2) de una liquidación, por rowid
   * de llx_nomina_liquidador: lo que el asiento de la nómina causa (calcularProvisionesEmpleado).
   */
  async provisionesLiquidacion(
    ej: LegacyEjecutor,
    idLiquidacion: number,
  ): Promise<Map<number, ProvisionFila>> {
    const cfg = await this.config();
    const crudas = await this.repo.filasNomina(ej, [idLiquidacion]);
    const ids = [...new Set(crudas.map((f) => entero(f.fk_user)))];
    const filas = await this.armarFilas(ej, crudas, ids);
    return new Map(filas.map((f) => [f.idFila ?? 0, provisionDeFila(f, cfg)]));
  }

  /** Filas de nómina con las vacaciones compensadas de su período (vacacionesCompensadasFila). */
  private async armarFilas(
    ej: LegacyEjecutor,
    crudas: readonly Fila[],
    ids: readonly number[],
  ): Promise<FilaNominaMes[]> {
    const conVacaciones = crudas.filter((f) => flotante(f.valor_vacaciones_periodo).mayorQue(CERO));
    let compensadas: Fila[] = [];
    if (conVacaciones.length > 0) {
      const inicios = conVacaciones.map((f) => texto(f.periodo_inicio) ?? '').filter(Boolean);
      const fines = conVacaciones.map((f) => texto(f.periodo_fin) ?? '').filter(Boolean);
      if (inicios.length && fines.length) {
        compensadas = await this.repo.vacacionesCompensadas(
          ej,
          ids,
          inicios.reduce((a, b) => (a < b ? a : b)),
          fines.reduce((a, b) => (a > b ? a : b)),
        );
      }
    }
    // La prima del semestre ya pagada con egreso no se provisiona en las nóminas que llegan a la
    // fecha del pago (calcularProvisionesEmpleado).
    const claves = crudas.flatMap((f) => {
      const s = semestrePrimaDeNomina(texto(f.periodo_inicio) ?? '');
      return s ? [{ idUsuario: entero(f.fk_user), ...s }] : [];
    });
    const pagosPrima = await this.repo.pagosPrimaConEgreso(ej, claves);
    return crudas.map((f): FilaNominaMes => {
      const vac = flotante(f.valor_vacaciones_periodo);
      const u = entero(f.fk_user);
      const ini = texto(f.periodo_inicio) ?? '';
      const fin = texto(f.periodo_fin) ?? '';
      let comp = CERO;
      if (vac.mayorQue(CERO) && u && ini && fin) {
        for (const v of compensadas) {
          const i = texto(v.inicia) ?? '';
          if (entero(v.fk_user) === u && i >= ini && i <= fin)
            comp = comp.sumar(flotante(v.valor_vacaciones));
        }
        if (comp.mayorQue(vac)) comp = vac;
      }
      const pensionado = texto(f.pensionado);
      return {
        idFila: entero(f.rowid),
        idUsuario: u,
        nombre: texto(f.nombre) ?? '',
        idLiquidacion: entero(f.fk_liquidaciones_totales),
        totalDevengado: flotante(f.total_devengado),
        auxilioTransporte: flotante(f.auxilio_transporte),
        primaPagada: flotante(f.valor_prima_periodo),
        primaPagadaConEgreso: (() => {
          const s = semestrePrimaDeNomina(ini);
          return s
            ? primaPagadaConEgreso(ini, fin, pagosPrima.get(`${u}-${s.anio}-${s.semestre}`) ?? null)
            : false;
        })(),
        vacacionesPagadas: vac,
        vacacionesCompensadas: comp,
        interesesPagados: flotante(f.intereses_cesantias),
        incapacidades: flotante(f.sueldo_incapacidad_eps)
          .sumar(flotante(f.sueldo_incapacidad_empresa))
          .sumar(flotante(f.sueldo_incapacidad_arl))
          .sumar(flotante(f.sueldo_incapacidad_100)),
        arl: flotante(f.arl),
        // !empty($obj->pensionado)
        pensionado: pensionado !== null && pensionado !== '' && pensionado !== '0',
        salarioMensual: flotante(f.salary),
        saludEmpleado: flotante(f.salud),
        pensionEmpleado: flotante(f.pension),
        fondoSolidaridad: flotante(f.fondo_solidaridad),
        riesgoDescripcion: texto(f.riesgo_d),
        riesgoValor: flotante(f.riesgo_valor),
      };
    });
  }

  // ─── Recálculo ───────────────────────────────────────────────────────────

  /**
   * recalcularMes: la fila APR-AAAA-MM desde las nóminas del mes (crea, actualiza o, si el mes ya
   * no tiene nóminas, borra), con el respaldo en llx_provisiones_empleador_hist. Un candado por
   * mes y una transacción corta con la fila del mes bloqueada. No toca asientos.
   */
  async recalcularMes(
    anio: number,
    mes: number,
    idUsuario: number,
    origen: string,
  ): Promise<ResultadoRecalculo> {
    const ref = refProvision(anio, mes);
    if (!(await this.repo.tablas([TABLAS_PROVISIONES.hist])).has(TABLAS_PROVISIONES.hist)) {
      return {
        status: false,
        msg: 'Falta reinicializar el módulo Nómina (tabla llx_provisiones_empleador_hist).',
      };
    }
    const cfg = await this.config();
    const fecha = rangoMes(anio, mes).desde;
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutarConBloqueo(`nomina:provision:${ref}`, async (tx) => {
      const antes = await this.repo.guardado(tx, anio, mes, true);
      const esp = await this.esperado(tx, anio, mes, cfg);
      const hay = hayMovimiento(esp);
      const nuevo = Object.fromEntries(
        CONCEPTOS_PROVISION_MES.map((k) => [k, Number(esp.guardar[k].toString())]),
      ) as Record<ConceptoProvisionMes, number>;
      const datosAntes = antes
        ? Object.fromEntries(Object.entries(antes).map(([k, v]) => [k, texto(v)]))
        : null;
      const idAntes = antes ? entero(antes.rowid) : null;
      await this.repo.insertarHistorial(tx, {
        idProvision: idAntes,
        ref,
        fecha,
        antes: datosAntes ? JSON.stringify(datosAntes) : null,
        despues: hay ? JSON.stringify({ ref, ...nuevo }) : null,
        origen,
        idUsuario,
        ahora,
      });
      if (!hay) {
        if (idAntes !== null) await this.repo.eliminar(tx, idAntes);
      } else {
        await this.repo.guardar(tx, idAntes, {
          ref,
          fecha,
          valores: Object.fromEntries(
            CONCEPTOS_PROVISION_MES.map((k) => [k, esp.guardar[k].toString()]),
          ) as Record<ConceptoProvisionMes, string>,
          idUsuario,
          ahora,
        });
      }
      return {
        status: true,
        msg: hay
          ? `Provisión ${ref} recalculada`
          : `Provisión ${ref} eliminada (el mes no tiene nóminas)`,
        antes: datosAntes,
        despues: hay ? nuevo : null,
      };
    });
  }

  /** POST recalcular (Modo Dev): un mes, o todos los que difieren de lo esperado. */
  async recalcular(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{
    status: 0 | 1;
    msg: string;
    resultados: Array<{ ref: string; status: boolean; msg: string }>;
  }> {
    const c = obj(cuerpo);
    const meses: Array<[number, number]> = [];
    if (c.todos && c.todos !== '0') {
      const cfg = await this.config();
      const ej = this.repo.ejecutorLectura();
      for (const [y, m] of await this.repo.mesesAuditables()) {
        const esp = await this.esperado(ej, y, m, cfg);
        const g = guardadoDe(await this.repo.guardado(ej, y, m));
        if (difiereGuardado(g, esp.totales, cfg.tolerancia)) meses.push([y, m]);
      }
    } else if (enteroPhp(c.year) > 0 && enteroPhp(c.month) > 0) {
      const { anio, mes } = mesPedido(c.year, c.month);
      meses.push([anio, mes]);
    } else {
      throw new BadRequestException({ error: 'Indica el mes (year, month) o todos.' });
    }
    const resultados: Array<{ ref: string; status: boolean; msg: string }> = [];
    let ok = true;
    for (const [y, m] of meses) {
      const r = await this.recalcularMes(y, m, actor.id, 'dev_recalcular');
      ok = ok && r.status;
      resultados.push({ ref: refProvision(y, m), status: r.status, msg: r.msg });
    }
    return {
      status: ok ? 1 : 0,
      msg: meses.length ? `${meses.length} mes(es) procesado(s)` : 'No hay meses con diferencia',
      resultados,
    };
  }

  /**
   * supplies: después de guardar la nómina, recalcula la provisión del mes en que inicia el pago.
   * Un borrador (status 0) no recalcula.
   */
  async recalcularPorNomina(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ message: string; status: 200 | 300 }> {
    const c = obj(cuerpo);
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(
      (typeof c.starttimepayroll === 'string' ? c.starttimepayroll : '').trim(),
    );
    const mes = m ? Number(m[2]) : 0;
    if (!m || mes < 1 || mes > 12 || Number(m[1]) < 1 || Number(m[1]) > 31) {
      throw new BadRequestException({
        error: 'Fecha de inicio de pago inválida (starttimepayroll, DD/MM/AAAA).',
      });
    }
    if (enteroPhp(c.status) === 0) return { message: 'Borrador de Nómina guardado', status: 200 };
    const r = await this.recalcularMes(Number(m[3]), mes, actor.id, 'setSupplies');
    return { message: r.msg, status: r.status ? 200 : 300 };
  }

  /** updateSupplies: recalcula la fila APR por su id (origen 'delete', como el PHP). */
  async recalcularPorId(
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<{ msg: string; message: string; status: 200 | 300 }> {
    const m = await this.repo.mesDeProvision(id);
    if (!m) throw new NotFoundException({ error: 'No se encontró la provisión' });
    const r = await this.recalcularMes(m.anio, m.mes, actor.id, 'delete');
    return { msg: r.msg, message: r.msg, status: r.status ? 200 : 300 };
  }

  /**
   * updateSupplies con html=1: vista previa de cómo quedaría la fila (el PHP devolvía una tabla
   * HTML; aquí los conceptos con su valor al peso).
   */
  async vistaPrevia(id: number): Promise<{
    ref: string;
    conceptos: Array<{ concepto: string; label: string; valor: string }>;
  }> {
    const m = await this.repo.mesDeProvision(id);
    if (!m) throw new NotFoundException({ error: 'No se encontró la provisión' });
    const esp = await this.esperado(
      this.repo.ejecutorLectura(),
      m.anio,
      m.mes,
      await this.config(),
    );
    return {
      ref: refProvision(m.anio, m.mes),
      conceptos: CONCEPTOS_PROVISION_MES.map((k) => ({
        concepto: k,
        label: CONCEPTOS[k],
        valor: esp.guardar[k].toString(),
      })),
    };
  }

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
        const r = resumenMes(await this.entidadesDelMes(a, m));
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
    const cfg = await this.config();
    const ej = this.repo.ejecutorLectura();
    const esp = await this.esperado(ej, p.anio, p.mes, cfg, true);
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
    const cfg = await this.config();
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
    const esp = await this.esperado(ej, anio, mes, cfg);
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

  // ─── Pago a entidades (lectura) ──────────────────────────────────────────

  /** Entidades del mes con lo causado, pagado y pendiente (entidadesMes); lo usa el pago. */
  async entidadesDelMes(anio: number, mes: number): Promise<EntidadMes[]> {
    const ss = (await this.repo.cuentasEntidadesSs(['EPS', 'AFP', 'ARL', 'CAJA'])).map((f) => ({
      code: texto(f.code) ?? '',
      cuenta: texto(f.cuenta_credito) ?? '',
    }));
    const { libranzas, cesantias } = await this.repo.cuentasLibranzasYCesantias();
    const cuentas = cuentasEntidades(ss, libranzas, cesantias);
    const causado = (await this.repo.causado(anio, mes, [...cuentas.keys()])).map((f) => ({
      fkSoc: entero(f.fk_tercero),
      cuenta: texto(f.numero_compte) ?? '',
      centroCostos: f.fk_centro_costos === null ? null : entero(f.fk_centro_costos),
      valor: flotante(f.valor),
    }));
    const pagado = (await this.repo.pagado(anio, mes)).map((f) => ({
      fkSoc: entero(f.fk_soc),
      cuenta: texto(f.cuenta) ?? '',
      centroCostos: f.fk_centro_costos === null ? null : entero(f.fk_centro_costos),
      valor: flotante(f.valor),
    }));
    const socs = [...new Set([...causado, ...pagado].map((l) => l.fkSoc))];
    if (socs.length === 0) return [];
    const tiposPorTercero = new Map<number, string>();
    for (const f of await this.repo.tiposPorTercero()) {
      tiposPorTercero.set(entero(f.valor), texto(f.code) ?? '');
    }
    const terceros = new Map(
      (await this.repo.terceros(socs)).map((f) => [
        entero(f.rowid),
        { nombre: texto(f.nom) ?? '', nit: texto(f.siren) ?? '' },
      ]),
    );
    return entidadesMes({ cuentas, tiposPorTercero, causado, pagado, terceros });
  }

  /**
   * pagoEntidades/datos: entidades a las que la nómina del mes les debe (causado, pagado y
   * pendiente), los egresos hechos y los bancos para pagar.
   */
  async pagoEntidades(
    actor: UsuarioAutenticado,
    anio: unknown,
    mes: unknown,
    puedePagar: boolean,
  ): Promise<Record<string, unknown>> {
    const p = mesPedido(anio, mes);
    const disponible = (await this.repo.tablas([TABLAS_PROVISIONES.pagosEntidades])).has(
      TABLAS_PROVISIONES.pagosEntidades,
    );
    // Egresos y notas de cierre del mes, con los ajustes de cada uno (pagosMes)
    const pagos = (await this.repo.pagosMes(p.anio, p.mes)).map((o) => {
      const esNota = entero(o.fk_nota) > 0;
      return {
        doc: esNota ? 'nota' : 'egreso',
        fk_egreso: entero(o.fk_egreso),
        fk_nota: entero(o.fk_nota),
        ref: texto(o.ref),
        fecha: texto(o.fecha) ?? '',
        anulado: entero(o.estado) === 20 ? 1 : 0,
        fk_soc: entero(o.fk_soc),
        nombre: texto(o.nom),
        tipo: texto(o.tipo),
        tipo_label: TIPOS_ENTIDAD[texto(o.tipo) ?? ''] ?? texto(o.tipo),
        valor: flotante(o.valor).redondear(2).toString(),
        banco: esNota ? 'Nota contable' : texto(o.banco),
        detalle: detalleDocumento(texto(o.conceptos) ?? '', texto(o.observacion)),
      };
    });
    return {
      status: 1,
      disponible: disponible ? 1 : 0,
      mes: etiquetaMes(p.anio, p.mes),
      refs_borrador: await this.repo.borradoresMes(p.anio, p.mes),
      entidades: (await this.entidadesDelMes(p.anio, p.mes)).map(entidadTexto),
      pagos,
      bancos: (await this.repo.bancos(actor.entity)).map((b) => ({
        id: entero(b.rowid),
        text: texto(b.label),
      })),
      puede_pagar: puedePagar ? 1 : 0,
    };
  }

  /** pagoEntidades/consolidado: por entidad, todos los meses del año (0 = todos los años). */
  async consolidado(anio: unknown, puedePagar: boolean): Promise<Record<string, unknown>> {
    const a = enteroPhp(anio);
    const meses = await this.repo.mesesConMovimiento(a > 0 ? a : null);
    const datos: Array<{ anio: number; mes: number; entidades: EntidadMes[] }> = [];
    for (const [y, m] of meses)
      datos.push({ anio: y, mes: m, entidades: await this.entidadesDelMes(y, m) });
    const anios = [...new Set((await this.repo.mesesConMovimiento(null)).map(([y]) => y))];
    const disponible = (await this.repo.tablas([TABLAS_PROVISIONES.pagosEntidades])).has(
      TABLAS_PROVISIONES.pagosEntidades,
    );
    return {
      status: 1,
      anio: a,
      anios,
      disponible: disponible ? 1 : 0,
      entidades: porPagar(datos).map((e) => ({
        ...e,
        causado: e.causado.toString(),
        pagado: e.pagado.toString(),
        pendiente: e.pendiente.toString(),
        meses: e.meses.map((m) => ({
          ...m,
          causado: m.causado.toString(),
          pagado: m.pagado.toString(),
          pendiente: m.pendiente.toString(),
        })),
      })),
      puede_pagar: puedePagar ? 1 : 0,
    };
  }
}

/** Fila guardada como decimales por concepto. */
function guardadoDe(f: Fila | null): Guardado | null {
  if (!f) return null;
  const g: Guardado = { id: entero(f.rowid) };
  for (const k of CONCEPTOS_PROVISION_MES) g[k] = flotante(f[k]);
  return g;
}

function filaContrato(o: Fila): LiquidacionContratoFila {
  const d = (k: string) => flotante(o[k]);
  return {
    idUsuario: entero(o.fk_user),
    nombre: texto(o.nombre) ?? '',
    fechaRetiro: (texto(o.fecha_retiro) ?? '').slice(0, 10),
    idNotaContable: entero(o.fk_nota_contable) || null,
    ibc: d('ibc'),
    incapacidades: d('incapacidades'),
    vacaciones: d('vacaciones'),
    pensionEmpleador: d('pension_empleador'),
    arl: d('arl'),
    cajaNota: d('caja'),
    pagado: {
      prima: d('prima'),
      cesantias: d('cesantias'),
      intereses: d('intereses'),
      vacaciones: d('vacaciones'),
    },
    provisionado: {
      prima: d('prov_prima'),
      cesantias: d('prov_cesantias'),
      intereses: d('prov_intereses'),
      vacaciones: d('prov_vacaciones'),
    },
  };
}

/** Liquidación de contrato del mes como la devolvía liquidacionesContratoMes. */
function contratoTexto(lc: LiquidacionContratoFila): Record<string, unknown> {
  const cruces = crucesLiquidacionContrato(lc);
  const cruce = (k: keyof typeof cruces) => ({
    pagado: cruces[k].pagado.toString(),
    provision_cancelada: cruces[k].provisionCancelada.toString(),
    gasto_no_provisionado: cruces[k].gastoNoProvisionado.toString(),
    exceso_provision: cruces[k].excesoProvision.toString(),
  });
  return {
    fk_user: lc.idUsuario,
    nombre: lc.nombre,
    fecha_retiro: lc.fechaRetiro,
    fk_nota_contable: lc.idNotaContable,
    ibc: lc.ibc.toString(),
    pension_empleador: lc.pensionEmpleador.toString(),
    arl: lc.arl.toString(),
    // Caja = (IBC sin incapacidades + vacaciones compensadas al retiro) × tarifa, igual que la nota
    caja: cajaLiquidacionContrato(lc).toString(),
    caja_nota: lc.cajaNota.toString(),
    prima: cruce('prima'),
    cesantias: cruce('cesantias'),
    intereses: cruce('intereses'),
    vacaciones: cruce('vacaciones'),
  };
}
