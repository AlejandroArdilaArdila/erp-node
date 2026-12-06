import { Decimal } from '@erp/shared';
import { dosDecimales } from './notas-contables.reglas.js';

/**
 * Retenciones que le practican a la empresa (api_retencionesrecibidas de integros). Qué es
 * retención y de qué tipo sale del grupo de la cuenta (llx_cuentas_contables.fk_grupo_cuenta):
 * 11 renta, 10/7/8 ReteIVA, 9 ReteICA; solo cuentas de la clase 1.
 */
export const TIPOS_RETENCION = ['renta', 'iva', 'ica'] as const;
export type TipoRetencion = (typeof TIPOS_RETENCION)[number];
export const GRUPOS_RETENCION: Record<TipoRetencion, readonly number[]> = {
  renta: [11],
  iva: [10, 7, 8],
  ica: [9],
};
/** tipo_nota de las notas de consolidación: no cuentan como retención registrada. */
export const TIPO_NOTA_CONSOLIDACION = 'consolidacion_retenciones';
export const ESTADOS_MANUALES = ['soportada_factura', 'reclamada', 'aceptada'] as const;
export type EstadoManual = (typeof ESTADOS_MANUALES)[number];
export type EstadoAuto =
  'conciliada' | 'sin_certificado' | 'certificada_sin_registrar' | 'diferencia';
export type Agrupar = 'periodo' | 'anio';

/** PERIODICIDAD_IVA ('2' cuatrimestral, si no bimestral) y PERIODICIDAD_ICA ('2' anual). */
export interface Periodicidad {
  iva: 'bimestral' | 'cuatrimestral';
  ica: 'bimestral' | 'anual';
}

export function gruposDe(tipo: TipoRetencion | null): number[] {
  return tipo ? [...GRUPOS_RETENCION[tipo]] : Object.values(GRUPOS_RETENCION).flat();
}

export function tipoDeGrupo(grupo: number): TipoRetencion | null {
  for (const t of TIPOS_RETENCION) if (GRUPOS_RETENCION[t].includes(grupo)) return t;
  return null;
}

/** Clave del periodo de una fecha: '2026', '2026-B3' (bimestre) o '2026-C2' (cuatrimestre). */
export function clavePeriodo(
  tipo: TipoRetencion,
  fecha: string,
  agrupar: Agrupar,
  p: Periodicidad,
): string {
  const anio = fecha.slice(0, 4);
  const mes = Number(fecha.slice(5, 7));
  if (agrupar === 'anio' || tipo === 'renta') return anio;
  if (tipo === 'iva') {
    return p.iva === 'cuatrimestral'
      ? `${anio}-C${Math.ceil(mes / 4)}`
      : `${anio}-B${Math.ceil(mes / 2)}`;
  }
  return p.ica === 'anual' ? anio : `${anio}-B${Math.ceil(mes / 2)}`;
}

/**
 * Periodo en el que cae un certificado: el de su fecha final o, si termina antes del saldo inicial
 * del año (y no antes del año anterior), la fila de saldo inicial 'SI-<año>'.
 */
export function periodoCertificado(
  tipo: TipoRetencion,
  fechaHasta: string,
  agrupar: Agrupar,
  anio: number,
  fechaSaldoInicial: string,
  p: Periodicidad,
): string {
  if (
    fechaSaldoInicial !== '' &&
    fechaHasta < fechaSaldoInicial &&
    Number(fechaHasta.slice(0, 4)) >= anio - 1
  ) {
    return `SI-${anio}`;
  }
  return clavePeriodo(tipo, fechaHasta, agrupar, p);
}

export function textoPeriodo(clave: string): string {
  if (clave.startsWith('SI-')) return 'Saldo inicial';
  const b = /^(\d{4})-B(\d)$/.exec(clave);
  if (b) return `Bimestre ${b[2]} de ${b[1]}`;
  const c = /^(\d{4})-C(\d)$/.exec(clave);
  if (c) return `Cuatrimestre ${c[2]} de ${c[1]}`;
  return `Año ${clave}`;
}

/**
 * ¿La clave es un periodo válido para ese tipo con la periodicidad actual? Corrige integros: aceptaba
 * cualquier '2026-B9' o un cuatrimestre para el ICA.
 */
export function periodoValido(tipo: TipoRetencion, clave: string, p: Periodicidad): boolean {
  if (/^SI-\d{4}$/.test(clave) || /^\d{4}$/.test(clave)) return true;
  if (tipo === 'renta') return false;
  const cuatri = tipo === 'iva' && p.iva === 'cuatrimestral';
  if (tipo === 'ica' && p.ica === 'anual') return false;
  return cuatri ? /^\d{4}-C[1-3]$/.test(clave) : /^\d{4}-B[1-6]$/.test(clave);
}

/**
 * En la vista por año, una fila solo admite estado manual si su clave es la misma que en la vista
 * por periodo (renta, ICA anual o saldo inicial); si no, el estado quedaría en una clave que la
 * vista por periodo no lee. Corrige integros.
 */
export function estadoMarcableEnAnio(tipo: TipoRetencion, clave: string, p: Periodicidad): boolean {
  return clave.startsWith('SI-') || tipo === 'renta' || (tipo === 'ica' && p.ica === 'anual');
}

export const claveFila = (idTercero: number, tipo: string, idCiudad: number, periodo: string) =>
  `${idTercero}|${tipo}|${idCiudad}|${periodo}`;

const MEDIO = Decimal.desdeTexto('0.5');
const UNO = Decimal.desdeTexto('1');

export function estadoAutomatico(registrado: string, certificado: string): EstadoAuto {
  const r = Decimal.desdeTexto(registrado).absoluto();
  const c = Decimal.desdeTexto(certificado);
  if (!c.mayorQue(Decimal.CERO) && !Decimal.CERO.mayorQue(c)) return 'sin_certificado';
  if (MEDIO.mayorQue(r)) return 'certificada_sin_registrar';
  const dif = Decimal.desdeTexto(registrado).restar(c).absoluto();
  return dif.mayorQue(UNO) ? 'diferencia' : 'conciliada';
}

/** Movimiento contable de retención agrupado (registrado). */
export interface Registrado {
  idTercero: number;
  cuenta: string;
  grupo: number;
  docType: string;
  fecha: string;
  idCiudadDocumento: number;
  valor: string;
  base: string;
}

export interface CertificadoBase {
  idTercero: number;
  tipo: TipoRetencion;
  idCiudad: number;
  fechaHasta: string;
  valor: string;
  base: string;
}

export interface EstadoGuardado {
  clave: string;
  estado: string;
  nota: string;
}

export interface FilaConciliacion {
  clave: string;
  idTercero: number;
  tercero: string;
  nit: string;
  tipo: TipoRetencion;
  idCiudad: number;
  municipio: string;
  periodo: string;
  periodoTexto: string;
  registrado: string;
  baseRegistrada: string;
  certificado: string;
  baseCertificada: string;
  diferencia: string;
  certificados: number;
  estadoAuto: EstadoAuto;
  estado: string;
  nota: string;
  consolidado: string;
  disponible: string;
  solicitado: string;
  /** Si se le puede marcar un estado manual en esta vista. */
  marcable: boolean;
}

/** Municipio de una ReteICA: el del documento y, si no tiene, el de la cuenta. */
export function ciudadRetencion(
  tipo: TipoRetencion,
  ciudadDocumento: number,
  cuenta: string,
  municipiosPorCuenta: ReadonlyMap<string, number>,
): number {
  if (tipo !== 'ica') return 0;
  return ciudadDocumento > 0 ? ciudadDocumento : (municipiosPorCuenta.get(cuenta) ?? 0);
}

/**
 * getConciliacion: registrado contra certificado por agente, tipo, municipio y periodo, con lo ya
 * consolidado, el estado manual y la última solicitud. Exacto en decimales (integros sumaba floats).
 */
export function armarConciliacion(e: {
  anio: number;
  agrupar: Agrupar;
  periodicidad: Periodicidad;
  fechaSaldoInicial: string;
  registrado: readonly Registrado[];
  certificados: readonly CertificadoBase[];
  municipiosPorCuenta: ReadonlyMap<string, number>;
  /** Consolidado activo por clave con el periodo de origen (sin agrupar). */
  consolidado: ReadonlyArray<{
    idTercero: number;
    tipo: string;
    idCiudad: number;
    periodoOrigen: string;
    valor: string;
  }>;
  manuales: ReadonlyMap<string, EstadoGuardado>;
  /** Última solicitud enviada: por clave exacta y por agente|tipo|ciudad. */
  solicitado: { porClave: ReadonlyMap<string, string>; porAgente: ReadonlyMap<string, string> };
  terceros: ReadonlyMap<number, { nombre: string; nit: string }>;
  ciudades: ReadonlyMap<number, string>;
}): FilaConciliacion[] {
  interface Acum {
    idTercero: number;
    tipo: TipoRetencion;
    idCiudad: number;
    periodo: string;
    registrado: Decimal;
    baseRegistrada: Decimal;
    certificado: Decimal;
    baseCertificada: Decimal;
    certificados: number;
  }
  const filas = new Map<string, Acum>();
  const fila = (idTercero: number, tipo: TipoRetencion, idCiudad: number, periodo: string) => {
    const k = claveFila(idTercero, tipo, idCiudad, periodo);
    let f = filas.get(k);
    if (!f) {
      f = {
        idTercero,
        tipo,
        idCiudad,
        periodo,
        registrado: Decimal.CERO,
        baseRegistrada: Decimal.CERO,
        certificado: Decimal.CERO,
        baseCertificada: Decimal.CERO,
        certificados: 0,
      };
      filas.set(k, f);
    }
    return f;
  };
  for (const r of e.registrado) {
    const tipo = tipoDeGrupo(r.grupo);
    if (!tipo) continue;
    const ciudad = ciudadRetencion(tipo, r.idCiudadDocumento, r.cuenta, e.municipiosPorCuenta);
    const periodo =
      r.docType === 'saldo_inicial'
        ? `SI-${e.anio}`
        : clavePeriodo(tipo, r.fecha, e.agrupar, e.periodicidad);
    const f = fila(r.idTercero, tipo, ciudad, periodo);
    f.registrado = f.registrado.sumar(Decimal.desdeTexto(r.valor));
    f.baseRegistrada = f.baseRegistrada.sumar(Decimal.desdeTexto(r.base));
  }
  for (const c of e.certificados) {
    const periodo = periodoCertificado(
      c.tipo,
      c.fechaHasta,
      e.agrupar,
      e.anio,
      e.fechaSaldoInicial,
      e.periodicidad,
    );
    const f = fila(c.idTercero, c.tipo, c.idCiudad, periodo);
    f.certificado = f.certificado.sumar(Decimal.desdeTexto(c.valor));
    f.baseCertificada = f.baseCertificada.sumar(Decimal.desdeTexto(c.base));
    f.certificados++;
  }
  const consolidado = new Map<string, Decimal>();
  for (const c of e.consolidado) {
    const per =
      c.periodoOrigen.startsWith('SI-') || e.agrupar !== 'anio'
        ? c.periodoOrigen
        : c.periodoOrigen.slice(0, 4);
    const k = claveFila(c.idTercero, c.tipo, c.idCiudad, per);
    consolidado.set(k, (consolidado.get(k) ?? Decimal.CERO).sumar(Decimal.desdeTexto(c.valor)));
  }

  const salida: FilaConciliacion[] = [];
  for (const [k, f] of filas) {
    const reg = f.registrado.redondear(2);
    const cer = f.certificado.redondear(2);
    if (MEDIO.mayorQue(reg.absoluto()) && MEDIO.mayorQue(cer.absoluto())) continue;
    const auto = estadoAutomatico(reg.toString(), cer.toString());
    const m = e.manuales.get(k);
    const cons = consolidado.get(k) ?? Decimal.CERO;
    const t = e.terceros.get(f.idTercero);
    salida.push({
      clave: k,
      idTercero: f.idTercero,
      tercero: t?.nombre ?? (f.idTercero ? `#${f.idTercero}` : '(sin tercero)'),
      nit: t?.nit ?? '',
      tipo: f.tipo,
      idCiudad: f.idCiudad,
      municipio:
        f.tipo === 'ica' ? (e.ciudades.get(f.idCiudad) ?? 'Sin municipio identificado') : '',
      periodo: f.periodo,
      periodoTexto: textoPeriodo(f.periodo),
      registrado: dosDecimales(reg),
      baseRegistrada: dosDecimales(f.baseRegistrada),
      certificado: dosDecimales(cer),
      baseCertificada: dosDecimales(f.baseCertificada),
      diferencia: dosDecimales(reg.restar(cer)),
      certificados: f.certificados,
      estadoAuto: auto,
      estado: m && auto !== 'conciliada' ? m.estado : auto,
      nota: m?.nota ?? '',
      consolidado: dosDecimales(cons),
      disponible: dosDecimales(reg.restar(cons)),
      solicitado:
        e.solicitado.porClave.get(k) ??
        (e.agrupar === 'anio'
          ? (e.solicitado.porAgente.get(`${f.idTercero}|${f.tipo}|${f.idCiudad}`) ?? '')
          : ''),
      marcable:
        f.idTercero > 0 &&
        (e.agrupar === 'periodo' || estadoMarcableEnAnio(f.tipo, f.periodo, e.periodicidad)),
    });
  }
  return salida.sort((a, b) =>
    `${a.tercero}${a.tipo}${a.periodo}`.localeCompare(`${b.tercero}${b.tipo}${b.periodo}`),
  );
}
