import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConsultasPdoLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import {
  errorPeriodoCerrado,
  mensajePeriodoCerrado,
  PeriodosCerradosService,
  primerDiaAbierto,
} from '@erp/domain/contabilidad';
import { Decimal } from '@erp/shared';
import {
  type CostoFactura,
  FacturaContableWebRepositorio,
  type MovimientoContable,
} from './factura-contable-web.repositorio.js';
import { FacturasWebRepositorio } from './facturas-web.repositorio.js';
import { generarAsientosContables } from './venta-pos-asientos.js';
import type { TienePermisoFactura } from './facturas-web.service.js';

/**
 * Movimientos contables de la factura. `registrado`: el asiento guardado; `vista_previa`: no está
 * contabilizada y se muestra el asiento que se generaría hoy; `error`: no se puede generar
 * (configuración contable incompleta), con el motivo.
 */
export interface MovimientosFactura {
  estado: 'registrado' | 'vista_previa' | 'error';
  mensaje: string | null;
  /** Motivo guardado al intentar contabilizarla (error_contable), si no quedó contabilizada. */
  errorContable: string | null;
  movimientos: MovimientoContable[];
  totalDebito: string;
  totalCredito: string;
}

export interface CostosUtilidadFactura {
  resumen: {
    venta: string;
    costoProductos: string;
    costosVinculados: string;
    costoTotal: string;
    utilidad: string;
    /** Porcentaje sobre la venta (2 decimales); 0 sin venta. */
    margen: string;
  };
  costos: Array<
    Omit<CostoFactura, 'valorUnitario'> & {
      tipoHoraTexto: string | null;
      valorUnitario: string | null;
    }
  >;
}

/** integrosTiposHora (costos_factura.lib.php): nombre de cada tipo de hora. */
const TIPOS_HORA: Record<string, string> = {
  ORDINARIA: 'Ordinaria diurna',
  NOCTURNA: 'Ordinaria nocturna',
  DOMINICAL: 'Dominical/festiva diurna',
  DOMINICAL_NOCTURNA: 'Dominical/festiva nocturna',
  EXTRA_DIURNA: 'Extra diurna',
  EXTRA_NOCTURNA: 'Extra nocturna',
  EXTRA_DOMINICAL: 'Extra dominical/festiva diurna',
  EXTRA_DOMINICAL_NOCTURNA: 'Extra dominical/festiva nocturna',
};

const d = (v: string) => Decimal.desdeTexto(v);
const suma = (xs: string[]) => xs.reduce((s, x) => s.sumar(d(x)), Decimal.CERO);

/**
 * Pestañas Movimientos contables (custom/integros/cuentasContables.php?list=invoice) y Costos y
 * utilidad (custom/integros/facture/costos.php, en consulta) de la factura de venta.
 *
 * El asiento de una factura sin contabilizar se calcula con el mismo motor que contabiliza las
 * ventas (venta-pos-asientos.ts, verificado contra el procedimiento de la base) dentro de una
 * transacción que siempre se deshace: no queda nada escrito.
 */
@Injectable()
export class FacturaContableWebService {
  constructor(
    private readonly repositorio: FacturaContableWebRepositorio,
    private readonly facturas: FacturasWebRepositorio,
    private readonly consultas: ConsultasPdoLegado,
    private readonly periodos: PeriodosCerradosService,
  ) {}

  private async factura(actor: UsuarioAutenticado, id: number) {
    const f = await this.facturas.ficha(id, actor.entity);
    if (!f) throw new NotFoundException({ error: 'La factura no existe.' });
    return f;
  }

  async movimientos(actor: UsuarioAutenticado, id: number): Promise<MovimientosFactura> {
    const f = await this.factura(actor, id);
    const notaCredito = f.tipo === 2;
    const tipoDocumento = notaCredito ? 'credit_note_customer' : 'customer_invoice';
    const registrados = await this.repositorio.asientoRegistrado(id, tipoDocumento);
    const errorContable = await this.repositorio.errorContable(id);
    if (registrados.length > 0) {
      return this.respuesta('registrado', null, null, registrados);
    }
    const previa = await this.consultas.sesion(async (s) => {
      await s.iniciar();
      try {
        const [estado, mensaje] = await generarAsientosContables(
          s,
          id,
          'Vista previa',
          actor.id,
          notaCredito ? 1 : 0,
        );
        const filas =
          estado === 1
            ? await s.filas(
                `SELECT numero_compte, label_compte, fk_tercero, debit, credit
                 FROM llx_integros_accounting_bookkeeping
                 WHERE doc_type = ? AND piece_num = ? ORDER BY rowid`,
                [tipoDocumento, id],
              )
            : [];
        return { estado, mensaje, filas };
      } finally {
        await s.deshacer();
      }
    });
    if (previa.estado !== 1) {
      const mensaje = await this.mensajePeriodo(actor.entity, previa.mensaje, tipoDocumento);
      return this.respuesta('error', mensaje ?? previa.mensaje, errorContable, []);
    }
    const ids = [...new Set(previa.filas.map((x) => Number(x.fk_tercero)).filter((x) => x > 0))];
    const nombres = await this.repositorio.nombresTerceros(ids);
    const texto = (v: unknown) =>
      typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? `${v}` : null;
    const movimientos = previa.filas
      .map((x) => ({
        cuenta: texto(x.numero_compte) ?? '',
        nombreCuenta: texto(x.label_compte),
        idTercero: Number(x.fk_tercero) > 0 ? Number(x.fk_tercero) : null,
        tercero: nombres.get(Number(x.fk_tercero)) ?? null,
        debito: texto(x.debit) ?? '0',
        credito: texto(x.credit) ?? '0',
      }))
      // Como integros: los movimientos en cero no se muestran.
      .filter(
        (m) =>
          d(m.debito).absoluto().mayorQue(Decimal.CERO) ||
          d(m.credito).absoluto().mayorQue(Decimal.CERO),
      );
    return this.respuesta('vista_previa', null, errorContable, movimientos);
  }

  /**
   * Si la vista previa falló porque la fecha de la factura cae en un periodo cerrado (rechazo del
   * trigger del libro), lo que pasará al contabilizarla según la regla del cierre
   * (asientos_contables.services.php, validarPeriodoParaContabilizar). Corrige: se mostraba el
   * error de la base ("Error SQL: INTEGROS_PERIODO_CERRADO|…").
   */
  private async mensajePeriodo(
    entidad: number,
    error: string | null,
    docType: string,
  ): Promise<string | null> {
    const e = errorPeriodoCerrado(error);
    if (!e) return null;
    const [rangos, modo] = await Promise.all([
      this.periodos.rangos(entidad),
      this.periodos.modoSinContabilizar(),
    ]);
    if (modo === 'rechazar') {
      return mensajePeriodoCerrado(rangos, e.fecha, docType, 'contabilizar este documento');
    }
    const dia = primerDiaAbierto(rangos, e.fecha, docType);
    return `La fecha de la factura cae en un periodo cerrado por contabilidad: al contabilizarla se registrará el ${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}, el primer día abierto.`;
  }

  private respuesta(
    estado: MovimientosFactura['estado'],
    mensaje: string | null,
    errorContable: string | null,
    movimientos: MovimientoContable[],
  ): MovimientosFactura {
    return {
      estado,
      mensaje,
      errorContable,
      movimientos,
      totalDebito: suma(movimientos.map((m) => m.debito)).toString(),
      totalCredito: suma(movimientos.map((m) => m.credito)).toString(),
    };
  }

  /**
   * Resumen de utilidad y costos vinculados (permiso integros.costosfactura.read). En horas
   * calculadas el valor unitario es el valor hora, del que se deduce el salario: sin
   * integros.costosfactura.ver_salario no se entrega (igual que integros).
   */
  async costos(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoFactura,
  ): Promise<CostosUtilidadFactura> {
    if (!actor.admin && !tiene('integros.costosfactura.read')) {
      throw new ForbiddenException({ error: 'Sin permiso para ver costos de facturas.' });
    }
    await this.factura(actor, id);
    const verSalario = actor.admin || tiene('integros.costosfactura.ver_salario');
    const [u, costos] = await Promise.all([
      this.repositorio.utilidad(id),
      this.repositorio.costos(id),
    ]);
    const venta = d(u.venta);
    const costoTotal = d(u.costoProductos).sumar(d(u.vinculados));
    const utilidad = venta.restar(costoTotal);
    const margen =
      venta.toString() === '0' ? Decimal.CERO : utilidad.dividir(venta).multiplicar(d('100'));
    return {
      resumen: {
        venta: venta.redondear(2).toString(),
        costoProductos: d(u.costoProductos).redondear(2).toString(),
        costosVinculados: d(u.vinculados).redondear(2).toString(),
        costoTotal: costoTotal.redondear(2).toString(),
        utilidad: utilidad.redondear(2).toString(),
        margen: margen.redondear(2).toString(),
      },
      costos: costos.map((c) => {
        const calculado = c.tipoHora !== null && c.tipoHora !== 'MANUAL';
        const recargo = c.recargo ? d(c.recargo).toString() : '0';
        return {
          ...c,
          tipoHoraTexto: calculado
            ? `${TIPOS_HORA[c.tipoHora ?? ''] ?? c.tipoHora} (${recargo} %)`
            : c.manoObra
              ? 'Valor manual'
              : null,
          valorUnitario: calculado && !verSalario ? null : c.valorUnitario,
        };
      }),
    };
  }
}
