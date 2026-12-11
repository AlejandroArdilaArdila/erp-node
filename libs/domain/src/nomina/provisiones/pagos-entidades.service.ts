import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { EgresosLibresService, EgresosProveedorService } from '@erp/domain/compras';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import {
  armarPago,
  type ArmadoPago,
  desgloseTexto,
  type EntidadMes,
  nombreMes,
  pesos,
} from './pagos-entidades.js';
import { ProvisionesRepositorio } from './provisiones.repositorio.js';
import { PagosEntidadesRepositorio } from './pagos-entidades.repositorio.js';
import { MesPendiente, ResultadoPagoEntidad } from './provisiones.tipos.js';
import {
  UMBRAL,
  inicioDeMes,
  limpiarConcepto,
  limpiarCuenta,
  esquema,
  aEntero,
  aDecimal,
  fechaValida,
  CERO,
  sinPuntoFinal,
  motivo,
} from './pagos-entidades-peticion.reglas.js';
import { PagosEntidadesCuentasService } from './pagos-entidades-cuentas.service.js';
import { PagosEntidadesCierreService } from './pagos-entidades-cierre.service.js';
import { PagosEntidadesPilaService } from './pagos-entidades-pila.service.js';

/**
 * Pago a entidades desde Provisiones (ProvisionesPagosEntidades de custom/nomina): paga a una entidad
 * (EPS, AFP, ARL, caja o el tercero de una libranza) lo que le debe la nómina de un mes, una parte o
 * más, con un egreso libre (tipo 3, tercero la entidad, una línea débito por cuenta contra el banco)
 * registrado y validado en un paso con `EgresosLibresService`; en la misma transacción deja las filas
 * en llx_nomina_provisiones_pagos.
 *
 * Lo que se paga de verdad es la planilla PILA, que redondea cada aporte a la centena: el excedente
 * hasta el margen (NOMINA_PAGO_ENT_MARGEN_AJUSTE, $1.000 por defecto) va a la cuenta de ajuste al
 * peso; uno mayor pide el concepto (intereses de mora, mayor valor de aportes o corrección de otro
 * mes). Un saldo que no se va a pagar se cierra con una nota contable (cuenta por pagar contra la de
 * recuperación). "Pagar según PILA" propone el valor de cada entidad desde la planilla del mes.
 *
 * Corrige Dolibarr:
 *  - Lo pagado de la entidad se vuelve a leer dentro de la transacción, bajo el candado de los
 *    egresos (y en el cierre también el de las notas): dos pagos, o un pago y un cierre, a la vez no
 *    imputan de más (el FOR UPDATE del PHP no bloqueaba nada si aún no había pagos de la entidad).
 *  - Con centros de costo en las líneas no paga ni cierra: el egreso libre de erp-node aún no lleva
 *    el centro de costo por línea y el asiento quedaría sin él (mercaboy no los usa).
 *
 * Fachada que usa el controlador: simular, pagar y anular viven acá; el cierre de la diferencia,
 * la propuesta PILA y lo compartido (cuentas, margen, entidad) en sus servicios.
 */
@Injectable()
export class PagosEntidadesService {
  constructor(
    private readonly repo: ProvisionesRepositorio,
    private readonly pagos: PagosEntidadesRepositorio,
    private readonly libres: EgresosLibresService,
    private readonly egresos: EgresosProveedorService,
    private readonly reloj: Reloj,
    private readonly cuentas: PagosEntidadesCuentasService,
    private readonly cierre: PagosEntidadesCierreService,
    private readonly propuesta: PagosEntidadesPilaService,
  ) {}

  margen(): Promise<Decimal> {
    return this.cuentas.margen();
  }

  configAjustes(): Promise<Record<string, unknown>> {
    return this.cuentas.configAjustes();
  }

  buscarCuentas(
    filtro: unknown,
  ): Promise<Array<{ codigo: string; nombre: string; texto: string }>> {
    return this.cuentas.buscarCuentas(filtro);
  }

  mesesPendientesEntidad(
    idTercero: number,
    anioExcluir: number,
    mesExcluir: number,
  ): Promise<MesPendiente[]> {
    return this.cuentas.mesesPendientesEntidad(idTercero, anioExcluir, mesExcluir);
  }

  /** armarPago con sus lecturas: entidad, margen, cuentas y la entidad en el mes de la corrección. */
  private async armar(
    anio: number,
    mes: number,
    idTercero: number,
    valor: Decimal | null,
    o: { concepto: string; mesCorreccion: string; cuentas: Record<string, string> },
  ): Promise<{ armado: ArmadoPago; ent: EntidadMes | null }> {
    const ent = await this.cuentas.entidad(anio, mes, idTercero);
    const concepto = limpiarConcepto(o.concepto);
    const mm = /^(\d{4})-(\d{2})$/.exec(o.mesCorreccion);
    const correccion =
      concepto === 'CORRECCION' && mm && !(Number(mm[1]) === anio && Number(mm[2]) === mes)
        ? await this.cuentas.entidad(Number(mm[1]), Number(mm[2]), idTercero)
        : null;
    const elegidas: Record<string, string> = {};
    for (const [c, cta] of Object.entries(o.cuentas)) {
      const k = limpiarConcepto(c);
      const v = limpiarCuenta(cta);
      if (k !== '' && v !== '') elegidas[k] = v;
    }
    const armado = armarPago({
      ent,
      anio,
      mes,
      valor,
      concepto,
      mesCorreccion: o.mesCorreccion,
      margen: await this.cuentas.margen(),
      conAjustes: await this.pagos.conAjustes(),
      cuentas: await this.cuentas.cuentasConceptos(elegidas),
      correccion,
    });
    return { armado, ent };
  }

  /** Respuesta de status 2 (falta el concepto del excedente) con las opciones y los meses. */
  private async requiereConcepto(
    a: Extract<ArmadoPago, { status: 2 }>,
    ent: EntidadMes,
    anio: number,
    mes: number,
  ): Promise<ResultadoPagoEntidad> {
    const meses = await this.cuentas.mesesPendientesEntidad(ent.fk_soc, anio, mes);
    return {
      status: 2,
      requiere_concepto: 1,
      ent: { fk_soc: ent.fk_soc, nombre: ent.nombre, tipo: ent.tipo, tipo_label: ent.tipo_label },
      valor: a.valor.toString(),
      pendiente: a.pendiente.toString(),
      excedente: a.excedente.toString(),
      margen: a.margen.toString(),
      opciones: await this.cuentas.opcionesExcedente(meses),
      meses_correccion: meses,
      msg: a.msg,
    };
  }

  /** Desglose de un pago sin guardarlo, para confirmarlo (pagoEntidades/simular). */
  async simular(cuerpo: unknown): Promise<ResultadoPagoEntidad> {
    if (!(await this.cuentas.disponible())) {
      return {
        status: 0,
        msg: 'Falta reinicializar el módulo de Nómina para registrar pagos a entidades.',
      };
    }
    const r = esquema.safeParse(cuerpo ?? {});
    if (!r.success) return { status: 0, msg: 'Datos incompletos.' };
    const anio = aEntero(r.data.anio);
    const mes = aEntero(r.data.mes);
    const idTercero = aEntero(r.data.idTercero);
    const valor = r.data.valor === '' ? null : aDecimal(r.data.valor);
    const { armado, ent } = await this.armar(anio, mes, idTercero, valor, r.data);
    if (armado.status === 0) return armado;
    if (armado.status === 2) return this.requiereConcepto(armado, ent as EntidadMes, anio, mes);
    const e = ent as EntidadMes;
    return {
      status: 1,
      msg: '',
      ent: { fk_soc: e.fk_soc, nombre: e.nombre, tipo: e.tipo, tipo_label: e.tipo_label },
      valor: armado.valor.toString(),
      pendiente: armado.pendiente.toString(),
      excedente: armado.excedente.toString(),
      queda_pendiente: armado.queda_pendiente.toString(),
      desglose: desgloseTexto(armado.desglose),
    };
  }

  /**
   * Genera y valida el egreso a una entidad por lo pendiente del mes, una parte o más (el excedente
   * se registra según armarPago).
   */
  async pagar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ResultadoPagoEntidad> {
    if (!(await this.cuentas.disponible())) {
      return {
        status: 0,
        msg: 'Falta reinicializar el módulo de Nómina para registrar pagos a entidades.',
      };
    }
    const r = esquema.safeParse(cuerpo ?? {});
    if (!r.success) return { status: 0, msg: 'Datos incompletos.' };
    const anio = aEntero(r.data.anio);
    const mes = aEntero(r.data.mes);
    const idTercero = aEntero(r.data.idTercero);
    const fecha = r.data.fecha.trim();
    if (anio <= 0 || mes < 1 || mes > 12 || idTercero <= 0) {
      return { status: 0, msg: 'Datos incompletos.' };
    }
    if (!fechaValida(fecha)) return { status: 0, msg: 'Indica la fecha del egreso.' };
    if (fecha < inicioDeMes(anio, mes)) {
      return {
        status: 0,
        msg: `La fecha del egreso no puede ser anterior a ${nombreMes(mes)} ${anio}, el mes que se está pagando.`,
      };
    }
    const metodos = r.data.metodosPago
      .map((m) => ({ idCuenta: aEntero(m.idCuenta), valor: aDecimal(m.valor).redondear(2) }))
      .filter((m) => m.idCuenta > 0 && m.valor.mayorQue(CERO));
    if (metodos.length === 0) return { status: 0, msg: 'Elige el medio de pago.' };

    const antes = await this.cuentas.pagadoEntidad(this.repo.ejecutorLectura(), idTercero);
    const valorPedido = r.data.valor === '' ? null : aDecimal(r.data.valor);
    const { armado, ent: entMes } = await this.armar(anio, mes, idTercero, valorPedido, r.data);
    if (armado.status === 0) return armado;
    if (armado.status === 2) return this.requiereConcepto(armado, entMes as EntidadMes, anio, mes);
    const ent = entMes as EntidadMes;
    const valor = armado.valor;
    const sumaMetodos = metodos.reduce((s, m) => s.sumar(m.valor), CERO).redondear(2);
    if (sumaMetodos.restar(valor).absoluto().mayorQue(UMBRAL)) {
      return { status: 0, msg: 'La suma de los medios de pago no coincide con el valor a pagar.' };
    }
    if (armado.filas.some((f) => f.fk_centro_costos !== null && f.fk_centro_costos > 0)) {
      return {
        status: 0,
        msg: `Lo que se debe a ${ent.nombre} está repartido por centro de costo, y el egreso de la aplicación web aún no lo maneja: regístralo en el ERP clásico.`,
      };
    }

    const observacion = `Pago ${ent.tipo_label} - ${nombreMes(mes)} ${anio}`;
    const ahora = formatearFechaHora(this.reloj.ahora());
    const conAjustes = await this.pagos.conAjustes();
    try {
      const eg = await this.libres.registrar(
        actor,
        {
          tipoTercero: 'proveedor',
          idTercero,
          fecha,
          observacion,
          medios: metodos.map((m) => ({ idCuenta: m.idCuenta, valor: m.valor.toString() })),
          lineas: armado.lineasEgreso.map((l) => ({
            cuenta: l.cuenta,
            detalle: l.detalle,
            descripcion: l.descripcion,
            debito: l.debito.toString(),
          })),
        },
        // El permiso es el de Nómina (nomina.liquidador.write), que revisa la ruta.
        () => true,
        async (tx, egreso) => {
          // Lo pagado de esta entidad, otra vez bajo el candado de los egresos: si otro pago entró
          // entre la lectura y el candado, no se imputa de más.
          await this.cuentas.exigirSinCambios(tx, antes, ent);
          for (const f of armado.filas) {
            await this.pagos.registrarPagoEntidad(
              tx,
              {
                anio: f.anio,
                mes: f.mes,
                idTercero,
                tipo: ent.tipo,
                cuenta: f.cuenta,
                centroCostos: f.fk_centro_costos,
                valor: f.valor.toString(),
                idEgreso: egreso.idEgreso,
                idUsuario: actor.id,
                ahora,
                concepto: f.concepto,
              },
              conAjustes,
            );
          }
          // Las cuentas de ajuste usadas quedan sugeridas para el próximo pago
          await this.cuentas.recordarCuentas(tx, armado.cuentas_usadas);
        },
        { terceroActivo: true },
      );
      const ajustes = armado.desglose.filter((d) => d.concepto !== 'PAGO');
      const txtAj =
        ajustes.length > 0
          ? ` (${ajustes.map((d) => `${d.concepto_label.toLowerCase()} ${pesos(d.valor)}`).join(', ')})`
          : '';
      return {
        status: 1,
        msg: `Egreso ${eg.ref} generado a ${sinPuntoFinal(ent.nombre)}${txtAj}.`,
        idEgreso: eg.idEgreso,
        ref: eg.ref,
        valor: valor.toString(),
      };
    } catch (err) {
      const m = motivo(err);
      if (m !== null) return { status: 0, msg: `No se pudo crear el egreso: ${m}` };
      throw err;
    }
  }

  cerrarDiferencia(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ResultadoPagoEntidad> {
    return this.cierre.cerrarDiferencia(actor, cuerpo);
  }

  propuestaPila(cuerpo: unknown): Promise<Record<string, unknown>> {
    return this.propuesta.propuestaPila(cuerpo);
  }

  /** Anula el egreso de un pago a entidad: lo imputado vuelve a quedar pendiente. */
  async anular(actor: UsuarioAutenticado, idEgreso: number): Promise<ResultadoPagoEntidad> {
    if (!(await this.cuentas.disponible())) {
      return { status: 0, msg: 'Falta reinicializar el módulo de Nómina.' };
    }
    const id = Number.isInteger(idEgreso) ? idEgreso : 0;
    const pago = id > 0 ? await this.pagos.pagoDeEgreso(id) : null;
    if (!pago) return { status: 0, msg: 'Ese egreso no es un pago a entidades de Provisiones.' };
    if (pago.estado === 20) {
      return { status: 0, msg: `El egreso ${pago.ref} ya está anulado.` };
    }
    try {
      await this.egresos.anularEgreso(actor, id, [3], () => Promise.resolve(null));
    } catch (err) {
      const m = motivo(err);
      if (m !== null) return { status: 0, msg: m };
      throw err;
    }
    return {
      status: 1,
      msg: `Egreso ${pago.ref} anulado. Su valor vuelve a quedar pendiente.`,
    };
  }

  anularCierre(actor: UsuarioAutenticado, idNota: number): Promise<ResultadoPagoEntidad> {
    return this.cierre.anularCierre(actor, idNota);
  }
}
