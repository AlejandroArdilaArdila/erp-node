import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { EnvioDocumentoSoporteService } from './envio-documento-soporte.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const TODOS = () => true;
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });

function crear(
  o: {
    factura?: Record<string, unknown>;
    dian?: { estado: string } | null;
    json?: { status: number; message: string };
    envio?: unknown;
    puede?: boolean;
    tipo?: number;
  } = {},
) {
  const facturas = {
    factura: vi.fn().mockResolvedValue({
      id: 90,
      ref: 'DS12',
      tipo: 'soporte',
      estado: 'pendiente',
      ...o.factura,
    }),
  };
  const consulta = {
    documentoSoporte: vi.fn().mockResolvedValue(o.dian === undefined ? null : o.dian),
  };
  const edicion = { facturaOrigenNota: vi.fn().mockResolvedValue({ tipo: o.tipo ?? 0 }) };
  const validacion = { puedeValidar: vi.fn().mockResolvedValue(o.puede ?? true) };
  const transacciones = { ejecutar: vi.fn((fn: (tx: unknown) => unknown) => fn('TX')) };
  const dian = {
    armarJsonDocumentoSoporte: vi
      .fn()
      .mockResolvedValue({ cude: 'c', qr: 'q', ...(o.json ?? { status: 1, message: 'ok' }) }),
  };
  const cola = {
    enviarSoporte: vi
      .fn()
      .mockResolvedValue(
        o.envio === undefined
          ? { status: 1, resultado: 'Aceptado', mensaje: 'Documento aceptado' }
          : o.envio,
      ),
  };
  const servicio = new EnvioDocumentoSoporteService(
    facturas as never,
    consulta as never,
    edicion as never,
    validacion as never,
    transacciones as never,
    dian as never,
    cola as never,
    { ahora: () => new Date(2026, 11, 6, 21, 15, 0) },
  );
  return { servicio, dian, cola };
}

describe('EnvioDocumentoSoporteService', () => {
  it('nunca armado: lo arma (resolución de su consecutivo, hora de Bogotá) y lo envía', async () => {
    const { servicio, dian, cola } = crear();
    await expect(servicio.enviar(USUARIO, 90, TODOS)).resolves.toEqual({
      ok: true,
      aceptado: true,
      resultado: 'Aceptado',
      mensaje: 'Documento aceptado',
    });
    expect(dian.armarJsonDocumentoSoporte).toHaveBeenCalledWith(90, false, {
      idResolucion: null,
      idUsuario: 7,
      ahora: '2026-12-06 21:15:00',
    });
    expect(cola.enviarSoporte).toHaveBeenCalledWith(90);
  });

  it('rechazado se rearma; pendiente se envía como está; la nota de ajuste con su tabla', async () => {
    const rechazado = crear({ dian: { estado: 'rechazado' }, tipo: 2 });
    await rechazado.servicio.enviar(USUARIO, 90, TODOS);
    expect(rechazado.dian.armarJsonDocumentoSoporte).toHaveBeenCalledWith(
      90,
      true,
      expect.anything(),
    );
    const pendiente = crear({ dian: { estado: 'pendiente' } });
    await pendiente.servicio.enviar(USUARIO, 90, TODOS);
    expect(pendiente.dian.armarJsonDocumentoSoporte).not.toHaveBeenCalled();
    expect(pendiente.cola.enviarSoporte).toHaveBeenCalled();
  });

  it('ya aceptado, borrador, no soporte o sin permiso: no se envía', async () => {
    const aceptado = crear({ dian: { estado: 'aceptado' } });
    await expect(aceptado.servicio.enviar(USUARIO, 90, TODOS)).rejects.toMatchObject(
      error(/ya fue aceptado/),
    );
    expect(aceptado.cola.enviarSoporte).not.toHaveBeenCalled();
    await expect(
      crear({ factura: { estado: 'borrador' } }).servicio.enviar(USUARIO, 90, TODOS),
    ).rejects.toMatchObject(error(/solo se envía validado/));
    await expect(
      crear({ factura: { tipo: 'factura' } }).servicio.enviar(USUARIO, 90, TODOS),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      crear({ puede: false }).servicio.enviar(USUARIO, 90, TODOS),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('el JSON no se arma, la cola lo está enviando, falla la autenticación o modo prueba', async () => {
    const sinJson = crear({ json: { status: 2, message: 'Error SQL [42000]: x' } });
    await expect(sinJson.servicio.enviar(USUARIO, 90, TODOS)).rejects.toMatchObject(
      error(/No se pudo preparar.*Error SQL/),
    );
    expect(sinJson.cola.enviarSoporte).not.toHaveBeenCalled();
    await expect(crear({ envio: null }).servicio.enviar(USUARIO, 90, TODOS)).rejects.toMatchObject(
      error(/se está enviando en este momento/),
    );
    await expect(
      crear({ envio: { errorFatal: 'token rechazado' } }).servicio.enviar(USUARIO, 90, TODOS),
    ).rejects.toMatchObject(error(/token rechazado/));
    await expect(
      crear({ envio: { modoPrueba: true } }).servicio.enviar(USUARIO, 90, TODOS),
    ).resolves.toMatchObject({ aceptado: false, resultado: 'Modo prueba' });
  });
});
