import { Injectable } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { PeriodosCerradosService } from '@erp/domain/contabilidad';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import {
  descripcionHistorial,
  resumenEmpleadosNeto,
  textoLogAccion,
} from '../liquidacion/liquidacion-historial.reglas.js';
import { LiquidacionRepositorio } from '../liquidacion/liquidacion.repositorio.js';
import { ProvisionesService } from '../provisiones/provisiones.service.js';
import {
  advertenciaFondo,
  advertenciaTerceroEmpleado,
  descuadresPorEmpleado,
  type ErrorAsiento,
  errorPartidaDobleNomina,
  type FilaContable,
  mensajePrimaSinLiquidar,
  ordenLibro,
  semestrePrimaAlValidar,
} from './asiento-nomina.js';
import { asientoNomina } from './asiento-nomina-movimientos.reglas.js';
import { AsientoNominaRepositorio, type CabeceraNomina } from './asiento-nomina.repositorio.js';

const DOC_TYPE = 'nomina';
const CERO = Decimal.CERO;

export interface ResumenAsiento {
  lineas: number;
  debito: string;
  credito: string;
}

export type ResultadoValidarNomina =
  | {
      status: 1;
      msg: string;
      advertencias: string[];
      /** Fecha con la que quedó el asiento si el período de la liquidación está cerrado. */
      fechaContable?: string;
      simulado?: true;
      resumen?: ResumenAsiento;
    }
  | { status: 0; msg: string; errores?: ErrorAsiento[]; simulado?: true };

export interface ResultadoRevertirNomina {
  status: 0 | 1;
  msg: string;
}

/** Sale de la transacción para deshacerla (error o simulación) devolviendo el resultado. */
class Deshacer extends Error {
  constructor(readonly resultado: ResultadoValidarNomina | ResultadoRevertirNomina) {
    super('deshacer');
  }
}

const d2 = (f: string) =>
  f.length >= 10 ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : f;

/**
 * Validar y contabilizar una liquidación de nómina (_validarContabilizarNomina y
 * generatePayrollAccountingEntries de custom/nomina, con createAsientosContables2 de integros para
 * doc_type 'nomina') y revertir la contabilización (_revertirContabilidadNominaCore).
 *
 * Corrige Dolibarr:
 *  - Asiento, estado e historial van en UNA transacción: en PHP el asiento se confirmaba antes de
 *    cambiar el estado, y si el UPDATE fallaba quedaba contabilizada pero activa.
 *  - Las filas eliminadas de la liquidación (status 3) no se contabilizan ni vuelven a status 2.
 *  - Revertir revisa los períodos cerrados antes de borrar el asiento y deja historial.
 */
@Injectable()
export class ContabilizarNominaService {
  constructor(
    private readonly repo: AsientoNominaRepositorio,
    private readonly provisiones: ProvisionesService,
    private readonly liquidaciones: LiquidacionRepositorio,
    private readonly periodos: PeriodosCerradosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  /** Valida y contabiliza; con `simular` hace lo mismo y lo deshace, devolviendo el resumen. */
  async validar(
    usuario: UsuarioAutenticado,
    id: number,
    simular = false,
  ): Promise<ResultadoValidarNomina> {
    try {
      return await this.transacciones.ejecutar(async (tx) => {
        const r = await this.validarEn(tx, usuario, id);
        if (simular) {
          throw new Deshacer({
            ...r,
            simulado: true,
            ...(r.status === 1 ? { resumen: await this.repo.totalesLibro(tx, id) } : {}),
          });
        }
        if (r.status !== 1) throw new Deshacer(r);
        return r;
      });
    } catch (e) {
      if (e instanceof Deshacer) return e.resultado as ResultadoValidarNomina;
      throw e;
    }
  }

  private async validarEn(
    tx: LegacyEjecutor,
    usuario: UsuarioAutenticado,
    id: number,
  ): Promise<ResultadoValidarNomina> {
    const cab = await this.repo.cabecera(tx, id);
    if (!cab) return { status: 0, msg: 'La liquidación no existe.' };
    if (cab.status === 2) {
      return {
        status: 0,
        msg: 'La nómina ya está validada. No se pueden generar asientos ni cambiar el estado.',
      };
    }
    const prima = semestrePrimaAlValidar(cab.fin);
    if (prima) {
      const p = await this.repo.primaDelSemestre(tx, id, prima.anio, prima.semestre);
      if (p.empleados > 0 && p.conPrima === 0) {
        return { status: 0, msg: mensajePrimaSinLiquidar(prima.anio, prima.semestre) };
      }
    }

    const asiento = await this.contabilizar(tx, usuario, cab);
    if (asiento.status !== 1) return asiento;

    await this.repo.cambiarEstado(tx, id, 2);
    const r = await this.repo.resumen(tx, id);
    const descripcion = descripcionHistorial(
      `Validada y contabilizada: ${resumenEmpleadosNeto(r.empleados, Decimal.desdeValorPhp(r.neto))}`,
    );
    await this.liquidaciones.registrarHistorial(tx, {
      ahora: formatearFechaHora(this.reloj.ahora()),
      idAutor: usuario.id,
      accion: 'validar',
      idLiquidacion: id,
      ref: cab.ref,
      inicio: cab.inicio || null,
      fin: cab.fin || null,
      descripcion,
      textoLog: textoLogAccion('validar', cab.ref, id, descripcion),
    });
    return { ...asiento, advertencias: await this.advertencias(tx, id) };
  }

  /** createAsientosContables2('nomina'): borra el asiento anterior, lo arma y lo inserta. */
  private async contabilizar(
    tx: LegacyEjecutor,
    usuario: UsuarioAutenticado,
    cab: CabeceraNomina,
  ): Promise<ResultadoValidarNomina> {
    const entidad = usuario.entity;
    const intento = (origen: string, docRef: string | null) => ({
      idUsuario: usuario.id,
      origen,
      idDoc: cab.id,
      docRef,
    });
    for (const a of await this.repo.fechasAsiento(tx, cab.id)) {
      const cerrado = await this.periodos.validarFecha(
        entidad,
        a.fecha,
        DOC_TYPE,
        'recontabilizar este documento',
        intento('recontabilizar', a.ref),
      );
      if (cerrado) return { status: 0, msg: cerrado };
    }
    try {
      await this.repo.borrarAsiento(tx, cab.id);
    } catch (e) {
      return {
        status: 0,
        msg:
          (await this.periodos.mensajeDesdeError(entidad, e)) ??
          'Ocurrió un error al eliminar los movimientos anteriores, por favor intentelo nuevamente.',
      };
    }

    const datos = await this.datos(tx, cab.id);
    const r = asientoNomina(datos);
    if (!r.ok) {
      return {
        status: 0,
        msg: 'La configuración contable de la nómina tiene errores: corrígelos y vuelve a validar.',
        errores: r.errores,
      };
    }

    const hoy = formatearFechaHora(this.reloj.ahora()).slice(0, 10);
    const fechaDoc = cab.fin || hoy;
    const f = await this.periodos.fechaParaContabilizar(
      tx,
      entidad,
      fechaDoc,
      DOC_TYPE,
      intento('contabilizar', cab.ref),
    );
    if ('error' in f) return { status: 0, msg: f.error };

    const partida = errorPartidaDobleNomina(r.movimientos);
    if (partida) {
      const descuadres = descuadresPorEmpleado(r.movimientos, datos.filas);
      return { status: 0, msg: partida, ...(descuadres.length ? { errores: descuadres } : {}) };
    }

    try {
      await this.repo.insertarAsiento(tx, cab.id, ordenLibro(r.movimientos), {
        fecha: f.fecha,
        fechaDocumento: f.original ?? f.fecha,
        idUsuario: usuario.id,
      });
    } catch (e) {
      return {
        status: 0,
        msg:
          (await this.periodos.mensajeDesdeError(entidad, e, 'contabilizar este documento')) ??
          'Ocurrió un error al guardar los asientos contables.',
      };
    }
    let msg = 'Movimiento confirmado en el libro contable.';
    if (f.original) {
      msg += ` La liquidación es del ${d2(f.original)}, pero ese periodo está cerrado: se contabilizó el ${d2(f.fecha)}.`;
      return { status: 1, msg, advertencias: [], fechaContable: f.fecha };
    }
    return { status: 1, msg, advertencias: [] };
  }

  /** Configuración, filas y saldos de provisión que necesita el asiento (procesar). */
  private async datos(tx: LegacyEjecutor, id: number) {
    const [roles, conceptos, entidades, cuentas, crudas] = [
      await this.repo.roles(tx),
      await this.repo.conceptosPorRol(tx),
      await this.repo.entidadesPorRol(tx),
      await this.repo.cuentas(tx),
      await this.repo.filas(tx, id),
    ];
    const ids = crudas.map((f) => f.id);
    const deducciones = await this.repo.deduccionesConCuenta(tx, ids);
    const libranzas = await this.repo.libranzas(tx, ids);
    const bonos = await this.repo.bonosConCuenta(tx, ids);
    const dobles = await this.repo.vacacionesDobles(tx, ids);
    const provisiones = await this.provisiones.provisionesLiquidacion(tx, id);

    const filas: FilaContable[] = [];
    for (const f of crudas) {
      const mapeo = f.idRol ? conceptos.get(f.idRol) : undefined;
      const saldo = async (cuenta: string | null | undefined, aplica: boolean) =>
        aplica && cuenta ? this.repo.saldoProvision(tx, cuenta, f.idUsuario) : 0;
      const p = provisiones.get(f.id);
      filas.push({
        ...f,
        provisiones: {
          cesantias: p?.cesantias ?? CERO,
          intereses: p?.intereses ?? CERO,
          prima: p?.prima ?? CERO,
          vacaciones: p?.vacaciones ?? CERO,
          pensionPatronal: p?.pensionPatronal ?? CERO,
          caja: p?.caja ?? CERO,
        },
        deduccionesConCuenta: deducciones.get(f.id) ?? [],
        libranzas: libranzas.get(f.id) ?? [],
        bonosConCuenta: bonos.get(f.id) ?? [],
        vacacionesDobles: dobles.get(f.id) ?? [],
        saldoPrima: await saldo(mapeo?.get('prima')?.credito, f.valorPrimaPeriodo.mayorQue(CERO)),
        saldoVacaciones: await saldo(
          mapeo?.get('vacaciones')?.credito,
          f.valorVacacionesPeriodo.mayorQue(CERO) && !!mapeo?.get('vacaciones')?.debito,
        ),
        saldoIntereses: await saldo(
          mapeo?.get('intereses_cesantias')?.credito,
          !Decimal.desdeTexto('1').mayorQue(f.interesesCesantias),
        ),
      });
    }
    return { roles, conceptos, entidades, cuentas, filas };
  }

  /**
   * advertenciasPasivosLaborales: saldos de pasivos laborales a nombre de un tercero (el empleado
   * registrado como tercero con su cédula, o el fondo de cesantías) que ningún pago ve.
   */
  private async advertencias(tx: LegacyEjecutor, id: number): Promise<string[]> {
    const porRol = new Map<number, Map<string, string[]>>();
    for (const c of await this.repo.cuentasPasivo(tx)) {
      if (!porRol.has(c.rol)) porRol.set(c.rol, new Map());
      const m = porRol.get(c.rol) as Map<string, string[]>;
      m.set(c.cuenta, [...(m.get(c.cuenta) ?? []), c.concepto]);
    }
    if (porRol.size === 0) return [];
    const out: string[] = [];
    const fondos = new Map<number, Map<string, string[]>>();
    for (const e of await this.repo.empleadosPasivos(tx, id)) {
      const cuentas = porRol.get(e.rol);
      if (!cuentas) continue;
      // Solo los dígitos: el NIT del tercero se compara sin puntos, espacios ni dígito de verificación.
      const cedula = e.cedula.replace(/\D/g, '');
      if (cedula !== '') {
        for (const s of await this.repo.saldosTercero(tx, [...cuentas.keys()], { cedula })) {
          out.push(
            advertenciaTerceroEmpleado(
              e.nombre,
              s.cuenta,
              cuentas.get(s.cuenta) ?? [],
              s.saldo,
              s.tercero,
              cedula,
            ),
          );
        }
      }
      if (e.fondo > 0) {
        for (const [cta, codigos] of cuentas) {
          if (codigos.some((c) => c === 'cesantias' || c === 'intereses_cesantias')) {
            if (!fondos.has(e.fondo)) fondos.set(e.fondo, new Map());
            fondos.get(e.fondo)?.set(cta, codigos);
          }
        }
      }
    }
    for (const [fondo, cuentas] of fondos) {
      for (const s of await this.repo.saldosTercero(tx, [...cuentas.keys()], {
        idTercero: fondo,
      })) {
        out.push(advertenciaFondo(s.tercero, s.cuenta, cuentas.get(s.cuenta) ?? [], s.saldo));
      }
    }
    return out;
  }

  /** _revertirContabilidadNominaCore: borra el asiento y la liquidación vuelve a Activa. */
  async revertir(usuario: UsuarioAutenticado, id: number): Promise<ResultadoRevertirNomina> {
    try {
      return await this.transacciones.ejecutar(async (tx) => {
        const r = await this.revertirEn(tx, usuario, id);
        if (r.status !== 1) throw new Deshacer(r);
        return r;
      });
    } catch (e) {
      if (e instanceof Deshacer) return e.resultado;
      throw e;
    }
  }

  private async revertirEn(
    tx: LegacyEjecutor,
    usuario: UsuarioAutenticado,
    id: number,
  ): Promise<ResultadoRevertirNomina> {
    const cab = await this.repo.cabecera(tx, id);
    if (!cab || cab.status !== 2) {
      return { status: 0, msg: 'La nómina no está en estado Liquidada.' };
    }
    if ((await this.repo.egresosValidos(tx, id)) > 0) {
      return {
        status: 0,
        msg: 'No se puede revertir: la nómina tiene egresos registrados. Elimínalos primero.',
      };
    }
    if (cab.inicio) {
      const n = await this.repo.pagosEntidadesMes(
        tx,
        Number(cab.inicio.slice(0, 4)),
        Number(cab.inicio.slice(5, 7)),
      );
      if (n > 0) {
        return {
          status: 0,
          msg: `No se puede revertir: ya hay ${n} pago(s) a entidades de este mes en Provisiones. Anúlalos primero desde Provisiones.`,
        };
      }
    }
    // Corrige Dolibarr: el asiento de un período cerrado no se borra (antes dependía del trigger).
    for (const a of await this.repo.fechasAsiento(tx, id)) {
      const cerrado = await this.periodos.validarFecha(
        usuario.entity,
        a.fecha,
        DOC_TYPE,
        'revertir la contabilización de este documento',
        { idUsuario: usuario.id, origen: 'revertir', idDoc: id, docRef: a.ref },
      );
      if (cerrado) return { status: 0, msg: cerrado };
    }
    try {
      await this.repo.borrarAsiento(tx, id);
    } catch (e) {
      const msg = await this.periodos.mensajeDesdeError(
        usuario.entity,
        e,
        'revertir la contabilización de este documento',
      );
      if (msg) return { status: 0, msg };
      throw e;
    }
    await this.repo.cambiarEstado(tx, id, 1);
    const descripcion = 'Contabilización revertida: la liquidación volvió a Activa';
    await this.liquidaciones.registrarHistorial(tx, {
      ahora: formatearFechaHora(this.reloj.ahora()),
      idAutor: usuario.id,
      accion: 'revertir',
      idLiquidacion: id,
      ref: cab.ref,
      inicio: cab.inicio || null,
      fin: cab.fin || null,
      descripcion,
      textoLog: textoLogAccion('revertir', cab.ref, id, descripcion),
    });
    return { status: 1, msg: 'Contabilidad revertida. La nómina volvió a estado Activa.' };
  }
}
