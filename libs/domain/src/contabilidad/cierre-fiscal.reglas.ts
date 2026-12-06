import { Decimal } from '@erp/shared';
import { dosDecimales } from './notas-contables.reglas.js';

/** Saldo de una cuenta de resultado (clases 4 a 7) por tercero en el periodo. */
export interface SaldoResultado {
  cuenta: string;
  nombreCuenta: string;
  tipoTercero: 0 | 2 | 3;
  idTercero: number;
  tercero: string;
  /** Débitos menos créditos del periodo, con 2 decimales. */
  saldo: string;
}

export type ClaseResultado = 'Ingreso' | 'Gasto' | 'Costo';

/** Línea de la nota de cierre: cancela el saldo de la cuenta con el tercero. */
export interface LineaCierre {
  cuenta: string;
  nombreCuenta: string;
  tipoTercero: 0 | 2 | 3;
  idTercero: number;
  tercero: string;
  clase: ClaseResultado;
  debito: string;
  credito: string;
}

export interface ResumenCierre {
  ingresos: string;
  gastos: string;
  costos: string;
  /** Ingresos − gastos − costos: positivo es utilidad. */
  resultado: string;
  tipo: 'utilidad' | 'perdida' | 'cero';
}

export function claseCuenta(cuenta: string): ClaseResultado | null {
  const c = cuenta.charAt(0);
  if (c === '4') return 'Ingreso';
  if (c === '5') return 'Gasto';
  if (c === '6' || c === '7') return 'Costo';
  return null;
}

/**
 * Líneas del cierre (preview/_previewInterno de api_cierrefiscal) y su resumen. Cada línea lleva el
 * saldo contrario a su cuenta: ingresos al débito, gastos y costos al crédito (o al revés si el
 * saldo es contrario a su naturaleza).
 *
 * Corrige integros: el resultado sale de las líneas ya redondeadas (integros lo sumaba sin
 * redondear y la nota podía descuadrar por centavos).
 */
export function lineasCierre(saldos: readonly SaldoResultado[]): {
  lineas: LineaCierre[];
  resumen: ResumenCierre;
} {
  let ingresos = Decimal.CERO;
  let gastos = Decimal.CERO;
  let costos = Decimal.CERO;
  const lineas: LineaCierre[] = [];
  for (const s of saldos) {
    const clase = claseCuenta(s.cuenta);
    if (!clase) continue;
    // Débito − crédito redondeado; cerrar es llevarlo a cero con el movimiento contrario.
    const saldo = Decimal.desdeTexto(s.saldo).redondear(2);
    if (!saldo.mayorQue(Decimal.CERO) && !Decimal.CERO.mayorQue(saldo)) continue;
    if (clase === 'Ingreso') ingresos = ingresos.restar(saldo);
    else if (clase === 'Gasto') gastos = gastos.sumar(saldo);
    else costos = costos.sumar(saldo);
    const deudor = saldo.mayorQue(Decimal.CERO);
    lineas.push({
      cuenta: s.cuenta,
      nombreCuenta: s.nombreCuenta,
      tipoTercero: s.tipoTercero,
      idTercero: s.tipoTercero === 0 ? 0 : s.idTercero,
      tercero: s.tercero,
      clase,
      debito: deudor ? '0.00' : dosDecimales(saldo.absoluto()),
      credito: deudor ? dosDecimales(saldo) : '0.00',
    });
  }
  const resultado = ingresos.restar(gastos).restar(costos);
  return {
    lineas,
    resumen: {
      ingresos: dosDecimales(ingresos),
      gastos: dosDecimales(gastos),
      costos: dosDecimales(costos),
      resultado: dosDecimales(resultado),
      tipo: resultado.mayorQue(Decimal.CERO)
        ? 'utilidad'
        : Decimal.CERO.mayorQue(resultado)
          ? 'perdida'
          : 'cero',
    },
  };
}

/**
 * Línea de la cuenta de resultado que cuadra la nota: la utilidad va al crédito y la pérdida al
 * débito. Null si el resultado es cero.
 */
export function lineaResultado(
  resumen: ResumenCierre,
  cuenta: string,
  nombreCuenta: string,
): LineaCierre | null {
  if (resumen.tipo === 'cero') return null;
  const valor = dosDecimales(Decimal.desdeTexto(resumen.resultado).absoluto());
  const utilidad = resumen.tipo === 'utilidad';
  return {
    cuenta,
    nombreCuenta,
    tipoTercero: 0,
    idTercero: 0,
    tercero: '',
    clase: 'Ingreso',
    debito: utilidad ? '0.00' : valor,
    credito: utilidad ? valor : '0.00',
  };
}

/** Rango sugerido: el año siguiente al último cierre, o el año en curso si no hay ninguno. */
export function periodoSugerido(
  ultimoFin: string | null,
  hoy: string,
): { desde: string; hasta: string } {
  if (ultimoFin) {
    const [a, m, d] = ultimoFin.split('-').map(Number);
    const sig = new Date(Date.UTC(a, m - 1, d + 1)).toISOString().slice(0, 10);
    return { desde: sig, hasta: `${sig.slice(0, 4)}-12-31` };
  }
  const anio = hoy.slice(0, 4);
  return { desde: `${anio}-01-01`, hasta: `${anio}-12-31` };
}
