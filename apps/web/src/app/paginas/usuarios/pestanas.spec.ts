import { filtrarModulos } from './editor-permisos';
import { htmlATexto, tamanoLegible, textoAHtml } from './pestanas-usuario';
import type { ModuloPermisos } from './usuarios-api';

const MODULOS: ModuloPermisos[] = [
  {
    clave: 'facture',
    nombre: 'Facturas',
    permisos: [
      { id: 11, nombre: 'Leer facturas', concedido: true, heredadoDe: [] },
      { id: 12, nombre: 'Crear facturas', concedido: false, heredadoDe: [] },
    ],
  },
  {
    clave: 'stock',
    nombre: 'Stock',
    permisos: [{ id: 1001, nombre: 'Leer existencias', concedido: false, heredadoDe: ['Bodega'] }],
  },
];

describe('filtrarModulos', () => {
  it('busca sin tildes ni mayúsculas en permisos y módulos', () => {
    expect(
      filtrarModulos(MODULOS, 'CRÉAR', false).flatMap((m) => m.permisos.map((p) => p.id)),
    ).toEqual([12]);
    // Si coincide el módulo, se ven todos sus permisos.
    expect(filtrarModulos(MODULOS, 'factur', false)[0]!.permisos).toHaveLength(2);
    expect(filtrarModulos(MODULOS, 'nada', false)).toEqual([]);
  });

  it('solo concedidos incluye los heredados de un grupo', () => {
    const ids = filtrarModulos(MODULOS, '', true).flatMap((m) => m.permisos.map((p) => p.id));
    expect(ids).toEqual([11, 1001]);
  });
});

describe('notas de Dolibarr', () => {
  it('HTML → texto conserva las líneas; texto plano queda igual', () => {
    expect(htmlATexto('<p>Turno <b>mañana</b></p><p>Caja 2<br>Sede norte</p>')).toBe(
      'Turno mañana\nCaja 2\nSede norte',
    );
    expect(htmlATexto('sin formato')).toBe('sin formato');
    expect(htmlATexto(null)).toBe('');
  });

  it('texto → HTML escapa y convierte saltos de línea', () => {
    expect(textoAHtml('a < b\nlínea 2')).toBe('a &lt; b<br>\nlínea 2');
    expect(textoAHtml('   ')).toBeNull();
  });

  it('tamaños legibles', () => {
    expect(tamanoLegible(500)).toBe('500 B');
    expect(tamanoLegible(2048)).toBe('2 KB');
    expect(tamanoLegible(1572864)).toBe('1,5 MB');
  });
});
