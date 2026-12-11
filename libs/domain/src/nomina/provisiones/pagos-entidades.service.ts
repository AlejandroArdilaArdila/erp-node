import { HttpException, Injectable } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import {
  CANDADO_EGRESOS,
  EgresosLibresService,
  EgresosProveedorService,
  MotorEgresosService,
} from '@erp/domain/compras';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  CANDADO_NOTAS,
  type LineaNota,
  NotasContablesService,
  NotasGeneradasService,
  type NumeracionNotas,
} from '@erp/domain/contabilidad';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { entero, texto } from '../comun/valores.js';
import { PilaService } from '../pila/pila.service.js';
import {
  armarPago,
  type ArmadoPago,
  ccPrincipal,
  CONCEPTOS_PAGO,
  CONSTANTE_MARGEN,
  CONSTANTES_CUENTA,
  type CuentaConcepto,
  desgloseTexto,
  type EntidadMes,
  margenAjuste,
  nombreMes,
  saldoPendiente,
  pesos,
  TIPOS_ENTIDAD,
  tratamientoPila,
} from './pagos-entidades.js';
import { ProvisionesRepositorio, TABLAS_PROVISIONES } from './provisiones.repositorio.js';
import { ProvisionesService } from './provisiones.service.js';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const UMBRAL = Decimal.desdeTexto('0.005');
const CERO = Decimal.CERO;
const ENTIDAD = 1;
/** Origen para el registro de periodos cerrados. */
const ORIGEN = 'nomina-pagos-entidades';
const MENSAJE_PERIODO_CERRADO =
  'El cierre está contabilizado en un periodo cerrado: no se puede anular desde Nómina. Pida reabrir el periodo o registre el ajuste con una nota contable.';

/** Número del cuerpo como lo leía PHP ((float) / (int)): texto o número; lo demás, 0. */
const numero = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined ? '' : String(v).trim().replace(',', '.')));
const textoLibre = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined ? '' : String(v)));

const esquema = z.object({
  anio: numero,
  mes: numero,
  idTercero: numero,
  /** Vacío o ausente: todo lo pendiente. */
  valor: numero,
  fecha: z.string().optional().default(''),
  metodosPago: z
    .array(z.object({ idCuenta: numero, valor: numero }))
    .max(10)
    .optional()
    .default([]),
  /** Concepto del excedente, mes de la corrección (AAAA-MM) y cuentas elegidas por concepto. */
  concepto: textoLibre,
  mesCorreccion: textoLibre,
  cuentas: z.record(z.string(), textoLibre).optional().default({}),
});

const esquemaCierre = z.object({
  anio: numero,
  mes: numero,
  idTercero: numero,
  fecha: z.string().optional().default(''),
  observacion: textoLibre,
  cuenta: textoLibre,
});

/** Respuesta de pagar, cerrar y anular: status 1 = bien, 2 = falta el concepto, 0 = error (como el PHP). */
export interface ResultadoPagoEntidad {
  status: 0 | 1 | 2;
  msg: string;
  idEgreso?: number;
  idNota?: number;
  ref?: string;
  valor?: string;
  [extra: string]: unknown;
}

type MesPendiente = { anio: number; mes: number; clave: string; label: string; pendiente: string };

const aDecimal = (v: string): Decimal =>
  /^-?\d+(\.\d+)?$/.test(v) ? Decimal.desdeTexto(v) : Decimal.CERO;
const aEntero = (v: string): number => (/^-?\d+/.test(v) ? Number.parseInt(v, 10) : 0);
const fechaValida = (f: string): boolean => {
  if (!FECHA.test(f)) return false;
  const d = new Date(`${f}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
};
const inicioDeMes = (anio: number, mes: number) =>
  `${String(anio).padStart(4, '0')}-${String(mes).padStart(2, '0')}-01`;
/** Concepto del excedente como lo limpia el PHP: solo letras y _, en mayúscula. */
const limpiarConcepto = (c: string) => c.replace(/[^A-Za-z_]/g, '').toUpperCase();
/** Cuenta elegida como la limpia el PHP. */
const limpiarCuenta = (c: string) => c.replace(/[^0-9A-Za-z.-]/g, '');
const sinPuntoFinal = (n: string) => n.replace(/[. ]+$/, '');
const mesLabel = (anio: number, mes: number) => {
  const n = nombreMes(mes);
  return `${n.charAt(0).toUpperCase()}${n.slice(1)} ${anio}`;
};

/** Mensaje de un error HTTP de los servicios de egresos y notas. */
function motivo(err: unknown): string | null {
  if (!(err instanceof HttpException)) return null;
  const r = err.getResponse() as { error?: string; message?: string } | string;
  return typeof r === 'string' ? r : (r.error ?? r.message ?? err.message);
}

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
 */
@Injectable()
export class PagosEntidadesService {
  constructor(
    private readonly provisiones: ProvisionesService,
    private readonly repo: ProvisionesRepositorio,
    private readonly libres: EgresosLibresService,
    private readonly egresos: EgresosProveedorService,
    private readonly reloj: Reloj,
    private readonly constantes: ConstantesService,
    private readonly pila: PilaService,
    private readonly motor: MotorEgresosService,
    private readonly generadas: NotasGeneradasService,
    private readonly notas: NotasContablesService,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  private async disponible(): Promise<boolean> {
    return (await this.repo.tablas([TABLAS_PROVISIONES.pagosEntidades])).has(
      TABLAS_PROVISIONES.pagosEntidades,
    );
  }

  /** Margen del ajuste al peso (constante o $1.000). */
  async margen(): Promise<Decimal> {
    return margenAjuste((await this.constantes.valores([CONSTANTE_MARGEN])).get(CONSTANTE_MARGEN));
  }

  /**
   * Cuenta de cada concepto de ajuste (cuentaConcepto): la elegida en la pantalla o, si no, la
   * última usada (su constante); '' si no hay o no existe activa en el plan de cuentas.
   */
  private async cuentasConceptos(
    elegidas: Readonly<Record<string, string>>,
    conceptos: readonly string[] = Object.keys(CONSTANTES_CUENTA),
  ): Promise<Record<string, CuentaConcepto & { nombre: string | null }>> {
    const v = await this.constantes.valores(Object.values(CONSTANTES_CUENTA));
    const out: Record<string, CuentaConcepto & { nombre: string | null }> = {};
    for (const c of conceptos) {
      const elegida = (elegidas[c] ?? '').trim();
      const cta = elegida !== '' ? elegida : (v.get(CONSTANTES_CUENTA[c] ?? '') ?? '').trim();
      const nombre = cta !== '' ? await this.repo.nombreCuenta(cta) : null;
      const label = (CONCEPTOS_PAGO[c] ?? c).toLowerCase();
      out[c] = {
        cuenta: nombre !== null ? cta : '',
        nombre,
        msgFalta:
          cta !== ''
            ? `La cuenta ${cta} (${label}) no existe o está inactiva en el plan de cuentas. Elige otra.`
            : `Elige la cuenta contable de ${label}.`,
      };
    }
    return out;
  }

  /** Margen y cuentas de los ajustes, para la pantalla (configAjustes). */
  async configAjustes(): Promise<Record<string, unknown>> {
    const cuentas = await this.cuentasConceptos({});
    return {
      margen: (await this.margen()).toString(),
      ajustes: (await this.repo.conAjustes()) ? 1 : 0,
      cuentas: Object.fromEntries(
        Object.entries(cuentas).map(([c, x]) => [
          c,
          {
            label: CONCEPTOS_PAGO[c],
            cuenta: x.cuenta,
            nombre: x.cuenta !== '' ? x.nombre : '',
            texto: x.cuenta !== '' ? `${x.cuenta} - ${x.nombre ?? ''}` : '',
            ok: x.cuenta !== '' ? 1 : 0,
          },
        ]),
      ),
    };
  }

  /** Cuentas del plan de cuentas para los selectores (buscarCuentas). */
  async buscarCuentas(
    filtro: unknown,
  ): Promise<Array<{ codigo: string; nombre: string; texto: string }>> {
    const f = typeof filtro === 'string' ? filtro.slice(0, 60) : '';
    return (await this.repo.buscarCuentas(f)).map((o) => {
      const codigo = texto(o.codigo) ?? '';
      const nombre = texto(o.nombre) ?? '';
      return { codigo, nombre, texto: `${codigo} - ${nombre}` };
    });
  }

  /** La entidad en el mes (entidadesMes con fk_soc). */
  private async entidad(anio: number, mes: number, idTercero: number): Promise<EntidadMes | null> {
    return (
      (await this.provisiones.entidadesDelMes(anio, mes)).find((e) => e.fk_soc === idTercero) ??
      null
    );
  }

  /**
   * Meses (distintos del indicado) en los que la entidad aún tiene saldo pendiente: destinos de una
   * corrección (mesesPendientesEntidad).
   */
  async mesesPendientesEntidad(
    idTercero: number,
    anioExcluir: number,
    mesExcluir: number,
  ): Promise<MesPendiente[]> {
    const out: MesPendiente[] = [];
    for (const [y, m] of await this.repo.mesesConMovimiento(null)) {
      if (y === anioExcluir && m === mesExcluir) continue;
      const ent = await this.entidad(y, m, idTercero);
      if (!ent) continue;
      const pend = saldoPendiente(ent);
      if (pend.mayorQue(UMBRAL)) {
        out.push({
          anio: y,
          mes: m,
          clave: inicioDeMes(y, m).slice(0, 7),
          label: mesLabel(y, m),
          pendiente: pend.toString(),
        });
      }
    }
    return out;
  }

  /** Conceptos que se pueden elegir para un excedente mayor al margen (opcionesExcedente). */
  private async opcionesExcedente(
    meses: readonly MesPendiente[],
  ): Promise<Array<Record<string, unknown>>> {
    const cuentas = await this.cuentasConceptos({}, ['MORA', 'MAYOR_VALOR']);
    const out: Array<Record<string, unknown>> = ['MORA', 'MAYOR_VALOR'].map((c) => {
      const x = cuentas[c];
      return {
        id: c,
        label: CONCEPTOS_PAGO[c],
        disponible: 1,
        motivo: '',
        cuenta: x?.cuenta ?? '',
        cuenta_texto: x && x.cuenta !== '' ? `${x.cuenta} - ${x.nombre ?? ''}` : '',
      };
    });
    out.push({
      id: 'CORRECCION',
      label: CONCEPTOS_PAGO.CORRECCION,
      disponible: meses.length > 0 ? 1 : 0,
      motivo: meses.length > 0 ? '' : 'Esta entidad no tiene saldo pendiente en otros meses.',
    });
    return out;
  }

  /** armarPago con sus lecturas: entidad, margen, cuentas y la entidad en el mes de la corrección. */
  private async armar(
    anio: number,
    mes: number,
    idTercero: number,
    valor: Decimal | null,
    o: { concepto: string; mesCorreccion: string; cuentas: Record<string, string> },
  ): Promise<{ armado: ArmadoPago; ent: EntidadMes | null }> {
    const ent = await this.entidad(anio, mes, idTercero);
    const concepto = limpiarConcepto(o.concepto);
    const mm = /^(\d{4})-(\d{2})$/.exec(o.mesCorreccion);
    const correccion =
      concepto === 'CORRECCION' && mm && !(Number(mm[1]) === anio && Number(mm[2]) === mes)
        ? await this.entidad(Number(mm[1]), Number(mm[2]), idTercero)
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
      margen: await this.margen(),
      conAjustes: await this.repo.conAjustes(),
      cuentas: await this.cuentasConceptos(elegidas),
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
    const meses = await this.mesesPendientesEntidad(ent.fk_soc, anio, mes);
    return {
      status: 2,
      requiere_concepto: 1,
      ent: { fk_soc: ent.fk_soc, nombre: ent.nombre, tipo: ent.tipo, tipo_label: ent.tipo_label },
      valor: a.valor.toString(),
      pendiente: a.pendiente.toString(),
      excedente: a.excedente.toString(),
      margen: a.margen.toString(),
      opciones: await this.opcionesExcedente(meses),
      meses_correccion: meses,
      msg: a.msg,
    };
  }

  /** Desglose de un pago sin guardarlo, para confirmarlo (pagoEntidades/simular). */
  async simular(cuerpo: unknown): Promise<ResultadoPagoEntidad> {
    if (!(await this.disponible())) {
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

  /** Lo pagado de la entidad por mes, cuenta y centro de costo (para ver si otro entró). */
  private async pagadoEntidad(ej: LegacyEjecutor, idTercero: number): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const f of await this.repo.pagadoEntidad(ej, idTercero)) {
      const cc = f.fk_centro_costos === null ? 0 : entero(f.fk_centro_costos);
      out.set(
        `${entero(f.anio)}-${entero(f.mes)}|${texto(f.cuenta) ?? ''}|${cc}`,
        Decimal.desdeValorPhp(f.valor).redondear(2).toString(),
      );
    }
    return out;
  }

  private static mismoPagado(a: Map<string, string>, b: Map<string, string>): boolean {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (b.get(k) !== v) return false;
    return true;
  }

  private async exigirSinCambios(
    tx: LegacyEjecutor,
    antes: Map<string, string>,
    ent: EntidadMes,
  ): Promise<void> {
    if (!PagosEntidadesService.mismoPagado(antes, await this.pagadoEntidad(tx, ent.fk_soc))) {
      throw new HttpException(
        { error: `Otro pago a ${ent.nombre} se registró mientras tanto: vuelve a cargar el mes.` },
        409,
      );
    }
  }

  /** Guarda como sugeridas (su constante) las cuentas de ajuste usadas (recordarCuentas). */
  private async recordarCuentas(tx: LegacyEjecutor, usadas: Record<string, string>): Promise<void> {
    const actuales = await this.constantes.valores(Object.values(CONSTANTES_CUENTA));
    for (const [c, cta] of Object.entries(usadas)) {
      const nombre = CONSTANTES_CUENTA[c] ?? '';
      if (nombre !== '' && cta !== '' && cta !== (actuales.get(nombre) ?? '')) {
        await this.constantes.guardar(tx, nombre, cta, ENTIDAD);
      }
    }
  }

  /**
   * Genera y valida el egreso a una entidad por lo pendiente del mes, una parte o más (el excedente
   * se registra según armarPago).
   */
  async pagar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ResultadoPagoEntidad> {
    if (!(await this.disponible())) {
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

    const antes = await this.pagadoEntidad(this.repo.ejecutorLectura(), idTercero);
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
    const conAjustes = await this.repo.conAjustes();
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
          await this.exigirSinCambios(tx, antes, ent);
          for (const f of armado.filas) {
            await this.repo.registrarPagoEntidad(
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
          await this.recordarCuentas(tx, armado.cuentas_usadas);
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

  /**
   * Cierra el saldo pendiente de una entidad en un mes (diferencia que no se va a pagar) con una nota
   * contable validada: débito a cada cuenta por pagar, crédito a la cuenta de recuperación
   * (cerrarDiferencia). Se anula desde Provisiones y el saldo vuelve a quedar pendiente.
   */
  async cerrarDiferencia(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<ResultadoPagoEntidad> {
    if (!(await this.repo.conAjustes())) {
      return { status: 0, msg: 'Falta reinicializar el módulo de Nómina para cerrar diferencias.' };
    }
    const r = esquemaCierre.safeParse(cuerpo ?? {});
    if (!r.success) return { status: 0, msg: 'Datos incompletos.' };
    const anio = aEntero(r.data.anio);
    const mes = aEntero(r.data.mes);
    const idTercero = aEntero(r.data.idTercero);
    const fecha = r.data.fecha.trim();
    if (anio <= 0 || mes < 1 || mes > 12 || idTercero <= 0) {
      return { status: 0, msg: 'Datos incompletos.' };
    }
    if (!fechaValida(fecha)) return { status: 0, msg: 'Indica la fecha de la nota.' };
    if (fecha < inicioDeMes(anio, mes)) {
      return {
        status: 0,
        msg: `La fecha de la nota no puede ser anterior a ${nombreMes(mes)} ${anio}.`,
      };
    }
    const observacion = r.data.observacion.trim();
    if (observacion === '') return { status: 0, msg: 'Escribe por qué se cierra la diferencia.' };
    const cta = (await this.cuentasConceptos({ CIERRE: limpiarCuenta(r.data.cuenta) }, ['CIERRE']))
      .CIERRE as CuentaConcepto;
    if (cta.cuenta === '') return { status: 0, msg: cta.msgFalta };

    const antes = await this.pagadoEntidad(this.repo.ejecutorLectura(), idTercero);
    const ent = await this.entidad(anio, mes, idTercero);
    const lineas = ent ? ent.lineas.filter((l) => l.pendiente.mayorQue(UMBRAL)) : [];
    const total = lineas.reduce((s, l) => s.sumar(l.pendiente), CERO).redondear(2);
    if (!ent || lineas.length === 0 || !total.mayorQue(UMBRAL)) {
      return { status: 0, msg: 'Esta entidad no tiene saldo pendiente en el mes.' };
    }
    if (lineas.some((l) => l.fk_centro_costos !== null && l.fk_centro_costos > 0)) {
      return {
        status: 0,
        msg: `Lo que se debe a ${ent.nombre} está repartido por centro de costo, y la aplicación web aún no lo maneja: cierra la diferencia en el ERP clásico.`,
      };
    }
    const mesTexto = `${nombreMes(mes)} ${anio}`;
    const desc = `Cierre de diferencia ${ent.tipo_label} - ${mesTexto}`;
    const plan = [
      ...lineas.map((l) => ({
        cuenta: l.cuenta,
        detalle: `${ent.tipo_label} por pagar - ${mesTexto}`,
        debito: l.pendiente,
        credito: CERO,
        cc: l.fk_centro_costos,
      })),
      {
        cuenta: cta.cuenta,
        detalle: `Recuperación diferencia ${ent.tipo_label} - ${mesTexto}`,
        debito: CERO,
        credito: total,
        cc: ccPrincipal(lineas),
      },
    ];
    let numeracion: NumeracionNotas;
    try {
      numeracion = await this.generadas.numeracion('cierra la diferencia desde el ERP clásico');
    } catch (err) {
      const m = motivo(err);
      if (m !== null) return { status: 0, msg: m };
      throw err;
    }
    const empresa = await this.notas.empresa();
    const ahora = formatearFechaHora(this.reloj.ahora());
    try {
      const nota = await this.transacciones.ejecutarConBloqueos(
        [CANDADO_EGRESOS, CANDADO_NOTAS],
        async (tx) => {
          await this.exigirSinCambios(tx, antes, ent);
          const puc = await this.motor.cuentasPuc(tx, [...new Set(plan.map((l) => l.cuenta))]);
          const lineasNota: LineaNota[] = plan.map((l, i) => {
            const c = puc.get(l.cuenta);
            // Corrige Dolibarr: guardarNotaContable no revisaba que la cuenta existiera ni fuera hoja.
            if (!c || !c.activa || !c.hoja) {
              throw new HttpException(
                {
                  error: `línea ${i + 1}: la cuenta ${l.cuenta} no existe en el plan de cuentas, está inactiva o tiene subcuentas.`,
                },
                409,
              );
            }
            return {
              cuenta: c.codigo,
              nombreCuenta: c.nombre,
              tipoTercero: 2,
              idTercero,
              tercero: null,
              idCentroCostos: l.cc,
              centroCostos: null,
              base: '0',
              detalle: l.detalle,
              descripcion: desc,
              debito: l.debito.toString(),
              credito: l.credito.toString(),
            };
          });
          const n = await this.generadas.crearValidada(tx, actor, {
            numeracion,
            fecha,
            observacion: `${desc} - ${sinPuntoFinal(ent.nombre)}: ${observacion}`,
            lineas: lineasNota,
            // Como nominaTipoNotaCausacion: sin máscara por tipo la nota queda sin tipo.
            tipoNota: null,
            origen: ORIGEN,
            accion: 'cerrar la diferencia',
            empresa,
          });
          for (const l of lineas) {
            await this.repo.registrarPagoEntidad(
              tx,
              {
                anio,
                mes,
                idTercero,
                tipo: ent.tipo,
                cuenta: l.cuenta,
                centroCostos: l.fk_centro_costos,
                valor: l.pendiente.toString(),
                idEgreso: 0,
                idUsuario: actor.id,
                ahora,
                concepto: 'CIERRE',
                idNota: n.idNota,
                observacion,
              },
              true,
            );
          }
          await this.recordarCuentas(tx, { CIERRE: cta.cuenta });
          return n;
        },
      );
      return {
        status: 1,
        idNota: nota.idNota,
        ref: nota.ref,
        msg: `Nota ${nota.ref} generada: el saldo de ${pesos(total)} con ${sinPuntoFinal(ent.nombre)} de ${mesTexto} queda cerrado.`,
      };
    } catch (err) {
      const m = motivo(err);
      if (m !== null) return { status: 0, msg: `No se pudo cerrar la diferencia: ${m}` };
      throw err;
    }
  }

  /**
   * "Pagar según PILA" (propuestaPila): el valor de cada entidad en la planilla del mes frente a lo
   * pendiente y cómo se registraría la diferencia. La entidad de la planilla se lleva a su tercero
   * con c_nomina_configuracion_seguridad_social.valor.
   */
  async propuestaPila(cuerpo: unknown): Promise<Record<string, unknown>> {
    const c = (cuerpo ?? {}) as Record<string, unknown>;
    const texto = (v: unknown): string =>
      typeof v === 'string' || typeof v === 'number' ? String(v) : '';
    const anio = aEntero(texto(c.anio ?? c.year));
    const mes = aEntero(texto(c.mes ?? c.month));
    if (anio <= 0 || mes < 1 || mes > 12) return { status: 0, msg: 'Indica el año y el mes.' };
    const pila = await this.pila.generar(anio, mes);
    if (!pila.ok) {
      return { status: 0, msg: `No se pudo armar la planilla del mes: ${pila.avisos.join(' ')}` };
    }
    const avisos: string[] = [];
    if (pila.borrador)
      avisos.push('La planilla sale de nóminas sin validar: revisa antes de pagar.');
    const pe = pila.por_entidad ?? { entidades: [], sinEntidad: [], parafiscales: CERO };
    for (const s of pe.sinEntidad) {
      avisos.push(
        `La planilla tiene ${pesos(s.valor)} de ${s.code} de empleados sin entidad asignada: no se pueden pagar desde aquí.`,
      );
    }
    if (pe.parafiscales.mayorQue(CERO)) {
      avisos.push(
        `La planilla tiene ${pesos(pe.parafiscales)} de SENA e ICBF, que la nómina no causa: no se pagan desde aquí.`,
      );
    }
    const terceroDe = new Map(
      (await this.repo.tercerosDeEntidades(pe.entidades.map((x) => x.id))).map((f) => [
        entero(f.rowid),
        entero(f.valor),
      ]),
    );
    const pilaSoc = new Map<number, Decimal>();
    for (const x of pe.entidades) {
      const soc = terceroDe.get(x.id) ?? 0;
      if (soc <= 0) {
        avisos.push(
          `${x.nombre} (${x.code}, ${pesos(x.valor)} en la planilla) no tiene tercero configurado en la configuración de seguridad social: no se puede pagar desde aquí.`,
        );
        continue;
      }
      pilaSoc.set(soc, (pilaSoc.get(soc) ?? CERO).sumar(x.valor));
    }

    const margen = await this.margen();
    const conAjustes = await this.repo.conAjustes();
    const ents = new Map<number, EntidadMes>();
    for (const e of await this.provisiones.entidadesDelMes(anio, mes)) {
      if (['EPS', 'AFP', 'ARL', 'CAJA'].includes(e.tipo)) ents.set(e.fk_soc, e);
    }
    const socs = [...new Set([...ents.keys(), ...pilaSoc.keys()])];
    const nombres = new Map(
      (await this.repo.terceros(socs.filter((s) => !ents.has(s)))).map((f) => [
        entero(f.rowid),
        { nombre: texto(f.nom) ?? '', nit: texto(f.siren) ?? '' },
      ]),
    );
    const out: Array<Record<string, unknown> & { tipo: string; nombre: string }> = [];
    for (const soc of socs) {
      const e = ents.get(soc);
      const valPila = (pilaSoc.get(soc) ?? CERO).redondear(2);
      const pend = e ? saldoPendiente(e) : CERO;
      const n = nombres.get(soc);
      const base = e ?? {
        fk_soc: soc,
        nombre: n?.nombre ?? `Tercero ${soc}`,
        nit: n?.nit ?? '',
        tipo: 'OTRO',
        tipo_label: TIPOS_ENTIDAD.OTRO,
        causado: CERO,
        pagado: CERO,
      };
      const t = tratamientoPila({
        pila: valPila,
        causado: base.causado,
        pagado: base.pagado,
        pendiente: pend,
        margen,
      });
      const fila: Record<string, unknown> & { tipo: string; nombre: string } = {
        fk_soc: soc,
        nombre: base.nombre,
        nit: base.nit,
        tipo: base.tipo,
        tipo_label: base.tipo_label,
        causado: base.causado.toString(),
        pagado: base.pagado.toString(),
        pendiente: pend.toString(),
        pila: valPila.toString(),
        a_pagar: t.a_pagar.toString(),
        diferencia: t.diferencia.toString(),
        tratamiento: t.tratamiento,
      };
      if (t.tratamiento === 'concepto') {
        const meses = await this.mesesPendientesEntidad(soc, anio, mes);
        fila.meses_correccion = meses;
        fila.opciones = await this.opcionesExcedente(meses);
      }
      if ((t.tratamiento === 'ajuste' || t.tratamiento === 'concepto') && !conAjustes) {
        fila.bloqueo =
          'Falta reinicializar el módulo de Nómina para pagar por encima de lo causado.';
      }
      out.push(fila);
    }
    const orden = (tipo: string) => {
      const i = Object.keys(TIPOS_ENTIDAD).indexOf(tipo);
      return i < 0 ? 99 : i;
    };
    out.sort(
      (a, b) =>
        orden(a.tipo) - orden(b.tipo) || (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0),
    );
    return {
      status: 1,
      mes: mesLabel(anio, mes),
      margen: margen.toString(),
      config: await this.configAjustes(),
      total_pila: [...pilaSoc.values()]
        .reduce((s, v) => s.sumar(v), CERO)
        .redondear(2)
        .toString(),
      entidades: out,
      avisos: [...new Set(avisos)],
    };
  }

  /** Anula el egreso de un pago a entidad: lo imputado vuelve a quedar pendiente. */
  async anular(actor: UsuarioAutenticado, idEgreso: number): Promise<ResultadoPagoEntidad> {
    if (!(await this.disponible())) {
      return { status: 0, msg: 'Falta reinicializar el módulo de Nómina.' };
    }
    const id = Number.isInteger(idEgreso) ? idEgreso : 0;
    const pago = id > 0 ? await this.repo.pagoDeEgreso(id) : null;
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

  /** Anula la nota de un cierre de diferencia: el saldo vuelve a quedar pendiente. */
  async anularCierre(actor: UsuarioAutenticado, idNota: number): Promise<ResultadoPagoEntidad> {
    if (!(await this.repo.conAjustes())) {
      return { status: 0, msg: 'Falta reinicializar el módulo de Nómina.' };
    }
    const id = Number.isInteger(idNota) ? idNota : 0;
    const cierre = id > 0 ? await this.repo.cierreDeNota(id) : null;
    if (!cierre)
      return { status: 0, msg: 'Esa nota no es un cierre de diferencia de Provisiones.' };
    if (cierre.estado === 20) return { status: 0, msg: `La nota ${cierre.ref} ya está anulada.` };
    try {
      await this.transacciones.ejecutarConBloqueos([CANDADO_EGRESOS, CANDADO_NOTAS], (tx) =>
        this.notas.anularGenerada(tx, actor, id, ORIGEN, MENSAJE_PERIODO_CERRADO),
      );
    } catch (err) {
      const m = motivo(err);
      if (m !== null) return { status: 0, msg: m };
      throw err;
    }
    return { status: 1, msg: `Nota ${cierre.ref} anulada. El saldo vuelve a quedar pendiente.` };
  }
}
