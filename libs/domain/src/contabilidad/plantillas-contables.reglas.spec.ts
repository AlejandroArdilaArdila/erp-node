import { describe, expect, it } from 'vitest';
import type { LineaPlantilla } from './plantillas-contables.repositorio.js';
import {
  cambiosLinea,
  fotoPlantilla,
  recortarDetalle,
  resumenLinea,
} from './plantillas-contables.reglas.js';

const linea: LineaPlantilla = {
  id: 5,
  idTipoDocumento: 2,
  tipoDocumento: 'Factura de venta',
  idTipoContribuyente: 2,
  tipoContribuyente: 'Responsable IVA',
  cuenta: '41350501',
  nombreCuenta: 'VENTAS',
  naturaleza: 'C',
  idGrupoOverride: null,
  grupo: 'Normal',
  idFormaPago: null,
  formaPago: null,
};

describe('plantillas contables: textos del historial y la auditoría', () => {
  it('resume la línea como integros', () => {
    expect(resumenLinea(linea)).toBe(
      'Tipo documento: Factura de venta · Tipo contribuyente: Responsable IVA · Cuenta: 41350501 - VENTAS · Naturaleza: Crédito · Forma de pago: Sin forma de pago',
    );
  });

  it('lista solo los campos que cambiaron', () => {
    expect(
      cambiosLinea(linea, { ...linea, naturaleza: 'D', idGrupoOverride: 12, grupo: 'Ibua' }),
    ).toEqual(['Naturaleza: Crédito → Débito', 'Rol contable: El de la cuenta → Ibua']);
    expect(cambiosLinea(linea, { ...linea })).toEqual([]);
  });

  it('la foto lleva referencia, fecha y un renglón por cuenta', () => {
    const f = fotoPlantilla({ ref: ' VENTAS 19% ', fechaCreacionCompleta: '2026-01-02 10:00:00' }, [
      linea,
    ]);
    expect(f.get('ref')?.valor).toBe('VENTAS 19%');
    expect(f.get('cuenta_5')).toEqual({
      etiqueta: 'Cuenta 41350501 (Crédito)',
      valor: resumenLinea(linea),
    });
    expect(fotoPlantilla(null, [linea]).size).toBe(0);
  });
});

describe('recortarDetalle', () => {
  it('deja igual lo que cabe y recorta por renglones lo que no (regresión: TEXT de 64 KB)', () => {
    expect(recortarDetalle('a\nb', 100)).toBe('a\nb');
    const largo = Array.from({ length: 50 }, (_, i) => `renglón ${i} ñ`).join('\n');
    const r = recortarDetalle(largo, 200);
    expect(Buffer.byteLength(r, 'utf8')).toBeLessThanOrEqual(200);
    expect(r).toMatch(/… y \d+ renglón\(es\) más$/);
  });
});
