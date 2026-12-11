import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { PedidosCorreoService } from './pedidos-correo.service.js';

const actor = { id: 7, entity: 1, nombre: 'Ana' } as unknown as UsuarioAutenticado;
const TODOS = () => true;

function crear(estado: number | null = 1) {
  const pedidos = { ficha: vi.fn().mockResolvedValue({}) };
  const repositorio = {
    pedido: vi.fn().mockResolvedValue(
      estado === null
        ? null
        : {
            ref: 'CO2612-0002',
            estado,
            fecha: '2026-12-10',
            entrega: null,
            total: '50000',
            cliente: { nombre: 'Cliente', nit: '800', correo: 'c@cliente.co' },
          },
    ),
  };
  const pdfs = {
    pdf: vi.fn().mockResolvedValue({ nombre: 'CO2612-0002.pdf', contenido: Buffer.from('%PDF') }),
  };
  const envio = {
    preparar: vi.fn().mockResolvedValue({}),
    enviar: vi.fn(async (_a, _d, _e, archivos: (c: string) => Promise<unknown>) => archivos('pdf')),
  };
  const constantes = {
    valores: vi.fn().mockResolvedValue(new Map([['MAIN_INFO_SOCIETE_NOM', 'EMPRESA']])),
  };
  const s = new PedidosCorreoService(
    pedidos as never,
    repositorio as never,
    pdfs as never,
    envio as never,
    constantes as never,
  );
  return { s, pedidos, envio, pdfs };
}

describe('PedidosCorreoService', () => {
  it('revisa el alcance del pedido y propone el correo del cliente', async () => {
    const t = crear();
    await t.s.preparar(actor, 2, TODOS, null);
    expect(t.pedidos.ficha).toHaveBeenCalledWith(actor, 2, TODOS);
    expect(t.envio.preparar).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({
        tipo: 'pedido',
        para: ['c@cliente.co'],
        valores: expect.objectContaining({
          REF: 'CO2612-0002',
          TOTAL: '$ 50.000',
          FECHA: '10/12/2026',
          FECHA_ENTREGA: '',
        }),
      }),
      null,
    );
  });

  it('borrador, cancelado o inexistente no se envían; al enviar adjunta el PDF', async () => {
    await expect(crear(0).s.preparar(actor, 2, TODOS, null)).rejects.toMatchObject({ status: 409 });
    await expect(crear(-1).s.preparar(actor, 2, TODOS, null)).rejects.toMatchObject({
      response: { error: expect.stringContaining('cancelado') },
    });
    await expect(crear(null).s.preparar(actor, 2, TODOS, null)).rejects.toMatchObject({
      status: 404,
    });
    const t = crear(3);
    await expect(t.s.enviar(actor, 2, TODOS, {})).resolves.toEqual({
      nombre: 'CO2612-0002.pdf',
      contenido: Buffer.from('%PDF'),
      tipo: 'application/pdf',
    });
  });
});
