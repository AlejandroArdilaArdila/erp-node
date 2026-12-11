import type { UsuarioAutenticado } from '@erp/domain/auth';
import { fechaCorreo, pesosCorreo } from '@erp/domain/correo';
import { FacturasCorreoService } from './facturas-correo.service.js';

const ACTOR: UsuarioAutenticado = {
  id: 7,
  login: 'laura',
  nombre: 'Laura',
  admin: false,
  entity: 1,
};
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });

const FACTURA = {
  id: 10,
  ref: 'FE-10',
  tipo: 0,
  estado: 'parcial',
  fecha: '2026-12-01',
  vencimiento: '2026-12-31',
  idTercero: 5,
  tercero: 'Andina S.A.S.',
  documento: '900123456',
  total: '1250000.50',
  pendiente: '250000.00',
  facturaOrigen: null,
};

function crear(
  f: Record<string, unknown> = {},
  dian: unknown = { cufe: 'abc', estado: 'aceptada' },
) {
  const facturas = {
    paraCorreo: vi.fn().mockResolvedValue({
      factura: { ...FACTURA, ...f },
      dian,
      email: 'cliente@ejemplo.com',
      empresa: 'Mi empresa',
    }),
    pdf: vi.fn().mockResolvedValue({ nombre: 'FE-10.pdf', contenido: Buffer.from('%PDF') }),
    zip: vi.fn().mockResolvedValue({ nombre: 'fv.zip', contenido: Buffer.from('PK') }),
  };
  const envio = {
    preparar: vi.fn().mockImplementation((_a: unknown, doc: unknown) => Promise.resolve(doc)),
    enviar: vi
      .fn()
      .mockImplementation(
        async (
          _a: unknown,
          _d: unknown,
          _en: unknown,
          archivos: (c: string) => Promise<unknown>,
        ) => ({
          pdf: await archivos('pdf'),
          zip: await archivos('zip'),
        }),
      ),
  };
  return { s: new FacturasCorreoService(facturas as never, envio as never), facturas, envio };
}

describe('formatos del correo', () => {
  it('pesos con miles y centavos solo si los hay; fechas día/mes/año', () => {
    expect(pesosCorreo('1250000.00')).toBe('$ 1.250.000');
    expect(pesosCorreo('1250000.5')).toBe('$ 1.250.000,50');
    expect(pesosCorreo('-999.999')).toBe('-$ 1.000');
    expect(pesosCorreo('')).toBe('$ 0');
    expect(fechaCorreo('2026-12-01')).toBe('01/12/2026');
    expect(fechaCorreo(null)).toBe('');
  });
});

describe('FacturasCorreoService', () => {
  it('factura: variables, correo del cliente, PDF y ZIP marcados si la DIAN la aceptó', async () => {
    const { s } = crear();
    const doc = (await s.preparar(ACTOR, 10, null)) as never as Record<string, unknown>;
    expect(doc).toMatchObject({
      tipo: 'factura',
      idDocumento: 10,
      refDocumento: 'FE-10',
      para: ['cliente@ejemplo.com'],
      valores: {
        EMPRESA: 'Mi empresa',
        REF: 'FE-10',
        TERCERO: 'Andina S.A.S.',
        FECHA: '01/12/2026',
        TOTAL: '$ 1.250.000,50',
        VENCE: '31/12/2026',
        SALDO: '$ 250.000',
        CUFE: 'abc',
      },
      adjuntos: [
        { clave: 'pdf', marcado: true },
        { clave: 'zip', marcado: true },
      ],
    });
  });

  it('nota crédito: tipo propio, total sin signo y factura afectada; ZIP sin marcar si no está aceptada', async () => {
    const { s } = crear(
      { tipo: 2, total: '-50000.00', facturaOrigen: 'FE-9' },
      { cufe: 'cude', estado: 'pendiente' },
    );
    const doc = (await s.preparar(ACTOR, 10, null)) as never as {
      tipo: string;
      valores: Record<string, string>;
      adjuntos: Array<{ clave: string; marcado: boolean; nota?: string }>;
    };
    expect(doc.tipo).toBe('nota_credito');
    expect(doc.valores).toMatchObject({ TOTAL: '$ 50.000', FACTURA_AFECTADA: 'FE-9' });
    expect(doc.valores.VENCE).toBeUndefined();
    expect(doc.adjuntos[1]).toMatchObject({ clave: 'zip', marcado: false });
    expect(doc.adjuntos[1]?.nota).toContain('DIAN');
  });

  it('sin documento DIAN no ofrece ZIP; un borrador no se envía', async () => {
    const { s } = crear({}, null);
    const doc = (await s.preparar(ACTOR, 10, null)) as never as { adjuntos: unknown[] };
    expect(doc.adjuntos).toHaveLength(1);
    const b = crear({ estado: 'borrador' });
    await expect(b.s.preparar(ACTOR, 10, null)).rejects.toMatchObject(e('borrador'));
  });

  it('al enviar genera el PDF y el ZIP con su tipo', async () => {
    const { s, facturas } = crear();
    const r = (await s.enviar(ACTOR, 10, { adjuntos: ['pdf', 'zip'] })) as never as Record<
      string,
      { tipo: string }
    >;
    expect(r.pdf?.tipo).toBe('application/pdf');
    expect(r.zip?.tipo).toBe('application/zip');
    expect(facturas.pdf).toHaveBeenCalledWith(ACTOR, 10);
    expect(facturas.zip).toHaveBeenCalledWith(ACTOR, 10);
  });
});
