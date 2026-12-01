/**
 * Prueba de SOLO LECTURA de Facturas de venta de la aplicación web (FacturasWebService) contra la
 * base de .env: listado con filtros (estado, estado DIAN, fechas), totales cruzados con SQL directo,
 * ficha (líneas, pagos, DIAN) y PDF de una factura validada.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-facturas-web.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { FacturasWebRepositorio } =
  await import('../../libs/domain/src/facturacion/facturas-web.repositorio.js');
const { FacturasWebService } =
  await import('../../libs/domain/src/facturacion/facturas-web.service.js');
const { DocumentoDianRepositorio } =
  await import('../../libs/domain/src/facturacion/documento-dian.repositorio.js');
const { DocumentoDianService } =
  await import('../../libs/domain/src/facturacion/documento-dian.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { validarEnv } = await import('../../libs/shared/src/config/env.schema.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: env.LEGACY_DB_NAME,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(db));
const servicio = new FacturasWebService(
  new FacturasWebRepositorio(db),
  new DocumentoDianService(
    new DocumentoDianRepositorio(new ConsultasPdoLegado(pool as never)),
    constantes,
    new AppConfig({
      get: (k: string) => (validarEnv(process.env) as unknown as Record<string, unknown>)[k],
    } as never),
    new Reloj(),
  ),
  {} as never,
);
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const uno = async (s: string) => ((await pool.query(s))[0] as Array<Record<string, unknown>>)[0];
let fallas = 0;
const revisar = (nombre: string, ok: boolean, detalle?: unknown) => {
  if (!ok) fallas++;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}${ok ? '' : ` → ${JSON.stringify(detalle)}`}`);
};

const t0 = Date.now();
const todas = await servicio.consultar(1, { cantidad: 500 });
const base = await uno(
  'SELECT COUNT(*) n, CAST(SUM(total_ttc) AS DECIMAL(24,2)) total FROM llx_facture',
);
const suma = todas.filas.reduce((s, f) => s + Number(f.total), 0);
revisar(
  `listado: ${todas.total} facturas, total ${suma} (${Date.now() - t0} ms)`,
  todas.total === Number(base?.n) && Math.abs(suma - Number(base?.total)) < 0.01,
  base,
);
const pagadas = await servicio.consultar(1, {
  filtros: [{ campo: 'estado', operador: 'igual', valores: ['pagada'] }],
});
const nPag = await uno('SELECT COUNT(*) n FROM llx_facture WHERE fk_statut = 2 OR paye = 1');
revisar(`pagadas: ${pagadas.total}`, pagadas.total === Number(nPag?.n), nPag);
const borr = await servicio.consultar(1, {
  filtros: [{ campo: 'estado', operador: 'igual', valores: ['borrador'] }],
});
revisar(
  `borradores: ${borr.total}`,
  borr.total === 1 && borr.filas[0]?.ref.startsWith('(PROV'),
  borr.filas[0],
);
const pend = await servicio.consultar(1, {
  filtros: [{ campo: 'estadoDian', operador: 'igual', valores: ['pendiente'] }],
});
const nDian = await uno(
  "SELECT COUNT(DISTINCT fk_factura) n FROM llx_facturacione_config_factura_transaccion_dian WHERE estado = '-1'",
);
revisar(`DIAN pendientes: ${pend.total}`, pend.total === Number(nDian?.n), nDian);
const sin = await servicio.consultar(1, {
  filtros: [{ campo: 'estadoDian', operador: 'igual', valores: ['sin'] }],
});
revisar(`sin envío DIAN: ${sin.total}`, sin.total + pend.total === todas.total, sin.total);
const orden = await servicio.consultar(1, {
  cantidad: 5,
  orden: { campo: 'pendiente', descendente: true },
});
revisar(
  'ordenar por pendiente',
  orden.filas.length > 0,
  orden.filas.map((f) => f.pendiente),
);

const idPagada = pagadas.filas[0]!.id;
const ficha = await servicio.ficha(actor, idPagada, () => true);
const nLin = await uno(
  `SELECT COUNT(*) n, CAST(SUM(total_ttc) AS DECIMAL(24,2)) t FROM llx_facturedet WHERE fk_facture = ${idPagada}`,
);
revisar(
  `ficha ${ficha.ref}: ${ficha.lineas.length} líneas, ${ficha.pagos.length} pago(s), DIAN ${ficha.dian?.estado ?? 'sin'}`,
  ficha.lineas.length === Number(nLin?.n) &&
    Math.abs(ficha.lineas.reduce((s, l) => s + Number(l.total), 0) - Number(nLin?.t)) < 0.01 &&
    Number(ficha.pagado) === Number(ficha.total) &&
    ficha.pendiente === '0.00',
  { lineas: ficha.lineas.length, nLin, pagado: ficha.pagado, total: ficha.total },
);
console.log(
  '   pago:',
  ficha.pagos[0],
  '\n   dian:',
  ficha.dian && { ...ficha.dian, qr: ficha.dian.qr?.slice(0, 30) },
);
const sinPriv = await servicio.ficha({ ...actor, admin: false }, idPagada, () => false);
revisar('la nota privada no se muestra sin facture.creer', sinPriv.notaPrivada === null);
const t1 = Date.now();
const pdf = await servicio.pdf(actor, idPagada);
revisar(
  `PDF ${pdf.nombre}: ${pdf.contenido.length} bytes (${Date.now() - t1} ms)`,
  pdf.contenido.subarray(0, 4).toString() === '%PDF',
);
let errBorrador = '';
try {
  await servicio.pdf(actor, borr.filas[0]!.id);
} catch (e) {
  errBorrador = String(
    (e as { getResponse?: () => { error?: string } }).getResponse?.().error ?? e,
  );
}
revisar('PDF de un borrador → 409', errBorrador.includes('borrador'), errBorrador);
const ev = await servicio.eventos(actor, idPagada, {}, () => true);
revisar(`eventos de la factura: ${ev.total}`, ev.total >= 1, ev.total);

await pool.end();
console.log(fallas === 0 ? '\nTodo bien.' : `\n${fallas} fallas.`);
process.exit(fallas === 0 ? 0 : 1);
