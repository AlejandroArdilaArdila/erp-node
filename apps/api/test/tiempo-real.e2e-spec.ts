import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { TransaccionesLegado } from '@erp/database';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { io as conectar, type Socket } from 'socket.io-client';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { TiempoRealRepositorio } from '../../../libs/domain/src/tiempo-real/tiempo-real.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const USUARIOS: Record<string, UsuarioAutenticado> = {
  KeyAdmin: { id: 1, login: 'admin', nombre: 'Administrador', admin: true, entity: 1 },
  KeyVendedor: { id: 5, login: 'vendedor5', nombre: 'Juan Pérez', admin: false, entity: 1 },
  KeyReceptor: { id: 9, login: 'servidorlocal', nombre: 'Servidor local', admin: false, entity: 1 },
};

const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) => {
    for (const [clave, u] of Object.entries(USUARIOS)) {
      if (apiKeys.includes(cifrarApiKeyDolibarr(clave, 'clave-de-prueba'))) return u;
    }
    return null;
  }),
};
const constantesFalso = {
  porNombres: vi.fn(async () => [
    { nombre: 'INTEGROSPOS_WSS_API_KEY', entidad: 1, valor: 'KeyReceptor' },
  ]),
};
const REGISTRO = { rowid: 3, id_local: 'F-1', tipo: 'factura', estado: 1, fecha: new Date(0) };
const repoFalso = {
  pendientesParaEntregar: vi.fn(async (_tx: unknown, id: number) =>
    id === 5
      ? [
          { rowid: 1, type: 'modify', evento: 'ProductoCambiado', payload: '{"rowid":10}' },
          { rowid: 2, type: 'precio', evento: 'ProductoCambiado', payload: 'no es JSON' },
          { rowid: 4, type: 'modify', evento: 'ProductoCambiado', payload: '{"rowid":11}' },
        ]
      : [],
  ),
  borrarEventos: vi.fn(async () => undefined),
  idErrorTerminal: vi.fn(async () => null),
  insertarErrorTerminal: vi.fn(async () => 3),
  errorTerminal: vi.fn(async () => ({ ...REGISTRO })),
  borrarErroresTerminal: vi.fn(async () => 1),
};
const transaccionesFalso = { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) };

describe('contrato wss: Socket.IO (/socket.io/) y REST /api/wss/*', () => {
  let app: NestExpressApplication;
  let url: string;
  const abiertos: Socket[] = [];

  /** Conecta como el POS / Dolibarr (auth + query apiKey) y espera 'bienvenida'. */
  async function cliente(apiKey: string, eventos: string[] = []) {
    const recibidos = new Map<string, unknown[]>();
    const s = conectar(url, {
      auth: { apiKey },
      query: { apiKey },
      transports: ['websocket'],
      reconnection: false,
    });
    abiertos.push(s);
    for (const e of eventos)
      s.on(e, (d: unknown) => recibidos.set(e, [...(recibidos.get(e) ?? []), d]));
    const bienvenida = await new Promise<unknown>((ok, mal) => {
      s.once('bienvenida', ok);
      s.once('connect_error', mal);
    });
    return { s, recibidos, bienvenida };
  }

  const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [ConstantesRepositorio, constantesFalso],
        [TiempoRealRepositorio, repoFalso],
        [TransaccionesLegado, transaccionesFalso],
      ],
    });
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${port}`;
  });

  afterEach(() => {
    for (const s of abiertos.splice(0)) s.disconnect();
  });

  afterAll(async () => {
    await app.close();
  });

  it('API key inválida: el handshake se rechaza', async () => {
    const s = conectar(url, {
      query: { apiKey: 'NoExiste' },
      reconnection: false,
      transports: ['polling'],
    });
    abiertos.push(s);
    const error = await new Promise<Error>((ok) => s.once('connect_error', ok));
    expect(error.message).toBeTruthy();
    expect(s.connected).toBe(false);
  });

  it('al conectar: bienvenida y eventos pendientes agrupados por tipo (se borran al entregarlos)', async () => {
    const { s, bienvenida, recibidos } = await cliente('KeyVendedor', ['ProductoCambiado']);
    expect(bienvenida).toEqual({ usuario: 'vendedor5' });
    await esperar(100);
    expect(recibidos.get('ProductoCambiado')).toEqual([
      [{ rowid: 10 }, { rowid: 11 }],
      ['no es JSON'], // corrige el wss: antes abortaba la entrega de todos
    ]);
    expect(repoFalso.borrarEventos).toHaveBeenCalledWith({}, [1, 2, 4]);
    expect(s.connected).toBe(true);
  });

  it('REST sin API key → 401; usuarios-conectados de un no administrador → 403', async () => {
    const r1 = await request(app.getHttpServer()).get('/api/wss/usuarios-conectados').expect(401);
    expect(r1.body).toEqual({ ok: false, error: 'APIKEY inválida o usuario inactivo' });
    const r2 = await request(app.getHttpServer())
      .get('/api/wss/usuarios-conectados')
      .set('x-api-key', 'KeyVendedor')
      .expect(403);
    expect(r2.body).toEqual({ ok: false, error: 'Requiere usuario administrador' });
  });

  it('usuarios-conectados (admin) lista cada sesión', async () => {
    await cliente('KeyVendedor');
    const r = await request(app.getHttpServer())
      .get('/api/wss/usuarios-conectados?DOLAPIKEY=KeyAdmin')
      .expect(200);
    expect(r.body).toEqual({
      ok: true,
      total: 1,
      usuarios: [
        {
          userId: '5',
          socketId: expect.any(String),
          login: 'vendedor5',
          nombre: 'Juan Pérez',
          connectedAt: expect.any(String),
        },
      ],
    });
  });

  it('emitir-evento: a los usuarios conectados, con los no conectados aparte', async () => {
    const { recibidos } = await cliente('KeyVendedor', ['NotificacionERP']);
    const r = await request(app.getHttpServer())
      .post('/api/wss/emitir-evento')
      .set('dolapikey', 'KeyReceptor')
      .send({ usuarios: [5, 77], evento: 'NotificacionERP', datos: { mensaje: 'hola' } })
      .expect(200);
    expect(r.body).toEqual({
      ok: true,
      evento: 'NotificacionERP',
      resultados: { enviados: ['5'], no_conectados: ['77'], total_enviados: 1 },
    });
    await esperar(50);
    expect(recibidos.get('NotificacionERP')).toEqual([{ mensaje: 'hola' }]);
  });

  it('emitir-evento: validaciones con los mismos textos', async () => {
    const enviar = (cuerpo: object, clave = 'KeyVendedor') =>
      request(app.getHttpServer())
        .post('/api/wss/emitir-evento')
        .set('x-api-key', clave)
        .send(cuerpo);
    expect((await enviar({ usuarios: [5] })).body).toEqual({
      ok: false,
      error: 'El campo "evento" es requerido',
    });
    const todos = await enviar({ usuarios: 'all', evento: 'x' });
    expect(todos.status).toBe(403);
    expect(todos.body).toEqual({ ok: false, error: '"all" requiere usuario administrador' });
    const mal = await enviar({ usuarios: [], evento: 'x' });
    expect(mal.status).toBe(400);
    expect(mal.body).toEqual({
      ok: false,
      error: '"usuarios" debe ser un array de IDs o la cadena "all"',
    });
  });

  it('terminal_error: solo el receptor; registra y responde con el registro', async () => {
    const vendedor = await cliente('KeyVendedor', ['terminal_error_respuesta']);
    vendedor.s.emit('terminal_error', {
      deviceid: 'd',
      id_local: 'F-1',
      tipo: 'factura',
      data: {},
      error_erp: 'x',
    });
    const receptor = await cliente('KeyReceptor', ['terminal_error_respuesta']);
    receptor.s.emit('terminal_error', {
      deviceid: 'd',
      user_id: 5,
      id_local: 'F-1',
      tipo: 'factura',
      data: { statusCode: 500 },
      error_erp: 'Error SQL',
    });
    await esperar(100);
    expect(vendedor.recibidos.get('terminal_error_respuesta')).toEqual([
      { ok: false, error: 'No autorizado' },
    ]);
    expect(receptor.recibidos.get('terminal_error_respuesta')).toEqual([
      { ok: true, updated: false, registro: { ...REGISTRO, fecha: new Date(0).toISOString() } },
    ]);
    // B38: sin fk_caja_local se guarda vacío (la columna es NOT NULL).
    expect(repoFalso.insertarErrorTerminal).toHaveBeenCalledWith(
      expect.objectContaining({ fkCajaLocal: '', dataJson: '{"statusCode":500}' }),
    );
  });

  it('solicitar-receptor: el servidor local responde por ack', async () => {
    const { s } = await cliente('KeyReceptor');
    s.on('SolicitarTirilla', (datos: unknown, ack: (r: unknown) => void) =>
      ack({ tirilla: 'ok', datos }),
    );
    const r = await request(app.getHttpServer())
      .post('/api/wss/solicitar-receptor')
      .set('x-api-key', 'KeyReceptor')
      .send({ evento: 'SolicitarTirilla', datos: { id_local: 'F-1' }, timeout: 2000 })
      .expect(200);
    expect(r.body).toEqual({
      ok: true,
      userId: '9',
      login: 'servidorlocal',
      evento: 'SolicitarTirilla',
      sesiones: [
        {
          socketId: s.id,
          connectedAt: expect.any(String),
          mismaApiKey: true,
          respondio: true,
          respuesta: { tirilla: 'ok', datos: { id_local: 'F-1' } },
        },
      ],
    });
  });

  it('desconectar (admin): avisa forzar_desconexion y cierra las sesiones', async () => {
    const { s, recibidos } = await cliente('KeyVendedor', ['forzar_desconexion']);
    const cerrado = new Promise((ok) => s.once('disconnect', ok));
    const r = await request(app.getHttpServer())
      .post('/api/wss/desconectar')
      .set('x-api-key', 'KeyAdmin')
      .send({ usuarios: [5, 8], motivo: 'Acceso revocado' })
      .expect(200);
    expect(r.body).toEqual({
      ok: true,
      resultados: { desconectados: ['5'], no_conectados: ['8'] },
    });
    await cerrado;
    expect(recibidos.get('forzar_desconexion')).toEqual([{ motivo: 'Acceso revocado' }]);
  });

  it('cambioProvisionalAplicado se reenvía a las demás sesiones', async () => {
    const pos = await cliente('KeyVendedor', ['cambioProvisionalAplicado']);
    const erp = await cliente('KeyAdmin', ['cambioProvisionalAplicado']);
    pos.s.emit('cambioProvisionalAplicado', { idfactura: 7, aplicado: true });
    await esperar(100);
    expect(erp.recibidos.get('cambioProvisionalAplicado')).toEqual([
      { idfactura: 7, aplicado: true },
    ]);
    expect(pos.recibidos.get('cambioProvisionalAplicado')).toBeUndefined();
  });
});
