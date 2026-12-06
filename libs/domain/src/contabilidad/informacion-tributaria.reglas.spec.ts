import { describe, expect, it } from 'vitest';
import {
  basePesosRetencion,
  diferencias,
  fotoFila,
  limpiarTexto,
  numeroAuditoria,
  pesosAuditoria,
} from './informacion-tributaria.reglas.js';

const leg = {
  cuenta: (c: string) => (c ? `${c} - CUENTA` : ''),
  ciudad: (id: number) => (id === 1 ? 'Bogotá (Cundinamarca)' : null),
};

describe('formatos de la auditoría (como integros)', () => {
  it('pesos sin decimales con punto de miles', () => {
    expect(pesosAuditoria(1271000)).toBe('1.271.000');
    expect(pesosAuditoria('500000.00')).toBe('500.000');
    expect(pesosAuditoria(null)).toBe('');
  });
  it('números sin ceros de más', () => {
    expect(numeroAuditoria('4.14')).toBe('4.14');
    expect(numeroAuditoria('15.00')).toBe('15');
  });
});

describe('basePesosRetencion', () => {
  it('UVT × base redondeado a miles; 100 sin base', () => {
    expect(basePesosRetencion(47065, 27)).toBe(1271000);
    expect(basePesosRetencion(52000, 0)).toBe(100);
    expect(basePesosRetencion(1500, 1)).toBe(2000);
  });
});

describe('fotoFila y diferencias', () => {
  it('UVT nueva: todo pasa de vacío al valor', () => {
    const d = diferencias(
      new Map(),
      fotoFila('c_uvt', { rowid: 2, anio: 2027, valor: 53000 }, leg),
    );
    expect(d).toEqual([
      { campo: 'c_uvt_2_anio', etiqueta: 'UVT 2027: Año', antes: '', despues: '2027' },
      { campo: 'c_uvt_2_valor', etiqueta: 'UVT 2027: Valor', antes: '', despues: '53.000' },
    ]);
  });

  it('ReteICA: base nula = la de la actividad; cuentas vacías = la de la plantilla', () => {
    const f = fotoFila(
      'c_reteica_ciudad',
      {
        rowid: 5,
        fk_ciudad: 1,
        agrupacion: 0,
        tarifa: 9.66,
        base_imponible: null,
        cuenta_contable: null,
        cuenta_contable_compra: '2368',
      },
      leg,
    );
    const pre = 'ReteICA Bogotá (Cundinamarca) / todas las actividades: ';
    expect(f.get('c_reteica_ciudad_5_base_imponible')).toEqual({
      etiqueta: `${pre}Base mínima (UVT)`,
      valor: 'La de la actividad',
    });
    expect(f.get('c_reteica_ciudad_5_cuenta_contable')?.valor).toBe('La de la plantilla');
    expect(f.get('c_reteica_ciudad_5_cuenta_contable_compra')?.valor).toBe('2368 - CUENTA');
  });

  it('edición: solo lo que cambió; borrado: todo pasa a vacío', () => {
    const antes = fotoFila(
      'c_codigos_ciiu',
      { rowid: 3, codigo: '4711', descripcion: 'A', agrupacion: 1 },
      leg,
    );
    const despues = fotoFila(
      'c_codigos_ciiu',
      { rowid: 3, codigo: '4711', descripcion: 'B', agrupacion: 1 },
      leg,
    );
    expect(diferencias(antes, despues)).toEqual([
      {
        campo: 'c_codigos_ciiu_3_descripcion',
        etiqueta: 'Actividad económica 4711: Descripción',
        antes: 'A',
        despues: 'B',
      },
    ]);
    expect(diferencias(antes, new Map()).every((c) => c.despues === '')).toBe(true);
  });
});

it('limpiarTexto quita caracteres de control', () => {
  expect(limpiarTexto(' Rete\u0007 IVA\n ')).toBe('Rete IVA');
});
