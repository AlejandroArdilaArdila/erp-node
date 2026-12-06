import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { DocumentoSoportePdfService } from './documento-soporte-pdf.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const TODOS = () => true;
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });

function crear(o: { estado?: string; tipo?: string; envio?: Error; agenda?: boolean } = {}) {
  const ficha = {
    id: 90,
    ref: 'DS12',
    tipo: o.tipo ?? 'soporte',
    estado: o.estado ?? 'pendiente',
    fecha: '2026-12-02',
    vencimiento: null,
    refProveedor: null,
    idTercero: 136,
    lineas: [],
    subtotal: '1000.00',
    inc: '0.00',
    total: '1000.00',
    retenciones: { retefuente: null, reteiva: null, reteica: null },
    notaPublica: null,
    facturaOrigen: null,
  };
  const facturas = {
    ficha: vi.fn().mockResolvedValue(ficha),
    factura: vi.fn().mockResolvedValue(ficha),
  };
  const consulta = {
    datosPdfSoporte: vi.fn().mockResolvedValue({
      proveedor: {
        nombre: 'Juan',
        nit: '1',
        direccion: null,
        codigoPostal: null,
        ciudad: null,
        telefono: null,
        correo: 'juan@correo.co',
        clasificacion: null,
      },
      condicion: { codigo: null, nombre: null, documento: null },
      modo: { codigo: null, nombre: null },
      moneda: 'COP',
      dian: { cuds: 'cuds1', qr: null, fecha: null },
      origen: null,
      resolucion: null,
    }),
    nombreClasificacion: vi.fn().mockResolvedValue('Responsable IVA'),
  };
  const edicion = { registrarEvento: vi.fn().mockResolvedValue(5) };
  const transacciones = { ejecutar: vi.fn((fn: (tx: unknown) => unknown) => fn('TX')) };
  const valores: Record<string, string> = {
    MAIN_INFO_SOCIETE_NOM: 'Mercaboy',
    MAIN_MAIL_EMAIL_FROM: 'facturas@mercaboy.com',
    MAIN_MODULE_AGENDA: '1',
    MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_SENTBYMAIL: o.agenda === false ? '0' : '1',
  };
  const constantes = {
    valores: vi.fn(async (c: string[]) => new Map(c.map((k) => [k, valores[k] ?? '']))),
  };
  const sendMail = vi.fn(async () => {
    if (o.envio) throw o.envio;
  });
  const correo = { transporte: vi.fn(() => ({ sendMail })) };
  const servicio = new DocumentoSoportePdfService(
    facturas as never,
    consulta as never,
    edicion as never,
    transacciones as never,
    constantes as never,
    correo as never,
    { dolibarrDocumentsRoot: '' } as never,
    { ahora: () => new Date(2026, 11, 6, 9, 0, 0) },
  );
  return { servicio, sendMail, edicion };
}

describe('DocumentoSoportePdfService', () => {
  it('el PDF solo para el documento soporte o su nota de ajuste', async () => {
    const r = await crear().servicio.pdf(USUARIO, 90, TODOS);
    expect(r.nombre).toBe('DS12.pdf');
    expect(r.contenido.subarray(0, 5).toString()).toBe('%PDF-');
    expect(r.datos.empresa.clasificacion).toBeNull();
    await expect(
      crear({ tipo: 'factura' }).servicio.pdf(USUARIO, 90, TODOS),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('correo: propone el del proveedor; envía con el PDF y después deja el evento de la agenda', async () => {
    const { servicio, sendMail, edicion } = crear();
    await expect(servicio.propuestaCorreo(USUARIO, 90, TODOS)).resolves.toEqual({
      para: 'juan@correo.co',
      asunto: 'Mercaboy · Documento soporte DS12',
    });
    await expect(
      servicio.enviarCorreo(USUARIO, 90, { para: 'juan@correo.co; otro@correo.co' }, TODOS),
    ).resolves.toEqual({ ok: true, para: 'juan@correo.co, otro@correo.co' });
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: ['juan@correo.co', 'otro@correo.co'],
        subject: 'Mercaboy · Documento soporte DS12',
        attachments: [expect.objectContaining({ filename: 'DS12.pdf' })],
      }),
    );
    expect(edicion.registrarEvento).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({
        codigo: 'AC_BILL_SUPPLIER_SENTBYMAIL',
        idFactura: 90,
        idTercero: 136,
        ahora: '2026-12-06 09:00:00',
        correo: {
          de: 'facturas@mercaboy.com',
          para: 'juan@correo.co, otro@correo.co',
          asunto: 'Mercaboy · Documento soporte DS12',
        },
      }),
    );
    expect(sendMail.mock.invocationCallOrder[0]).toBeLessThan(
      edicion.registrarEvento.mock.invocationCallOrder[0],
    );
  });

  it('correo: en borrador, destinatario inválido, sin permiso o si falla el envío no deja evento', async () => {
    await expect(
      crear({ estado: 'borrador' }).servicio.enviarCorreo(USUARIO, 90, { para: 'a@b.co' }, TODOS),
    ).rejects.toMatchObject(error(/en borrador/));
    await expect(
      crear().servicio.enviarCorreo(USUARIO, 90, { para: 'no-es-correo' }, TODOS),
    ).rejects.toMatchObject(error(/no es un correo válido/));
    await expect(
      crear().servicio.enviarCorreo(USUARIO, 90, { para: 'a@b.co' }, () => false),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const falla = crear({ envio: new Error('smtp') });
    await expect(
      falla.servicio.enviarCorreo(USUARIO, 90, { para: 'a@b.co' }, TODOS),
    ).rejects.toMatchObject(error(/No se pudo enviar el correo/));
    expect(falla.edicion.registrarEvento).not.toHaveBeenCalled();
    const sinAgenda = crear({ agenda: false });
    await sinAgenda.servicio.enviarCorreo(USUARIO, 90, { para: 'a@b.co' }, TODOS);
    expect(sinAgenda.edicion.registrarEvento).not.toHaveBeenCalled();
  });
});
