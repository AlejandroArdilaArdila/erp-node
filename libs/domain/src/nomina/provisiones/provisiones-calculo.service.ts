import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { entero, texto } from '../comun/valores.js';
import {
  CERO,
  type ConceptoProvisionMes,
  CONCEPTOS_PROVISION_MES,
  type ProvisionFila,
} from '../prestaciones/index.js';
import { difiereGuardado } from './provisiones-auditoria.reglas.js';
import {
  esperadoMes,
  hayMovimiento,
  primaPagadaConEgreso,
  provisionDeFila,
  semestrePrimaDeNomina,
} from './provisiones-esperado.reglas.js';
import {
  enteroPhp,
  filaContrato,
  flotante,
  guardadoDe,
  mesPedido,
  obj,
} from './provisiones-lectura.reglas.js';
import {
  CONCEPTOS,
  configDe,
  type ConfigProvisiones,
  CONSTANTES_PROVISIONES,
  refProvision,
} from './provisiones.js';
import { ProvisionesRepositorio } from './provisiones.repositorio.js';
import { type Fila, rangoMes, TABLAS_PROVISIONES } from './provisiones.sql.js';
import { type EsperadoMes, type FilaNominaMes, ResultadoRecalculo } from './provisiones.tipos.js';

/**
 * Provisiones del empleador: lo esperado del mes (calcularEsperado) y el recálculo que guarda la
 * fila APR con su historial.
 */
@Injectable()
export class ProvisionesCalculoService {
  constructor(
    private readonly repo: ProvisionesRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  async config(): Promise<ConfigProvisiones> {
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
}
