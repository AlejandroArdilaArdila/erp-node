import type { PantallaTributaria, SeccionTributaria } from './tributaria-api';

/** Tipo de un campo del formulario de una sección. */
export type TipoCampo = 'texto' | 'entero' | 'moneda' | 'decimal' | 'cuenta' | 'ciudad' | 'lista';

export interface CampoTributario {
  clave: string;
  etiqueta: string;
  tipo: TipoCampo;
  requerido: boolean;
  ayuda?: string;
  /** Opciones de una lista (valor → texto). */
  opciones?: (p: PantallaTributaria) => Array<{ valor: number; texto: string }>;
}

export interface ColumnaTributaria {
  etiqueta: string;
  /** Las de dinero y números van a la derecha. */
  derecha?: boolean;
  valor: (f: FilaTributaria) => string;
}

/** Fila de cualquier sección (todas tienen id). */
export type FilaTributaria = { id: number } & Record<string, unknown>;

export interface SeccionTributariaDef {
  clave: SeccionTributaria;
  titulo: string;
  singular: string;
  atajo: string;
  descripcion: string;
  columnas: ColumnaTributaria[];
  campos: CampoTributario[];
  filas: (p: PantallaTributaria) => FilaTributaria[];
  /** Valores del formulario de una fila (o de uno nuevo con null). */
  formulario: (f: FilaTributaria | null, p: PantallaTributaria) => Record<string, string>;
  /** Título de una fila en el panel. */
  nombre: (f: FilaTributaria) => string;
}

const pesos = (v: unknown) =>
  v === null || v === undefined || v === ''
    ? ''
    : Number(v).toLocaleString('es-CO', { maximumFractionDigits: 2 });
const numero = (v: unknown) =>
  v === null || v === undefined || v === '' ? '' : String(Number(v)).replace('.', ',');
const texto = (v: unknown) =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
/** Decimal del formulario con coma (es-CO). */
const dec = (v: unknown) => texto(v).replace('.', ',');
const cuenta = (c: unknown, n: unknown) => (c ? `${texto(c)}${n ? ` - ${texto(n)}` : ''}` : '');

const agrupacionesIca = (p: PantallaTributaria) => {
  const vistas = new Map<number, string>();
  for (const a of p.ica) if (!vistas.has(a.agrupacion)) vistas.set(a.agrupacion, a.actividad);
  return [
    { valor: 0, texto: 'Todas las actividades' },
    ...[...vistas].map(([valor, act]) => ({ valor, texto: `${valor} - ${act}` })),
  ];
};

/** Secciones con tabla y formulario (la periodicidad va aparte). */
export const SECCIONES_TRIBUTARIAS: SeccionTributariaDef[] = [
  {
    clave: 'uvt',
    titulo: 'UVT',
    singular: 'UVT',
    atajo: 'U',
    descripcion:
      'Valor de la unidad de valor tributario por año. La del año actual calcula las bases de los conceptos de retención.',
    columnas: [
      { etiqueta: 'Año', valor: (f) => texto(f['anio']) },
      { etiqueta: 'Valor', derecha: true, valor: (f) => pesos(f['valor']) },
    ],
    campos: [
      { clave: 'anio', etiqueta: 'Año', tipo: 'entero', requerido: true },
      { clave: 'valor', etiqueta: 'Valor', tipo: 'moneda', requerido: true },
    ],
    filas: (p) => p.uvt as unknown as FilaTributaria[],
    formulario: (f, p) => ({
      anio: texto(f?.['anio'] ?? p.anioActual),
      valor: texto(f?.['valor'] ?? ''),
    }),
    nombre: (f) => `UVT ${texto(f['anio'])}`,
  },
  {
    clave: 'smmlv',
    titulo: 'Salario mínimo',
    singular: 'salario mínimo',
    atajo: 'S',
    descripcion:
      'Salario mínimo legal vigente y auxilio de transporte por año; el total se calcula al guardar.',
    columnas: [
      { etiqueta: 'Año', valor: (f) => texto(f['anio']) },
      { etiqueta: 'SMMLV', derecha: true, valor: (f) => pesos(f['smmlv']) },
      { etiqueta: 'Auxilio de transporte', derecha: true, valor: (f) => pesos(f['auxilioTransporte']) },
      { etiqueta: 'Total', derecha: true, valor: (f) => pesos(f['total']) },
    ],
    campos: [
      { clave: 'anio', etiqueta: 'Año', tipo: 'entero', requerido: true },
      { clave: 'smmlv', etiqueta: 'SMMLV', tipo: 'moneda', requerido: true },
      { clave: 'auxilioTransporte', etiqueta: 'Auxilio de transporte', tipo: 'moneda', requerido: true },
    ],
    filas: (p) => p.smmlv as unknown as FilaTributaria[],
    formulario: (f, p) => ({
      anio: texto(f?.['anio'] ?? p.anioActual),
      smmlv: texto(f?.['smmlv'] ?? ''),
      auxilioTransporte: texto(f?.['auxilioTransporte'] ?? ''),
    }),
    nombre: (f) => `Salario mínimo ${texto(f['anio'])}`,
  },
  {
    clave: 'ciiu',
    titulo: 'Actividades económicas',
    singular: 'actividad económica',
    atajo: 'C',
    descripcion: 'Códigos CIIU que se asignan a la empresa y a los terceros.',
    columnas: [
      { etiqueta: 'Código', valor: (f) => texto(f['codigo']) },
      { etiqueta: 'Descripción', valor: (f) => texto(f['descripcion']) },
      { etiqueta: 'Agrupación', derecha: true, valor: (f) => texto(f['agrupacion']) },
    ],
    campos: [
      { clave: 'codigo', etiqueta: 'Código CIIU', tipo: 'texto', requerido: true },
      { clave: 'descripcion', etiqueta: 'Descripción', tipo: 'texto', requerido: true },
      { clave: 'agrupacion', etiqueta: 'Agrupación', tipo: 'entero', requerido: true },
    ],
    filas: (p) => p.ciiu as unknown as FilaTributaria[],
    formulario: (f) => ({
      codigo: texto(f?.['codigo'] ?? ''),
      descripcion: texto(f?.['descripcion'] ?? ''),
      agrupacion: texto(f?.['agrupacion'] ?? ''),
    }),
    nombre: (f) => `${texto(f['codigo'])} · ${texto(f['descripcion'])}`,
  },
  {
    clave: 'ica',
    titulo: 'Actividades ICA',
    singular: 'actividad ICA',
    atajo: 'I',
    descripcion:
      'Actividades del impuesto de industria y comercio con su tarifa (por mil), base mínima y cuentas.',
    columnas: [
      { etiqueta: 'Agrupación', valor: (f) => texto(f['agrupacion']) },
      { etiqueta: 'Actividad', valor: (f) => texto(f['actividad']) },
      { etiqueta: 'Tarifa (‰)', derecha: true, valor: (f) => numero(f['tarifa']) },
      { etiqueta: 'Base mínima', derecha: true, valor: (f) => pesos(f['baseImponible']) },
      { etiqueta: 'Cuenta ventas', valor: (f) => cuenta(f['cuentaVenta'], f['nombreCuentaVenta']) },
      {
        etiqueta: 'Cuenta compras',
        valor: (f) => cuenta(f['cuentaCompra'], f['nombreCuentaCompra']),
      },
    ],
    campos: [
      { clave: 'actividad', etiqueta: 'Actividad', tipo: 'texto', requerido: true },
      { clave: 'agrupacion', etiqueta: 'Agrupación', tipo: 'entero', requerido: true },
      { clave: 'tarifa', etiqueta: 'Tarifa (por mil)', tipo: 'decimal', requerido: true },
      { clave: 'baseImponible', etiqueta: 'Base mínima (pesos)', tipo: 'moneda', requerido: true },
      { clave: 'cuentaVenta', etiqueta: 'Cuenta contable ventas', tipo: 'cuenta', requerido: true },
      { clave: 'cuentaCompra', etiqueta: 'Cuenta contable compras', tipo: 'cuenta', requerido: true },
    ],
    filas: (p) => p.ica as unknown as FilaTributaria[],
    formulario: (f) => ({
      actividad: texto(f?.['actividad'] ?? ''),
      agrupacion: texto(f?.['agrupacion'] ?? ''),
      tarifa: dec(f?.['tarifa'] ?? ''),
      baseImponible: texto(f?.['baseImponible'] ?? '0'),
      cuentaVenta: texto(f?.['cuentaVenta'] ?? ''),
      cuentaCompra: texto(f?.['cuentaCompra'] ?? ''),
    }),
    nombre: (f) => `${texto(f['agrupacion'])} · ${texto(f['actividad'])}`,
  },
  {
    clave: 'retenciones',
    titulo: 'Conceptos de retención',
    singular: 'concepto de retención',
    atajo: 'R',
    descripcion:
      'Conceptos de ReteIVA. La base en pesos se calcula con la UVT del año actual al guardar.',
    columnas: [
      { etiqueta: 'Concepto', valor: (f) => texto(f['concepto']) },
      { etiqueta: 'Tarifa (%)', derecha: true, valor: (f) => numero(f['porcentaje']) },
      { etiqueta: 'Base (UVT)', derecha: true, valor: (f) => texto(f['baseUvt']) },
      { etiqueta: 'Base (pesos)', derecha: true, valor: (f) => pesos(f['basePesos']) },
      { etiqueta: 'Cuenta ventas', valor: (f) => cuenta(f['cuentaVenta'], f['nombreCuentaVenta']) },
      {
        etiqueta: 'Cuenta compras',
        valor: (f) => cuenta(f['cuentaCompra'], f['nombreCuentaCompra']),
      },
      { etiqueta: 'Año', valor: (f) => texto(f['anio']) },
    ],
    campos: [
      { clave: 'concepto', etiqueta: 'Concepto', tipo: 'texto', requerido: true },
      { clave: 'porcentaje', etiqueta: 'Tarifa de retención (%)', tipo: 'decimal', requerido: true },
      {
        clave: 'baseUvt',
        etiqueta: 'Base mínima (UVT)',
        tipo: 'entero',
        requerido: true,
        ayuda: '0 = sin base mínima',
      },
      { clave: 'cuentaVenta', etiqueta: 'Cuenta contable ventas', tipo: 'cuenta', requerido: false },
      { clave: 'cuentaCompra', etiqueta: 'Cuenta contable compras', tipo: 'cuenta', requerido: false },
    ],
    filas: (p) => p.retenciones as unknown as FilaTributaria[],
    formulario: (f) => ({
      concepto: texto(f?.['concepto'] ?? ''),
      porcentaje: dec(f?.['porcentaje'] ?? ''),
      baseUvt: texto(f?.['baseUvt'] ?? '0'),
      cuentaVenta: texto(f?.['cuentaVenta'] ?? ''),
      cuentaCompra: texto(f?.['cuentaCompra'] ?? ''),
    }),
    nombre: (f) => texto(f['concepto']),
  },
  {
    clave: 'reteica',
    titulo: 'ReteICA por ciudad',
    singular: 'tarifa de ReteICA',
    atajo: 'T',
    descripcion:
      'Tarifa de ReteICA por ciudad y actividad. Sin base ni cuentas se usan las de la actividad y la plantilla.',
    columnas: [
      { etiqueta: 'Ciudad', valor: (f) => texto(f['ciudad']) },
      { etiqueta: 'Actividad', valor: (f) => texto(f['actividad']) },
      { etiqueta: 'Tarifa (‰)', derecha: true, valor: (f) => numero(f['tarifa']) },
      {
        etiqueta: 'Base mínima (UVT)',
        derecha: true,
        valor: (f) => (f['baseUvt'] === null ? 'La de la actividad' : numero(f['baseUvt'])),
      },
      { etiqueta: 'Cuenta ventas', valor: (f) => cuenta(f['cuentaVenta'], f['nombreCuentaVenta']) },
      {
        etiqueta: 'Cuenta compras',
        valor: (f) => cuenta(f['cuentaCompra'], f['nombreCuentaCompra']),
      },
    ],
    campos: [
      { clave: 'idCiudad', etiqueta: 'Ciudad', tipo: 'ciudad', requerido: true },
      {
        clave: 'agrupacion',
        etiqueta: 'Actividad',
        tipo: 'lista',
        requerido: true,
        opciones: agrupacionesIca,
      },
      { clave: 'tarifa', etiqueta: 'Tarifa (por mil)', tipo: 'decimal', requerido: true },
      {
        clave: 'baseUvt',
        etiqueta: 'Base mínima (UVT)',
        tipo: 'decimal',
        requerido: false,
        ayuda: 'Vacía = la de la actividad',
      },
      { clave: 'cuentaVenta', etiqueta: 'Cuenta contable ventas', tipo: 'cuenta', requerido: false },
      { clave: 'cuentaCompra', etiqueta: 'Cuenta contable compras', tipo: 'cuenta', requerido: false },
    ],
    filas: (p) => p.reteica as unknown as FilaTributaria[],
    formulario: (f) => ({
      idCiudad: texto(f?.['idCiudad'] ?? ''),
      agrupacion: texto(f?.['agrupacion'] ?? '0'),
      tarifa: dec(f?.['tarifa'] ?? ''),
      baseUvt: dec(f?.['baseUvt'] ?? ''),
      cuentaVenta: texto(f?.['cuentaVenta'] ?? ''),
      cuentaCompra: texto(f?.['cuentaCompra'] ?? ''),
    }),
    nombre: (f) => `${texto(f['ciudad'])} · ${texto(f['actividad'])}`,
  },
];

/** Datos a enviar: números como número; los opcionales vacíos como null. */
export function datosDeFormulario(
  campos: CampoTributario[],
  valores: Record<string, string>,
): Record<string, unknown> {
  const d: Record<string, unknown> = {};
  for (const c of campos) {
    const v = (valores[c.clave] ?? '').trim();
    if (c.tipo === 'texto' || c.tipo === 'cuenta') d[c.clave] = v === '' && !c.requerido ? null : v;
    else d[c.clave] = v === '' ? (c.requerido ? '' : null) : Number(v.replace(',', '.'));
  }
  return d;
}

/** Primer campo obligatorio vacío (para avisar antes de enviar). */
export function faltante(
  campos: CampoTributario[],
  valores: Record<string, string>,
): CampoTributario | null {
  return campos.find((c) => c.requerido && (valores[c.clave] ?? '').trim() === '') ?? null;
}

/** Filas que contienen el texto buscado en alguna columna. */
export function filtrar(
  def: SeccionTributariaDef,
  filas: FilaTributaria[],
  buscar: string,
): FilaTributaria[] {
  const q = buscar.trim().toLocaleLowerCase('es');
  if (!q) return filas;
  return filas.filter((f) =>
    def.columnas.some((c) => c.valor(f).toLocaleLowerCase('es').includes(q)),
  );
}
