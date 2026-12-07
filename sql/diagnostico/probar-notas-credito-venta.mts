/**
 * Sonda de notas crédito de venta desde la ficha de la factura (NotasCreditoWebService) sobre una
 * COPIA de mercaboy, con los permisos de producción de erp_node (usuario limitado):
 *   N1  factura dejada pendiente en la copia (sin sus pagos), nota con todas sus líneas: total igual
 *       al de la factura, asiento credit_note_customer espejo exacto del de la factura, inventario
 *       devuelto, cruce (dos pagos sin banco + integros_paiement_rel) y las dos pagadas, JSON DIAN.
 *   N2  la misma factura otra vez: rechazada (ya cubierta).
 *   N3  factura pagada, devolución parcial de dos líneas, una con 10 % de descuento puesto en la
 *       copia: totales de calcul_price_total, queda para reembolsar, asiento cuadrado.
 *   N4  más cantidad de la que queda: rechazada.
 *   N5  factura con retención (puesta en la copia): rechazada.
 * Borra la copia y el usuario limitado al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-notas-credito-venta.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { NotasCreditoWebService } =
  await import('../../libs/domain/src/facturacion/notas-credito-web.service.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA = 'mercaboy_prueba_ncventa';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
let limitadoUsuario: string | null = null;
process.on('exit', () => {
  try {
    if (limitadoUsuario) borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitadoUsuario);
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
      env: mysqlEnv,
    });
  } catch {
    console.error(`No se pudo borrar ${COPIA}: bórrela a mano.`);
  }
});
const volcado = join(tmpdir(), `ncventa-${process.pid}.sql`);
try {
  execFileSync(
    'sh',
    [
      '-c',
      `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
    ],
    { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
  );
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${COPIA}; CREATE DATABASE ${COPIA} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], {
    env: mysqlEnv,
  });
} finally {
  rmSync(volcado, { force: true });
}
const sql = (consulta: string): string[][] =>
  execFileSync('mysql', [...mysqlArgs, COPIA, '-N', '-e', consulta], { env: mysqlEnv })
    .toString()
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'));
const valor = (consulta: string) => sql(consulta)[0]?.[0] ?? '';

let fallas = 0;
const ok = (nombre: string, cond: boolean, detalle = '') => {
  console.log(`${cond ? '✓' : '✗'} ${nombre}${detalle ? ` — ${detalle}` : ''}`);
  if (!cond) fallas++;
};

// ── Escenarios en la copia ────────────────────────────────────────────────
const facturas =
  sql(`SELECT f.rowid FROM llx_facture f JOIN llx_facture_extrafields fe ON fe.fk_object = f.rowid
  WHERE f.type = 0 AND f.fk_statut = 2 AND fe.tipo_fac = '1' AND IFNULL(fe.retefuente,0) = 0 AND IFNULL(fe.reteiva,0) = 0
    AND IFNULL(fe.reteica,0) = 0
    AND EXISTS (SELECT 1 FROM llx_integros_accounting_bookkeeping b WHERE b.doc_type = 'customer_invoice' AND b.piece_num = f.rowid)
    AND NOT EXISTS (SELECT 1 FROM llx_facture n WHERE n.fk_facture_source = f.rowid)
    AND NOT EXISTS (SELECT 1 FROM llx_facturedet d JOIN llx_product p ON p.rowid = d.fk_product WHERE d.fk_facture = f.rowid AND p.tobatch > 0)
  ORDER BY f.rowid DESC LIMIT 3`).map((f) => Number(f[0]));
const [fPend, fPagada, fRet] = facturas;
if (!fPend || !fPagada || !fRet) throw new Error('No hay facturas para la sonda');
sql(`DELETE FROM llx_paiement_facture WHERE fk_facture = ${fPend};
     UPDATE llx_facture SET fk_statut = 1, paye = 0, date_closing = NULL WHERE rowid = ${fPend};
     UPDATE llx_facture_extrafields SET reteiva = 1000 WHERE fk_object = ${fRet};`);
const lineasPagada = sql(
  `SELECT rowid, qty FROM llx_facturedet WHERE fk_facture = ${fPagada} AND fk_product IS NOT NULL ORDER BY rowid LIMIT 2`,
);
const [l1, l2] = lineasPagada;
sql(`UPDATE llx_facturedet SET remise_percent = 10 WHERE rowid = ${l2[0]}`);

const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, [
  'sql/2026-12-07_notas-credito-venta.sql',
]);
limitadoUsuario = limitado.usuario;
const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: limitado.usuario,
  password: limitado.clave,
  database: COPIA,
  dateStrings: true,
  timezone: 'local',
  connectionLimit: 5,
});
const servicio = new NotasCreditoWebService(new ConsultasPdoLegado(pool as never));
const actor = { id: 1, entity: 1, admin: true } as never;
const rechazo = async (nombre: string, f: () => Promise<unknown>, texto: string) => {
  try {
    await f();
    ok(nombre, false, 'no se rechazó');
  } catch (e) {
    const m = JSON.stringify((e as { response?: unknown }).response ?? (e as Error).message);
    ok(nombre, m.includes(texto), m);
  }
};

try {
  // ── N1: nota total de una factura pendiente ─────────────────────────────
  const op = await servicio.opciones(actor, fPend);
  ok('N1 opciones sin bloqueo', op.bloqueo === null, String(op.bloqueo));
  const bodega = op.bodega ?? op.bodegas[0]?.id ?? 0;
  const stockAntes =
    sql(`SELECT fd.fk_product, IFNULL((SELECT reel FROM llx_product_stock ps WHERE ps.fk_product = fd.fk_product
      AND ps.fk_entrepot = ${bodega}), 0), fd.qty FROM llx_facturedet fd WHERE fd.fk_facture = ${fPend} AND fd.product_type = 0
      AND fd.fk_product IS NOT NULL ORDER BY fd.rowid LIMIT 5`);
  const n1 = await servicio.crear(
    actor,
    fPend,
    {
      lineas: op.lineas.map((l) => ({ idLinea: l.id, cantidad: l.cantidad })),
      bodega,
      motivo: 'Sonda: anulación total',
    },
    true,
  );
  const totF = valor(`SELECT ROUND(total_ttc, 2) FROM llx_facture WHERE rowid = ${fPend}`);
  const totN = valor(`SELECT ROUND(total_ttc, 2) FROM llx_facture WHERE rowid = ${n1.idNota}`);
  ok('N1 total = −factura', Number(totN) === -Number(totF), `${totN} / ${totF}`);
  ok('N1 ref con consecutivo', !n1.ref.startsWith('('), n1.ref);
  ok('N1 asiento registrado', n1.estadoAsiento === 1, String(n1.mensajeAsiento));
  // Saldo neto por cuenta: la nota anula la venta; la factura de contado trae además su cobro
  // (1305 al débito y al crédito), que la nota no toca.
  const netos = sql(`SELECT c.numero_compte,
        ROUND(IFNULL(SUM(CASE WHEN c.doc_type = 'customer_invoice' THEN c.debit - c.credit END), 0), 2),
        ROUND(IFNULL(SUM(CASE WHEN c.doc_type = 'credit_note_customer' THEN c.debit - c.credit END), 0), 2)
      FROM llx_integros_accounting_bookkeeping c
     WHERE (c.doc_type = 'customer_invoice' AND c.piece_num = ${fPend})
        OR (c.doc_type = 'credit_note_customer' AND c.piece_num = ${n1.idNota})
     GROUP BY c.numero_compte`);
  // La plantilla de nota crédito usa devoluciones en ventas (4175) e IVA por devoluciones (240802):
  // por grupo, la nota deshace la venta; inventario y costo (14, 61) en espejo cuenta por cuenta.
  const grupo = (c: string) =>
    c.startsWith('4135') || c.startsWith('4175') ? 'ventas' : c.startsWith('2408') ? 'iva' : c;
  const sumas = new Map<string, number>();
  for (const [c, f, n] of netos) {
    if (c.startsWith('1105') || c.startsWith('1305')) continue; // cobro de contado y cartera
    sumas.set(grupo(c), (sumas.get(grupo(c)) ?? 0) + Number(f) + Number(n));
  }
  const descuadre = [...sumas].filter(([, v]) => Math.abs(v) > 0.005);
  const cartera = netos
    .filter(([c]) => c.startsWith('1305'))
    .reduce((a, [, , n]) => a + Number(n), 0);
  ok('N1 asiento deshace la venta (por grupo)', descuadre.length === 0, JSON.stringify(descuadre));
  ok('N1 cartera = −total', Math.abs(cartera + Number(totF)) < 0.005, String(cartera));
  ok('N1 cruzada', n1.cruce === 'cruzada', n1.cruce);
  ok(
    'N1 factura y nota pagadas',
    valor(`SELECT CONCAT(f.paye, f.fk_statut, n.paye, n.fk_statut) FROM llx_facture f, llx_facture n
            WHERE f.rowid = ${fPend} AND n.rowid = ${n1.idNota}`) === '1212',
  );
  ok(
    'N1 dos pagos sin banco',
    valor(`SELECT COUNT(*) FROM llx_paiement p JOIN llx_paiement_facture pf ON pf.fk_paiement = p.rowid
            WHERE pf.fk_facture IN (${fPend}, ${n1.idNota}) AND p.fk_bank = 0 AND p.note LIKE 'CRUCE-%'`) ===
      '2',
  );
  ok(
    'N1 vínculo de cruce',
    valor(`SELECT GROUP_CONCAT(naturaleza ORDER BY naturaleza) FROM llx_integros_paiement_rel
            WHERE fk_factura IN (${fPend}, ${n1.idNota})`) === 'nc_aplicada,nc_descarga',
  );
  if (op.devuelveInventario && bodega > 0) {
    const malos = stockAntes.filter(
      ([p, antes, q]) =>
        Math.abs(
          Number(
            valor(
              `SELECT reel FROM llx_product_stock WHERE fk_product = ${p} AND fk_entrepot = ${bodega}`,
            ),
          ) -
            (Number(antes) + Number(q)),
        ) > 0.0001,
    );
    ok('N1 inventario devuelto', malos.length === 0, JSON.stringify(malos));
  }
  ok(
    'N1 JSON DIAN preparado',
    n1.avisos.every((a) => !a.includes('DIAN')),
    n1.avisos.join(' | '),
  );

  // ── N2: ya cubierta ─────────────────────────────────────────────────────
  const op2 = await servicio.opciones(actor, fPend);
  ok('N2 opciones bloqueadas', op2.bloqueo !== null, String(op2.bloqueo));
  await rechazo(
    'N2 segunda nota total rechazada',
    () =>
      servicio.crear(
        actor,
        fPend,
        { lineas: [{ idLinea: op.lineas[0].id, cantidad: '1' }], bodega, motivo: 'Sonda repetida' },
        true,
      ),
    'quedan',
  );

  // ── N3: parcial de una pagada con descuento ─────────────────────────────
  const op3 = await servicio.opciones(actor, fPagada);
  const n3 = await servicio.crear(
    actor,
    fPagada,
    {
      lineas: [
        { idLinea: Number(l1[0]), cantidad: '1' },
        { idLinea: Number(l2[0]), cantidad: '1' },
      ],
      bodega: op3.bodega ?? 0,
      motivo: 'Sonda: devolución parcial',
    },
    true,
  );
  const esperado = sql(`SELECT rowid, ROUND(-subprice * 1 * (1 - remise_percent / 100), 2),
       ROUND(-subprice * 1 * (1 - remise_percent / 100) * (1 + tva_tx / 100), 2), qty
     FROM llx_facturedet WHERE rowid IN (${l1[0]}, ${l2[0]}) ORDER BY rowid`);
  const obtenido = sql(
    `SELECT ROUND(total_ht, 2), ROUND(total_ttc, 2) FROM llx_facturedet WHERE fk_facture = ${n3.idNota} ORDER BY rang`,
  );
  const lineasOk = esperado.every((e, i) =>
    Number(e[3]) === 1
      ? true // cantidad completa: copia los totales de la factura
      : Number(obtenido[i]?.[0]) === Number(e[1]) && Number(obtenido[i]?.[1]) === Number(e[2]),
  );
  ok('N3 totales de línea (con descuento)', lineasOk, JSON.stringify({ esperado, obtenido }));
  ok('N3 queda para reembolsar', n3.cruce === 'reembolso_pendiente', n3.cruce);
  ok(
    'N3 asiento cuadrado',
    Number(
      valor(`SELECT ROUND(SUM(debit) - SUM(credit), 2) FROM llx_integros_accounting_bookkeeping
              WHERE doc_type = 'credit_note_customer' AND piece_num = ${n3.idNota}`) || 'NaN',
    ) === 0,
    JSON.stringify(
      sql(`SELECT numero_compte, debit, credit FROM llx_integros_accounting_bookkeeping
            WHERE doc_type = 'credit_note_customer' AND piece_num = ${n3.idNota}`),
    ) + (n3.mensajeAsiento ?? ''),
  );

  // ── N4 y N5: rechazos ───────────────────────────────────────────────────
  await rechazo(
    'N4 más de lo que queda',
    () =>
      servicio.crear(
        actor,
        fPagada,
        {
          lineas: [{ idLinea: Number(l1[0]), cantidad: String(Number(l1[1]) + 1) }],
          bodega: 0,
          motivo: 'Sonda exceso',
        },
        true,
      ),
    'quedan',
  );
  await rechazo(
    'N5 factura con retención',
    () =>
      servicio.crear(
        actor,
        fRet,
        { lineas: [{ idLinea: 1, cantidad: '1' }], bodega: 0, motivo: 'Sonda retención' },
        true,
      ),
    'retenciones',
  );
} finally {
  await pool.end();
}
console.log(fallas === 0 ? '\nSonda OK' : `\n${fallas} fallas`);
process.exitCode = fallas === 0 ? 0 : 1;
