import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { AdjuntosCorreoArchivos, nombreSeguro } from './adjuntos-correo.archivos.js';
import { CorreoService, separarCorreos, textoAHtml } from './correo.service.js';
import type { CuentaCorreoFila } from './cuentas-correo.repositorio.js';
import type { EnvioFila, NuevoEnvio } from './envios-correo.repositorio.js';
import { ErrorCorreo } from './proveedores/proveedores.js';

const ADMIN: UsuarioAutenticado = { id: 1, login: 'admin', nombre: 'A', admin: true, entity: 1 };
const CAJERO: UsuarioAutenticado = { id: 7, login: 'cajero', nombre: 'C', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });

const cuenta = (p: Partial<CuentaCorreoFila> = {}): CuentaCorreoFila => ({
  id: 2,
  nombre: 'Facturación',
  proveedor: 'graph',
  remitente: 'facturacion@empresa.com',
  nombreRemitente: 'Empresa',
  responderA: '',
  config: '{}',
  porDefecto: true,
  activa: true,
  ultimaPrueba: null,
  pruebaOk: null,
  ultimoError: '',
  ...p,
});

let carpeta: string;
beforeEach(async () => {
  carpeta = await mkdtemp(join(tmpdir(), 'correo-'));
});
afterEach(async () => {
  await rm(carpeta, { recursive: true, force: true });
});

function crear(o: { cuenta?: CuentaCorreoFila | null; instalado?: boolean } = {}) {
  const filas = new Map<number, EnvioFila & { cuerpo: string }>();
  let siguiente = 10;
  const envios = {
    insertar: vi.fn().mockImplementation((d: NuevoEnvio) => {
      const id = siguiente++;
      filas.set(id, {
        id,
        entidad: d.entidad,
        idCuenta: d.idCuenta,
        tipo: d.tipo,
        idDocumento: d.idDocumento,
        refDocumento: d.refDocumento,
        remitente: d.remitente,
        para: d.para,
        cc: d.cc,
        cco: d.cco,
        asunto: d.asunto,
        adjuntos: d.adjuntos,
        estado: 'pendiente',
        intentos: 0,
        proximoIntento: null,
        ultimoError: '',
        idMensaje: '',
        lote: d.lote ?? '',
        idUsuario: d.idUsuario,
        creado: d.ahora,
        enviado: null,
        cuerpo: d.cuerpo,
      });
      return Promise.resolve(id);
    }),
    uno: vi.fn().mockImplementation((id: number) => Promise.resolve(filas.get(id) ?? null)),
    cuerpo: vi
      .fn()
      .mockImplementation((id: number) => Promise.resolve(filas.get(id)?.cuerpo ?? '')),
    tomar: vi.fn().mockImplementation((id: number) => {
      const f = filas.get(id);
      if (!f || f.estado !== 'pendiente') return Promise.resolve(false);
      f.estado = 'enviando';
      return Promise.resolve(true);
    }),
    marcarEnviado: vi.fn().mockImplementation((id: number, d: { remitente: string }) => {
      const f = filas.get(id)!;
      f.estado = 'enviado';
      f.intentos++;
      f.remitente = d.remitente;
      return Promise.resolve();
    }),
    marcarFallo: vi
      .fn()
      .mockImplementation(
        (
          id: number,
          d: { estado: 'pendiente' | 'fallido'; intentos: number; proximo: string | null },
        ) => {
          const f = filas.get(id)!;
          f.estado = d.estado;
          f.intentos = d.intentos;
          f.proximoIntento = d.proximo;
          return Promise.resolve();
        },
      ),
    cancelar: vi.fn().mockImplementation((id: number) => {
      const f = filas.get(id);
      if (!f || f.estado !== 'pendiente') return Promise.resolve(false);
      f.estado = 'cancelado';
      return Promise.resolve(true);
    }),
    recuperarAtascados: vi.fn().mockResolvedValue(0),
    listos: vi.fn().mockResolvedValue([]),
    listar: vi.fn(),
    porDocumento: vi.fn(),
    porLote: vi
      .fn()
      .mockImplementation((_e: number, lote: string, idUsuario: number | null) =>
        Promise.resolve(
          [...filas.values()].filter(
            (f) => f.lote === lote && (idUsuario === null || f.idUsuario === idUsuario),
          ),
        ),
      ),
  };
  const c = o.cuenta === undefined ? cuenta() : o.cuenta;
  const cuentasRepo = {
    instalado: vi.fn().mockResolvedValue(o.instalado ?? true),
    cuentaPara: vi.fn().mockResolvedValue(c),
    cuenta: vi.fn().mockResolvedValue(c),
  };
  const cuentas = { enviarCon: vi.fn().mockResolvedValue({ idMensaje: '<1@x>' }) };
  const archivos = new AdjuntosCorreoArchivos({ dolibarrDocumentsRoot: carpeta } as never);
  const directorio = { nombresPorIds: vi.fn().mockResolvedValue(new Map()) };
  const reloj = { ahora: () => new Date(2026, 11, 11, 9, 30, 0) };
  const s = new CorreoService(
    envios as never,
    cuentasRepo as never,
    cuentas as never,
    archivos,
    directorio as never,
    reloj,
  );
  const avisar = vi.fn();
  s.alEncolar(avisar);
  return { s, envios, filas, cuentasRepo, cuentas, avisar };
}

const base = {
  entidad: 1,
  idUsuario: 1,
  tipo: 'factura' as const,
  idDocumento: 55,
  refDocumento: 'FE-100',
  para: ['Cliente@Correo.com'],
  asunto: 'Factura FE-100',
  html: '<p>Hola</p>',
};

describe('correo: encolar', () => {
  it('encola con la cuenta del tipo, normaliza destinatarios y despierta la cola', async () => {
    const t = crear();
    const r = await t.s.encolar({
      ...base,
      cc: ['cliente@correo.com', 'conta@correo.com'],
      cco: ['conta@correo.com', 'archivo@empresa.com'],
    });
    expect(r).toMatchObject({ id: 10, remitente: 'facturacion@empresa.com' });
    expect(t.envios.insertar).toHaveBeenCalledWith(
      expect.objectContaining({
        idCuenta: 2,
        para: ['cliente@correo.com'],
        cc: ['conta@correo.com'],
        cco: ['archivo@empresa.com'],
        ahora: '2026-12-11 09:30:00',
      }),
    );
    expect(t.avisar).toHaveBeenCalledOnce();
  });

  it('sin cuenta activa, sin destinatario o con correo inválido no encola', async () => {
    await expect(crear({ cuenta: null }).s.encolar(base)).rejects.toMatchObject(
      e('No hay una cuenta de correo activa para «Facturas de venta»'),
    );
    await expect(crear().s.encolar({ ...base, para: [' '] })).rejects.toMatchObject(
      e('no tiene destinatario'),
    );
    await expect(crear().s.encolar({ ...base, para: ['no-es-correo'] })).rejects.toMatchObject(
      e('«no-es-correo» no es un correo válido'),
    );
    await expect(crear({ instalado: false }).s.encolar(base)).rejects.toMatchObject(
      e('falta crear sus tablas'),
    );
  });

  it('hayCuenta: solo con tablas y cuenta activa (los envíos viejos pasan a la cola con ella)', async () => {
    expect(await crear().s.hayCuenta(1, 'general')).toBe(true);
    expect(await crear({ cuenta: null }).s.hayCuenta(1, 'general')).toBe(false);
    expect(await crear({ instalado: false }).s.hayCuenta(1, 'general')).toBe(false);
  });

  it('rechaza adjuntos sobre el límite del proveedor (Graph 3 MB) sin guardar nada', async () => {
    const t = crear();
    await expect(
      t.s.encolar({
        ...base,
        adjuntos: [{ nombre: 'grande.pdf', contenido: Buffer.alloc(3 * 1048576 + 1) }],
      }),
    ).rejects.toMatchObject(e('pasan de 3 MB'));
    expect(t.envios.insertar).not.toHaveBeenCalled();
    expect(await readdir(carpeta)).toEqual([]);
  });

  it('copia los adjuntos y la cola los envía tal cual', async () => {
    const t = crear();
    await t.s.encolar({
      ...base,
      adjuntos: [
        { nombre: '../FE-100.pdf', contenido: Buffer.from('PDF'), tipo: 'application/pdf' },
        { nombre: 'FE-100.pdf', contenido: Buffer.from('OTRO') },
      ],
    });
    const guardados = t.filas.get(10)!.adjuntos;
    expect(guardados.map((a) => a.ruta)).toEqual([
      expect.stringMatching(/^erp_correo\/2026\/12\/[0-9a-f-]{36}\/FE-100\.pdf$/),
      expect.stringMatching(/\/2_FE-100\.pdf$/),
    ]);
    expect(await t.s.enviarUno(10)).toBe('enviado');
    const mensaje = t.cuentas.enviarCon.mock.calls[0][1] as {
      adjuntos: Array<{ nombre: string; contenido: Buffer }>;
      html: string;
    };
    expect(mensaje.html).toBe('<p>Hola</p>');
    expect(mensaje.adjuntos.map((a) => [a.nombre, a.contenido.toString()])).toEqual([
      ['../FE-100.pdf', 'PDF'],
      ['FE-100.pdf', 'OTRO'],
    ]);
  });

  it('nombres de archivo seguros', () => {
    expect(nombreSeguro('../../etc/passwd')).toBe('passwd');
    expect(nombreSeguro('Factura Nº 1 (copia).pdf')).toBe('Factura_No_1_copia_.pdf');
    expect(nombreSeguro('...')).toBe('adjunto');
  });
});

describe('correo: cola y reintentos', () => {
  it('reintenta los errores temporales a 1, 5, 30 y 120 min y al quinto queda fallido', async () => {
    const t = crear();
    await t.s.encolar(base);
    t.cuentas.enviarCon.mockRejectedValue(new ErrorCorreo('Servidor ocupado', true));
    const proximos: Array<string | null> = [];
    for (let i = 0; i < 5; i++) {
      const r = await t.s.enviarUno(10);
      proximos.push(t.filas.get(10)!.proximoIntento);
      expect(r).toBe(i < 4 ? 'pendiente' : 'fallido');
    }
    expect(proximos).toEqual([
      '2026-12-11 09:31:00',
      '2026-12-11 09:35:00',
      '2026-12-11 10:00:00',
      '2026-12-11 11:30:00',
      null,
    ]);
    expect(t.filas.get(10)!.intentos).toBe(5);
  });

  it('un error permanente (clave rechazada) no se reintenta', async () => {
    const t = crear();
    await t.s.encolar(base);
    t.cuentas.enviarCon.mockRejectedValue(new ErrorCorreo('Usuario o clave rechazados', false));
    expect(await t.s.enviarUno(10)).toBe('fallido');
    expect(t.envios.marcarFallo).toHaveBeenCalledWith(
      10,
      expect.objectContaining({
        estado: 'fallido',
        intentos: 1,
        error: 'Usuario o clave rechazados',
      }),
    );
  });

  it('no envía dos veces el mismo correo', async () => {
    const t = crear();
    await t.s.encolar(base);
    expect(await t.s.enviarUno(10)).toBe('enviado');
    expect(await t.s.enviarUno(10)).toBeNull();
    expect(t.cuentas.enviarCon).toHaveBeenCalledOnce();
  });

  it('si la cuenta quedó inactiva sale por la del tipo; sin ninguna, falla sin reintentar', async () => {
    const t = crear();
    await t.s.encolar(base);
    t.cuentasRepo.cuenta.mockResolvedValue(cuenta({ activa: false }));
    t.cuentasRepo.cuentaPara.mockResolvedValue(cuenta({ id: 3, remitente: 'otra@empresa.com' }));
    expect(await t.s.enviarUno(10)).toBe('enviado');
    expect(t.envios.marcarEnviado).toHaveBeenCalledWith(
      10,
      expect.objectContaining({ idCuenta: 3, remitente: 'otra@empresa.com' }),
    );
    await t.s.encolar(base);
    t.cuentasRepo.cuentaPara.mockResolvedValue(null);
    expect(await t.s.enviarUno(11)).toBe('fallido');
  });
});

describe('correo: envío masivo', () => {
  it('el avance del lote cuenta por estado; cada usuario ve solo sus correos', async () => {
    const t = crear();
    await t.s.encolar({ ...base, idUsuario: CAJERO.id, lote: 'lote-0001abcd' });
    await t.s.encolar({ ...base, idUsuario: CAJERO.id, idDocumento: 56, lote: 'lote-0001abcd' });
    await t.s.encolar({ ...base, idUsuario: ADMIN.id, idDocumento: 57, lote: 'lote-0001abcd' });
    await t.s.enviarUno(10);
    const delCajero = await t.s.avanceLote(CAJERO, 'lote-0001abcd');
    expect(delCajero.total).toBe(2);
    expect(delCajero.conteos).toEqual({ enviado: 1, pendiente: 1 });
    expect((await t.s.avanceLote(ADMIN, 'lote-0001abcd')).total).toBe(3);
    await expect(t.s.avanceLote(CAJERO, "x' OR 1")).rejects.toMatchObject(e('Lote no válido'));
  });
});

describe('correo: historial', () => {
  it('solo el administrador ve, cancela y reenvía', async () => {
    const t = crear();
    await expect(t.s.listar(CAJERO, {})).rejects.toMatchObject(e('Solo el administrador'));
    await expect(t.s.reenviar(CAJERO, 10)).rejects.toMatchObject(e('Solo el administrador'));
  });

  it('cancela solo pendientes; reenvía como un envío nuevo con los mismos adjuntos', async () => {
    const t = crear();
    await t.s.encolar({ ...base, adjuntos: [{ nombre: 'a.pdf', contenido: Buffer.from('x') }] });
    await expect(t.s.reenviar(ADMIN, 10)).rejects.toMatchObject(e('todavía está en la cola'));
    expect(await t.s.cancelar(ADMIN, 10)).toEqual({ mensaje: 'Envío cancelado.' });
    await expect(t.s.cancelar(ADMIN, 10)).rejects.toMatchObject(e('Solo se cancelan'));
    const r = await t.s.reenviar(ADMIN, 10);
    expect(r.id).toBe(11);
    expect(t.filas.get(11)).toMatchObject({
      estado: 'pendiente',
      idUsuario: 1,
      adjuntos: t.filas.get(10)!.adjuntos,
      cuerpo: '<p>Hola</p>',
    });
  });

  it('correo manual: texto escapado a HTML y varios destinatarios', async () => {
    const t = crear();
    await t.s.encolarManual(ADMIN, {
      para: 'a@x.com; b@x.com',
      cc: '',
      asunto: 'Aviso',
      mensaje: 'Hola <b>\n\nSegundo',
    });
    expect(t.filas.get(10)).toMatchObject({
      tipo: 'general',
      para: ['a@x.com', 'b@x.com'],
      cuerpo: '<p>Hola &lt;b&gt;</p>\n<p>Segundo</p>',
    });
    expect(separarCorreos(' a@x.com ,b@y.com\n')).toEqual(['a@x.com', 'b@y.com']);
    expect(textoAHtml('a\nb')).toBe('<p>a<br>b</p>');
  });
});
