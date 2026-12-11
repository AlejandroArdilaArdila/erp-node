import type { UsuarioAutenticado } from '@erp/domain/auth';
import { type DocumentoCorreo, EnvioDocumentoService } from './envio-documento.service.js';

const ACTOR: UsuarioAutenticado = {
  id: 7,
  login: 'laura',
  nombre: 'Laura Gómez',
  admin: false,
  entity: 1,
};
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });

const DOC: DocumentoCorreo = {
  tipo: 'factura',
  idDocumento: 10,
  refDocumento: 'FE-10',
  para: ['cliente@ejemplo.com', 'malo', ' cliente@ejemplo.com '],
  valores: { REF: 'FE-10', TERCERO: 'Andina' },
  adjuntos: [
    { clave: 'pdf', nombre: 'FE-10.pdf', marcado: true },
    { clave: 'zip', nombre: 'ZIP', marcado: true },
  ],
};

function crear(opciones: { cuenta?: boolean; adjuntar?: boolean; email?: string | null } = {}) {
  const correo = {
    deDocumento: vi.fn().mockResolvedValue([{ id: 3 }]),
    encolar: vi.fn().mockResolvedValue({ id: 99, remitente: 'f@empresa.com', mensaje: 'ok' }),
  };
  const cuentas = {
    cuentaPara: vi.fn().mockResolvedValue(
      opciones.cuenta === false
        ? null
        : {
            nombre: 'Facturación',
            proveedor: 'smtp',
            remitente: 'f@empresa.com',
            responderA: '',
          },
    ),
  };
  const plantillas = {
    plantillasPara: vi.fn().mockResolvedValue([
      { id: 4, tipo: 'factura', nombre: 'Factura', predeterminada: true },
      { id: 5, tipo: 'todos', nombre: 'General', predeterminada: false },
    ]),
    componer: vi
      .fn()
      .mockImplementation(
        (_e: number, _u: number, _t: string, id: number | null, v: Record<string, string>) =>
          Promise.resolve({
            asunto: `Factura ${v.REF} de ${v.USER_FULLNAME} <${v.USER_EMAIL}>`,
            html: '<p>Hola</p>',
            adjuntar: opciones.adjuntar ?? true,
            idPlantilla: id ?? 4,
          }),
      ),
  };
  const usuarios = {
    nombresPorIds: vi.fn().mockResolvedValue(
      new Map([
        [
          7,
          {
            id: 7,
            login: 'laura',
            nombre: 'Laura',
            apellido: 'Gómez',
            email: opciones.email ?? 'laura@empresa.com',
          },
        ],
      ]),
    ),
  };
  const s = new EnvioDocumentoService(
    correo as never,
    cuentas as never,
    plantillas as never,
    usuarios as never,
  );
  return { s, correo, cuentas, plantillas };
}

describe('EnvioDocumentoService.preparar', () => {
  it('arma remitente, destinatarios válidos sin repetir, plantillas, adjuntos e historial', async () => {
    const { s } = crear();
    const p = await s.preparar(ACTOR, DOC, null);
    expect(p).toMatchObject({
      disponible: true,
      aviso: null,
      remitente: 'f@empresa.com',
      cuenta: 'Facturación (SMTP)',
      para: ['cliente@ejemplo.com'],
      idPlantilla: 4,
      asunto: 'Factura FE-10 de Laura Gómez <laura@empresa.com>',
      historial: [{ id: 3 }],
    });
    expect(p.plantillas.map((x) => x.id)).toEqual([4, 5]);
    expect(p.adjuntos.every((a) => a.marcado)).toBe(true);
  });

  it('sin cuenta para el tipo avisa dónde configurarla', async () => {
    const { s } = crear({ cuenta: false });
    const p = await s.preparar(ACTOR, DOC, null);
    expect(p.disponible).toBe(false);
    expect(p.aviso).toContain('Administración › Correo');
  });

  it('una plantilla sin «adjuntar archivos» no marca adjuntos; sin correo propio firma con el remitente', async () => {
    const { s } = crear({ adjuntar: false, email: '' });
    const p = await s.preparar(ACTOR, DOC, 5);
    expect(p.adjuntos.some((a) => a.marcado)).toBe(false);
    expect(p.asunto).toContain('<f@empresa.com>');
    expect(p.idPlantilla).toBe(5);
  });
});

describe('EnvioDocumentoService.enviar', () => {
  it('genera solo los adjuntos elegidos y encola con el documento', async () => {
    const { s, correo } = crear();
    const archivos = vi
      .fn()
      .mockResolvedValue({ nombre: 'FE-10.pdf', contenido: Buffer.from('x') });
    const entrada = EnvioDocumentoService.leerEntrada({
      para: 'a@b.co; c@d.co',
      cc: [],
      asunto: 'Factura',
      html: '<p>Hola</p>',
      adjuntos: ['pdf', 'pdf', 3],
    });
    await s.enviar(ACTOR, DOC, entrada, archivos);
    expect(archivos).toHaveBeenCalledTimes(1);
    expect(correo.encolar).toHaveBeenCalledWith(
      expect.objectContaining({
        entidad: 1,
        idUsuario: 7,
        tipo: 'factura',
        idDocumento: 10,
        refDocumento: 'FE-10',
        para: ['a@b.co', 'c@d.co'],
        adjuntos: [{ nombre: 'FE-10.pdf', contenido: Buffer.from('x') }],
        lote: null,
      }),
    );
  });

  it('el envío masivo agrupa los correos en su lote; un lote mal formado se ignora', async () => {
    const { s, correo } = crear();
    const archivos = vi.fn();
    const datos = { para: 'a@b.co', asunto: 'x', html: '<p>x</p>', adjuntos: [] };
    await s.enviar(
      ACTOR,
      DOC,
      EnvioDocumentoService.leerEntrada({ ...datos, lote: 'lote-a1b2c3d4' }),
      archivos,
    );
    expect(correo.encolar).toHaveBeenLastCalledWith(
      expect.objectContaining({ lote: 'lote-a1b2c3d4' }),
    );
    expect(EnvioDocumentoService.leerEntrada({ ...datos, lote: "x' OR 1=1" }).lote).toBeNull();
    expect(EnvioDocumentoService.leerEntrada({ ...datos, lote: 'corto' }).lote).toBeNull();
  });

  it('rechaza un adjunto que el documento no ofrece y un mensaje vacío, sin generar nada', async () => {
    const { s, correo } = crear();
    const archivos = vi.fn();
    const base = {
      para: ['a@b.co'],
      cc: [],
      cco: [],
      asunto: 'x',
      html: '<p>x</p>',
      lote: null,
    };
    await expect(
      s.enviar(ACTOR, DOC, { ...base, adjuntos: ['xml'] }, archivos),
    ).rejects.toMatchObject(e('Adjunto desconocido'));
    await expect(
      s.enviar(ACTOR, DOC, { ...base, html: ' ', adjuntos: [] }, archivos),
    ).rejects.toMatchObject(e('no tiene mensaje'));
    expect(archivos).not.toHaveBeenCalled();
    expect(correo.encolar).not.toHaveBeenCalled();
  });
});
