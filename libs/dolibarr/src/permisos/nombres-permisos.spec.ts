import { nombreModulo, nombrePermiso } from './nombres-permisos.js';

describe('nombres de permisos (catálogo generado de los idiomas de Dolibarr)', () => {
  it('usa la traducción es_CO/es_ES de Permission<id>; si no hay, el libelle', () => {
    expect(nombrePermiso(11, 'Read invoices')).toBe('Leer facturas de clientes (y pagos)');
    expect(nombrePermiso(4000051, 'Use POS')).toBe('Usar el POS');
    expect(nombrePermiso(4000070, 'Ver facturas')).toBe('Ver facturas');
    expect(nombrePermiso(99999999, null)).toBe('Permiso 99999999');
  });

  it('nombres de módulos estándar traducidos y propios legibles', () => {
    expect(nombreModulo('facture')).toBe('Facturas');
    expect(nombreModulo('integrospos')).toBe('Punto de venta (Integros POS)');
    expect(nombreModulo('modulo_desconocido')).toBe('modulo_desconocido');
  });
});
