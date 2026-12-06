import { describe, expect, it } from 'vitest';
import {
  errorPartidaDobleNota,
  fechaAuditoria,
  fotoNota,
  type LineaNota,
  separarCantidad,
  textoPlano,
  totalesNota,
  valorAuditoria,
} from './notas-contables.reglas.js';

const l = (debito: string, credito: string, extra: Partial<LineaNota> = {}): LineaNota => ({
  cuenta: '51101001',
  nombreCuenta: 'GASTOS',
  tipoTercero: 2,
  idTercero: 5,
  tercero: 'ACME',
  idCentroCostos: null,
  centroCostos: null,
  base: '0.00',
  detalle: 'Ajuste',
  descripcion: 'Ajuste de prueba',
  debito,
  credito,
  ...extra,
});

describe('notas contables: reglas', () => {
  it('partida doble exacta al centavo (sin el ajuste silencioso de $2 de integros)', () => {
    expect(errorPartidaDobleNota([l('100.00', '0'), l('0', '100.00')])).toBeNull();
    expect(errorPartidaDobleNota([l('100.00', '0'), l('0', '99.99')])).toMatch(/no cuadra/);
    expect(errorPartidaDobleNota([l('100.00', '0'), l('0', '98.50')])).toMatch(/diferencia 1,5/);
    expect(errorPartidaDobleNota([l('100', '0')])).toMatch(/débito y un crédito/);
  });

  it('totales con decimales exactos', () => {
    expect(totalesNota([l('0.10', '0'), l('0.20', '0'), l('0', '0.30')])).toEqual({
      debito: '0.30',
      credito: '0.30',
      diferencia: '0.00',
    });
  });

  it('formatos de la auditoría como integros', () => {
    expect(valorAuditoria('1234567')).toBe('1.234.567');
    expect(valorAuditoria('1234.5')).toBe('1.234,50');
    expect(valorAuditoria('-2')).toBe('-2');
    expect(fechaAuditoria('2026-12-06 00:00:00')).toBe('06/12/2026');
    expect(fechaAuditoria('0000-00-00')).toBe('');
    expect(textoPlano('<p>Hola&nbsp;mundo</p>')).toBe('Hola mundo');
  });

  it('separa la cantidad del detalle como setAsientosContables', () => {
    expect(separarCantidad('Arroz (3)')).toEqual({ detalle: 'Arroz', cantidad: 3 });
    expect(separarCantidad('Ajuste')).toEqual({ detalle: 'Ajuste', cantidad: null });
  });

  it('la foto lleva movimientos, totales y asientos', () => {
    const f = fotoNota(
      {
        ref: '(PROV1)',
        estado: 0,
        fecha: '2026-12-06',
        tipoNotaEtiqueta: null,
        tipoNota: null,
        periodoInicio: null,
        periodoFin: null,
        observacion: '<b>Obs</b>',
      },
      [l('1500', '0'), l('0', '1500', { tipoTercero: 0, idTercero: 0, tercero: null })],
      [],
      'MERCABOY',
    );
    expect(f.get('estado')?.valor).toBe('Borrador');
    expect(f.get('observacion')?.valor).toBe('Obs');
    expect(f.get('linea_1')?.valor).toBe(
      'Cuenta 51101001 GASTOS - Tercero: ACME - Detalle: Ajuste - Descripción: Ajuste de prueba - Débito: 1.500',
    );
    expect(f.get('linea_2')?.valor).toContain('Tercero: MERCABOY');
    expect(f.get('total_credito')?.valor).toBe('1.500');
    expect(f.get('asientos')?.valor).toBe('Sin contabilizar');
  });
});
