/** Tarifa de un medio de pago y parámetros de impuestos (INTEGROSPOS_TARIFAS_PASARELAS). */
export interface MedioPasarela {
  id: string;
  nombre: string;
  grupo: 'tarjeta' | 'billetera' | 'transferencia' | 'qr';
  pct: number;
  fijo: number;
  nota: string;
}
export interface TarifasPasarelas {
  wompi: MedioPasarela[];
  bold: MedioPasarela[];
  iva_comision: number;
  retefuente: number;
  reteiva: number;
  reteica: number;
  iva_venta: number;
  gmf: number;
}
/** Descuentos que se suman a la comisión. */
export interface OpcionesCalculo {
  iva: boolean;
  rf: boolean;
  ri: boolean;
  rc: boolean;
  gmf: boolean;
}
export interface Desglose {
  M: number;
  porc: number;
  fijo: number;
  com: number;
  iva: number;
  cobra: number;
  rf: number;
  ri: number;
  rc: number;
  ret: number;
  gmf: number;
  neto: number;
  pctEf: number;
  pctNeto: number;
}

/**
 * Desglose de una venta M con el medio m (calc() de integrospos/admin/comisiones.php): comisión =
 * M × % + fijo, IVA sobre la comisión, retenciones sobre la venta sin IVA (reteIVA sobre el IVA de la
 * venta, reteICA por mil) y 4x1000 sobre lo que queda.
 */
export function calcular(T: TarifasPasarelas, M: number, m: MedioPasarela, o: OpcionesCalculo): Desglose {
  const ivaC = o.iva ? T.iva_comision / 100 : 0;
  const base = M / (1 + T.iva_venta / 100);
  const ivaVenta = M - base;
  const porc = (M * m.pct) / 100;
  const fijo = M > 0 ? +m.fijo : 0;
  const com = porc + fijo;
  const iva = com * ivaC;
  const rf = o.rf ? (base * T.retefuente) / 100 : 0;
  const ri = o.ri ? (ivaVenta * T.reteiva) / 100 : 0;
  const rc = o.rc ? (base * T.reteica) / 1000 : 0;
  const antes = M - com - iva - rf - ri - rc;
  const gmf = o.gmf && antes > 0 ? (antes * T.gmf) / 100 : 0;
  const neto = antes - gmf;
  return {
    M,
    porc,
    fijo,
    com,
    iva,
    cobra: com + iva,
    rf,
    ri,
    rc,
    ret: rf + ri + rc,
    gmf,
    neto,
    pctEf: M > 0 ? ((com + iva) / M) * 100 : 0,
    pctNeto: M > 0 ? (neto / M) * 100 : 0,
  };
}

/** Cuánto cobrar para que lleguen N (todo es lineal en M; inverso() de integros). */
export function cobrarParaRecibir(
  T: TarifasPasarelas,
  N: number,
  m: MedioPasarela,
  o: OpcionesCalculo,
): number {
  const ivaC = o.iva ? T.iva_comision / 100 : 0;
  const f = 1 / (1 + T.iva_venta / 100);
  const k =
    1 -
    (m.pct / 100) * (1 + ivaC) -
    (o.rf ? (f * T.retefuente) / 100 : 0) -
    (o.ri ? ((1 - f) * T.reteiva) / 100 : 0) -
    (o.rc ? (f * T.reteica) / 1000 : 0);
  const objetivo = o.gmf ? N / (1 - T.gmf / 100) : N;
  return k > 0 ? Math.ceil((objetivo + m.fijo * (1 + ivaC)) / k) : 0;
}
