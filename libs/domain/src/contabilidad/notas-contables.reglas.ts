import { Decimal } from '@erp/shared';
import type { Foto } from './informacion-tributaria.reglas.js';

export const DOC_TYPE_NOTA = 'nota_contable';
export const ESTADOS_NOTA: Record<number, string> = {
  0: 'Borrador',
  10: 'Validada',
  20: 'Anulada',
};

/** Línea de una nota tal como se guarda y se muestra. Montos: texto decimal. */
export interface LineaNota {
  cuenta: string;
  nombreCuenta: string | null;
  /** 0 la empresa, 2 tercero (societe), 3 empleado (user). */
  tipoTercero: 0 | 2 | 3;
  idTercero: number;
  tercero: string | null;
  idCentroCostos: number | null;
  centroCostos: string | null;
  base: string;
  detalle: string;
  descripcion: string;
  debito: string;
  credito: string;
  /**
   * Cuenta bancaria del movimiento (fk_bank_account) cuando la cuenta contable es de un banco
   * conciliable: al validar, la línea deja su movimiento en ese banco.
   */
  idBanco?: number | null;
  /** Nombre de esa cuenta bancaria (solo lectura). */
  banco?: string | null;
}

export interface Totales {
  debito: string;
  credito: string;
  diferencia: string;
}

/** Texto decimal con exactamente 2 decimales ('0.3' → '0.30'). */
export function dosDecimales(d: Decimal): string {
  const [ent = '0', dec = ''] = d.redondear(2).toString().split('.');
  return `${ent}.${dec.padEnd(2, '0')}`;
}

export function totalesNota(lineas: ReadonlyArray<Pick<LineaNota, 'debito' | 'credito'>>): Totales {
  let d = Decimal.CERO;
  let c = Decimal.CERO;
  for (const l of lineas) {
    d = d.sumar(Decimal.desdeTexto(l.debito || '0'));
    c = c.sumar(Decimal.desdeTexto(l.credito || '0'));
  }
  return {
    debito: dosDecimales(d),
    credito: dosDecimales(c),
    diferencia: dosDecimales(d.restar(c)),
  };
}

/**
 * Partida doble para validar (validarContrapartida): hay débitos, hay créditos y suman igual al
 * centavo. Corrige integros: no ajusta en silencio descuadres de hasta $2 (reconciliarResiduoRedondeo).
 */
export function errorPartidaDobleNota(
  lineas: ReadonlyArray<Pick<LineaNota, 'debito' | 'credito'>>,
): string | null {
  const t = totalesNota(lineas);
  const d = Decimal.desdeTexto(t.debito);
  const c = Decimal.desdeTexto(t.credito);
  if (!d.mayorQue(Decimal.CERO) || !c.mayorQue(Decimal.CERO)) {
    return 'La nota necesita al menos un débito y un crédito.';
  }
  if (Decimal.desdeTexto(t.diferencia).absoluto().mayorQue(Decimal.CERO)) {
    return `La nota no cuadra: débitos ${valorAuditoria(t.debito)} y créditos ${valorAuditoria(t.credito)} (diferencia ${valorAuditoria(t.diferencia)}).`;
  }
  return null;
}

/** integrosContabilidadTabsValor: 2 decimales solo si los hay, punto de miles y coma decimal. */
export function valorAuditoria(v: string | number | null): string {
  if (v === null || v === '') return '';
  const n = Math.round(Number(v) * 100) / 100;
  const entero = Number.isInteger(n);
  const [ent = '0', dec = ''] = Math.abs(n)
    .toFixed(entero ? 0 : 2)
    .split('.');
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${n < 0 ? '-' : ''}${miles}${entero ? '' : `,${dec}`}`;
}

/** integrosContabilidadTabsFecha: dd/mm/aaaa. */
export function fechaAuditoria(v: string | null): string {
  const s = (v ?? '').slice(0, 10);
  if (s === '' || s.startsWith('0000')) return '';
  const [a, m, d] = s.split('-');
  return `${d}/${m}/${a}`;
}

/** "texto(n)" en el detalle → detalle "texto" y cantidad n (setAsientosContables). */
export function separarCantidad(detalle: string): {
  detalle: string | null;
  cantidad: number | null;
} {
  const d = /^(.*)\((\d+)\)$/.exec(detalle);
  if (d) return { detalle: (d[1] ?? '').trim() || null, cantidad: Number(d[2]) };
  return { detalle: detalle.trim() || null, cantidad: null };
}

export interface CabeceraFoto {
  ref: string;
  estado: number;
  fecha: string | null;
  tipoNotaEtiqueta: string | null;
  tipoNota: string | null;
  periodoInicio: string | null;
  periodoFin: string | null;
  observacion: string;
}

export interface AsientoPorCuenta {
  cuenta: string;
  nombre: string;
  debito: string;
  credito: string;
  lineas: number;
}

/** Texto plano de la observación (integrosAuditoriaTexto: sin etiquetas HTML). */
export function textoPlano(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

/** integrosNotaContableTabsFoto (sin soportes ni movimientos de inventario). */
export function fotoNota(
  n: CabeceraFoto | null,
  lineas: LineaNota[],
  asientos: AsientoPorCuenta[],
  empresa: string,
): Foto {
  const f: Foto = new Map();
  if (!n) return f;
  const poner = (campo: string, etiqueta: string, valor: string) =>
    f.set(campo, { etiqueta, valor: valor.trim() });
  poner('ref', 'Referencia', n.ref);
  poner('estado', 'Estado', ESTADOS_NOTA[n.estado] ?? String(n.estado));
  poner('fecha_recibido', 'Fecha de elaboración', fechaAuditoria(n.fecha));
  poner('fk_tipo_nota', 'Tipo de nota contable', n.tipoNotaEtiqueta ?? '');
  poner(
    'tipo_nota',
    'Origen',
    n.tipoNota === 'cierre_fiscal' ? 'Cierre fiscal' : (n.tipoNota ?? ''),
  );
  poner(
    'periodo',
    'Período del cierre',
    n.periodoInicio || n.periodoFin
      ? `${fechaAuditoria(n.periodoInicio)} a ${fechaAuditoria(n.periodoFin)}`
      : '',
  );
  poner('observacion', 'Observación', textoPlano(n.observacion));
  lineas.forEach((l, i) => {
    const tercero = l.tipoTercero === 0 ? empresa : (l.tercero ?? '');
    const partes = [`Cuenta ${`${l.cuenta} ${l.nombreCuenta ?? ''}`.trim()}`];
    if (tercero !== '') partes.push(`Tercero: ${tercero}`);
    if (l.detalle.trim() !== '') partes.push(`Detalle: ${l.detalle.trim()}`);
    if (l.descripcion.trim() !== '') partes.push(`Descripción: ${l.descripcion.trim()}`);
    if (Number(l.base) !== 0) partes.push(`Base: ${valorAuditoria(l.base)}`);
    if (Number(l.debito) !== 0) partes.push(`Débito: ${valorAuditoria(l.debito)}`);
    if (Number(l.credito) !== 0) partes.push(`Crédito: ${valorAuditoria(l.credito)}`);
    if (l.idCentroCostos) {
      partes.push(`Centro de costos: ${l.centroCostos ?? String(l.idCentroCostos)}`);
    }
    poner(`linea_${i + 1}`, `Movimiento ${i + 1}`, partes.join(' - '));
  });
  const t = totalesNota(lineas);
  poner('total_debito', 'Total débito', valorAuditoria(t.debito));
  poner('total_credito', 'Total crédito', valorAuditoria(t.credito));
  // integrosContabilidadTabsAsientos
  const lineasAsiento = asientos.reduce((s, a) => s + a.lineas, 0);
  const ta = totalesNota(asientos);
  poner(
    'asientos',
    'Asientos contables',
    lineasAsiento > 0
      ? `${lineasAsiento} línea(s) - Débito ${valorAuditoria(ta.debito)} - Crédito ${valorAuditoria(ta.credito)}`
      : 'Sin contabilizar',
  );
  for (const a of asientos) {
    const valor: string[] = [];
    if (Number(a.debito) !== 0) valor.push(`Débito ${valorAuditoria(a.debito)}`);
    if (Number(a.credito) !== 0) valor.push(`Crédito ${valorAuditoria(a.credito)}`);
    poner(
      `asiento_${a.cuenta}`,
      `Asiento contable ${`${a.cuenta} ${a.nombre.replace(/\s+/g, ' ').trim()}`.trim()}`,
      valor.join(' - '),
    );
  }
  return f;
}

/** Quién genera una nota con origen (tipo_nota): cada uno la gestiona desde su pantalla. */
export function origenNota(origen: string): string {
  switch (origen) {
    case 'cierre_fiscal':
      return 'el cierre fiscal (Contabilidad › Cierre fiscal)';
    case 'consolidacion_retenciones':
      return 'la consolidación de retenciones que le practicaron';
    case 'ajuste_retenciones':
      return 'el ajuste de retenciones que le practicaron';
    case 'liquidacion_tarjetas':
      return 'la liquidación de tarjetas';
    default:
      return `otro proceso (${origen})`;
  }
}
