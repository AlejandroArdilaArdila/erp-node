import { describe, expect, it } from 'vitest';
import {
  armarDisponibles,
  claveDeFecha,
  claveLinea,
  indicePeriodo,
  lineasNotaConsolidacion,
  lineasRegistradas,
  periodosDeclaracion,
  rangoPeriodo,
  revisarSeleccion,
  type SoporteFila,
} from './retenciones-consolidacion.reglas.js';
import type { Periodicidad, Registrado } from './retenciones-recibidas.reglas.js';

const BIM: Periodicidad = { iva: 'bimestral', ica: 'bimestral' };
const CUA: Periodicidad = { iva: 'cuatrimestral', ica: 'anual' };

describe('periodos de declaración', () => {
  it('índices, rangos y claves por periodicidad', () => {
    expect(indicePeriodo('iva', '2026-B5', BIM)).toBe(2026 * 6 + 4);
    expect(indicePeriodo('iva', '2026-B5', CUA)).toBeNull();
    expect(indicePeriodo('iva', '2026-C3', CUA)).toBe(2026 * 3 + 2);
    expect(indicePeriodo('ica', '2026', CUA)).toBe(2026);
    expect(indicePeriodo('renta', '2026-B1', BIM)).toBeNull();
    expect(indicePeriodo('iva', '2026-B7', BIM)).toBeNull();
    expect(rangoPeriodo('iva', '2026-B1', BIM)).toEqual({
      desde: '2026-01-01',
      hasta: '2026-02-28',
    });
    expect(rangoPeriodo('iva', '2028-B1', BIM)?.hasta).toBe('2028-02-29');
    expect(rangoPeriodo('iva', '2026-C2', CUA)).toEqual({
      desde: '2026-05-01',
      hasta: '2026-08-31',
    });
    expect(rangoPeriodo('renta', '2026', BIM)).toEqual({
      desde: '2026-01-01',
      hasta: '2026-12-31',
    });
    expect(claveDeFecha('iva', '2026-09-15', CUA)).toBe('2026-C3');
    expect(claveDeFecha('ica', '2026-04-30', BIM)).toBe('2026-B2');
    expect(periodosDeclaracion('iva', 2026, BIM).map((p) => p.clave)).toEqual([
      '2026-B1',
      '2026-B2',
      '2026-B3',
      '2026-B4',
      '2026-B5',
      '2026-B6',
    ]);
  });
});

const reg = (o: Partial<Registrado>): Registrado => ({
  idTercero: 5,
  cuenta: '135517',
  grupo: 10,
  docType: 'customer_invoice',
  fecha: '2026-03-10',
  idCiudadDocumento: 0,
  valor: '100.00',
  base: '0',
  ...o,
});

function disponibles(
  registrado: Registrado[],
  periodo: string,
  o: {
    tipo?: 'iva' | 'renta' | 'ica';
    consolidado?: Map<string, string>;
    soporte?: Map<string, SoporteFila>;
    sin?: 'avisar' | 'permitir' | 'bloquear';
  } = {},
) {
  const tipo = o.tipo ?? 'iva';
  const lineas = lineasRegistradas({
    tipo,
    idCiudad: 0,
    periodicidad: BIM,
    registrado,
    municipiosPorCuenta: new Map(),
  });
  return armarDisponibles({
    tipo,
    periodo,
    periodicidad: BIM,
    icaSiguientes: 2,
    sinCertificado: o.sin ?? 'avisar',
    lineas,
    consolidado: o.consolidado ?? new Map(),
    soporte: o.soporte ?? new Map(),
    terceros: new Map([[5, { nombre: 'Cliente', nit: '900' }]]),
    ciudades: new Map(),
    nombresCuentas: new Map([['135517', 'ReteIVA']]),
  });
}

describe('armarDisponibles', () => {
  it('resta lo consolidado exacto y omite lo que queda por debajo de 0,50', () => {
    const k = claveLinea(5, '135517', 0, '2026-B2');
    const d = disponibles(
      [reg({ valor: '0.10' }), reg({ valor: '0.20' }), reg({ valor: '100.00' })],
      '2026-B2',
      { consolidado: new Map([[k, '60.00']]) },
    );
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ registrado: '100.30', consolidado: '60.00', disponible: '40.30' });
    expect(
      disponibles([reg({ valor: '10.40' })], '2026-B2', {
        consolidado: new Map([[k, '10.00']]),
      }),
    ).toHaveLength(0);
  });

  it('ventana del IVA: su periodo y los dos siguientes; después vencida', () => {
    const r = [reg({ fecha: '2026-01-15' })];
    expect(disponibles(r, '2026-B1')[0]?.ventana).toBe('vigente');
    expect(disponibles(r, '2026-B3')[0]).toMatchObject({ ventana: 'ultimo', seleccionable: true });
    expect(disponibles(r, '2026-B4')[0]).toMatchObject({
      ventana: 'vencida',
      seleccionable: false,
    });
    // Un periodo futuro no se ofrece en una declaración anterior.
    expect(disponibles([reg({ fecha: '2026-07-01' })], '2026-B2')).toHaveLength(0);
  });

  it('renta: solo el año gravable; saldo inicial con aviso', () => {
    const r = [
      reg({ grupo: 11, cuenta: '135515', fecha: '2025-05-01' }),
      reg({ grupo: 11, cuenta: '135515', fecha: '2026-01-01', docType: 'saldo_inicial' }),
    ];
    const d = disponibles(r, '2026', { tipo: 'renta' });
    expect(d.map((x) => [x.periodoOrigen, x.ventana, x.seleccionable])).toEqual([
      ['SI-2026', 'saldo_inicial', true],
      ['2025', 'vencida', false],
    ]);
  });

  it('soporte: con «bloquear» lo que no tiene soporte no se puede elegir', () => {
    const r = [reg({})];
    expect(disponibles(r, '2026-B2', { sin: 'bloquear' })[0]?.seleccionable).toBe(false);
    expect(disponibles(r, '2026-B2', { sin: 'permitir' })[0]?.avisos).toBe('');
    const soporte = new Map([
      [
        '5|iva|0|2026-B2',
        { certificado: '100.00', estado: 'diferencia', estadoAuto: 'diferencia' },
      ],
    ]);
    const d = disponibles(r, '2026-B2', { sin: 'bloquear', soporte })[0];
    expect(d).toMatchObject({ soporte: 'certificado', seleccionable: true });
    expect(d?.avisos).toMatch(/no coincide/);
  });
});

describe('revisarSeleccion', () => {
  const lista = disponibles([reg({ valor: '100.25' })], '2026-B2', { sin: 'permitir' });
  const pedida = { idTercero: 5, cuenta: '135517', idCiudad: 0, periodoOrigen: '2026-B2' };

  it('suma exacta y redondeo sin decimales', () => {
    expect(revisarSeleccion(lista, [{ ...pedida, valor: '100.25' }], false)).toMatchObject({
      total: '100.25',
      hayAvisos: false,
    });
    expect(revisarSeleccion(lista, [{ ...pedida, valor: '100.25' }], true)).toMatchObject({
      total: '100.00',
    });
    expect(revisarSeleccion(lista, [{ ...pedida, valor: '100.2' }], true)).toMatchObject({
      total: '100.00',
    });
  });

  it('rechaza lo que ya no está, repetidos, de más o sin valor', () => {
    expect(
      revisarSeleccion(lista, [{ ...pedida, periodoOrigen: '2026-B1', valor: '1' }], false),
    ).toMatchObject({ conflicto: true });
    expect(
      revisarSeleccion(
        lista,
        [
          { ...pedida, valor: '1' },
          { ...pedida, valor: '1' },
        ],
        false,
      ),
    ).toMatchObject({ error: expect.stringMatching(/repetida/) as unknown });
    expect(revisarSeleccion(lista, [{ ...pedida, valor: '100.26' }], false)).toMatchObject({
      error: expect.stringMatching(/supera/) as unknown,
    });
    expect(revisarSeleccion(lista, [{ ...pedida, valor: '0' }], false)).toMatchObject({
      error: expect.stringMatching(/al menos una/) as unknown,
    });
  });

  it('la nota cuadra: créditos a las retenciones, débito al impuesto', () => {
    const sel = revisarSeleccion(lista, [{ ...pedida, valor: '100.25' }], false);
    if ('error' in sel) throw new Error(sel.error);
    const l = lineasNotaConsolidacion({
      tipo: 'iva',
      periodo: '2026-B2',
      usar: sel.usar,
      total: sel.total,
      cuentaDestino: '240805',
      nombreCuentaDestino: 'IVA por pagar',
      terceroDestino: 77,
    });
    expect(l.map((x) => [x.cuenta, x.idTercero, x.debito, x.credito])).toEqual([
      ['135517', 5, '0.00', '100.25'],
      ['240805', 77, '100.25', '0.00'],
    ]);
    expect(l[1]?.descripcion).toBe('Declaración de IVA Bimestre 2 de 2026');
  });
});
