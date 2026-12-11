import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { OrdenesCompraCorreoService } from './ordenes-compra-correo.service.js';

const actor = { id: 7, entity: 1, nombre: 'Ana' } as unknown as UsuarioAutenticado;
const TODOS = () => true;

function crear(estadoDolibarr = 2, correo = 'compras@proveedor.co') {
  const pdfs = {
    paraCorreo: vi.fn().mockResolvedValue({
      datos: {
        ref: 'OC2612-0004',
        estadoDolibarr,
        fecha: '2026-12-09',
        entrega: '2026-12-18',
        proveedor: { nombre: 'Proveedor SAS', nit: '900' },
        empresa: { nombre: 'EMPRESA' },
        total: '119000.00000000',
      },
      correo,
    }),
    pdf: vi.fn().mockResolvedValue({ nombre: 'OC2612-0004.pdf', contenido: Buffer.from('%PDF') }),
  };
  const envio = {
    preparar: vi.fn().mockResolvedValue({}),
    enviar: vi.fn(async (_a, _d, _e, archivos: (c: string) => Promise<unknown>) => ({
      adjunto: await archivos('pdf'),
    })),
  };
  return { s: new OrdenesCompraCorreoService(pdfs as never, envio as never), pdfs, envio };
}

describe('OrdenesCompraCorreoService', () => {
  it('propone el correo del proveedor con las variables de la orden', async () => {
    const t = crear();
    await t.s.preparar(actor, 4, TODOS, 12);
    expect(t.envio.preparar).toHaveBeenCalledWith(
      actor,
      {
        tipo: 'orden_compra',
        idDocumento: 4,
        refDocumento: 'OC2612-0004',
        para: ['compras@proveedor.co'],
        valores: {
          EMPRESA: 'EMPRESA',
          REF: 'OC2612-0004',
          TERCERO: 'Proveedor SAS',
          TERCERO_NIT: '900',
          FECHA: '09/12/2026',
          TOTAL: '$ 119.000',
          FECHA_ENTREGA: '18/12/2026',
        },
        adjuntos: [{ clave: 'pdf', nombre: 'OC2612-0004.pdf', marcado: true }],
      },
      12,
    );
  });

  it('borrador y cancelada no se envían; al enviar adjunta el PDF', async () => {
    await expect(crear(0).s.preparar(actor, 4, TODOS, null)).rejects.toMatchObject({
      status: 409,
      response: { error: expect.stringContaining('borrador') },
    });
    await expect(crear(-1).s.preparar(actor, 4, TODOS, null)).rejects.toMatchObject({
      response: { error: expect.stringContaining('cancelada') },
    });
    const t = crear(1, '');
    const r = await t.s.enviar(actor, 4, TODOS, { para: ['a@b.co'], adjuntos: ['pdf'] });
    expect(r).toEqual({
      adjunto: {
        nombre: 'OC2612-0004.pdf',
        contenido: Buffer.from('%PDF'),
        tipo: 'application/pdf',
      },
    });
    expect(t.envio.enviar.mock.calls[0][1]).toMatchObject({ para: [] });
  });
});
