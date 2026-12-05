import {
  type DatosFotoPromocion,
  diferencias,
  fechaAuditoria,
  filaAuditoria,
  fotoPaso,
  nivelesDePromocion,
  numeroAuditoria,
} from './promociones-auditoria.js';

const datos = (promo: Record<string, string | null> = {}): DatosFotoPromocion => ({
  promo: {
    code: 'PM1226-0000001',
    description: 'Arroz',
    status: '1',
    discount_type: '1',
    priority: '1',
    date_start: '2026-12-10 08:00:00',
    date_end: '2026-12-31 23:59:00',
    buy_quantity: null,
    discount_type_promotion: '1',
    discount: '10.00',
    validate_cost: '1',
    price_levels: '1',
    all_price_levels: '0',
    discount_with_tax: '1',
    applies_to_almacenes: '1',
    applies_to: '1',
    selected_suppliers: '1',
    ...promo,
  },
  almacenes: [],
  clientes: [{ id: 7, nombre: 'Ana', documento: '123' }],
  categoriasClientes: [],
  proveedores: [{ id: 7, nombre: 'Ana', documento: '123' }],
  categoriasProveedores: [],
  productos: [],
});

describe('auditoría global de promociones', () => {
  it('formatos de integros: número sin ceros de sobra y fecha es_CO con AM/PM', () => {
    expect(numeroAuditoria('10.50000000')).toBe('10.5');
    expect(numeroAuditoria('10.00')).toBe('10');
    expect(numeroAuditoria(null)).toBe('');
    expect(fechaAuditoria('2026-11-30 01:00:00')).toBe('30/11/2026 01:00 AM');
    expect(fechaAuditoria('2026-12-31 23:59:00')).toBe('31/12/2026 11:59 PM');
    expect(fechaAuditoria('2026-12-31 12:05:00')).toBe('31/12/2026 12:05 PM');
  });

  it('niveles: los guardados; vacío, los del sistema salvo tipo 4 sin "todos"', () => {
    expect(nivelesDePromocion('3,1,1', 0, 1, [1, 2, 3])).toEqual([1, 3]);
    expect(nivelesDePromocion('', 0, 1, [1, 2])).toEqual([1, 2]);
    expect(nivelesDePromocion(null, 0, 4, [1, 2])).toEqual([1]);
    expect(nivelesDePromocion(null, 1, 4, [1, 2])).toEqual([1, 2]);
  });

  it('cambio de estado: solo "Estado" y con la card del paso 1', () => {
    const antes = fotoPaso('parametros', datos(), [1]);
    const despues = fotoPaso('parametros', datos({ status: '2' }), [1]);
    expect(filaAuditoria([{ paso: 'parametros', cambios: diferencias(antes, despues) }])).toEqual({
      card: '/custom/integros/src/promociones/list_promociones.php#paso1',
      cambios: [{ campo: 'status', etiqueta: 'Estado', antes: 'En edición', despues: 'Activa' }],
    });
  });

  it('eliminar: todo pasa a vacío; lo repetido entre pasos va una sola vez', () => {
    const pasos = ['parametros', 'clientes', 'proveedores'] as const;
    const fila = filaAuditoria(
      pasos.map((paso) => ({
        paso,
        cambios: diferencias(fotoPaso(paso, datos(), [1]), fotoPaso(paso, null, [1])),
      })),
    );
    expect(fila?.card).toMatch(/#paso1$/);
    expect(fila?.cambios.find((c) => c.campo === 'description')).toEqual({
      campo: 'description',
      etiqueta: 'Descripción',
      antes: 'Arroz',
      despues: '',
    });
    // El tercero 7 es cliente y proveedor con el mismo texto: integros lo deja una vez.
    expect(fila?.cambios.filter((c) => c.campo === 'soc_7')).toHaveLength(1);
    expect(fila?.cambios.some((c) => c.etiqueta === 'Proveedores')).toBe(true);
  });

  it('sin cambios no hay fila; el tipo 4 agrega sus campos', () => {
    const f = fotoPaso('parametros', datos(), [1]);
    expect(filaAuditoria([{ paso: 'parametros', cambios: diferencias(f, f) }])).toBeNull();
    const t4 = fotoPaso('parametros', datos({ discount_type: '4', min_product_qty: '3' }), [1]);
    expect(t4.get('min_product_qty')).toEqual({
      etiqueta: 'Cantidad mínima de productos',
      valor: '3',
    });
    expect(t4.get('only_promotion')?.valor).toBe('No');
  });
});
