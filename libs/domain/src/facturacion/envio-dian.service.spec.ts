import { describe, expect, it, vi } from 'vitest';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { AppConfig } from '@erp/shared';
import type { RespuestaInterpretada } from './envio-dian-respuesta.js';
import type { EnvioDianRepositorio, TransaccionDian } from './envio-dian.repositorio.js';
import { EnvioDianService } from './envio-dian.service.js';
import type { FacturadorDianCliente, RespuestaFacturador } from './facturador-dian.cliente.js';

const POS = 'llx_facturacione_config_factura_pos_transaccion_dian' as const;
const CC = 'llx_facturacione_config_cuenta_cobro_transaccion_dian' as const;

const doc = (o: Partial<TransaccionDian> = {}): TransaccionDian => ({
  tabla: CC, // sin completar JSON (las cuentas de cobro se envían tal cual)
  rowid: 1,
  typeCode: 'dss',
  jsonDian: '{"dataFactura":{}}',
  idDian: 'DS1',
  fkFactura: 10,
  ...o,
});

function armar(opciones: {
  constantes?: Record<string, string>;
  documentos?: TransaccionDian[];
  login?: RespuestaFacturador[];
  envios?: RespuestaFacturador[];
}) {
  const constantes = new Map(
    Object.entries(
      opciones.constantes ?? {
        FACTURACIONE_MYPARAM8: 'https://facturador.test/api/',
        FACTURACIONE_API_USUARIO: 'u',
        FACTURACIONE_API_CLAVE: 'c',
      },
    ),
  );
  const logins = [...(opciones.login ?? [{ tipo: 'ok', cuerpo: { token: 'T1' } }])];
  const envios = [...(opciones.envios ?? [])];
  const cliente = {
    login: vi.fn(() => Promise.resolve(logins.shift() ?? { tipo: 'ok', cuerpo: { token: 'T2' } })),
    enviar: vi.fn(() => Promise.resolve(envios.shift() ?? { tipo: 'http', status: 500 })),
  };
  const repo = {
    pendientes: vi.fn(() => Promise.resolve(opciones.documentos ?? [doc()])),
    factura: vi.fn(() => Promise.resolve(null)),
    embalaje: vi.fn(() => Promise.resolve(null)),
    guardarJson: vi.fn(() => Promise.resolve()),
    registrarLog: vi.fn(() => Promise.resolve()),
    registrarRespuesta: vi.fn((_t: unknown, _tipo: number, _r: RespuestaInterpretada) =>
      Promise.resolve(),
    ),
    guardarConstancia: vi.fn(() => Promise.resolve()),
  };
  const servicio = new EnvioDianService(
    repo as unknown as EnvioDianRepositorio,
    cliente as unknown as FacturadorDianCliente,
    { valores: () => Promise.resolve(constantes) } as unknown as ConstantesService,
    { dolibarrInstanceKey: '' } as AppConfig,
    { ahora: () => new Date(2026, 10, 30, 8, 5, 0) },
  );
  return { servicio, cliente, repo };
}

describe('EnvioDianService.enviarPendientes (enviarFacturasDian.php)', () => {
  it('sin URL del facturador no hace nada', async () => {
    const { servicio, cliente, repo } = armar({ constantes: {} });
    const r = await servicio.enviarPendientes();
    expect(r.errorFatal).toMatch(/No se ha definido la URL/);
    expect(repo.pendientes).not.toHaveBeenCalled();
    expect(cliente.login).not.toHaveBeenCalled();
  });

  it('modo prueba: no se envía nada', async () => {
    const { servicio, cliente } = armar({
      constantes: { FACTURACIONE_MYPARAM8: 'https://x', INTEGROS_DIAN_SIMULAR_ENVIO: '1' },
    });
    expect((await servicio.enviarPendientes()).modoPrueba).toBe(true);
    expect(cliente.login).not.toHaveBeenCalled();
    expect(cliente.enviar).not.toHaveBeenCalled();
  });

  it('regresión: sin documentos pendientes no pide token', async () => {
    const { servicio, cliente } = armar({ documentos: [] });
    expect((await servicio.enviarPendientes()).pendientes).toBe(0);
    expect(cliente.login).not.toHaveBeenCalled();
  });

  it('regresión: sin usuario o clave no llama al facturador', async () => {
    const { servicio, cliente } = armar({ constantes: { FACTURACIONE_MYPARAM8: 'https://x' } });
    expect((await servicio.enviarPendientes()).errorFatal).toMatch(/FACTURACIONE_API_USUARIO/);
    expect(cliente.login).not.toHaveBeenCalled();
  });

  it('aceptado: envía al endpoint del tipo, con la URL sin barra final, y registra', async () => {
    const { servicio, cliente, repo } = armar({
      envios: [{ tipo: 'ok', cuerpo: { status: 1, message: 'ok' } }],
    });
    const r = await servicio.enviarPendientes(10);
    expect(repo.pendientes).toHaveBeenCalledWith(10);
    expect(cliente.enviar).toHaveBeenCalledWith(
      'https://facturador.test/api',
      'enviofacturaDs',
      '{"dataFactura":{}}',
      'T1',
    );
    expect(r.enviados).toEqual(['DS1']);
    expect(repo.registrarRespuesta.mock.calls[0]?.[2].resultado).toBe('Aceptado');
    expect(repo.guardarConstancia).toHaveBeenCalledWith(
      expect.objectContaining({ modulo: 'facturas_proveedor' }),
      '2026-11-30 08:05:00',
    );
  });

  it('401: renueva el token una vez y reintenta', async () => {
    const { servicio, cliente } = armar({
      envios: [
        { tipo: 'http', status: 401 },
        { tipo: 'ok', cuerpo: { status: 1 } },
      ],
    });
    const r = await servicio.enviarPendientes();
    expect(cliente.login).toHaveBeenCalledTimes(2);
    expect(cliente.enviar).toHaveBeenLastCalledWith(
      expect.any(String),
      'enviofacturaDs',
      expect.any(String),
      'T2',
    );
    expect(r.enviados).toHaveLength(1);
    expect(r.errorFatal).toBeNull();
  });

  it('401 dos veces: error fatal y se detiene el lote', async () => {
    const { servicio, cliente, repo } = armar({
      documentos: [doc(), doc({ rowid: 2, idDian: 'DS2' })],
      envios: [
        { tipo: 'http', status: 401 },
        { tipo: 'http', status: 401 },
      ],
    });
    const r = await servicio.enviarPendientes();
    expect(r.errorFatal).toMatch(/ha fallado en varias ocasiones/);
    expect(cliente.enviar).toHaveBeenCalledTimes(2);
    expect(r.conErrores).toEqual(['DS1']);
    expect(repo.registrarLog).toHaveBeenCalledWith(10, 6, expect.stringContaining('401'), 0);
  });

  it('error HTTP o de conexión: log, constancia y el documento sigue pendiente', async () => {
    const { servicio, repo } = armar({
      documentos: [doc(), doc({ rowid: 2, idDian: 'DS2' })],
      envios: [
        { tipo: 'http', status: 500 },
        { tipo: 'conexion', detalle: 'Sin respuesta del facturador en 120 s' },
      ],
    });
    const r = await servicio.enviarPendientes();
    expect(r.conErrores).toEqual(['DS1', 'DS2']);
    expect(repo.registrarRespuesta).not.toHaveBeenCalled();
    expect(repo.registrarLog).toHaveBeenCalledWith(
      10,
      6,
      'Ocurrió un error en la consulta HTTP, código de error: 500',
      0,
    );
    expect(repo.guardarConstancia).toHaveBeenCalledTimes(2);
  });

  it('regresión: un 200 que no es JSON no marca el documento como rechazado', async () => {
    const { servicio, repo } = armar({ envios: [{ tipo: 'ok', cuerpo: null }] });
    const r = await servicio.enviarPendientes();
    expect(r.documentos[0]?.resultado).toBe('Respuesta no válida del facturador');
    expect(repo.registrarRespuesta).not.toHaveBeenCalled();
  });

  it('type_code desconocido: no se envía', async () => {
    const { servicio, cliente } = armar({ documentos: [doc({ tabla: POS, typeCode: 'zz' })] });
    const r = await servicio.enviarPendientes();
    expect(cliente.enviar).not.toHaveBeenCalled();
    expect(r.documentos[0]?.resultado).toBe('No enviado');
  });

  it('una falla de la base en un documento no detiene el lote', async () => {
    const { servicio, repo } = armar({
      documentos: [doc(), doc({ rowid: 2, idDian: 'DS2' })],
      envios: [
        { tipo: 'ok', cuerpo: { status: 1 } },
        { tipo: 'ok', cuerpo: { status: 1 } },
      ],
    });
    repo.registrarRespuesta.mockRejectedValueOnce(new Error('deadlock'));
    const r = await servicio.enviarPendientes();
    expect(r.conErrores).toEqual(['DS1']);
    expect(r.enviados).toEqual(['DS2']);
  });

  it('una falla de la constancia no frena el envío', async () => {
    const { servicio, repo } = armar({ envios: [{ tipo: 'ok', cuerpo: { status: 1 } }] });
    repo.guardarConstancia.mockRejectedValueOnce(new Error('sin permiso'));
    expect((await servicio.enviarPendientes()).enviados).toEqual(['DS1']);
  });

  it('documento POS: completa el JSON (etapa 1) y lo guarda si cambió', async () => {
    const { servicio, repo, cliente } = armar({
      documentos: [doc({ tabla: POS, typeCode: 'ds' })],
      envios: [{ tipo: 'ok', cuerpo: { status: 1 } }],
    });
    repo.factura.mockResolvedValueOnce({
      id: 10,
      type: 0,
      totalHt: '100',
      totalTva: '19',
      totalTtc: '119',
      refClient: null,
      notePublic: null,
      proyecto: null,
      extras: {
        nota_facturacion: null,
        orden_compra: null,
        retefuente: null,
        reteiva: null,
        reteica: null,
      },
      lineas: [],
      retencionesLineas: [],
      textoLibre: '',
    } as never);
    await servicio.enviarPendientes();
    expect(repo.factura).toHaveBeenCalledWith(10, '');
    const enviado = cliente.enviar.mock.calls[0] as unknown as [string, string, string, string];
    expect(enviado[1]).toBe('enviofacturapos');
    expect(enviado[2]).not.toBe('{"dataFactura":{}}');
    expect(repo.guardarJson).toHaveBeenCalledWith(POS, 1, enviado[2]);
  });
});
