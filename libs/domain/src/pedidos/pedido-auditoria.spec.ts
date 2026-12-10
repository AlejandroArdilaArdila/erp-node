import { fotoPedido, textoEventoPedido } from './pedido-auditoria.js';

const base = {
  ref: '(PROV)',
  refCliente: 'OC-2',
  cliente: 'Cliente',
  estado: 0,
  facturado: false,
  fecha: '2026-12-07',
  entrega: null,
  condicionPago: '',
  modoPago: '',
  cuenta: '',
  anticipo: null,
  disponibilidad: '',
  metodoEnvio: '',
  almacen: '',
  origen: '',
  proyecto: '',
  incoterms: '',
  moneda: 'COP',
  tasaMoneda: '1',
  descuentoGlobal: '0',
  modeloPdf: '',
  notaPublica: '',
  notaPrivada: 'priv',
  totalSinIva: '0',
  totalIva: '0',
  totalConIva: '0',
  totalDivisa: '0',
  extras: null,
  lineas: [],
  contactos: [],
  stock: [],
  vinculos: [],
  correos: [],
  enlaces: [],
};
const sinExtras = { cabecera: [], linea: [] };

// Evento que deja integros al firmar (sql/diagnostico/comparar-presupuestos.mts).
describe('auditoría del pedido creado desde el presupuesto', () => {
  it('título y detalle como integros', () => {
    const antes = fotoPedido(base, sinExtras, 'COP');
    const despues = fotoPedido(
      {
        ...base,
        ref: '(PROV1)',
        totalSinIva: '900',
        totalIva: '171',
        totalConIva: '1071',
        vinculos: [{ id: 2, texto: 'Cotización PR2612-0001' }],
      },
      sinExtras,
      'COP',
    );
    const cambios = [...despues.keys()]
      .filter((k) => despues.get(k)?.valor !== antes.get(k)?.valor)
      .map((k) => ({
        campo: k,
        etiqueta: despues.get(k)?.etiqueta ?? '',
        antes: antes.get(k)?.valor ?? '',
        despues: despues.get(k)?.valor ?? '',
      }));
    const e = textoEventoPedido({ ref: '(PROV1)', refCliente: 'OC-2' }, cambios, false);
    expect(e.etiqueta).toBe('Pedido (PROV1): documento vinculado (Cotización PR2612-0001)');
    expect(e.nota).toBe(
      [
        'Pedido (PROV1) - OC-2',
        'Pestaña: Pedido',
        'Referencia: (PROV) -> (PROV1)',
        'Total sin IVA: 0,00 -> 900,00',
        'Total IVA: 0,00 -> 171,00',
        'Total con IVA: 0,00 -> 1.071,00',
        'Documento vinculado: (vacío) -> Cotización PR2612-0001',
      ].join('\n'),
    );
  });

  it('sin título: "creado (Pedido)"', () => {
    expect(textoEventoPedido({ ref: '(PROV3)', refCliente: null }, [], true).etiqueta).toBe(
      'Pedido (PROV3) creado (Pedido)',
    );
  });
});
