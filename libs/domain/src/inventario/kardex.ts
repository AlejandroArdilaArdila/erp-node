import { Decimal } from '@erp/shared';

/** Movimiento de la historia del producto (texto decimal en cantidad y precio). */
export interface MovimientoKardex {
  id: number;
  /** 'Y-m-d H:i:s'. */
  fecha: string;
  cantidad: string;
  precio: string;
  tipo: number;
  documento: string | null;
  tipoOrigen: string | null;
  causa: string;
  etiqueta: string | null;
  bodega: string | null;
  usuario: string | null;
}

export interface RenglonKardex extends Omit<MovimientoKardex, 'cantidad' | 'precio'> {
  /** Textos decimales; null en la columna que no aplica (entrada o salida). */
  entradaCantidad: string | null;
  entradaCosto: string | null;
  entradaTotal: string | null;
  salidaCantidad: string | null;
  salidaCosto: string | null;
  salidaTotal: string | null;
  saldoCantidad: string;
  saldoCosto: string;
  saldoValor: string;
  /** El costo no venía en el movimiento: se tomó el promedio vigente (o el PMP del producto). */
  costoEstimado: boolean;
}

export interface Saldo {
  cantidad: string;
  costo: string;
  valor: string;
}

export interface Kardex {
  saldoInicial: Saldo;
  totales: {
    entradaCantidad: string;
    entradaTotal: string;
    salidaCantidad: string;
    salidaTotal: string;
  };
  saldoFinal: Saldo;
  renglones: RenglonKardex[];
}

const D = (t: string) => Decimal.desdeTexto(t);
const saldo = (q: Decimal, prom: Decimal): Saldo => ({
  cantidad: q.toString(),
  costo: prom.redondear(4).toString(),
  valor: q.multiplicar(prom).redondear(2).toString(),
});

/**
 * Kárdex valorizado por promedio ponderado (kardex() de api_movimientos de integros), en decimal
 * exacto (integros usaba float). `movimientos` es TODA la historia hasta `hasta`, en orden
 * cronológico: lo anterior a `desde` se resume en el saldo inicial.
 *  - Una entrada recalcula el promedio con su precio; sin precio entra al promedio vigente.
 *  - Con saldo en cero o negativo el promedio anterior no aplica: arranca en el costo de la entrada.
 *  - Una salida sale al promedio vigente; sin ninguna entrada con costo antes, al PMP del producto.
 */
export function calcularKardex(
  movimientos: readonly MovimientoKardex[],
  desde: string | null,
  pmpProducto: string,
): Kardex {
  let q = Decimal.CERO;
  let prom = Decimal.CERO;
  let inicial: Saldo | null = null;
  let entradaQ = Decimal.CERO;
  let entradaT = Decimal.CERO;
  let salidaQ = Decimal.CERO;
  let salidaT = Decimal.CERO;
  const pmp = D(pmpProducto);
  const renglones: RenglonKardex[] = [];

  for (const m of movimientos) {
    const enPeriodo = !desde || m.fecha.slice(0, 10) >= desde;
    if (enPeriodo && inicial === null) inicial = saldo(q, prom);
    const cantidad = D(m.cantidad);
    const entrada = !Decimal.CERO.mayorQue(cantidad);
    let costo: Decimal;
    let estimado = false;
    if (entrada) {
      costo = D(m.precio);
      if (!costo.mayorQue(Decimal.CERO)) {
        costo = prom;
        estimado = true;
      }
      const nueva = q.sumar(cantidad);
      prom =
        !q.mayorQue(Decimal.CERO) || !nueva.mayorQue(Decimal.CERO)
          ? costo
          : q.multiplicar(prom).sumar(cantidad.multiplicar(costo)).dividir(nueva);
    } else {
      costo = prom;
      if (!costo.mayorQue(Decimal.CERO) && pmp.mayorQue(Decimal.CERO)) {
        costo = pmp;
        prom = pmp;
        estimado = true;
      }
    }
    q = q.sumar(cantidad);
    if (!enPeriodo) continue;

    const abs = cantidad.absoluto();
    const total = abs.multiplicar(costo).redondear(2);
    if (entrada) {
      entradaQ = entradaQ.sumar(abs);
      entradaT = entradaT.sumar(total);
    } else {
      salidaQ = salidaQ.sumar(abs);
      salidaT = salidaT.sumar(total);
    }
    const { cantidad: _c, precio: _p, ...resto } = m;
    const s = saldo(q, prom);
    renglones.push({
      ...resto,
      entradaCantidad: entrada ? abs.toString() : null,
      entradaCosto: entrada ? costo.redondear(4).toString() : null,
      entradaTotal: entrada ? total.toString() : null,
      salidaCantidad: entrada ? null : abs.toString(),
      salidaCosto: entrada ? null : costo.redondear(4).toString(),
      salidaTotal: entrada ? null : total.toString(),
      saldoCantidad: s.cantidad,
      saldoCosto: s.costo,
      saldoValor: s.valor,
      costoEstimado: estimado,
    });
  }
  return {
    // Sin movimientos dentro del período: el saldo inicial es todo lo acumulado hasta ahí.
    saldoInicial: inicial ?? saldo(q, prom),
    totales: {
      entradaCantidad: entradaQ.toString(),
      entradaTotal: entradaT.toString(),
      salidaCantidad: salidaQ.toString(),
      salidaTotal: salidaT.toString(),
    },
    saldoFinal: saldo(q, prom),
    renglones,
  };
}
