import type { EntradaNota, LineaNota } from './notas-api';

/** Movimiento en edición en el navegador (montos: texto decimal de erpMoneda). */
export interface FormLineaNota {
  cuenta: string;
  nombreCuenta: string | null;
  tipoTercero: 0 | 2 | 3;
  idTercero: number;
  /** Lo que muestra la caja del tercero (nombre o «Empresa»). */
  tercero: string;
  idCentroCostos: string;
  base: string;
  detalle: string;
  descripcion: string;
  debito: string;
  credito: string;
  /** Banco elegido ('' = el único de la cuenta o ninguno). */
  idBanco: string;
}

/** Texto decimal → centavos exactos (BigInt); vacío o inválido = 0. */
export function centavos(v: string): bigint {
  const m = /^\s*(\d*)(?:[.,](\d{0,2}))?\s*$/.exec(v ?? '');
  if (!m) return 0n;
  return BigInt(m[1] || '0') * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
}

/** Centavos → texto decimal con dos decimales ("-12.30"). */
export function deCentavos(c: bigint): string {
  const neg = c < 0n;
  const a = neg ? -c : c;
  return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
}

export function totalesLineas(lineas: ReadonlyArray<Pick<FormLineaNota, 'debito' | 'credito'>>): {
  debito: string;
  credito: string;
  diferencia: string;
  cuadra: boolean;
} {
  let d = 0n;
  let c = 0n;
  for (const l of lineas) {
    d += centavos(l.debito);
    c += centavos(l.credito);
  }
  return {
    debito: deCentavos(d),
    credito: deCentavos(c),
    diferencia: deCentavos(d - c),
    cuadra: d > 0n && d === c,
  };
}

export function lineaVacia(empresa: string, anterior?: FormLineaNota): FormLineaNota {
  return {
    cuenta: '',
    nombreCuenta: null,
    tipoTercero: anterior?.tipoTercero ?? 0,
    idTercero: anterior?.idTercero ?? 0,
    tercero: anterior?.tercero ?? empresa,
    idCentroCostos: anterior?.idCentroCostos ?? '',
    base: '',
    detalle: anterior?.detalle ?? '',
    descripcion: anterior?.descripcion ?? '',
    debito: '',
    credito: '',
    idBanco: '',
  };
}

export function desdeLinea(l: LineaNota, empresa: string): FormLineaNota {
  const monto = (v: string) => (centavos(v) === 0n ? '' : v);
  return {
    cuenta: l.cuenta,
    nombreCuenta: l.nombreCuenta,
    tipoTercero: l.tipoTercero,
    idTercero: l.idTercero,
    tercero: l.tipoTercero === 0 ? empresa : (l.tercero ?? `#${l.idTercero}`),
    idCentroCostos: l.idCentroCostos === null ? '' : String(l.idCentroCostos),
    base: monto(l.base),
    detalle: l.detalle,
    descripcion: l.descripcion,
    debito: monto(l.debito),
    credito: monto(l.credito),
    idBanco: l.idBanco ? String(l.idBanco) : '',
  };
}

/** Quita las filas totalmente vacías y arma el cuerpo para la API. */
export function aEntrada(fecha: string, observacion: string, lineas: FormLineaNota[]): EntradaNota {
  return {
    fecha,
    observacion,
    lineas: lineas
      .filter(
        (l) =>
          l.cuenta.trim() !== '' ||
          centavos(l.debito) !== 0n ||
          centavos(l.credito) !== 0n ||
          l.detalle.trim() !== '',
      )
      .map((l) => ({
        cuenta: l.cuenta.trim(),
        tipoTercero: l.tipoTercero,
        idTercero: l.tipoTercero === 0 ? 0 : l.idTercero,
        idCentroCostos: l.idCentroCostos === '' ? null : Number(l.idCentroCostos),
        base: l.base.trim() || '0',
        detalle: l.detalle.trim(),
        descripcion: l.descripcion.trim(),
        debito: l.debito.trim() || '0',
        credito: l.credito.trim() || '0',
        idBanco: l.idBanco === '' ? null : Number(l.idBanco),
      })),
  };
}
