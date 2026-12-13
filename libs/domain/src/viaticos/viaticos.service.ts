import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal, Reloj } from '@erp/shared';
import {
  CAMPOS_VIATICO,
  type DocumentoContableViatico,
  ESTADOS_VIATICO,
  type GastoViatico,
  type HistorialViatico,
  type LineaAsiento,
  type ResumenViaticos,
  type ViaticoBase,
  type ViaticoFila,
  ViaticosRepositorio,
} from './viaticos.repositorio.js';

/** Pregunta si el usuario tiene un permiso de Dolibarr (`modulo.objeto.permiso`). */
export type TienePermisoViatico = (permiso: string) => boolean;

/** Permisos del módulo (ViaticosPermisos::PERMISOS), en gastosviaticos.solicitudes.<clave>. */
export const permisoViatico = (clave: string) => `gastosviaticos.solicitudes.${clave}`;

const CUENTA_ANTICIPO = 'GASTOSVIATICOS_CUENTA_ANTICIPO';
const CUENTA_EXCESO = 'GASTOSVIATICOS_CUENTA_EXCESO';
const CUENTA_CXC = 'GASTOSVIATICOS_CUENTA_CXC';
const TIPO_NOTA = 'GASTOSVIATICOS_TIPO_NOTA';
const DIAS_ALERTA = 'GASTOSVIATICOS_DIAS_ALERTA_LEGALIZAR';
const DESEMBOLSADO = 3;
const LEGALIZADO = 4;
const MSG_REINIT =
  'Falta reinicializar el módulo Gastos y viáticos para legalizar con nota contable y cerrar el saldo con el empleado.';

/** Nombre visible de cada acción del historial (ViaticosContabilidad::NOMBRES_ACCION). */
const NOMBRES_ACCION: Record<string, string> = {
  desembolso: 'Desembolso',
  anula_desembolso: 'Desembolso anulado',
  legaliza: 'Legalización',
  revierte_legalizacion: 'Legalización revertida',
  reintegro: 'Reintegro',
  anula_reintegro: 'Reintegro anulado',
  pago_exceso: 'Pago del exceso',
  anula_pago_exceso: 'Pago del exceso anulado',
  cobro_nomina: 'Cobro por nómina',
  anula_cobro_nomina: 'Cobro por nómina anulado',
  cierra_cobro_nomina: 'Pagó el resto',
};

const D = (v: string) => Decimal.desdeTexto(v);
const txt = (d: Decimal) => {
  const s = d.redondear(2).toString();
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
};
/** '$ 1.234' como number_format($v, 0, ',', '.') de PHP. */
export function pesosViatico(v: string): string {
  const r = D(v).redondear(0).toString();
  const negativo = r.startsWith('-');
  const e = (negativo ? r.slice(1) : r).split('.')[0] ?? '0';
  return `$ ${negativo ? '-' : ''}${e.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

export interface TotalesViatico {
  aprobado: string;
  gastado: string;
  /** Aprobado − gastado: positivo a favor de la empresa, negativo exceso del empleado. */
  saldo: string;
  sinSoporte: string;
  cantSinSoporte: number;
  porCobrar: string;
  porPagar: string;
}

export interface ValidacionViatico {
  nivel: 'ok' | 'aviso' | 'error';
  texto: string;
}

export interface CuotaCobro {
  id: number;
  desde: string;
  hasta: string;
  valor: string;
  estado: 'aplicada' | 'en_borrador' | 'pendiente';
}

export interface CobroNomina {
  id: number;
  etiqueta: string;
  activo: boolean;
  cuotas: CuotaCobro[];
  total: string;
  aplicado: string;
  programado: string;
  pendiente: string;
  cuotasPorDescontar: string;
  nominas: Array<{ ref: string; validada: boolean; valor: string }>;
}

export interface DocumentoViatico extends DocumentoContableViatico {
  tipo: 'egreso' | 'nota' | 'recibo';
  titulo: string;
}

export interface AccionesViatico {
  desembolsar: boolean;
  anularDesembolso: boolean;
  legalizar: boolean;
  revertirLegalizacion: boolean;
  reintegro: boolean;
  anularReintegro: boolean;
  cobrarNomina: boolean;
  anularCobroNomina: boolean;
  pagarExceso: boolean;
  anularExceso: boolean;
}

export interface FichaViatico {
  viatico: Omit<
    ViaticoBase,
    | 'idEgreso'
    | 'idNotaLegalizacion'
    | 'idReciboReintegro'
    | 'idEgresoComplemento'
    | 'idDeduccionNomina'
    | 'cantGastos'
    | 'idAprobador'
  > & { estadoTexto: string };
  totales: TotalesViatico;
  gastos: GastoViatico[];
  documentos: DocumentoViatico[];
  asiento: { real: boolean; lineas: LineaAsiento[] };
  validaciones: ValidacionViatico[];
  historial: HistorialViatico[];
  cobroNomina: CobroNomina | null;
  /** Por qué no se pueden cambiar los gastos ('' si se puede). */
  motivoGastosBloqueados: string;
  acciones: AccionesViatico;
  permisos: {
    guardarGasto: boolean;
    editarGasto: boolean;
    eliminarGasto: boolean;
    verSoportes: boolean;
    verEgreso: boolean;
    pdf: boolean;
  };
}

/**
 * Gastos y viáticos (custom/gastosviaticos) en la aplicación web: listado con grilla del servidor,
 * tarjetas de resumen y ficha de consulta (api_viaticos: listado, resumen y ficha), con las mismas
 * reglas de visibilidad: el administrador y quien tiene «Ver los viáticos de todos» ven todo; los
 * demás, solo los suyos.
 *
 * Corrige gastosviaticos: la ficha no revisaba la entidad del viático (ahora 404) y la fecha de
 * hoy de las revisiones se toma en hora local, no en UTC.
 */
@Injectable()
export class ViaticosService {
  constructor(
    private readonly repositorio: ViaticosRepositorio,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  private puede(actor: UsuarioAutenticado, tiene: TienePermisoViatico, clave: string): boolean {
    return actor.admin || tiene(permisoViatico(clave));
  }

  private exigir(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    clave: string,
    mensaje: string,
  ) {
    if (!this.puede(actor, tiene, clave)) throw new ForbiddenException({ error: mensaje });
  }

  /** null = todos; si no, el id del propio usuario. */
  private solicitante(actor: UsuarioAutenticado, tiene: TienePermisoViatico): number | null {
    return this.puede(actor, tiene, 'ver_todos_viaticos') ? null : actor.id;
  }

  private hoy(): string {
    const d = this.reloj.ahora();
    const dd = (x: number) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}`;
  }

  async consultar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoViatico,
  ): Promise<{ filas: ViaticoFila[]; total: number }> {
    this.exigir(actor, tiene, 'show_list_viaticos', 'No tienes permiso para ver los viáticos.');
    return this.repositorio.consultar(
      validarConsulta(CAMPOS_VIATICO, entrada),
      actor.entity,
      this.solicitante(actor, tiene),
    );
  }

  async diasAlerta(): Promise<number> {
    const v = Number.parseInt(
      (await this.constantes.valores([DIAS_ALERTA])).get(DIAS_ALERTA) ?? '',
    );
    return v > 0 ? v : 15;
  }

  /**
   * Tarjetas del listado. Con `entrada` (la consulta de la grilla) solo cuentan los viáticos que
   * pasan sus filtros; sin ella, todos los que el usuario puede ver.
   */
  async resumen(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    entrada?: unknown,
  ): Promise<ResumenViaticos & { anio: number; diasAlerta: number }> {
    this.exigir(actor, tiene, 'show_list_viaticos', 'No tienes permiso para ver los viáticos.');
    const filtros = entrada === undefined ? [] : validarConsulta(CAMPOS_VIATICO, entrada).filtros;
    const anio = this.reloj.ahora().getFullYear();
    const diasAlerta = await this.diasAlerta();
    const r = await this.repositorio.resumen(
      actor.entity,
      this.solicitante(actor, tiene),
      anio,
      diasAlerta,
      filtros,
    );
    return { anio, diasAlerta, ...r };
  }

  async ficha(actor: UsuarioAutenticado, id: number, tiene: TienePermisoViatico) {
    this.exigir(actor, tiene, 'view_viatico', 'No tienes permiso para ver el detalle de viáticos.');
    const cols = await this.repositorio.columnas();
    const v = await this.repositorio.viatico(id, actor.entity, cols);
    if (!v) throw new NotFoundException({ error: 'El viático no existe.' });
    if (this.solicitante(actor, tiene) !== null && v.idSolicitante !== actor.id) {
      throw new ForbiddenException({ error: 'Solo puedes ver tus propios viáticos.' });
    }
    const cfg = await this.constantes.valores([
      CUENTA_ANTICIPO,
      CUENTA_EXCESO,
      CUENTA_CXC,
      TIPO_NOTA,
      'INTEGROS_NOTACONTABLE_MASCARA_POR_TIPO',
    ]);
    const [gastos, tg, historial] = await Promise.all([
      this.repositorio.gastos(id),
      this.repositorio.totalesGastos(id),
      this.repositorio.historial(id),
    ]);
    const aprobado = D(v.montoAprobado);
    const saldo = aprobado.restar(D(tg.gastado)).redondear(2);

    // Documentos amarrados
    const docs: Array<[0 | 1 | 2, number | null, DocumentoViatico['tipo'], string]> = [
      [1, v.idEgreso, 'egreso', 'Egreso del desembolso'],
      [2, v.idNotaLegalizacion, 'nota', 'Nota contable de la legalización'],
      [0, v.idReciboReintegro, 'recibo', 'Recibo de reintegro'],
      [1, v.idEgresoComplemento, 'egreso', 'Egreso del exceso'],
    ];
    const documentos: DocumentoViatico[] = [];
    for (const [dif, idDoc, tipo, titulo] of docs) {
      if (idDoc === null) continue;
      documentos.push({ ...(await this.repositorio.documento(dif, idDoc)), tipo, titulo });
    }

    // Asiento: el real si está legalizado; si no, la vista previa de la nota de legalización.
    let asiento: LineaAsiento[] = [];
    let real = false;
    if (v.estado === LEGALIZADO) {
      asiento = await this.repositorio.asientoReal(id, v.idNotaLegalizacion);
      real = true;
    } else if (v.estado === DESEMBOLSADO) {
      const porCuenta = new Map<string, LineaAsiento>();
      for (const g of gastos) {
        const a = porCuenta.get(g.cuenta);
        porCuenta.set(g.cuenta, {
          cuenta: g.cuenta,
          nombre: g.cuentaNombre,
          debito: txt(D(a?.debito ?? '0').sumar(D(g.valor))),
          credito: '0',
        });
      }
      asiento = [...porCuenta.values()];
      if (saldo.mayorQue(Decimal.CERO)) {
        const c = await this.cuentaConfigurada(
          cfg.get(CUENTA_CXC),
          'cuenta por cobrar al empleado',
        );
        asiento.push({
          cuenta: c.cuenta ?? '(sin configurar)',
          nombre: c.nombre ?? 'Cuenta por cobrar al empleado',
          debito: txt(saldo),
          credito: '0',
        });
      }
      const ca = await this.cuentaConfigurada(cfg.get(CUENTA_ANTICIPO), 'anticipos de viáticos');
      asiento.push({
        cuenta: ca.cuenta ?? '(sin configurar)',
        nombre: ca.nombre ?? 'Anticipos de viáticos',
        debito: '0',
        credito: txt(aprobado),
      });
      if (Decimal.CERO.mayorQue(saldo)) {
        const c = await this.cuentaConfigurada(
          cfg.get(CUENTA_EXCESO),
          'cuenta por pagar al empleado',
        );
        asiento.push({
          cuenta: c.cuenta ?? '(sin configurar)',
          nombre: c.nombre ?? 'Cuenta por pagar al empleado',
          debito: '0',
          credito: txt(Decimal.CERO.restar(saldo)),
        });
      }
    }

    const reintegro =
      v.idReciboReintegro !== null
        ? await this.repositorio.pagoVigente(0, v.idReciboReintegro)
        : null;
    const complemento =
      v.idEgresoComplemento !== null
        ? await this.repositorio.pagoVigente(1, v.idEgresoComplemento)
        : null;
    const cobro = await this.cobroNomina(v.idDeduccionNomina, false);
    let porCobrar = Decimal.CERO;
    if (v.estado === LEGALIZADO && saldo.mayorQue(Decimal.CERO)) {
      let s = saldo;
      const cobroTodo = await this.cobroNomina(v.idDeduccionNomina, true);
      if (cobroTodo) s = s.restar(D(cobroTodo.aplicado));
      if (reintegro !== null) s = s.restar(D(reintegro));
      porCobrar = s.mayorQue(Decimal.CERO) ? s.redondear(2) : Decimal.CERO;
    }
    const porPagar =
      v.estado === LEGALIZADO && Decimal.CERO.mayorQue(saldo) && complemento === null
        ? Decimal.CERO.restar(saldo)
        : Decimal.CERO;
    const notaNueva = v.idNotaLegalizacion !== null;
    const motivoGastos =
      v.estado === DESEMBOLSADO
        ? ''
        : v.estado === LEGALIZADO
          ? `${v.ref} ya está legalizado: revierte la legalización para cambiar los gastos.`
          : `Los gastos se registran cuando el viático está desembolsado; ${v.ref} no lo está.`;
    const p = (clave: string) => this.puede(actor, tiene, clave);
    const conReintegro = reintegro !== null;
    const conComplemento = complemento !== null;
    const acciones: AccionesViatico = {
      desembolsar: v.estado === 2 && p('desembolsar_viatico'),
      anularDesembolso:
        v.estado === DESEMBOLSADO &&
        v.cantGastos === 0 &&
        !conReintegro &&
        p('anular_desembolso_viatico'),
      legalizar: v.estado === DESEMBOLSADO && p('save_viatico'),
      revertirLegalizacion:
        v.estado === LEGALIZADO && !conComplemento && !conReintegro && !cobro && p('save_viatico'),
      reintegro:
        v.estado === LEGALIZADO &&
        porCobrar.mayorQue(Decimal.CERO) &&
        !conReintegro &&
        p('desembolsar_viatico'),
      anularReintegro: conReintegro && p('anular_desembolso_viatico'),
      cobrarNomina:
        v.estado === LEGALIZADO &&
        notaNueva &&
        porCobrar.mayorQue(Decimal.CERO) &&
        !conReintegro &&
        (!cobro || !D(cobro.cuotasPorDescontar).mayorQue(Decimal.CERO)) &&
        p('desembolsar_viatico'),
      anularCobroNomina:
        !!cobro &&
        !D(cobro.aplicado).mayorQue(Decimal.CERO) &&
        !conReintegro &&
        p('anular_desembolso_viatico'),
      pagarExceso:
        v.estado === LEGALIZADO &&
        Decimal.CERO.mayorQue(saldo) &&
        !conComplemento &&
        p('desembolsar_viatico'),
      anularExceso: conComplemento && p('anular_desembolso_viatico'),
    };

    const ficha: FichaViatico = {
      viatico: {
        id: v.id,
        ref: v.ref,
        estado: v.estado,
        estadoTexto: ESTADOS_VIATICO[v.estado] ?? '',
        idSolicitante: v.idSolicitante,
        solicitante: v.solicitante,
        aprobador: v.aprobador,
        descripcion: v.descripcion,
        montoSolicitado: v.montoSolicitado,
        montoAprobado: v.montoAprobado,
        fechaSolicitud: v.fechaSolicitud,
        fechaAprobacion: v.fechaAprobacion,
        fechaEntrega: v.fechaEntrega,
        fechaCierre: v.fechaCierre,
      },
      totales: {
        aprobado: txt(aprobado),
        gastado: tg.gastado,
        saldo: txt(saldo),
        sinSoporte: tg.sinSoporte,
        cantSinSoporte: tg.cantSinSoporte,
        porCobrar: txt(porCobrar),
        porPagar: txt(porPagar),
      },
      gastos,
      documentos,
      asiento: { real, lineas: asiento },
      validaciones:
        v.estado === DESEMBOLSADO
          ? await this.validacionesLegalizar(v, tg, saldo, cfg, cols.has('fk_deduccion_nomina'))
          : [],
      historial: historial.map((h) => ({ ...h, accion: NOMBRES_ACCION[h.accion] ?? h.accion })),
      cobroNomina: cobro,
      motivoGastosBloqueados: motivoGastos,
      acciones,
      permisos: {
        guardarGasto: p('save_gasto_viatico'),
        editarGasto: p('edit_gasto_viatico'),
        eliminarGasto: p('delete_gasto_viatico'),
        verSoportes: p('archivo_gasto_viatico'),
        verEgreso: p('show_comprobante_egreso'),
        pdf: p('pdf_viatico'),
      },
    };
    return ficha;
  }

  /**
   * Cuenta configurada, validada contra el plan de cuentas: debe existir, estar activa y ser de
   * movimiento (sin subcuentas). ViaticosContabilidad::cuentaConfigurada.
   */
  private async cuentaConfigurada(
    valor: string | undefined,
    uso: string,
  ): Promise<{ cuenta?: string; nombre?: string; error?: string }> {
    const codigo = (valor ?? '').trim();
    if (!codigo) {
      return {
        error: `Falta configurar la cuenta de ${uso} en la configuración de Gastos y viáticos.`,
      };
    }
    const c = await this.repositorio.cuenta(codigo);
    if (!c)
      return {
        error: `La cuenta ${codigo} configurada para ${uso} no existe en el plan de cuentas.`,
      };
    if (!c.activa) return { error: `La cuenta ${codigo} configurada para ${uso} está inactiva.` };
    if (c.hijas > 0) {
      return {
        error: `La cuenta ${codigo} configurada para ${uso} tiene subcuentas: elige una cuenta de movimiento.`,
      };
    }
    return { cuenta: c.codigo, nombre: c.nombre };
  }

  /** Revisión previa a legalizar (ViaticosContabilidad::validacionesLegalizar). */
  private async validacionesLegalizar(
    v: ViaticoBase,
    tg: { gastado: string; sinSoporte: string; cantSinSoporte: number },
    saldo: Decimal,
    cfg: Map<string, string>,
    columnasCierre: boolean,
  ): Promise<ValidacionViatico[]> {
    const out: ValidacionViatico[] = [];
    const add = (nivel: ValidacionViatico['nivel'], texto: string) => out.push({ nivel, texto });
    const aprobado = D(v.montoAprobado);
    if (!columnasCierre) add('error', MSG_REINIT);

    const eg = v.idEgreso !== null ? await this.repositorio.egreso(v.idEgreso) : null;
    if (!eg) {
      add('error', 'El viático no tiene un egreso de desembolso que exista.');
    } else if (eg.estado === 20) {
      add('error', `El egreso ${eg.ref} está anulado.`);
    } else {
      const dif = D(eg.monto).restar(aprobado);
      const abs = Decimal.CERO.mayorQue(dif) ? Decimal.CERO.restar(dif) : dif;
      if (abs.mayorQue(D('0.5'))) {
        add(
          'error',
          `El egreso ${eg.ref} es por ${pesosViatico(eg.monto)} y el monto aprobado es ${pesosViatico(v.montoAprobado)}.`,
        );
      } else {
        add('ok', `El egreso ${eg.ref} está vigente y gira el monto aprobado.`);
      }
      if (eg.tipoTercero !== '3' || eg.idTercero !== v.idSolicitante) {
        add(
          'aviso',
          `El egreso ${eg.ref} no está a nombre del solicitante (viene de antes del rediseño).`,
        );
      }
    }

    const ca = await this.cuentaConfigurada(cfg.get(CUENTA_ANTICIPO), 'anticipos de viáticos');
    if (ca.error) add('error', ca.error);
    const tipo = await this.tipoNotaLegalizacion(cfg);
    if (tipo) add('error', tipo);
    if (saldo.mayorQue(Decimal.CERO)) {
      const c = await this.cuentaConfigurada(cfg.get(CUENTA_CXC), 'cuenta por cobrar al empleado');
      if (c.error) add('error', c.error);
      else
        add(
          'aviso',
          `Quedan ${pesosViatico(saldo.toString())} a favor de la empresa: al legalizar pasan a la cuenta por cobrar del empleado (${c.cuenta}) y luego se cobran por nómina o con recibo de caja.`,
        );
    }
    if (Decimal.CERO.mayorQue(saldo)) {
      const c = await this.cuentaConfigurada(
        cfg.get(CUENTA_EXCESO),
        'cuenta por pagar al empleado',
      );
      if (c.error) add('error', c.error);
      else
        add(
          'aviso',
          `Gastó ${pesosViatico(Decimal.CERO.restar(saldo).toString())} más de lo aprobado: al legalizar quedan por pagar al empleado (${c.cuenta}).`,
        );
    }

    const gastado = D(tg.gastado);
    if (!gastado.mayorQue(Decimal.CERO)) {
      add(
        'aviso',
        'No hay gastos registrados: todo el anticipo quedará como cuenta por cobrar al empleado.',
      );
    }
    const hoy = this.hoy();
    let malCuenta = 0;
    let malValor = 0;
    let futuros = 0;
    for (const g of await this.repositorio.gastosParaValidar(v.id)) {
      if (!g.cuentaExiste || !g.cuentaActiva || g.hijas > 0) malCuenta++;
      if (!D(g.valor).mayorQue(Decimal.CERO)) malValor++;
      if (g.fecha !== null && g.fecha > hoy) futuros++;
    }
    if (malCuenta)
      add(
        'error',
        `${malCuenta} gasto(s) con una cuenta que no existe, está inactiva o no es de movimiento.`,
      );
    if (malValor) add('error', `${malValor} gasto(s) con valor cero o negativo.`);
    if (futuros) add('error', `${futuros} gasto(s) con fecha futura.`);
    if (gastado.mayorQue(Decimal.CERO) && !malCuenta && !malValor && !futuros) {
      add('ok', 'Los gastos tienen cuentas de movimiento, valores y fechas válidas.');
    }
    if (tg.cantSinSoporte > 0) {
      add('aviso', `${tg.cantSinSoporte} gasto(s) sin soporte por ${pesosViatico(tg.sinSoporte)}.`);
    }
    return out;
  }

  /** '' si sirve; si no, el error (ViaticosContabilidad::tipoNotaLegalizacion). */
  private async tipoNotaLegalizacion(cfg: Map<string, string>): Promise<string> {
    if (!Number.parseInt(cfg.get('INTEGROS_NOTACONTABLE_MASCARA_POR_TIPO') ?? '')) return '';
    const id = Number.parseInt(cfg.get(TIPO_NOTA) ?? '');
    if (!(id > 0)) {
      return 'Falta elegir el tipo de nota contable de la legalización en la configuración de Gastos y viáticos.';
    }
    const t = await this.repositorio.tipoNota(id);
    if (!t || !t.activo || t.mascara.trim() === '') {
      return 'El tipo de nota contable configurado para la legalización no existe, está inactivo o no tiene numeración.';
    }
    return '';
  }

  /**
   * Cobro del saldo por nómina (ViaticosContabilidad::cobroNomina): cada cuota aplicada (nómina
   * validada), en borrador o pendiente, según la nómina que cruza su período.
   */
  private async cobroNomina(
    id: number | null,
    inclusoInactivo: boolean,
  ): Promise<CobroNomina | null> {
    if (id === null) return null;
    const d = await this.repositorio.deduccionNomina(id);
    if (!d || (!inclusoInactivo && !d.activa)) return null;
    let aplicado = Decimal.CERO;
    let programado = Decimal.CERO;
    for (const x of d.nominas) {
      if (x.validada) aplicado = aplicado.sumar(D(x.valor));
      else programado = programado.sumar(D(x.valor));
    }
    let total = Decimal.CERO;
    let porDescontar = Decimal.CERO;
    const cuotas: CuotaCobro[] = d.cuotas.map((q) => {
      let estado: CuotaCobro['estado'] = 'pendiente';
      for (const x of d.nominas) {
        if (x.inicio && x.fin && x.inicio <= q.hasta && x.fin >= q.desde) {
          estado = x.validada ? 'aplicada' : 'en_borrador';
          if (x.validada) break;
        }
      }
      total = total.sumar(D(q.valor));
      if (estado !== 'aplicada') porDescontar = porDescontar.sumar(D(q.valor));
      return { ...q, estado };
    });
    const pendiente = total.restar(aplicado);
    return {
      id: d.id,
      etiqueta: d.etiqueta,
      activo: d.activa,
      cuotas,
      total: txt(total),
      aplicado: txt(aplicado),
      programado: txt(programado),
      pendiente: txt(pendiente.mayorQue(Decimal.CERO) ? pendiente : Decimal.CERO),
      cuotasPorDescontar: txt(porDescontar),
      nominas: d.nominas.map((x) => ({ ref: x.ref, validada: x.validada, valor: x.valor })),
    };
  }
}
