import { describe, expect, it } from 'vitest';
import { puedeAjustar } from './ajuste-retencion';
import type { FilaConciliacion } from './retenciones-api';

const fila = (o: Partial<FilaConciliacion>): FilaConciliacion =>
  ({
    idTercero: 5,
    periodo: '2026-B1',
    estado: 'diferencia',
    registrado: '1000.00',
    certificado: '1200.00',
    ...o,
  }) as FilaConciliacion;

describe('puedeAjustar', () => {
  it('solo filas con agente, fuera del saldo inicial, con estado y diferencia de al menos un peso', () => {
    expect(puedeAjustar(fila({}))).toBe(true);
    expect(puedeAjustar(fila({ estado: 'certificada_sin_registrar', registrado: '0' }))).toBe(true);
    expect(puedeAjustar(fila({ idTercero: 0 }))).toBe(false);
    expect(puedeAjustar(fila({ periodo: 'SI-2026' }))).toBe(false);
    expect(puedeAjustar(fila({ estado: 'sin_certificado' }))).toBe(false);
    expect(puedeAjustar(fila({ certificado: '1000.99' }))).toBe(false);
  });
});
