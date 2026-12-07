import { Decimal } from '@erp/shared';
import { dosDecimales, type LineaNota } from './notas-contables.reglas.js';
import {
  ciudadRetencion,
  claveFila,
  type Periodicidad,
  type Registrado,
  type TipoRetencion,
  textoPeriodo,
  tipoDeGrupo,
} from './retenciones-recibidas.reglas.js';

/**
 * Consolidación de las retenciones que le practicaron a la empresa (api_retencionesrecibidas de
 * integros, «Consolidar»): descontarlas en la declaración de un periodo. La nota contable acredita
 * cada cuenta de retención por agente y debita el impuesto por pagar.
 */

export const OPCIONES_SIN_CERTIFICADO = ['avisar', 'permitir', 'bloquear'] as const;
export type SinCertificado = (typeof OPCIONES_SIN_CERTIFICADO)[number];
export type Soporte = 'certificado' | 'factura' | 'aceptada' | 'ninguno';
export type Ventana = 'vigente' | 'ultimo' | 'vencida' | 'saldo_inicial';

export const NOMBRE_IMPUESTO: Record<TipoRetencion, string> = {
  renta: 'renta',
  iva: 'IVA',
  ica: 'ICA',
};

export const TEXTO_SOPORTE: Record<Soporte, string> = {
  certificado: 'Certificado',
  factura: 'Factura o pago',
  aceptada: 'Diferencia aceptada',
  ninguno: 'Sin soporte',
};

/** Periodos de declaración por año: 1 (anual), 3 (cuatrimestral) o 6 (bimestral). */
export function periodosPorAnio(tipo: TipoRetencion, p: Periodicidad): number {
  if (tipo === 'renta') return 1;
  if (tipo === 'iva') return p.iva === 'cuatrimestral' ? 3 : 6;
  return p.ica === 'anual' ? 1 : 6;
}

/** Índice consecutivo de un periodo ('2026-B5' → 2026*6+4); null si la clave no es válida. */
export function indicePeriodo(tipo: TipoRetencion, clave: string, p: Periodicidad): number | null {
  const k = periodosPorAnio(tipo, p);
  const m = /^(\d{4})(?:-([BC])(\d))?$/.exec(clave);
  if (!m) return null;
  const anio = Number(m[1]);
  if (k === 1) return m[2] ? null : anio;
  const letra = k === 6 ? 'B' : 'C';
  const n = Number(m[3] ?? 0);
  if (m[2] !== letra || n < 1 || n > k) return null;
  return anio * k + (n - 1);
}

export function claveDeIndice(tipo: TipoRetencion, indice: number, p: Periodicidad): string {
  const k = periodosPorAnio(tipo, p);
  const anio = Math.floor(indice / k);
  if (k === 1) return String(anio);
  return `${anio}-${k === 6 ? 'B' : 'C'}${(indice % k) + 1}`;
}

/** Primer y último día del periodo de una declaración. */
export function rangoPeriodo(
  tipo: TipoRetencion,
  clave: string,
  p: Periodicidad,
): { desde: string; hasta: string } | null {
  const i = indicePeriodo(tipo, clave, p);
  if (i === null) return null;
  const k = periodosPorAnio(tipo, p);
  const anio = Math.floor(i / k);
  const meses = 12 / k;
  const mesIni = (i % k) * meses + 1;
  const mesFin = mesIni + meses - 1;
  const ultimo = new Date(Date.UTC(anio, mesFin, 0)).getUTCDate();
  const dos = (n: number) => String(n).padStart(2, '0');
  return {
    desde: `${anio}-${dos(mesIni)}-01`,
    hasta: `${anio}-${dos(mesFin)}-${dos(ultimo)}`,
  };
}

/**
 * Cuántos periodos después del suyo se puede descontar una retención: IVA el periodo y los dos
 * siguientes (art. 1.3.2.1.12 DUR 1625 / 484-1 ET), ICA según la configuración, renta solo su año.
 */
export function periodosSiguientes(tipo: TipoRetencion, icaSiguientes: number): number {
  if (tipo === 'iva') return 2;
  if (tipo === 'ica') return icaSiguientes;
  return 0;
}

export function periodosDeclaracion(
  tipo: TipoRetencion,
  anio: number,
  p: Periodicidad,
): Array<{ clave: string; texto: string; desde: string; hasta: string }> {
  const k = periodosPorAnio(tipo, p);
  const out: Array<{ clave: string; texto: string; desde: string; hasta: string }> = [];
  for (let i = anio * k; i < (anio + 1) * k; i++) {
    const clave = claveDeIndice(tipo, i, p);
    const r = rangoPeriodo(tipo, clave, p);
    if (r) out.push({ clave, texto: textoPeriodo(clave), ...r });
  }
  return out;
}

/** Clave de una línea disponible: agente|cuenta|municipio|periodo de origen. */
export const claveLinea = (
  idTercero: number,
  cuenta: string,
  idCiudad: number,
  periodoOrigen: string,
) => `${idTercero}|${cuenta}|${idCiudad}|${periodoOrigen}`;

export interface LineaRegistrada {
  idTercero: number;
  cuenta: string;
  idCiudad: number;
  periodoOrigen: string;
  registrado: Decimal;
}

/**
 * Lo registrado del año de la declaración y el anterior, por agente, cuenta, municipio y periodo en
 * que se practicó. El saldo inicial de un año es 'SI-<año>'. En ICA solo entra el municipio de la
 * declaración y lo que no tiene municipio identificado.
 */
export function lineasRegistradas(e: {
  tipo: TipoRetencion;
  idCiudad: number;
  periodicidad: Periodicidad;
  registrado: readonly Registrado[];
  municipiosPorCuenta: ReadonlyMap<string, number>;
}): Map<string, LineaRegistrada> {
  const out = new Map<string, LineaRegistrada>();
  for (const r of e.registrado) {
    if (tipoDeGrupo(r.grupo) !== e.tipo) continue;
    const ciudad = ciudadRetencion(e.tipo, r.idCiudadDocumento, r.cuenta, e.municipiosPorCuenta);
    if (e.tipo === 'ica' && e.idCiudad > 0 && ciudad !== e.idCiudad && ciudad !== 0) continue;
    const anio = r.fecha.slice(0, 4);
    const periodo =
      r.docType === 'saldo_inicial' ? `SI-${anio}` : claveDeFecha(e.tipo, r.fecha, e.periodicidad);
    const k = claveLinea(r.idTercero, r.cuenta, ciudad, periodo);
    const l = out.get(k) ?? {
      idTercero: r.idTercero,
      cuenta: r.cuenta,
      idCiudad: ciudad,
      periodoOrigen: periodo,
      registrado: Decimal.CERO,
    };
    l.registrado = l.registrado.sumar(Decimal.desdeTexto(r.valor));
    out.set(k, l);
  }
  return out;
}

/** Periodo de declaración de una fecha según el tipo y la periodicidad. */
export function claveDeFecha(tipo: TipoRetencion, fecha: string, p: Periodicidad): string {
  const k = periodosPorAnio(tipo, p);
  const anio = Number(fecha.slice(0, 4));
  const mes = Number(fecha.slice(5, 7));
  return claveDeIndice(tipo, anio * k + Math.floor((mes - 1) / (12 / k)), p);
}

/** Soporte de una fila de la conciliación (por agente|tipo|municipio|periodo). */
export interface SoporteFila {
  certificado: string;
  estado: string;
  estadoAuto: string;
}

export interface Disponible {
  clave: string;
  idTercero: number;
  tercero: string;
  nit: string;
  cuenta: string;
  nombreCuenta: string;
  idCiudad: number;
  municipio: string;
  periodoOrigen: string;
  periodoTexto: string;
  registrado: string;
  consolidado: string;
  disponible: string;
  soporte: Soporte;
  ventana: Ventana;
  seleccionable: boolean;
  avisos: string;
}

const MEDIO = Decimal.desdeTexto('0.5');

/**
 * getDisponibles: lo registrado menos lo ya consolidado, con la ventana para descontarlo y el
 * soporte. Exacto en decimales (integros restaba floats).
 */
export function armarDisponibles(e: {
  tipo: TipoRetencion;
  periodo: string;
  periodicidad: Periodicidad;
  icaSiguientes: number;
  sinCertificado: SinCertificado;
  lineas: ReadonlyMap<string, LineaRegistrada>;
  consolidado: ReadonlyMap<string, string>;
  soporte: ReadonlyMap<string, SoporteFila>;
  terceros: ReadonlyMap<number, { nombre: string; nit: string }>;
  ciudades: ReadonlyMap<number, string>;
  nombresCuentas: ReadonlyMap<string, string>;
}): Disponible[] {
  const destino = indicePeriodo(e.tipo, e.periodo, e.periodicidad);
  if (destino === null) return [];
  const anioDestino = Math.floor(destino / periodosPorAnio(e.tipo, e.periodicidad));
  const siguientes = periodosSiguientes(e.tipo, e.icaSiguientes);
  const out: Disponible[] = [];
  for (const [clave, l] of e.lineas) {
    const usado = Decimal.desdeTexto(e.consolidado.get(clave) ?? '0');
    const disponible = l.registrado.restar(usado).redondear(2);
    if (MEDIO.mayorQue(disponible)) continue;
    const avisos: string[] = [];
    let seleccionable = true;
    let ventana: Ventana;
    if (l.periodoOrigen.startsWith('SI-')) {
      if (Number(l.periodoOrigen.slice(3)) !== anioDestino) continue;
      ventana = 'saldo_inicial';
      avisos.push('Viene del saldo inicial: revise que siga dentro del plazo para descontarla.');
    } else {
      const origen = indicePeriodo(e.tipo, l.periodoOrigen, e.periodicidad);
      if (origen === null || origen > destino) continue;
      const distancia = destino - origen;
      if (e.tipo === 'renta') ventana = distancia === 0 ? 'vigente' : 'vencida';
      else if (distancia > siguientes) ventana = 'vencida';
      else ventana = distancia === siguientes && siguientes > 0 ? 'ultimo' : 'vigente';
      if (ventana === 'vencida') {
        seleccionable = false;
        avisos.push(
          e.tipo === 'renta'
            ? 'Es de otro año gravable: se descuenta en la declaración de ese año.'
            : 'Vencida: el plazo para descontarla ya pasó.',
        );
      } else if (ventana === 'ultimo') {
        avisos.push('Último periodo para descontarla.');
      }
    }
    if (e.tipo === 'ica' && l.idCiudad === 0) {
      avisos.push('Sin municipio identificado: confirme que corresponde a este municipio.');
    }
    const fila = e.soporte.get(claveFila(l.idTercero, e.tipo, l.idCiudad, l.periodoOrigen));
    let soporte: Soporte = 'ninguno';
    if (fila) {
      if (Decimal.desdeTexto(fila.certificado || '0').mayorQue(Decimal.CERO))
        soporte = 'certificado';
      else if (fila.estado === 'soportada_factura') soporte = 'factura';
      else if (fila.estado === 'aceptada') soporte = 'aceptada';
      if (soporte === 'certificado' && fila.estadoAuto === 'diferencia') {
        avisos.push('El certificado no coincide con lo registrado.');
      }
    }
    if (soporte === 'ninguno' && e.sinCertificado !== 'permitir') {
      avisos.push('Sin certificado ni otro soporte.');
      if (e.sinCertificado === 'bloquear') seleccionable = false;
    }
    const t = e.terceros.get(l.idTercero);
    out.push({
      clave,
      idTercero: l.idTercero,
      tercero: t?.nombre ?? '(sin tercero)',
      nit: t?.nit ?? '',
      cuenta: l.cuenta,
      nombreCuenta: e.nombresCuentas.get(l.cuenta) ?? '',
      idCiudad: l.idCiudad,
      municipio:
        e.tipo === 'ica' ? (e.ciudades.get(l.idCiudad) ?? 'Sin municipio identificado') : '',
      periodoOrigen: l.periodoOrigen,
      periodoTexto: textoPeriodo(l.periodoOrigen),
      registrado: dosDecimales(l.registrado),
      consolidado: dosDecimales(usado),
      disponible: dosDecimales(disponible),
      soporte,
      ventana,
      seleccionable,
      avisos: avisos.join(' '),
    });
  }
  return out.sort(
    (a, b) =>
      Number(b.seleccionable) - Number(a.seleccionable) ||
      a.periodoOrigen.localeCompare(b.periodoOrigen) ||
      a.tercero.localeCompare(b.tercero),
  );
}

export interface LineaPedida {
  idTercero: number;
  cuenta: string;
  idCiudad: number;
  periodoOrigen: string;
  valor: string;
}

export type Seleccion =
  | { error: string; conflicto?: boolean }
  | { usar: Array<Disponible & { valor: string }>; total: string; hayAvisos: boolean };

/**
 * Revalida lo pedido contra lo disponible en este momento (no se confía en lo que mandó la página).
 * Con PRECIOS_SIN_DECIMALES los valores van en pesos enteros.
 */
export function revisarSeleccion(
  disponibles: readonly Disponible[],
  pedidas: readonly LineaPedida[],
  sinDecimales: boolean,
): Seleccion {
  const dec = sinDecimales ? 0 : 2;
  const porClave = new Map(disponibles.map((d) => [d.clave, d]));
  const usar: Array<Disponible & { valor: string }> = [];
  const vistas = new Set<string>();
  let total = Decimal.CERO;
  let hayAvisos = false;
  for (const p of pedidas) {
    const valor = Decimal.desdeTexto(p.valor).redondear(dec);
    if (!valor.mayorQue(Decimal.CERO)) continue;
    const clave = claveLinea(p.idTercero, p.cuenta, p.idCiudad, p.periodoOrigen);
    if (vistas.has(clave)) return { error: 'Una retención está repetida en la selección.' };
    vistas.add(clave);
    const d = porClave.get(clave);
    if (!d) {
      return {
        error: 'Una de las retenciones ya no está disponible. Vuelva a cargar la lista.',
        conflicto: true,
      };
    }
    if (!d.seleccionable) {
      return {
        error: `La retención de ${d.tercero} (${d.periodoTexto}) no se puede consolidar: ${d.avisos}`,
      };
    }
    if (valor.mayorQue(Decimal.desdeTexto(d.disponible).redondear(dec))) {
      return { error: `El valor de ${d.tercero} supera lo disponible (${d.disponible}).` };
    }
    if (d.avisos !== '') hayAvisos = true;
    total = total.sumar(valor);
    usar.push({ ...d, valor: dosDecimales(valor) });
  }
  if (usar.length === 0) return { error: 'Elija al menos una retención con valor.' };
  return { usar, total: dosDecimales(total), hayAvisos };
}

/** Movimientos de la nota: crédito a cada retención, débito al impuesto por pagar. */
export function lineasNotaConsolidacion(e: {
  tipo: TipoRetencion;
  periodo: string;
  usar: ReadonlyArray<Disponible & { valor: string }>;
  total: string;
  cuentaDestino: string;
  nombreCuentaDestino: string;
  terceroDestino: number;
}): LineaNota[] {
  const impuesto = NOMBRE_IMPUESTO[e.tipo];
  const texto = textoPeriodo(e.periodo);
  const linea = (o: Partial<LineaNota>): LineaNota => ({
    cuenta: '',
    nombreCuenta: '',
    tipoTercero: 2,
    idTercero: 0,
    tercero: null,
    idCentroCostos: null,
    centroCostos: null,
    base: '0.00',
    detalle: '',
    descripcion: '',
    debito: '0.00',
    credito: '0.00',
    ...o,
  });
  return [
    ...e.usar.map((u) =>
      linea({
        cuenta: u.cuenta,
        nombreCuenta: u.nombreCuenta,
        idTercero: u.idTercero,
        detalle: 'Retención descontada en la declaración',
        descripcion: `Retención ${impuesto} ${u.periodoTexto} descontada en ${texto}`.slice(0, 128),
        credito: u.valor,
      }),
    ),
    linea({
      cuenta: e.cuentaDestino,
      nombreCuenta: e.nombreCuentaDestino,
      idTercero: e.terceroDestino,
      detalle: 'Retenciones que le practicaron descontadas',
      descripcion: `Declaración de ${impuesto} ${texto}`.slice(0, 128),
      debito: e.total,
    }),
  ];
}
