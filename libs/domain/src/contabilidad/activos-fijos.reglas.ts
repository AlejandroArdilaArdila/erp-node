import { Decimal } from '@erp/shared';
import { textoAuditoria } from '@erp/dolibarr';
import type { Foto } from './informacion-tributaria.reglas.js';
import { fechaAuditoria, valorAuditoria } from './notas-contables.reglas.js';

/** Métodos de depreciación de integros (Depreciacion::generarCronograma). */
export const METODOS_ACTIVO = [
  'linea_recta',
  'suma_digitos',
  'saldo_decreciente',
  'por_produccion',
] as const;
export type MetodoActivo = (typeof METODOS_ACTIVO)[number];

/** Nombres del método en la auditoría (integrosActivoFijoTabsFoto). */
const METODOS_FOTO: Record<string, string> = {
  linea_recta: 'Línea recta',
  suma_digitos: 'Suma de dígitos',
  por_produccion: 'Por producción',
  saldo_decreciente: 'Saldo decreciente',
};

/** Vida útil máxima en meses (la columna es SMALLINT; 100 años alcanzan). */
export const VIDA_UTIL_MAXIMA = 1200;

/** Prefijos de las cuentas que ofrece integros (getCuentasContablesSF). */
export const PREFIJOS_DEP_ACUMULADA = ['1592', '1597'];
export const PREFIJOS_GASTO_DEP = ['5160', '5165'];

/** Lo que define el cronograma de un activo. */
export interface BaseCronograma {
  /** amount = valor_vida_util (2 decimales). */
  costo: string;
  salvamento: string;
  /** Meses. */
  vidaUtil: number;
  metodo: string;
  /** fecha_inicio_deprec o, si no hay, fecha_ingreso (aaaa-mm-dd). */
  fechaInicio: string;
  capacidad: string | null;
}

/** Período nuevo del cronograma (columnas de llx_integros_depreciacion_cronograma). */
export interface PeriodoNuevo {
  periodo: number;
  fechaInicio: string;
  fechaFin: string;
  valorLibrosInicio: string | null;
  depreciacionPeriodo: string | null;
  depreciacionAcumulada: string | null;
  valorLibrosFin: string | null;
  fraccion: string | null;
  tasa: string | null;
}

/** Centavos exactos de un monto con hasta 2 decimales. */
const centavos = (v: string): bigint => {
  const d = Decimal.desdeTexto(v).redondear(2).toString();
  const [e = '0', f = ''] = d.replace('-', '').split('.');
  const c = BigInt(e) * 100n + BigInt(f.padEnd(2, '0'));
  return d.startsWith('-') ? -c : c;
};
const pesos = (c: bigint): string => {
  const neg = c < 0n;
  const a = neg ? -c : c;
  const s = `${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
  return neg ? `-${s}` : s;
};
/** round(a / b) con la mitad hacia arriba (a, b ≥ 0). */
const dividirRedondeado = (a: bigint, b: bigint): bigint => {
  const q = a / b;
  return (a % b) * 2n >= b ? q + 1n : q;
};
const maximo = (a: bigint, b: bigint) => (a > b ? a : b);

/** Fracción exacta a 8 decimales (round(x, 8) de PHP). */
const ocho = (num: bigint, den: bigint): string =>
  Decimal.desdeTexto(String(num))
    .dividir(Decimal.desdeTexto(String(den)))
    .toString();

/**
 * _rangoMes: período n = el mes (n−1) después del de la fecha base, del día 1 al último día.
 */
export function rangoMes(fechaBase: string, n: number): [string, string] {
  const [a = '0', m = '1'] = fechaBase.split('-');
  const meses = Number(a) * 12 + (Number(m) - 1) + (n - 1);
  const anio = Math.floor(meses / 12);
  const mes = (meses % 12) + 1;
  const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  const mm = String(mes).padStart(2, '0');
  const yyyy = String(anio).padStart(4, '0');
  return [`${yyyy}-${mm}-01`, `${yyyy}-${mm}-${String(ultimo).padStart(2, '0')}`];
}

/** Por qué no se puede calcular el cronograma (mismos textos de integros), o null. */
export function errorCronograma(b: BaseCronograma): string | null {
  const costo = centavos(b.costo);
  const salvamento = centavos(b.salvamento);
  if (costo <= 0n) return 'El valor del activo debe ser mayor que cero.';
  if (!Number.isInteger(b.vidaUtil) || b.vidaUtil <= 0) {
    return 'La vida útil debe ser mayor que cero.';
  }
  if (salvamento < 0n) return 'El valor de salvamento no puede ser negativo.';
  if (salvamento > costo) return 'El valor de salvamento no puede ser mayor que el costo.';
  if (!(METODOS_ACTIVO as readonly string[]).includes(b.metodo)) {
    return `Método de depreciación desconocido: ${b.metodo}`;
  }
  if (b.metodo === 'por_produccion' && !(b.capacidad && centavos(b.capacidad) > 0n)) {
    return 'Para el método por producción se requiere la capacidad de producción (mayor que cero).';
  }
  return null;
}

/**
 * Depreciacion::generarCronograma con aritmética exacta. Corrige integros: en línea recta y suma
 * de dígitos la última cuota se lleva lo que falte por redondeo, así la depreciación total es
 * exactamente el costo menos el salvamento y el valor en libros final es el salvamento (integros
 * redondeaba cada cuota y el total quedaba unos centavos arriba o abajo).
 */
export function generarCronograma(b: BaseCronograma): PeriodoNuevo[] {
  const error = errorCronograma(b);
  if (error) throw new Error(error);
  const costo = centavos(b.costo);
  const salvamento = centavos(b.salvamento);
  const base = costo - salvamento;
  const n = BigInt(b.vidaUtil);
  const vida = b.vidaUtil;
  const periodos: PeriodoNuevo[] = [];
  const poner = (
    k: number,
    p: Omit<PeriodoNuevo, 'periodo' | 'fechaInicio' | 'fechaFin'>,
  ): void => {
    const [fi, ff] = rangoMes(b.fechaInicio, k);
    periodos.push({ periodo: k, fechaInicio: fi, fechaFin: ff, ...p });
  };

  if (b.metodo === 'linea_recta' || b.metodo === 'suma_digitos') {
    const suma = (n * (n + 1n)) / 2n;
    let acumulada = 0n;
    for (let k = 1; k <= vida; k++) {
      const restantes = n - BigInt(k) + 1n;
      const cuota =
        k === vida
          ? base - acumulada
          : b.metodo === 'linea_recta'
            ? dividirRedondeado(base, n)
            : dividirRedondeado(base * restantes, suma);
      const inicio = costo - acumulada;
      acumulada += cuota;
      poner(k, {
        valorLibrosInicio: pesos(inicio),
        depreciacionPeriodo: pesos(cuota),
        depreciacionAcumulada: pesos(acumulada),
        valorLibrosFin: pesos(maximo(costo - acumulada, salvamento)),
        fraccion: b.metodo === 'suma_digitos' ? ocho(restantes, suma) : null,
        tasa: null,
      });
    }
  } else if (b.metodo === 'saldo_decreciente') {
    // Tasa 2 / vida útil sobre el valor en libros; el último período baja hasta el salvamento.
    const tasa = ocho(2n, n);
    let libros = costo;
    let acumulada = 0n;
    for (let k = 1; k <= vida; k++) {
      const inicio = libros;
      let cuota: bigint;
      if (k === vida) {
        cuota = maximo(libros - salvamento, 0n);
      } else {
        cuota = dividirRedondeado(libros * 2n, n);
        if (libros - cuota < salvamento) cuota = maximo(libros - salvamento, 0n);
      }
      acumulada += cuota;
      libros = maximo(libros - cuota, salvamento);
      poner(k, {
        valorLibrosInicio: pesos(inicio),
        depreciacionPeriodo: pesos(cuota),
        depreciacionAcumulada: pesos(acumulada),
        valorLibrosFin: pesos(libros),
        fraccion: null,
        tasa,
      });
    }
  } else {
    // Por producción: los valores se fijan al registrar las unidades de cada período.
    const tasa = Decimal.desdeTexto(pesos(base))
      .dividir(Decimal.desdeTexto(b.capacidad ?? '0'))
      .toString();
    for (let k = 1; k <= vida; k++) {
      poner(k, {
        valorLibrosInicio: null,
        depreciacionPeriodo: null,
        depreciacionAcumulada: null,
        valorLibrosFin: null,
        fraccion: null,
        tasa,
      });
    }
  }
  return periodos;
}

/** Datos del activo para la foto de auditoría (con los nombres ya resueltos). */
export interface ActivoFoto {
  ref: string;
  label: string;
  descripcion: string;
  estado: number;
  fechaIngreso: string | null;
  vidaUtil: number;
  valorVidaUtil: string;
  valorSalvamento: string;
  amount: string | null;
  responsable: string;
  centroCosto: string;
  ubicacion: string;
  cuentaActivo: string;
  cuentaDepAcumulada: string;
  cuentaGasto: string;
  metodo: string;
  fechaInicioDeprec: string | null;
  capacidad: string | null;
  unidad: string | null;
  esVehiculo: number;
  vehiculo: string;
  esInmueble: number;
  inmueble: string;
  aplicaPoliza: number;
  poliza: string;
  esMaquinaria: number;
  esComputo: number;
}

/** integrosAuditoriaNumero: (string)(float) de PHP. */
const numero = (v: string | number | null): string =>
  v === null || v === '' ? '' : Decimal.desdeTexto(String(v)).toString();
const siNo = (v: number) => (v ? 'Sí' : 'No');

/**
 * La ficha de integrosActivoFijoTabsFoto (sin el cronograma: ese lo pone fotoDepreciacion). Las
 * cuentas llegan ya como «código nombre» (integrosContabilidadTabsCuenta).
 */
export function fotoFichaActivo(a: ActivoFoto): Foto {
  const f: Foto = new Map();
  const poner = (campo: string, etiqueta: string, valor: string) =>
    f.set(campo, { etiqueta, valor: valor.trim() });
  poner('ref', 'Referencia', a.ref);
  poner('label', 'Nombre del activo', a.label);
  poner('descripcion', 'Descripción', textoAuditoria(a.descripcion));
  poner('estado', 'Estado', a.estado === 1 ? 'Activo' : 'Inactivo');
  poner('fecha_ingreso', 'Fecha de ingreso', fechaAuditoria(a.fechaIngreso));
  poner('vida_util', 'Vida útil (meses)', numero(a.vidaUtil));
  poner('valor_vida_util', 'Valor vida útil', valorAuditoria(a.valorVidaUtil));
  poner('valor_salvamento', 'Valor de salvamento', valorAuditoria(a.valorSalvamento));
  poner('amount', 'Valor del activo', valorAuditoria(a.amount));
  poner('fk_user_responsable', 'Responsable', a.responsable);
  poner('fk_centro_costo', 'Centro de costo', a.centroCosto);
  poner('fk_catuser_ubicacion', 'Ubicación', a.ubicacion);
  poner('cuenta_contable_codigo', 'Cuenta del activo', a.cuentaActivo);
  poner('cuenta_depreciacion_activo', 'Dep. acumulada (activo)', a.cuentaDepAcumulada);
  poner('cuenta_depreciacion_gasto', 'Gasto depreciación', a.cuentaGasto);
  poner('metodo_depreciacion', 'Método de depreciación', METODOS_FOTO[a.metodo] ?? a.metodo);
  poner('fecha_inicio_deprec', 'Fecha inicio depreciación', fechaAuditoria(a.fechaInicioDeprec));
  poner('capacidad_produccion', 'Capacidad de producción total', numero(a.capacidad));
  poner('unidad_produccion', 'Unidad de producción', a.unidad ?? '');
  poner('es_vehiculo', 'Es vehículo', siNo(a.esVehiculo));
  poner('fk_activofijo_vehiculo', 'Vehículo asociado', a.vehiculo);
  poner('es_inmueble', 'Es inmueble', siNo(a.esInmueble));
  poner('fk_activofijo_inmueble', 'Inmueble asociado', a.inmueble);
  poner('aplica_poliza', 'Aplica póliza', siNo(a.aplicaPoliza));
  poner('fk_integros_poliza', 'Póliza asociada', a.poliza);
  poner('es_maquinaria_equipo', 'Maquinaria y equipo', siNo(a.esMaquinaria));
  poner('es_equipo_computo', 'Equipo de cómputo', siNo(a.esComputo));
  return f;
}

/** Campos que cambian el cronograma (si cambian, se regenera). */
export function mismaBase(a: BaseCronograma, b: BaseCronograma): boolean {
  const mismo = (x: string | null, y: string | null) =>
    (x === null || x === '' ? null : centavos(x)) === (y === null || y === '' ? null : centavos(y));
  return (
    mismo(a.costo, b.costo) &&
    mismo(a.salvamento, b.salvamento) &&
    a.vidaUtil === b.vidaUtil &&
    a.metodo === b.metodo &&
    a.fechaInicio.slice(0, 7) === b.fechaInicio.slice(0, 7) &&
    (a.metodo !== 'por_produccion' || mismo(a.capacidad, b.capacidad))
  );
}
