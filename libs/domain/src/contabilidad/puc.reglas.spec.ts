import { describe, expect, it } from 'vitest';
import type { CuentaPuc } from './puc.repositorio.js';
import { codigoPadre, esNivelValido, fotoCuenta } from './puc.reglas.js';

describe('codigoPadre', () => {
  it('quita los dos últimos dígitos; el grupo cuelga de la clase y la clase no tiene padre', () => {
    expect(codigoPadre('1')).toBeNull();
    expect(codigoPadre('11')).toBe('1');
    expect(codigoPadre('1105')).toBe('11');
    expect(codigoPadre('110505')).toBe('1105');
    expect(codigoPadre('11050501')).toBe('110505');
    expect(codigoPadre('1105050101')).toBe('11050501');
  });

  it('niveles inválidos no tienen padre', () => {
    expect(codigoPadre('110')).toBeNull();
    expect(codigoPadre('11050')).toBeNull();
    expect(codigoPadre('110505010101')).toBeNull();
  });
});

describe('esNivelValido', () => {
  it('solo números con 1, 2, 4, 6, 8 o 10 dígitos', () => {
    expect(esNivelValido('1')).toBe(true);
    expect(esNivelValido('1105050101')).toBe(true);
    expect(esNivelValido('')).toBe(false);
    expect(esNivelValido('110')).toBe(false);
    expect(esNivelValido('11A5')).toBe(false);
  });
});

describe('fotoCuenta', () => {
  it('etiquetas legibles para la auditoría (como integrosPucTabsFoto)', () => {
    const c: CuentaPuc = {
      id: 1,
      codigo: '236540',
      nombre: 'RETENCIÓN ARRENDAMIENTOS',
      codigoPadre: '2365',
      padre: 'RETENCIÓN EN LA FUENTE',
      grupo: 'Retenciones',
      tipo: 'Pasivo',
      porcentaje: '3.5',
      base: 27,
      clasificacion: null,
      manejaTercero: true,
      oculta: false,
      activa: false,
      idTipo: 2,
      idGrupo: 9,
      idClasificacion: 4,
      impuesto: 2,
      idTercero: null,
      nombreTercero: null,
      conceptoAutorretencion: 1,
      inflacion: false,
      monedaExtranjera: false,
    };
    const f = fotoCuenta(c, 'RETENCIÓN EN LA FUENTE');
    expect(f.get('fk_cuenta_padre')?.valor).toBe('2365 - RETENCIÓN EN LA FUENTE');
    expect(f.get('fk_clasificacion')?.valor).toBe('4');
    expect(f.get('porcentaje')?.valor).toBe('3.5%');
    expect(f.get('fk_impuesto')?.valor).toBe('Cuenta exenta');
    expect(f.get('concepto_autorretencion')?.valor).toBe('Fuente/Renta');
    expect(f.get('tercero')).toEqual({ etiqueta: '¿Maneja tercero?', valor: 'Sí' });
    expect(f.get('estado')?.valor).toBe('Inactiva');
    expect(f.get('fk_tercero')?.valor).toBe('');
  });
});
