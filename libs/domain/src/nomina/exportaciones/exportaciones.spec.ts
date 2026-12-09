import {
  COLUMNAS_PDF,
  COLUMNAS_XLSX,
  hojaDetalleNomina,
  idsNominas,
  INDICE_DIAS,
  nombreSeguro,
  nominaPdf,
} from './exportaciones.js';
import { dibujarListadoNomina, monedaListado } from './listado-nomina-pdf.js';

const fila = (sobre: Record<string, unknown> = {}) => ({
  fullname: 'Pérez Ana',
  t_ref: 'LIQ1',
  ue_cedula: '123',
  t_dias_trabajados: '15',
  t_salario_devengado: '800000.10',
  totalExtras: '50000.00',
  t_auxilio_transporte: '100000.00',
  t_bono: '20000.00',
  t_valor_prima_periodo: 0,
  t_valor_vacaciones_periodo: 10000.25,
  t_valor_licencia_periodo: 0,
  t_otros_devengos: 19999.75,
  t_total_devengado: '1000000.10',
  t_bono_ocasional: '5000.00',
  t_intereses_cesantias: 1200.5,
  t_salud: '40000.00',
  t_pension: '40000.00',
  t_fondo_solidaridad: '0.00',
  t_retencion: null,
  t_otras_deducciones: '0.00',
  t_total_deducido: '80000.00',
  t_total_neto: '926200.60',
  ...sobre,
});

/** Páginas de un PDF de pdfkit (los objetos de página no van comprimidos). */
const paginas = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;

describe('Excel del detalle (exportXlsx)', () => {
  it('encabezado, filas con dinero numérico y TOTALES en todas las columnas de dinero', () => {
    const hoja = hojaDetalleNomina([
      fila(),
      fila({ fullname: 'Ruiz Leo', t_salario_devengado: '0.20' }),
    ]);
    expect(hoja.nombre).toBe('Detalle de Nomina');
    expect(hoja.fijarFila).toBe(1);
    expect(hoja.filas).toHaveLength(4);
    expect(hoja.filas[0]?.celdas.map((c) => c.v)).toEqual(COLUMNAS_XLSX.map((c) => c.titulo));
    const i = (campo: string) => COLUMNAS_XLSX.findIndex((c) => c.campo === campo);
    const primera = hoja.filas[1]?.celdas ?? [];
    expect(primera[i('fullname')]).toEqual({ v: 'Pérez Ana' });
    expect(primera[i('t_dias_trabajados')]).toEqual({ v: 15 });
    expect(primera[i('t_salario_devengado')]).toEqual({ v: 800000.1, estilo: 'moneda' });
    expect(primera[i('t_retencion')]).toEqual({ v: null });
    const totales = hoja.filas[3]?.celdas ?? [];
    expect(totales[i('t_dias_trabajados')]).toEqual({ v: 'TOTALES', estilo: 'negrita' });
    // 800000,10 + 0,20 exacto (sin el 800000.3000000001 del flotante)
    expect(totales[i('t_salario_devengado')]).toEqual({ v: 800000.3, estilo: 'negritaMoneda' });
    expect(totales[i('t_valor_vacaciones_periodo')]?.v).toBe(20000.5);
    expect(totales[i('t_intereses_cesantias')]?.v).toBe(2401);
    expect(totales[i('t_retencion')]?.v).toBe(0);
    expect(totales[i('fullname')]).toEqual({ v: null });
  });

  it('sin filas: solo encabezado y TOTALES en cero', () => {
    const hoja = hojaDetalleNomina([]);
    expect(hoja.filas).toHaveLength(2);
    expect(hoja.filas[1]?.celdas.at(-1)?.v).toBe(0);
  });
});

describe('PDF del listado (getPdfListPayRoll)', () => {
  const liquidacion = {
    rowid: '12',
    ref: 'NOM-2026-12-I',
    fechainicio: '2026-12-01 00:00:00',
    fechafin: '2026-12-15',
  };

  it('valores por columna, otros devengos y consolidado exacto', () => {
    const n = nominaPdf(liquidacion, [fila(), fila({ t_bono_ocasional: '0.10' })]);
    expect(n).toMatchObject({ ref: 'NOM-2026-12-I', inicio: '2026-12-01', fin: '2026-12-15' });
    expect(n.filas[0]).toMatchObject({ nombre: 'Pérez Ana', cedula: '123' });
    expect(n.filas[0]?.valores).toHaveLength(COLUMNAS_PDF.length - 2);
    const col = (titulo: string) => COLUMNAS_PDF.findIndex((c) => c.titulo === titulo) - 2;
    // prima + vacaciones + licencias + otros: lo que el devengado tiene además de sus columnas
    expect(n.filas[0]?.valores[col('Otros Devengos')]).toBe('30000');
    expect(n.filas[0]?.valores[col('Retención en la Fuente')]).toBe('0');
    expect(n.consolidado[col('Bonificación Ocasional')]).toBe('5000.1');
    expect(n.consolidado[col('Intereses de Cesantías')]).toBe('2401');
    expect(n.consolidado[col('Pago Neto')]).toBe('1852401.2');
    expect(n.consolidado[col('Días Trabajados')]).toBe('30');
    expect(col('Días Trabajados')).toBe(INDICE_DIAS);
  });

  it('el devengado cuadra con sus columnas y el neto con devengos, pagos y deducciones', () => {
    const n = nominaPdf(liquidacion, [fila()]);
    const v = (t: string) =>
      Number(n.filas[0]?.valores[COLUMNAS_PDF.findIndex((c) => c.titulo === t) - 2]);
    const devengado =
      v('Salario Devengado') +
      v('Horas Extras') +
      v('Auxilio de Transporte') +
      v('Bonificación') +
      v('Otros Devengos');
    expect(devengado).toBeCloseTo(v('Total Devengado'), 2);
    expect(
      v('Total Devengado') +
        v('Bonificación Ocasional') +
        v('Intereses de Cesantías') -
        v('Total Deducciones'),
    ).toBeCloseTo(v('Pago Neto'), 2);
  });

  it('moneda como number_format($v, 2) con "$"', () => {
    expect(monedaListado('1234567.5')).toBe('$1,234,567.50');
    expect(monedaListado('0')).toBe('$0.00');
  });

  it('dibuja un PDF; el combinado lleva cada liquidación desde página nueva', async () => {
    const una = nominaPdf(liquidacion, [fila()]);
    const pdf = await dibujarListadoNomina([una]);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(paginas(pdf)).toBe(1);
    expect(paginas(await dibujarListadoNomina([una, una, una]))).toBe(3);
    // Muchas filas: salta de página (con el encabezado repetido)
    const larga = nominaPdf(
      liquidacion,
      Array.from({ length: 150 }, () => fila()),
    );
    expect(paginas(await dibujarListadoNomina([larga]))).toBeGreaterThan(1);
  });
});

describe('utilidades', () => {
  it('nombre de archivo seguro', () => {
    expect(nombreSeguro('NOM 2026/12', 'x')).toBe('NOM_2026_12');
    expect(nombreSeguro('', 'x')).toBe('x');
  });

  it('ids de liquidaciones: arreglo o JSON en texto, enteros positivos sin repetir', () => {
    expect(idsNominas([3, '4', 3])).toEqual([3, 4]);
    expect(idsNominas('[5, 6]')).toEqual([5, 6]);
    expect(idsNominas('no-json')).toBeNull();
    expect(idsNominas([])).toBeNull();
    expect(idsNominas([1, -2])).toBeNull();
    expect(idsNominas([1.5])).toBeNull();
    expect(idsNominas(undefined)).toBeNull();
    expect(idsNominas({ ids: [1] })).toBeNull();
  });
});
