/**
 * Prueba contra una COPIA de la base los repositorios y servicios del lote
 * domicilios / datáfono / en_pedido / autorización / boletos:
 *
 *   LEGACY_DB_NAME=mercaboy_prueba_lote npx tsx --tsconfig tsconfig.json \
 *     sql/diagnostico/probar-lote-pedidos.mts <idFacturaValidada> <idCotizacion>
 *
 * Escribe en la base: nunca correrlo contra producción.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { drizzle } = await import('drizzle-orm/mysql2');
const { createPool } = await import('mysql2/promise');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { UsuariosRepositorio } = await import('../../libs/domain/src/auth/usuarios.repositorio.js');
const { AutorizacionPinService } =
  await import('../../libs/domain/src/auth/autorizacion-pin.service.js');
const { DirectorioUsuariosService } =
  await import('../../libs/domain/src/auth/directorio-usuarios.service.js');
const { DomiciliosRepositorio } =
  await import('../../libs/domain/src/facturacion/domicilios.repositorio.js');
const { DomiciliosService } =
  await import('../../libs/domain/src/facturacion/domicilios.service.js');
const { TransaccionesDatafonoRepositorio } =
  await import('../../libs/domain/src/facturacion/transacciones-datafono.repositorio.js');
const { TransaccionesDatafonoService } =
  await import('../../libs/domain/src/facturacion/transacciones-datafono.service.js');
const { CotizacionesRepositorio } =
  await import('../../libs/domain/src/facturacion/cotizaciones.repositorio.js');
const { CotizacionesService } =
  await import('../../libs/domain/src/facturacion/cotizaciones.service.js');
const { BoletosRepositorio } = await import('../../libs/domain/src/sorteos/boletos.repositorio.js');
const { BoletosService } = await import('../../libs/domain/src/sorteos/boletos.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

if (!process.env.LEGACY_DB_NAME?.includes('prueba')) {
  throw new Error('Solo contra una copia (LEGACY_DB_NAME con "prueba").');
}
const [idFactura, idCotizacion] = process.argv.slice(2).map(Number);
const env = process.env;
const pool = createPool({
  host: env.LEGACY_DB_HOST,
  port: Number(env.LEGACY_DB_PORT ?? 3306),
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: env.LEGACY_DB_NAME,
  charset: 'utf8mb4',
  timezone: 'local',
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
  connectionLimit: 10,
});
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const tx = new TransaccionesLegado(db, pool as never);
const reloj = new Reloj();
const usuarios = new UsuariosRepositorio(db, null as never);
const directorio = new DirectorioUsuariosService(usuarios);
const nombres = (ids: number[]) => directorio.nombresPorIds(ids);

const capturar = async (f: () => Promise<unknown>) => {
  try {
    return await f();
  } catch (e) {
    const r = e as { getStatus?: () => number; getResponse?: () => unknown; message?: string };
    return r.getStatus
      ? { _status: r.getStatus(), _cuerpo: r.getResponse!() }
      : { _error: r.message };
  }
};
const ver = (titulo: string, v: unknown) => console.log(titulo, JSON.stringify(v));

// Autorización por PIN (la copia tiene un PIN de prueba puesto a mano).
const autorizacion = new AutorizacionPinService(usuarios);
ver('pin ok', await capturar(() => autorizacion.autorizar({ pin: 'PRUEBA99', user: 0 })));
ver('pin vacío', await capturar(() => autorizacion.autorizar({ pin: null, bandera: 1 })));

// Domicilios: 5 confirmaciones simultáneas de la misma factura → un solo domicilio.
const domicilios = new DomiciliosService(new DomiciliosRepositorio(db), tx);
const datos = {
  fk_facture: idFactura,
  domiDireccion: 'Calle 1',
  domiTelefono: '300',
  domiBolsas: '2.6',
};
ver(
  'domicilio x5',
  await Promise.all([1, 2, 3, 4, 5].map(() => capturar(() => domicilios.confirmar(datos)))),
);
ver(
  'domicilio factura inexistente',
  await capturar(() => domicilios.confirmar({ ...datos, fk_facture: 999999 })),
);
ver('listar', await capturar(() => domicilios.listar({ take: 5 }, nombres)));
ver(
  'listar con filtros',
  await capturar(() =>
    domicilios.listar(
      {
        where: [{ field: 'numero_bolsas', operator: 'greaterthanorequal', value: 3 }],
        sorted: [{ name: 'estado', direction: 'descending' }],
        date_valid_ini: '2000-01-01',
        date_valid: '2099-12-31',
        skip: 0,
      },
      nombres,
    ),
  ),
);
ver('listar domiciliario', await capturar(() => domicilios.listar({ domiciliario: 'T' }, nombres)));

// Datáfono: 5 reenvíos simultáneos del mismo id_local → una fila.
const datafono = new TransaccionesDatafonoService(
  new TransaccionesDatafonoRepositorio(db),
  tx,
  reloj,
);
const trx = {
  id_local: 77,
  numero_local: 'PRUEBA-LOTE-1',
  monto: '150000.5',
  aprobado: 1,
  respuesta_json: { a: 'ñ/1' },
  fecha_registro: '2026-09-25T16:20:48Z',
};
ver(
  'datafono x5',
  await Promise.all([1, 2, 3, 4, 5].map(() => capturar(() => datafono.registrar(trx)))),
);

// en_pedido.
const cotizaciones = new CotizacionesService(new CotizacionesRepositorio(db, null as never), tx);
ver('en_pedido', await capturar(() => cotizaciones.marcarEnPedido({ idFactura: idCotizacion })));
ver('en_pedido no prov', await capturar(() => cotizaciones.marcarEnPedido({ idFactura })));

// Boletos: dos lotes simultáneos con el mismo código → uno entra, otro 409.
const boletos = new BoletosService(new BoletosRepositorio(db), tx, reloj);
const lote = (c: string) => ({
  boletos: [{ fk_sorteo: 1, codigo: c, codigo_seguridad: `S-${c}` }],
});
ver('boletos ok', await boletos.insertarDirecto(lote('PRUEBA-B1')));
ver(
  'boletos carrera',
  await Promise.all([
    boletos.insertarDirecto(lote('PRUEBA-B2')),
    boletos.insertarDirecto(lote('PRUEBA-B2')),
  ]),
);

const [filas] = await pool.query(
  `SELECT (SELECT COUNT(*) FROM llx_domicilios WHERE fk_facture = ?) AS domicilios,
          (SELECT numero_bolsas FROM llx_domicilios WHERE fk_facture = ? LIMIT 1) AS bolsas,
          (SELECT COUNT(*) FROM llx_facture_transacciones_datafono WHERE ref_local = 'PRUEBA-LOTE-1') AS datafono,
          (SELECT CONCAT_WS(' | ', monto, fecha_registro, response_datafono) FROM llx_facture_transacciones_datafono WHERE ref_local = 'PRUEBA-LOTE-1' LIMIT 1) AS datafono_fila,
          (SELECT en_pedido FROM llx_facture_extrafields WHERE fk_object = ?) AS en_pedido,
          (SELECT COUNT(*) FROM llx_pos_sorteo_participacion WHERE codigo LIKE 'PRUEBA-B%') AS boletos`,
  [idFactura, idFactura, idCotizacion],
);
ver('base', filas);
await pool.end();
