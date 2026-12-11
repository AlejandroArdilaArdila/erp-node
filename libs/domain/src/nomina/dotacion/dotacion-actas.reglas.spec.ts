import { type Entrega, extensionActa, resumenPazYSalvo } from './dotacion-actas.reglas.js';

const entrega = (e: Partial<Entrega> = {}): Entrega => ({
  rowid: 10,
  fk_periodo: 1,
  fk_user: 3,
  nombre: 'Ana Gómez',
  cedula: '123',
  cargo: 'AUXILIAR',
  fk_grupo: 1,
  grupo: 'Operativos',
  forma_entrega: 'FISICA',
  forma_label: 'Física',
  estado: 'PENDIENTE',
  estado_label: 'Pendiente',
  fecha_entrega: null,
  entregado_por: '',
  fk_emisor: null,
  emisor: null,
  referencia: null,
  valor: '0',
  motivo: null,
  observaciones: null,
  elementos: 'Camisa x3 (M)',
  sin_medida: 0,
  tiene_acta: 0,
  acta_firmada: 0,
  devoluciones: '',
  fk_entrepot: null,
  bodega: '',
  ...e,
});

describe('dotación: acta y paz y salvo', () => {
  it('extensionActa por los primeros bytes', () => {
    expect(extensionActa(Buffer.from('%PDF-1.7'))).toBe('pdf');
    expect(extensionActa(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(extensionActa(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe('png');
    expect(extensionActa(Buffer.from('GIF89a'))).toBeNull();
  });

  it('resumen del paz y salvo: recibidas, pendientes y no entregadas', () => {
    const r = resumenPazYSalvo(true, [
      {
        periodo: 'Abril 2026',
        entrega: entrega({ estado: 'ENTREGADO', fecha_entrega: '2026-04-20' }),
      },
      { periodo: 'Agosto 2026', entrega: entrega() },
    ]);
    expect(r.vars['[DOTACION_ESTADO]']).toBe('Tiene dotación pendiente');
    expect(r.vars['[DOTACION_PENDIENTES]']).toBe('Agosto 2026');
    expect(r.vars['[DOTACION_RESUMEN]']).toBe(
      'Dotación: recibió la dotación de Abril 2026 (física, 20/04/2026); queda pendiente la de Agosto 2026.',
    );
    expect(r.listas[0]?.filas).toHaveLength(2);
    expect(resumenPazYSalvo(false, []).vars['[DOTACION_RESUMEN]']).toBe('');
    expect(resumenPazYSalvo(true, []).vars['[DOTACION_ESTADO]']).toBe('A paz y salvo en dotación');
  });
});
