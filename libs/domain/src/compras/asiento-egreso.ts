/**
 * Asiento del comprobante de egreso que paga facturas de proveedor (createAsientosContables2 de
 * integros, caso certificado_egreso tipo 1: custom/integros/services/asientos_contables.services.php
 * l.1482-1695). Funciones puras: el servicio lee los datos y escribe el resultado.
 *
 *  - Por cada medio de pago (cuenta bancaria) un CRÉDITO a su cuenta contable (account_number en el
 *    PUC), amarrado al egreso.
 *  - Por cada factura un DÉBITO a su cuenta por pagar: las del asiento real de la factura (22xx y
 *    2335xx con saldo), repartido en proporción a su saldo (repartirAbonoCuentas); si no tiene
 *    asiento, la de la plantilla contable de sus productos o la de su saldo inicial.
 *  - Orden de setAsientosContables: grupo (en el orden en que aparece), cuenta y centro de costo.
 */

import { Decimal } from '@erp/shared';

/** Grupos de cuenta de impuestos (la base del asiento solo va en ellos). */
const GRUPOS_IMPUESTO = [4, 6, 7, 8, 9, 10, 11];

export interface CuentaPorPagar {
  codigo: string;
  nombre: string | null;
  grupo: number | null;
  /** Saldo de la cuenta en el asiento de la factura (para repartir). Null: plantilla o saldo inicial. */
  neto: string | null;
  /** Cuenta del saldo inicial de la factura (integros no le pone base). */
  saldoInicial?: boolean;
}

export interface MedioEgreso {
  /** Cuenta contable de la cuenta bancaria (cuentas_contables.codigo = bank_account.account_number). */
  cuenta: string;
  nombre: string | null;
  grupo: number | null;
  valor: string;
}

export interface FacturaEgreso {
  id: number;
  ref: string;
  /** 2 = nota crédito (va al crédito). */
  tipo: number;
  subtotal: string;
  centroCostos: number | null;
  valor: string;
  cuentas: CuentaPorPagar[];
}

export interface MovimientoEgreso {
  grupo: string;
  cuenta: string;
  nombre: string;
  valor: string;
  naturaleza: 'D' | 'C';
  fkDoc: number;
  amarreRef: string | null;
  amarreTipo: string | null;
  subcuenta: string | null;
  base: string;
  centroCostos: number | null;
  /** label_operation propio (líneas libres: su descripción); sin él, la observación del egreso. */
  etiqueta?: string | null;
  /** detalle de la línea libre ("texto(n)" → detalle y cantidad, como setAsientosContables). */
  detalle?: string | null;
  /**
   * Tercero propio de la línea (fk_soc/tipo_tercero de la línea libre, getMovimientoLibre l.1940):
   * el asiento lo usa en vez del encabezado.
   */
  tercero?: { tipo: 1 | 2 | 3; id: number } | null;
}

/** Línea contable libre del egreso (integros_comprobantes_egresos_movimientos). */
export interface LibreEgreso {
  cuenta: string;
  /** Nombre y grupo de la cuenta en el PUC. */
  nombre: string | null;
  grupo: number | null;
  debito: string;
  credito: string;
  detalle: string;
  descripcion: string;
  /** Amarrada a una factura (tipo_detalle supplier_invoice, fk_doc). */
  idFactura: number | null;
  /** Base gravable de la línea (retenciones e impuestos). */
  base?: string | null;
  /** Tercero propio de la línea (code_client como subcuenta si es sociedad). */
  tercero?: { tipo: 2 | 3; id: number; codigo: string | null } | null;
  centroCostos?: number | null;
}

/**
 * Reparte el abono entre las cuentas por pagar en proporción a su saldo; la última toma el residuo
 * (repartirAbonoCuentas, en decimal exacto).
 */
export function repartirAbonoProveedor(
  valor: string,
  cuentas: CuentaPorPagar[],
): Array<[CuentaPorPagar, string]> {
  const v = Decimal.desdeTexto(valor);
  if (cuentas.length === 1) return [[cuentas[0], v.toString()]];
  const total = cuentas.reduce((s, c) => s.sumar(Decimal.desdeTexto(c.neto ?? '0')), Decimal.CERO);
  let asignado = Decimal.CERO;
  return cuentas.map((c, i) => {
    const parte =
      i === cuentas.length - 1
        ? v.restar(asignado).redondear(2)
        : v
            .multiplicar(Decimal.desdeTexto(c.neto ?? '0'))
            .dividir(total)
            .redondear(2);
    asignado = asignado.sumar(parte);
    return [c, parte.toString()];
  });
}

export function movimientosEgreso(e: {
  idEgreso: number;
  /** code_client del proveedor (integros lo usa como subcuenta de las cuentas por pagar). */
  codigoTercero: string | null;
  medios: MedioEgreso[];
  facturas: FacturaEgreso[];
  /** Líneas libres (descuento por pronto pago, egreso libre), después de las facturas como en integros. */
  libres?: LibreEgreso[];
  /** code_client del tercero si es cliente (tipo_fk_soc 1): integros lo pone en los bancos. */
  subcuentaBancos?: string | null;
  /**
   * Egreso de anticipo (tipo 2): DÉBITO a INTEGROS_CUENTA_ANTICIPO_EGRESO por el valor, con grupo 12
   * y nombre "ANTICIPO A PROVEEDORES" fijos como integros (asientos_contables l.1844-1862).
   */
  anticipo?: { cuenta: string; valor: string } | null;
  /**
   * Anticipos que aplica el pago: CRÉDITO a la cuenta de anticipos (nombre y grupo del PUC), amarrado
   * al anticipo (`anticipo_aplicado`), después de las facturas (l.1797-1842).
   */
  aplicados?: {
    cuenta: { codigo: string; nombre: string | null; grupo: number | null };
    anticipos: Array<{ id: number; ref: string; valor: string }>;
  } | null;
}): MovimientoEgreso[] {
  const filas: MovimientoEgreso[] = [];
  const codigo = e.codigoTercero && e.codigoTercero.trim() !== '' ? e.codigoTercero : null;
  for (const m of e.medios) {
    // tipo_fk_soc = 2 (proveedor): integros solo pone el código en los bancos si el tercero es
    // cliente (tipo_fk_soc == 1), así que aquí queda N/A.
    filas.push({
      grupo: m.grupo === null ? '' : String(m.grupo),
      cuenta: m.cuenta,
      nombre: m.nombre ?? '',
      valor: m.valor,
      naturaleza: 'C',
      fkDoc: e.idEgreso,
      amarreRef: null,
      amarreTipo: null,
      subcuenta: e.subcuentaBancos && e.subcuentaBancos.trim() !== '' ? e.subcuentaBancos : null,
      base: '0',
      centroCostos: null,
    });
  }
  for (const f of e.facturas) {
    const nota = f.tipo === 2;
    for (const [c, valor] of repartirAbonoProveedor(f.valor, f.cuentas)) {
      const grupo = c.grupo ?? 12;
      filas.push({
        grupo: String(grupo),
        cuenta: c.codigo,
        nombre: c.nombre || 'Proveedores nacionales',
        valor,
        naturaleza: nota ? 'C' : 'D',
        fkDoc: f.id,
        amarreRef: f.ref,
        amarreTipo: nota ? 'credit_note_supplier' : 'supplier_invoice',
        subcuenta: codigo,
        base: !c.saldoInicial && GRUPOS_IMPUESTO.includes(Number(grupo)) ? f.subtotal : '0',
        centroCostos: f.centroCostos,
      });
    }
  }
  if (e.anticipo) {
    filas.push({
      grupo: '12',
      cuenta: e.anticipo.cuenta,
      nombre: 'ANTICIPO A PROVEEDORES',
      valor: e.anticipo.valor,
      naturaleza: 'D',
      fkDoc: e.idEgreso,
      amarreRef: null,
      amarreTipo: null,
      subcuenta: codigo,
      base: '0',
      centroCostos: null,
    });
  }
  for (const a of e.aplicados?.anticipos ?? []) {
    const c = e.aplicados?.cuenta;
    filas.push({
      grupo: c?.grupo === null || c?.grupo === undefined ? '12' : String(c.grupo),
      cuenta: c?.codigo ?? '',
      nombre: c?.nombre || 'ANTICIPO A PROVEEDORES',
      valor: a.valor,
      naturaleza: 'C',
      fkDoc: a.id,
      amarreRef: a.ref,
      amarreTipo: 'anticipo_aplicado',
      subcuenta: codigo,
      base: '0',
      centroCostos: null,
    });
  }
  for (const l of e.libres ?? []) {
    const credito = Decimal.desdeTexto(l.credito).mayorQue(Decimal.CERO);
    filas.push({
      grupo: l.grupo === null ? '' : String(l.grupo),
      cuenta: l.cuenta,
      nombre: l.nombre ?? '',
      valor: credito ? l.credito : l.debito,
      naturaleza: credito ? 'C' : 'D',
      // Con tipo_detalle y fk_doc el amarre es la factura y su ref es el detalle de la línea.
      fkDoc: l.idFactura ?? e.idEgreso,
      amarreRef: l.idFactura ? l.detalle : null,
      amarreTipo: l.idFactura ? 'supplier_invoice' : null,
      // Con tercero propio, su code_client si es sociedad (codeFournisseur) y nada si es empleado.
      subcuenta: l.tercero
        ? l.tercero.tipo === 2 && l.tercero.codigo && l.tercero.codigo.trim() !== ''
          ? l.tercero.codigo
          : null
        : codigo,
      base: l.base && l.base.trim() !== '' ? l.base : '0',
      centroCostos: l.centroCostos ?? null,
      etiqueta: l.descripcion,
      detalle: l.detalle,
      ...(l.tercero ? { tercero: { tipo: l.tercero.tipo, id: l.tercero.id } } : {}),
    });
  }
  return ordenarMovimientos(filas).filter((m) =>
    Decimal.desdeTexto(m.valor).mayorQue(Decimal.CERO),
  );
}

/** Orden de setAsientosContables: movimientos[grupo][cuenta][centro de costo][]. */
export function ordenarMovimientos(filas: MovimientoEgreso[]): MovimientoEgreso[] {
  const grupos = new Map<string, Map<string, Map<string, MovimientoEgreso[]>>>();
  for (const f of filas) {
    const cuentas = grupos.get(f.grupo) ?? new Map<string, Map<string, MovimientoEgreso[]>>();
    const centros = cuentas.get(f.cuenta) ?? new Map<string, MovimientoEgreso[]>();
    const cc = String(f.centroCostos ?? -1);
    centros.set(cc, [...(centros.get(cc) ?? []), f]);
    cuentas.set(f.cuenta, centros);
    grupos.set(f.grupo, cuentas);
  }
  return [...grupos.values()].flatMap((c) =>
    [...c.values()].flatMap((x) => [...x.values()].flat()),
  );
}

/** validarContrapartida: débito y crédito mayores que cero e iguales (tolerancia 0,01). */
export function errorPartidaDobleEgreso(filas: MovimientoEgreso[]): string | null {
  let debito = Decimal.CERO;
  let credito = Decimal.CERO;
  for (const f of filas) {
    if (f.naturaleza === 'D') debito = debito.sumar(Decimal.desdeTexto(f.valor));
    else credito = credito.sumar(Decimal.desdeTexto(f.valor));
  }
  const d = debito.redondear(2);
  const c = credito.redondear(2);
  const valores = `[Debito: ${d.aNumero().toFixed(2)}][Credito: ${c.aNumero().toFixed(2)}]`;
  if (d.mayorQue(Decimal.CERO) && c.mayorQue(Decimal.CERO)) {
    if (!d.restar(c).absoluto().mayorQue(Decimal.desdeTexto('0.01'))) return null;
    return `Error. No hay partida doble en el registro del documento. ${valores}`;
  }
  return `Error. No hay partida doble en el registro del documento ${valores}`;
}
