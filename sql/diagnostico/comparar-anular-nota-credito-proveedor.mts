/**
 * Comparador de notas crédito de proveedor, etapa 5 (anular la nota): integros
 * (php/facturas-proveedor-copia.php op anularnota, las llamadas de confirm_canceled de
 * custom/integros/fourn/card.php con una nota crédito) contra erp-node
 * (AnulacionNotaCreditoService), cada uno en su COPIA de mercaboy con las mismas notas validadas del
 * proveedor 137 (creadas y validadas con los bancos PHP antes de copiar):
 *   N1  sin egresos: se anula (asiento contrario de hoy, nota privada, abandonada).
 *   N2  aplicada en un egreso activo: rechazada, el intento queda en la nota privada; anulado el
 *       egreso, se anula.
 *   N3  de noviembre, con noviembre cerrado: rechazada.
 *   N1 otra vez: integros la vuelve a anular (y duplica el asiento contrario); erp-node no.
 * Compara las notas (estado, motivo, comentario, pagada, nota privada sin la hora), su asiento
 * (supplier_invoice y credit_note_supplier, sin reloj), los eventos y la auditoría nuevos.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-anular-nota-credito-proveedor.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync, mkdirSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { BloqueosPeriodosRepositorio } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.repositorio.js');
const { PeriodosCerradosService } =
  await import('../../libs/domain/src/contabilidad/periodos-cerrados.service.js');
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { AlcanceComprasService } =
  await import('../../libs/domain/src/compras/alcance-compras.service.js');
const { OrdenesCompraRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra.repositorio.js');
const { FacturasProveedorRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor.repositorio.js');
const { FacturasProveedorEdicionRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.repositorio.js');
const { FacturasProveedorEdicionService } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.service.js');
const { RetencionesCompraRepositorio } =
  await import('../../libs/domain/src/compras/retenciones-compra.repositorio.js');
const { RetencionesCompraService } =
  await import('../../libs/domain/src/compras/retenciones-compra.service.js');
const { EgresosProveedorRepositorio } =
  await import('../../libs/domain/src/compras/egresos-proveedor.repositorio.js');
const { EgresosProveedorService } =
  await import('../../libs/domain/src/compras/egresos-proveedor.service.js');
const { AnulacionNotaCreditoService } =
  await import('../../libs/domain/src/compras/anulacion-nota-credito.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_anulnota_php';
const COPIA_ERP = 'mercaboy_prueba_anulnota_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-anulnota-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-anulnota-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
const mysql = (copia: string, sentencia: string) =>
  execFileSync('mysql', [...mysqlArgs, copia, '-N', '-e', sentencia], { env: mysqlEnv })
    .toString()
    .trim();
const volcado = join(tmpdir(), `anulnota-${process.pid}.sql`);
const volcar = (origen: string) =>
  execFileSync(
    'sh',
    [
      '-c',
      `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${origen} > ${volcado}`,
    ],
    { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
  );
const cargar = (copia: string) => {
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${copia}; CREATE DATABASE ${copia} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${copia} < ${volcado}`], {
    env: mysqlEnv,
  });
};
const phpJson = (script: string, entrada: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=America/Bogota', `sql/diagnostico/php/${script}`],
    {
      env: {
        ...env,
        COPIA: COPIA_PHP,
        DOCUMENTOS: DOCS_PHP,
        ENTRADA: JSON.stringify({ usuario: 1, ...entrada }),
      },
    },
  );
  if (r.status !== 0) throw new Error(`PHP ${script}: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    id?: number;
    ref?: string;
    error?: string;
    r?: unknown;
  };
};

// ------------------------------------------------------------- las notas, en la copia PHP
volcar('mercaboy');
cargar(COPIA_PHP);
const PROVEEDOR = 137;
const F1 = Number(
  mysql(COPIA_PHP, "SELECT rowid FROM llx_facture_fourn WHERE ref = 'SI2611-0008'"),
);
const [producto, iva] = mysql(
  COPIA_PHP,
  `SELECT fk_product, tva_tx FROM llx_facture_fourn_det WHERE fk_facture_fourn = ${F1}
   AND fk_product IS NOT NULL ORDER BY rang LIMIT 1`,
).split('\t');
const nota = (refProveedor: string, fecha: string) => {
  const n = phpJson('facturas-proveedor-copia.php', {
    op: 'notacredito',
    proveedor: PROVEEDOR,
    refProveedor,
    etiqueta: '',
    fecha,
    notaPublica: '',
    notaPrivada: '',
    condicionPago: '',
    modoPago: '',
    cuenta: 0,
  });
  if (!n.ok) throw new Error(`Nota ${refProveedor}: ${n.error ?? ''}`);
  const l = phpJson('facturas-proveedor-copia.php', {
    op: 'linea',
    id: n.id,
    producto: Number(producto),
    cantidad: '2',
    precio: '30000.37',
    iva: String(Number(iva)),
  });
  if (!l.ok) throw new Error(`Línea ${refProveedor}: ${l.error ?? ''}`);
  const v = phpJson('validar-factura-proveedor-copia.php', { id: n.id });
  if (!v.ok) throw new Error(`Validar ${refProveedor}: ${v.error ?? ''}`);
  return n.id!;
};
// Hoy en Bogotá (el MySQL del servidor está en UTC).
const hoy = execFileSync('php83', [
  '-d',
  'date.timezone=America/Bogota',
  '-r',
  'echo date("Y-m-d");',
])
  .toString()
  .trim();
const N1 = nota('NC-AN1', hoy);
const N2 = nota('NC-AN2', hoy);
const N3 = nota('NC-AN3', '2026-11-20');
// Noviembre cerrado.
mysql(
  COPIA_PHP,
  `INSERT INTO llx_integros_periodo_bloqueo (entity, modo, fecha_desde, fecha_hasta, alcance, estado, motivo,
     fk_user_bloqueo, date_bloqueo)
   VALUES (1, 'mes', '2026-11-01', '2026-11-30', 'todo', 1, 'Prueba', 1, NOW());
   INSERT INTO llx_integros_periodo_bloqueo_rango (entity, fk_bloqueo, fecha_desde, fecha_hasta, doc_type)
   VALUES (1, LAST_INSERT_ID(), '2026-11-01', '2026-11-30', NULL)`,
);
volcar(COPIA_PHP);
cargar(COPIA_ERP);
rmSync(volcado);

const pool = (database: string, usuario = env.LEGACY_DB_USER, clave = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: usuario,
    password: clave,
    database,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
type Pool = ReturnType<typeof pool>;
const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-05_facturas-proveedor-borrador.sql',
  'sql/2026-12-05_facturas-proveedor-lineas.sql',
  'sql/2026-12-05_facturas-proveedor-validar.sql',
  'sql/2026-12-05_egresos-proveedor.sql',
  'sql/2026-12-05_egresos-proveedor-anular.sql',
  'sql/2026-12-05_anticipos-proveedor.sql',
]);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];
const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const reloj = new Reloj();
const almacenes = new AlmacenesService(new AlmacenesRepositorio(dbErp));
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? DOCS_ERP : env[k]),
} as never);
const periodos = new PeriodosCerradosService(
  new BloqueosPeriodosRepositorio(dbErp),
  constantes,
  transacciones,
);
const repoEdicion = new FacturasProveedorEdicionRepositorio();
const alcances = new AlcanceComprasService(constantes, almacenes);
const edicion = new FacturasProveedorEdicionService(
  repoEdicion,
  new FacturasProveedorRepositorio(dbErp),
  new OrdenesCompraRepositorio(dbErp),
  transacciones,
  constantes,
  alcances,
  almacenes,
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  reloj,
  new RetencionesCompraService(new RetencionesCompraRepositorio(), constantes),
  new RetencionesCompraRepositorio(),
);
const egresos = new EgresosProveedorService(
  new EgresosProveedorRepositorio(dbErp),
  edicion,
  transacciones,
  constantes,
  periodos,
  reloj,
);
const anulacion = new AnulacionNotaCreditoService(
  repoEdicion,
  edicion,
  new FacturasProveedorRepositorio(dbErp),
  alcances,
  periodos,
  transacciones,
  reloj,
);
const admin = {
  id: 1,
  login: mysql(COPIA_PHP, 'SELECT login FROM llx_user WHERE rowid = 1'),
  nombre: 'Admin',
  admin: true,
  entity: 1,
};
const todo = () => true;

// ---------------------------------------------------------------------------------- estado
const RELOJ = [
  'tms',
  'datec',
  'date_creation',
  'date_lim_reglement',
  'datep',
  'datep2',
  'date_closing',
];
const HORA = / \d\d\/\d\d\/\d{4} \d\d:\d\d [AP]M por /g;
/** Las auditorías del egreso (integros lista sus pagos de Dolibarr) no se comparan. */
const sinReloj = (f: Record<string, unknown>) => {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f))
    r[k] =
      RELOJ.includes(k) && v !== null
        ? 'fecha'
        : typeof v === 'string'
          ? v.replace(HORA, ' <hora> por ')
          : v;
  return r;
};
const NOTAS = [N1, N2, N3];
const maximos = async (db: Pool) => ({
  ev: Number((await q(db, 'SELECT COALESCE(MAX(id), 0) AS m FROM llx_actioncomm'))[0]!.m),
  au: Number(
    (await q(db, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
  ),
});
const estado = async (db: Pool, d: { ev: number; au: number }) => ({
  notas: (
    await q(
      db,
      `SELECT rowid, ref, fk_statut, paye, close_code, close_note, note_private
       FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid`,
      [NOTAS],
    )
  ).map(sinReloj),
  asientos: (
    await q(
      db,
      `SELECT piece_num, doc_type, doc_date, fecha_documento, numero_compte, label_operation, debit, credit, sens,
              fk_user_author, code_journal
       FROM llx_integros_accounting_bookkeeping
       WHERE doc_type IN ('supplier_invoice', 'credit_note_supplier') AND piece_num IN (?)
       ORDER BY piece_num, doc_type, doc_date, numero_compte, sens, debit, credit`,
      [NOTAS],
    )
  ).map(sinReloj),
  eventos: (
    await q(
      db,
      `SELECT code, label, note, fk_soc, fk_user_author, elementtype, fk_element
       FROM llx_actioncomm WHERE id > ? AND elementtype = 'invoice_supplier' AND fk_element IN (?)
       ORDER BY id`,
      [d.ev, NOTAS],
    )
  ).map(sinReloj),
  auditoria: (
    await q(
      db,
      `SELECT modulo, card, elementtype, fk_element, fk_user, fk_actioncomm IS NOT NULL AS con_evento, cambios
       FROM llx_integros_auditoria_cambios WHERE rowid > ? AND modulo <> 'egresos' ORDER BY rowid`,
      [d.au],
    )
  ).map(sinReloj),
});

interface Op {
  nombre: string;
  /** La nota que se anula, el egreso (índice de los creados) que se anula o el pago con N2. */
  nota?: number;
  egreso?: number;
  pagar?: boolean;
  motivo?: 'abandon' | 'badsupplier';
  comentario?: string;
  esperada?: string;
}
const OPS: Op[] = [
  { nombre: 'N1: sin egresos', nota: N1, motivo: 'abandon', comentario: 'Se registró dos veces' },
  { nombre: 'pagar SI2611-0008 aplicando N2', pagar: true },
  { nombre: 'N2: aplicada en un egreso activo', nota: N2, motivo: 'badsupplier' },
  { nombre: 'N3: de noviembre, con noviembre cerrado', nota: N3, motivo: 'abandon' },
  { nombre: 'anular el egreso que aplica N2', egreso: 0 },
  { nombre: 'N2: ya sin egresos activos', nota: N2, motivo: 'badsupplier', comentario: 'x' },
  {
    nombre: 'N1 otra vez',
    nota: N1,
    motivo: 'abandon',
    esperada:
      'integros la vuelve a anular y duplica el asiento contrario; erp-node 409 (ya anulada)',
  },
];

console.log(`Notas ${NOTAS.join(', ')} del proveedor ${PROVEEDOR} · hoy ${hoy}`);
const totalNota = Math.abs(
  Number(mysql(COPIA_PHP, `SELECT total_ttc FROM llx_facture_fourn WHERE rowid = ${N2}`)),
);
const totalF1 = Number(
  mysql(COPIA_PHP, `SELECT total_ttc FROM llx_facture_fourn WHERE rowid = ${F1}`),
);
/** Cada lado paga con su sistema (integros crea además pagos de Dolibarr). */
const creados = { php: [] as number[], erp: [] as number[] };
let diferencias = 0;
const desde = { php: await maximos(dbPhp), erp: await maximos(dbErpPool) };
for (const o of OPS) {
  let rp: string;
  let re: string;
  if (o.pagar) {
    const p = phpJson('egreso-proveedor-copia.php', {
      socid: PROVEEDOR,
      facturas: { [F1]: totalF1.toFixed(2) },
      notas: { [N2]: totalNota.toFixed(2) },
      metodos: [{ metodoId: 5, valor: (totalF1 - totalNota).toFixed(2) }],
      fecha: hoy,
      observacion: 'Pago con la nota',
    });
    if (p.ok && p.id) creados.php.push(p.id);
    rp = p.ok ? 'aceptada' : `rechazada: ${JSON.stringify(p.r)}`;
    try {
      const r = await egresos.registrar(
        admin,
        {
          idProveedor: PROVEEDOR,
          facturas: [
            { id: F1, valor: totalF1.toFixed(2) },
            { id: N2, valor: totalNota.toFixed(2) },
          ],
          medios: [{ idCuenta: 5, valor: (totalF1 - totalNota).toFixed(2) }],
          fecha: hoy,
          observacion: 'Pago con la nota',
        },
        todo,
      );
      creados.erp.push(r.idEgreso);
      re = 'aceptada';
    } catch (e) {
      re = `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
    }
  } else if (o.egreso !== undefined) {
    const p = phpJson('egreso-proveedor-copia.php', { anular: creados.php[o.egreso] });
    rp = p.ok ? 'aceptada' : `rechazada: ${JSON.stringify(p.r)}`;
    try {
      await egresos.anular(admin, creados.erp[o.egreso]!, todo);
      re = 'aceptada';
    } catch (e) {
      re = `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
    }
  } else {
    const p = phpJson('facturas-proveedor-copia.php', {
      op: 'anularnota',
      id: o.nota,
      motivo: o.motivo,
      comentario: o.comentario ?? '',
    });
    rp = p.ok ? 'aceptada' : `rechazada: ${p.error ?? ''}`;
    try {
      await anulacion.anular(
        admin,
        o.nota!,
        { motivo: o.motivo, comentario: o.comentario ?? '' },
        todo,
      );
      re = 'aceptada';
    } catch (e) {
      re = `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String((e as { cause?: unknown }).cause ?? e)}`;
    }
  }
  const sp = await estado(dbPhp, desde.php);
  const se = await estado(dbErpPool, desde.erp);
  // Eventos y auditoría: solo los de este paso, y solo al anular notas (pagar y anular el egreso
  // tienen su comparador; integros además audita sus pagos de Dolibarr).
  if (o.pagar || o.egreso !== undefined) {
    for (const x of [sp, se]) {
      x.eventos = [];
      x.auditoria = [];
    }
  }
  desde.php = await maximos(dbPhp);
  desde.erp = await maximos(dbErpPool);
  const respuesta = rp.startsWith('aceptada') === re.startsWith('aceptada');
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  if (respuesta && distintos.length === 0) {
    console.log(`  igual      ${o.nombre}\n               PHP ${rp}\n               ERP ${re}`);
  } else {
    if (o.esperada) console.log(`  ESPERADA   ${o.nombre}: PHP ${rp} · ERP ${re} — ${o.esperada}`);
    else {
      diferencias++;
      console.log(`  DIFERENCIA ${o.nombre}: PHP ${rp} · ERP ${re}`);
    }
    for (const k of distintos) {
      const a = sp[k];
      const b = se[k];
      console.log(`    ${k}`);
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const fa = (a[i] ?? {}) as Record<string, unknown>;
        const fb = (b[i] ?? {}) as Record<string, unknown>;
        const campos = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter(
          (c) => JSON.stringify(fa[c]) !== JSON.stringify(fb[c]),
        );
        if (campos.length)
          console.log(
            `      [${i}] ${campos.map((c) => `${c}: PHP ${JSON.stringify(fa[c])} · ERP ${JSON.stringify(fb[c])}`).join(' | ')}`,
          );
      }
    }
  }
}
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
