/**
 * Compara el servidor de tiempo real original (apipos/wss/index.js) con el de
 * erp-node: el mismo escenario (conexiones, eventos pendientes, errores de
 * terminal, envíos REST, acks del receptor, desconexión) contra los dos, y se
 * comparan todas las respuestas REST y todos los eventos recibidos por cada cliente.
 * Usar SOLO con una copia de la base (borra llx_integrospos_wss_events y
 * llx_integrospos_terminal_error).
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     LEGACY_DB_NAME=mercaboy_prueba_wss \
 *     VIEJO=http://127.0.0.1:3197 VIEJO_REST=http://127.0.0.1:3197 \
 *     NUEVO=http://127.0.0.1:3199 NUEVO_REST=http://127.0.0.1:3199/api \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-wss.mts
 *
 * Claves de prueba (puestas solo en la copia): KEY-WSS-ADMIN, KEY-WSS-VENDEDOR y
 * KEY-WSS-RECEPTOR (= INTEGROSPOS_WSS_API_KEY de la copia).
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { io } = await import('socket.io-client');

const env = process.env;
if (!String(env.LEGACY_DB_NAME).includes('prueba'))
  throw new Error('LEGACY_DB_NAME debe ser una copia de prueba.');
const db = createPool({
  host: env.LEGACY_DB_HOST,
  port: Number(env.LEGACY_DB_PORT ?? 3306),
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: env.LEGACY_DB_NAME,
  connectionLimit: 2,
});

type Registro = { paso: string; datos: unknown };
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function escenario(base: string, rest: string): Promise<Registro[]> {
  const log: Registro[] = [];
  await db.query('DELETE FROM llx_integrospos_wss_events');
  await db.query('DELETE FROM llx_integrospos_terminal_error');
  await db.query(
    `INSERT INTO llx_integrospos_wss_events (evento, type, entity, payload, idusuario, expires_at) VALUES
       ('ProductoCambiado', 'modify', 'product', '{"rowid": 10, "ref": "A"}', 3, NOW() + INTERVAL 1 DAY),
       ('ProductoCambiado', 'precio', 'product', '{"rowid": 11}', 3, NOW() + INTERVAL 1 DAY),
       ('ProductoCambiado', 'modify', 'product', '{"rowid": 12, "precio": 1500.5}', 3, NOW() + INTERVAL 1 DAY),
       ('ClienteCambiado', 'create', 'societe', '{"id": 7}', 5, NOW() + INTERVAL 1 DAY)`,
  );

  const clientes = new Map<string, ReturnType<typeof io>>();
  async function conectar(nombre: string, apiKey: string) {
    const s = io(base, {
      auth: { apiKey },
      query: { apiKey },
      transports: ['websocket'],
      reconnection: false,
    });
    s.onAny((evento: string, datos: unknown) =>
      log.push({ paso: `${nombre} recibe ${evento}`, datos }),
    );
    s.on('disconnect', (razon) => log.push({ paso: `${nombre} desconectado`, datos: razon }));
    await new Promise((ok, mal) => {
      s.once('connect', ok);
      s.once('connect_error', mal);
    });
    clientes.set(nombre, s);
    await esperar(150);
    return s;
  }

  // Handshake rechazado.
  const malo = io(base, {
    query: { apiKey: 'NO-EXISTE' },
    transports: ['polling'],
    reconnection: false,
  });
  const rechazo = await new Promise<string>((ok) =>
    malo.once('connect_error', (e) => ok(e.message)),
  );
  log.push({ paso: 'handshake con clave inválida', datos: rechazo });
  malo.close();

  const v = await conectar('vendedor', 'KEY-WSS-VENDEDOR');
  const r = await conectar('receptor', 'KEY-WSS-RECEPTOR');
  r.on('VerificarServidorLocal', (_d: unknown, ack: (x: unknown) => void) =>
    ack({ tipo: 'servidor_local', version: 'prueba' }),
  );
  r.on('SolicitarTirilla', (d: unknown, ack: (x: unknown) => void) =>
    ack({ tirilla: 'TIRILLA', d }),
  );
  await conectar('admin', 'KEY-WSS-ADMIN');

  async function llamar(
    paso: string,
    metodo: string,
    ruta: string,
    clave: string | null,
    cuerpo?: unknown,
    enQuery = false,
  ) {
    const url = new URL(`${rest}${ruta}`);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (clave && enQuery) url.searchParams.set('DOLAPIKEY', clave);
    else if (clave) headers['x-api-key'] = clave;
    const res = await fetch(url, {
      method: metodo,
      headers,
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const texto = await res.text();
    let datos: unknown = texto;
    try {
      datos = JSON.parse(texto);
    } catch {
      /* texto */
    }
    if (datos && typeof datos === 'object') delete (datos as Record<string, unknown>).requestId;
    log.push({ paso: `${paso} → ${res.status}`, datos });
    await esperar(120);
  }

  await llamar('usuarios-conectados sin clave', 'GET', '/wss/usuarios-conectados', null);
  await llamar(
    'usuarios-conectados vendedor',
    'GET',
    '/wss/usuarios-conectados',
    'KEY-WSS-VENDEDOR',
  );
  await llamar(
    'usuarios-conectados admin (query)',
    'GET',
    '/wss/usuarios-conectados',
    'KEY-WSS-ADMIN',
    undefined,
    true,
  );
  await llamar('emitir-evento a [5,3,999]', 'POST', '/wss/emitir-evento', 'KEY-WSS-VENDEDOR', {
    usuarios: [5, 3, 999],
    evento: 'NotificacionERP',
    datos: { mensaje: 'hola' },
  });
  await llamar('emitir-evento all (vendedor)', 'POST', '/wss/emitir-evento', 'KEY-WSS-VENDEDOR', {
    usuarios: 'all',
    evento: 'X',
  });
  await llamar('emitir-evento all (admin)', 'POST', '/wss/emitir-evento', 'KEY-WSS-ADMIN', {
    usuarios: 'all',
    evento: 'AlertaGlobal',
    datos: { m: 2 },
  });
  await llamar('emitir-evento usuarios vacío', 'POST', '/wss/emitir-evento', 'KEY-WSS-ADMIN', {
    usuarios: [],
    evento: 'X',
  });
  await llamar('emitir-evento sin evento', 'POST', '/wss/emitir-evento', 'KEY-WSS-ADMIN', {
    usuarios: [3],
  });
  await llamar('emitir-evento sin datos', 'POST', '/wss/emitir-evento', 'KEY-WSS-ADMIN', {
    usuarios: ['3'],
    evento: 'SinDatos',
  });
  await llamar('emitir-evento clave inválida', 'POST', '/wss/emitir-evento', 'NO-EXISTE', {
    usuarios: [3],
    evento: 'X',
  });
  await llamar('emitir-admins vendedor', 'POST', '/wss/emitir-admins', 'KEY-WSS-VENDEDOR', {
    evento: 'X',
  });
  await llamar('emitir-admins admin', 'POST', '/wss/emitir-admins', 'KEY-WSS-ADMIN', {
    evento: 'ParaAdmins',
    datos: { a: 1 },
  });
  await llamar('emitir-admins sin evento', 'POST', '/wss/emitir-admins', 'KEY-WSS-ADMIN', {});
  await llamar('verificar-receptor', 'POST', '/wss/verificar-receptor', 'KEY-WSS-RECEPTOR');
  await llamar(
    'solicitar-receptor sin evento',
    'POST',
    '/wss/solicitar-receptor',
    'KEY-WSS-RECEPTOR',
    {},
  );
  await llamar(
    'solicitar-receptor tirilla',
    'POST',
    '/wss/solicitar-receptor',
    'KEY-WSS-RECEPTOR',
    { evento: 'SolicitarTirilla', datos: { id_local: 'F1' }, timeout: 1000 },
  );
  await llamar(
    'solicitar-receptor sin respuesta (vendedor)',
    'POST',
    '/wss/solicitar-receptor',
    'KEY-WSS-VENDEDOR',
    { evento: 'Nada', timeout: 1000 },
  );

  const emitir = async (s: ReturnType<typeof io>, evento: string, datos?: unknown) => {
    s.emit(evento, datos);
    await esperar(200);
  };
  await emitir(v, 'mensaje', { hola: 1 });
  await emitir(v, 'ejecutar_accion');
  await emitir(v, 'terminal_error', {
    deviceid: 'd',
    id_local: 'L1',
    tipo: 'factura',
    data: {},
    error_erp: 'x',
  });
  await emitir(r, 'terminal_error', { deviceid: 'd', id_local: 'L1', tipo: 'factura' });
  await emitir(r, 'terminal_error', {
    deviceid: 'dev-1',
    user_id: 3,
    id_local: 'L1',
    tipo: 'factura',
    data: { statusCode: 500, msg: 'falló' },
    error_erp: 'Error SQL',
    fk_caja_local: 'C1',
    tirilla: 'T1',
  });
  await emitir(r, 'terminal_error', {
    deviceid: 'dev-1',
    user_id: 3,
    id_local: 'L1',
    tipo: 'factura',
    data: '{"statusCode": 409}',
    error_erp: 'Duplicado',
  });
  await emitir(r, 'terminal_error_estado', { id_local: 'L1', tipo: 'factura' });
  await emitir(r, 'terminal_error_estado', {
    id_local: 'L1',
    tipo: 'factura',
    estado: 1,
    nuevo_estado: 3,
  });
  await emitir(r, 'terminal_error_estado', {
    id_local: 'L1',
    tipo: 'factura',
    estado: 1,
    nuevo_estado: 2,
  });
  await emitir(r, 'terminal_error_estado', {
    id_local: 'L1',
    tipo: 'factura',
    estado: 3,
    nuevo_estado: 2,
  });
  await emitir(r, 'terminal_error', {
    deviceid: 'dev-1',
    user_id: 3,
    id_local: 'L2',
    tipo: 'pedido',
    data: { statusCode: 200 },
    error_erp: 'x',
  });
  await emitir(r, 'terminal_error', {
    deviceid: 'dev-1',
    user_id: 3,
    id_local: 'L3',
    tipo: 'pedido',
    data: { statusCode: 500 },
    error_erp: 'x',
    fk_caja_local: 'C2',
  });
  await emitir(r, 'sincronizacion_pos_erp', { numero_local: 'L3', modulo: 'pedido' });
  await emitir(v, 'cambioProvisionalAplicado', { idfactura: 7, aplicado: true, total: 1000 });
  await emitir(v, 'sincronizacion_pos_erp', { numero_local: 'L9', modulo: 'pedido' });

  const [quedan] = await db.query(
    'SELECT id_local, tipo, estado FROM llx_integrospos_terminal_error ORDER BY id_local',
  );
  log.push({ paso: 'errores de terminal que quedan', datos: quedan });
  const [eventos] = await db.query('SELECT COUNT(*) AS n FROM llx_integrospos_wss_events');
  log.push({ paso: 'eventos pendientes que quedan', datos: eventos });

  await llamar('desconectar vendedor (admin)', 'POST', '/wss/desconectar', 'KEY-WSS-ADMIN', {
    usuarios: [3, 999],
    motivo: 'Fin de la prueba',
  });
  await llamar('desconectar vendedor (no admin)', 'POST', '/wss/desconectar', 'KEY-WSS-VENDEDOR', {
    usuarios: 'all',
  });
  for (const s of clientes.values()) s.close();
  await esperar(200);
  return log;
}

/** Quita lo que cambia entre corridas: ids de socket, fechas, rowid. */
function normalizar(log: Registro[]): string[] {
  const sockets = new Map<string, string>();
  const reemplazar = (v: unknown, clave = ''): unknown => {
    if (Array.isArray(v)) return v.map((x) => reemplazar(x));
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, reemplazar(x, k)]));
    }
    if (typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(v)) return '<fecha>';
    if (clave === 'socketId' && typeof v === 'string') {
      if (!sockets.has(v)) sockets.set(v, `<socket${sockets.size + 1}>`);
      return sockets.get(v);
    }
    if (clave === 'rowid' && typeof v === 'number') return '<rowid>';
    return v;
  };
  return log.map((r) => `${r.paso}: ${JSON.stringify(reemplazar(r.datos))}`);
}

const viejo = normalizar(await escenario(env.VIEJO ?? '', env.VIEJO_REST ?? ''));
const nuevo = normalizar(await escenario(env.NUEVO ?? '', env.NUEVO_REST ?? ''));
const enViejo = [...viejo];
const soloNuevo: string[] = [];
for (const linea of nuevo) {
  const i = enViejo.indexOf(linea);
  if (i >= 0) enViejo.splice(i, 1);
  else soloNuevo.push(linea);
}
if (env.MOSTRAR) for (const l of nuevo) console.log(`  ${l.slice(0, 260)}`);
console.log(`${viejo.length} registros del wss original, ${nuevo.length} de erp-node.`);
for (const l of enViejo) console.log(`SOLO ORIGINAL: ${l.slice(0, 600)}`);
for (const l of soloNuevo) console.log(`SOLO ERP-NODE: ${l.slice(0, 600)}`);
console.log(enViejo.length === 0 && soloNuevo.length === 0 ? 'IDÉNTICOS' : 'HAY DIFERENCIAS');
await db.end();
