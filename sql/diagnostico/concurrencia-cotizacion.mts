/**
 * B36: N cajas validan A LA VEZ la misma cotización (cada una con su refLocal y
 * fk_facture = la cotización). Se corre con el procedimiento en COPIA_SP y con la
 * venta nativa en COPIA_TS, y se cuenta cuántas la facturaron y cuántos pagos y
 * movimientos de stock quedaron. Usar SOLO con copias de prueba.
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     COPIA_SP=mercaboy_prueba_gsp COPIA_TS=mercaboy_prueba_gts \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/concurrencia-cotizacion.mts plantilla.json [n]
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { readFileSync } = await import('node:fs');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { VentaPosNativa } = await import('../../libs/domain/src/facturacion/venta-pos-nativa.js');
const { candadoDeVenta } =
  await import('../../libs/domain/src/facturacion/venta-pos.repositorio.js');
const { lineasParaSp, parametrosVentaPos } =
  await import('../../libs/domain/src/facturacion/venta-pos.parametros.js');

type Fila = Record<string, unknown>;
const env = process.env;
const [copiaSp, copiaTs] = [env.COPIA_SP ?? '', env.COPIA_TS ?? ''];
if (!copiaSp.includes('prueba') || !copiaTs.includes('prueba') || copiaSp === copiaTs) {
  throw new Error(
    'COPIA_SP y COPIA_TS deben ser dos copias distintas (con "prueba" en el nombre).',
  );
}
const plantilla = JSON.parse(readFileSync(process.argv[2], 'utf8')) as {
  customerId: number;
  employeeId: number;
  cashId: number;
  fk_caja_local: string;
  cargaProductos: {
    idProduct: number;
    precioSinIva: number;
    precioConIva: number;
    tva_tx: number;
  }[];
};
const N = Number(process.argv[3] ?? 5);

const pool = (database: string) =>
  createPool({
    host: env.LEGACY_DB_HOST,
    port: Number(env.LEGACY_DB_PORT ?? 3306),
    user: env.LEGACY_DB_USER,
    password: env.LEGACY_DB_PASSWORD,
    database,
    connectionLimit: N + 2,
    charset: 'utf8mb4',
    timezone: 'local',
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });

const lineas = plantilla.cargaProductos.slice(0, 3).map((p) => ({
  idProduct: p.idProduct,
  cant: 1,
  precio: p.precioConIva,
  tva_tx: p.tva_tx,
  precioUnitario: p.precioSinIva,
  precioUnitarioConIva: p.precioConIva,
  totalSinIva: p.precioSinIva,
  totalIva: Math.round((p.precioConIva - p.precioSinIva) * 100) / 100,
  totalConIva: p.precioConIva,
}));
const total = Math.round(lineas.reduce((s, l) => s + l.totalConIva, 0) * 100) / 100;
const entrada = (refLocal: string, extra: Record<string, unknown>) => ({
  customerId: plantilla.customerId,
  employeeId: plantilla.employeeId,
  cashId: plantilla.cashId,
  fk_caja_local: plantilla.fk_caja_local,
  tipo_fac: 1,
  refLocal,
  lines: lineas,
  lineasCalculadas: 1,
  metodoPago: [{ idMetodo: 3, valor: total }],
  efectivo: total,
  regreso: 0,
  ...extra,
});
const parametros = (e: Record<string, unknown>) =>
  parametrosVentaPos(e, lineasParaSp(e.lines), new Date());

type Venta = (p: unknown[], ref: string) => Promise<{ reason: unknown; responseJson: unknown }>;

async function probar(nombre: string, base: string, venta: Venta) {
  const db = pool(base);
  const ref = `B36-${nombre}-${Date.now()}`;
  const cot = await venta(parametros(entrada(ref, { provisional: 1 })), ref);
  const id = Number((JSON.parse(String(cot.responseJson)) as { idFactura?: number }).idFactura);
  if (!(id > 0))
    throw new Error(`No se creó la cotización: ${String(cot.reason)} ${String(cot.responseJson)}`);
  const intentos = await Promise.allSettled(
    Array.from({ length: N }, (_, i) =>
      venta(parametros(entrada(`${ref}-caja${i}`, { fk_facture: id })), `${ref}-caja${i}`),
    ),
  );
  const razones = intentos.map((r) =>
    r.status === 'fulfilled'
      ? String(r.value.reason)
      : `excepción ${String((r.reason as Error).message).slice(0, 60)}`,
  );
  const [[f]] = (await db.query(
    `SELECT f.ref, f.fk_statut,
            (SELECT COUNT(*) FROM llx_paiement_facture WHERE fk_facture = f.rowid) AS pagos,
            (SELECT COUNT(*) FROM llx_stock_mouvement WHERE fk_origin = f.rowid AND origintype = 'facture') AS movimientos,
            (SELECT COUNT(*) FROM llx_facturedet WHERE fk_facture = f.rowid) AS lineas
       FROM llx_facture f WHERE f.rowid = ?`,
    [id],
  )) as unknown as [Fila[]];
  const ok = razones.filter((r) => r === 'OK').length;
  console.log(
    `${nombre}: ${N} validaciones simultáneas de la cotización ${id} → ${ok} OK [${razones.join(', ')}]; ` +
      `factura ${String(f.ref)} con ${String(f.lineas)} líneas, ${String(f.pagos)} pagos y ${String(f.movimientos)} movimientos de stock ` +
      `(esperado: 1 OK, 1 pago y ${lineas.length} movimientos).`,
  );
  await db.end();
}

const poolSp = pool(copiaSp);
const consultasSp = new ConsultasPdoLegado(poolSp as never);
await probar('procedimiento', copiaSp, (parametrosSp, refLocal) =>
  consultasSp.sesion(async (s) => {
    await s.bloquear(candadoDeVenta(refLocal));
    const conjuntos = (await s.filas(
      `CALL sp_pos_validar_factura_pos(${parametrosSp.map(() => '?').join(', ')})`,
      parametrosSp.map((v) => (typeof v === 'boolean' ? Number(v) : v)),
    )) as unknown[];
    const fila = conjuntos
      .flat()
      .find((x): x is Fila => x !== null && typeof x === 'object' && 'reason' in x);
    return { reason: fila?.reason ?? null, responseJson: fila?.response_json ?? null };
  }),
);
const poolTs = pool(copiaTs);
const nativa = new VentaPosNativa(new ConsultasPdoLegado(poolTs as never));
await probar('typescript', copiaTs, (p, ref) => nativa.validar(p, ref));
await poolSp.end();
await poolTs.end();
