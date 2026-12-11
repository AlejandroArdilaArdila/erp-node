import { describe, expect, it } from 'vitest';
import {
  armarCliente,
  armarPromocion,
  celular,
  type ClienteEnvio,
  documento,
  type PromocionEnvio,
} from './envio-clientes-tienda.js';

const tercero = (c: Partial<ClienteEnvio> = {}): ClienteEnvio => ({
  elemento: 'societe',
  id: 12,
  nombre: ' Tienda Ñandú ',
  empresa: '',
  correo: ' Ventas@Nandu.CO ',
  telefonos: ['', '+57 310 555 1234'],
  tipoDocumento: 'NIT',
  numeroDocumento: '900.123.456-7',
  direccion: 'Calle 1 # 2-3',
  marcado: true,
  tipoTercero: 1,
  activo: true,
  ...c,
});

const promo = (p: Partial<PromocionEnvio> = {}): PromocionEnvio => ({
  id: 7,
  codigo: 'NAV',
  descripcion: ' Navidad ',
  estado: 2,
  tipoDescuento: 1,
  descuento: '15.50',
  desde: '2026-12-01 00:00:00',
  hasta: '2026-12-31 00:00:00',
  skus: ['A1', 'B2'],
  ...p,
});

describe('celular y documento', () => {
  it('toma el primer celular colombiano y quita el 57', () => {
    expect(celular(['601 555 1234', '+57 (310) 555-1234'])).toBe('3105551234');
    expect(celular(['6015551234'])).toBeNull();
  });
  it('acepta cédula de 5–10 dígitos y NIT de 8–10 sin DV', () => {
    expect(documento('NIT', '900.123.456-7')).toEqual(['NIT', '900123456']);
    expect(documento('', '1234')).toBeNull();
    expect(documento('CC', '79.123.456')).toEqual(['CC', '79123456']);
    expect(documento('NIT', '1234567')).toBeNull();
  });
});

describe('armarCliente', () => {
  it('arma el tercero con correo en minúsculas, celular, documento y dirección', () => {
    const r = armarCliente(tercero(), 'societe', false);
    expect(r.datos).toEqual({
      externalId: 'SOC-12',
      nombre: 'Tienda Ñandú',
      correo: 'ventas@nandu.co',
      celular: '3105551234',
      tipoDocumento: 'NIT',
      documento: '900123456',
    });
    expect(r.direccion).toBe('Calle 1 # 2-3');
  });
  it('omite lo que no se envía', () => {
    expect(armarCliente(null, 'societe', false).omitir).toBe('El tercero ya no existe.');
    expect(armarCliente(tercero({ marcado: false }), 'societe', false).omitir).toBe(
      'No está marcado "Sincronizar a Ecommerce".',
    );
    expect(armarCliente(tercero({ tipoTercero: 2 }), 'societe', false).omitir).toBe(
      'No es cliente.',
    );
    // Corrige el ERP clásico: el tercero inactivo se enviaba.
    expect(armarCliente(tercero({ activo: false }), 'societe', false).omitir).toBe(
      'El tercero está inactivo.',
    );
  });
  it('rechaza sin correo válido o sin nombre', () => {
    expect(armarCliente(tercero({ correo: 'x@y' }), 'societe', false).error).toBe(
      'Falta un correo válido (la tienda identifica a los clientes por correo).',
    );
    expect(armarCliente(tercero({ nombre: 'A' }), 'societe', false).error).toBe('Falta el nombre.');
  });
  it('el contacto usa el nombre del tercero si no tiene, y su documento solo si se pide', () => {
    const c = tercero({ elemento: 'contact', nombre: '', empresa: 'Ñandú SAS' });
    const sinDoc = armarCliente(c, 'contact', false).datos;
    expect(sinDoc?.externalId).toBe('CON-12');
    expect(sinDoc?.nombre).toBe('Ñandú SAS');
    expect(sinDoc?.documento).toBeUndefined();
    expect(armarCliente(c, 'contact', true).datos?.documento).toBe('900123456');
  });
});

describe('armarPromocion', () => {
  it('arma el descuento porcentual con los días locales', () => {
    expect(armarPromocion(promo())).toEqual({
      activa: true,
      error: '',
      datos: {
        externalId: 'PROM-7',
        nombre: 'Navidad',
        activo: true,
        tipo: 'porcentaje',
        valor: 15.5,
        desde: '2026-12-01T00:00:00-05:00',
        hasta: '2026-12-31T23:59:59-05:00',
        clientes: 'todos',
        productos: { skus: ['A1', 'B2'] },
      },
    });
  });
  it('una inactiva se envía pausada y sin descripción usa el código', () => {
    const r = armarPromocion(promo({ estado: 1, descripcion: '' }));
    expect(r.activa).toBe(false);
    expect(r.datos?.activo).toBe(false);
    expect(r.datos?.nombre).toBe('NAV');
  });
  it('rechaza lo que la tienda no recibe', () => {
    expect(armarPromocion(promo({ tipoDescuento: 4 })).error).toBe(
      'Solo se envían promociones de descuento porcentual.',
    );
    expect(armarPromocion(promo({ descuento: '120' })).error).toBe(
      'El descuento debe estar entre 1 y 100 %.',
    );
    expect(armarPromocion(promo({ skus: [] })).error).toBe('La promoción no tiene productos.');
  });
});
