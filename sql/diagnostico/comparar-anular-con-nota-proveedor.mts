/**
 * Comparador de notas crédito de proveedor, etapa 3 (anular una factura con nota crédito y el cruce
 * al validar la nota): integros (php/facturas-proveedor-copia.php op anular =
 * integrosAnularFacturaFourn, y php/validar-factura-proveedor-copia.php con integrosAnulacionNCCruzar)
 * contra erp-node (FacturasProveedorEdicionService.anularConNotaCredito y
 * FacturasProveedorValidacionService con EgresosProveedorService.cruzarNotaConFactura), cada uno en
 * su COPIA de mercaboy. Escenarios (proveedor 137):
 *   A1  anular SI2610-0020 (sin notas): nota por el total; validarla la cruza con la factura.
 *   A2  anular otra vez esa factura con la nota en borrador (rechazada).
 *   A3  anular SI2611-0002, que ya tiene una nota validada de 2 unidades: nota por lo que falta;
 *       validarla la cruza por su valor.
 *   A4  anular otra vez SI2610-0020, ya anulada del todo (rechazada).
 * Compara las facturas y notas (estado, pagada, nota privada sin la hora), las líneas y extrafields
 * de las notas, el vínculo integros_anulacion y el asiento credit_note_supplier. El cruce es
 * distinto a propósito (decisión del usuario): integros crea dos pagos de Dolibarr sin asiento y
 * erp-node un comprobante de egreso por $0 con su asiento; se muestran ambos (ESPERADA).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-anular-con-nota-proveedor.mts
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
const { FacturasProveedorValidacionRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor-validacion.repositorio.js');
const { FacturasProveedorValidacionService } =
  await import('../../libs/domain/src/compras/facturas-proveedor-validacion.service.js');
const { EfectosValidacionCompraService } =
  await import('../../libs/domain/src/compras/efectos-validacion-compra.service.js');
const { RetencionesCompraRepositorio } =
  await import('../../libs/domain/src/compras/retenciones-compra.repositorio.js');
const { RetencionesCompraService } =
  await import('../../libs/domain/src/compras/retenciones-compra.service.js');
const { AsientoCompraRepositorio } =
  await import('../../libs/domain/src/compras/asiento-compra.repositorio.js');
const { AsientoCompraService } =
  await import('../../libs/domain/src/compras/asiento-compra.service.js');
const { EgresosProveedorRepositorio } =
  await import('../../libs/domain/src/compras/egresos-proveedor.repositorio.js');
const { EgresosProveedorService } =
  await import('../../libs/domain/src/compras/egresos-proveedor.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_anulnc_php';
const COPIA_ERP = 'mercaboy_prueba_anulnc_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-anulnc-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-anulnc-erp');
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
const volcado = join(tmpdir(), `anulnc-${process.pid}.sql`);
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
    nota?: number;
    ref?: string;
    error?: string;
    cruce?: string | null;
    avisos?: string[];
  };
};

// ------------------------------------------------------------ escenario base en la copia PHP
volcar('mercaboy');
cargar(COPIA_PHP);
const ref = (id: number) =>
  mysql(COPIA_PHP, `SELECT ref FROM llx_facture_fourn WHERE rowid = ${id}`);
const F1 = Number(
  mysql(COPIA_PHP, "SELECT rowid FROM llx_facture_fourn WHERE ref = 'SI2610-0020'"),
);
const F2 = Number(
  mysql(COPIA_PHP, "SELECT rowid FROM llx_facture_fourn WHERE ref = 'SI2611-0002'"),
);
const PROVEEDOR = Number(
  mysql(COPIA_PHP, `SELECT fk_soc FROM llx_facture_fourn WHERE rowid = ${F1}`),
);
// SI2611-0002 con una nota validada de 2 unidades de su primer producto.
const [producto, iva, precio] = mysql(
  COPIA_PHP,
  `SELECT fk_product, tva_tx, pu_ht FROM llx_facture_fourn_det WHERE fk_facture_fourn = ${F2}
   AND fk_product IS NOT NULL ORDER BY rang LIMIT 1`,
).split('\t');
const previa = phpJson('facturas-proveedor-copia.php', {
  op: 'notacredito',
  proveedor: PROVEEDOR,
  origen: F2,
  refProveedor: 'NC-PREVIA',
  etiqueta: '',
  fecha: '2026-12-04',
  notaPublica: '',
  notaPrivada: '',
  condicionPago: '',
  modoPago: '',
  cuenta: 0,
});
if (!previa.ok) throw new Error(`Nota previa: ${previa.error ?? ''}`);
const lp = phpJson('facturas-proveedor-copia.php', {
  op: 'linea',
  id: previa.id,
  producto: Number(producto),
  cantidad: '2',
  precio: String(Number(precio)),
  iva: String(Number(iva)),
});
if (!lp.ok) throw new Error(`Línea previa: ${lp.error ?? ''}`);
const vp = phpJson('validar-factura-proveedor-copia.php', { id: previa.id });
if (!vp.ok) throw new Error(`Validar previa: ${vp.error ?? ''}`);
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
  'sql/2026-12-04_ordenes-compra-linea.sql',
  'sql/2026-12-04_ordenes-compra-escrituras.sql',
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
const documentos = new DocumentosService(
  new DocumentosRepositorio(dbErp),
  transacciones,
  constantes,
  config,
  reloj,
);
const repoEdicion = new FacturasProveedorEdicionRepositorio();
const edicion = new FacturasProveedorEdicionService(
  repoEdicion,
  new FacturasProveedorRepositorio(dbErp),
  new OrdenesCompraRepositorio(dbErp),
  transacciones,
  constantes,
  new AlcanceComprasService(constantes, almacenes),
  almacenes,
  documentos,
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
const repoValidacion = new FacturasProveedorValidacionRepositorio();
const validacion = new FacturasProveedorValidacionService(
  repoValidacion,
  repoEdicion,
  new FacturasProveedorRepositorio(dbErp),
  new EfectosValidacionCompraService(repoValidacion),
  new RetencionesCompraService(new RetencionesCompraRepositorio(), constantes),
  new AsientoCompraService(new AsientoCompraRepositorio(), periodos),
  transacciones,
  constantes,
  new AlcanceComprasService(constantes, almacenes),
  periodos,
  documentos,
  reloj,
  egresos,
);
// El usuario 1 de la copia (su login va en la nota privada de la factura).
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
  'date_valid',
  'date_closing',
  'fecha_ingreso',
  'date_creation',
  'date_lim_reglement',
];
const PROV = /PROV\d+/g;
/** La hora de la nota privada de anulación (cada lado corre en su minuto). */
const HORA = /ANULACIÓN CON NOTA CRÉDITO \S+ \d\d:\d\d [AP]M/g;
/** El sello de la ref. del proveedor cuando ya hubo notas de anulación. */
const SELLO = /-\d{12}$/;
const sinReloj = (f: Record<string, unknown>) => {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f))
    if (k.startsWith('multicurrency_')) continue;
    else
      r[k] =
        RELOJ.includes(k) && v !== null
          ? 'fecha'
          : typeof v === 'string'
            ? v
                .replace(PROV, 'PROVn')
                .replace(HORA, 'ANULACIÓN CON NOTA CRÉDITO <hora>')
                .replace(SELLO, '-<sello>')
            : v;
  return r;
};
const notas = { php: [] as number[], erp: [] as number[] };
const estado = async (db: Pool, lado: 'php' | 'erp') => {
  const docs = [F1, F2, ...notas[lado]];
  const indice = (v: unknown) => docs.indexOf(Number(v));
  return {
    documentos: (
      await q(db, 'SELECT * FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid', [docs])
    ).map(({ rowid: r, fk_user_closing: _c, ...resto }) => ({
      doc: indice(r),
      ...sinReloj(resto),
    })),
    lineas: (
      await q(
        db,
        `SELECT d.*, e.* FROM llx_facture_fourn_det d
         LEFT JOIN llx_facture_fourn_det_extrafields e ON e.fk_object = d.rowid
         WHERE d.fk_facture_fourn IN (?) ORDER BY d.fk_facture_fourn, d.rang, d.rowid`,
        [notas[lado].length ? notas[lado] : [0]],
      )
    ).map(({ rowid: _r, fk_object: _o, fk_facture_fourn: f, ...resto }) => ({
      doc: indice(f),
      ...sinReloj(resto),
    })),
    extras: (
      await q(
        db,
        'SELECT * FROM llx_facture_fourn_extrafields WHERE fk_object IN (?) ORDER BY fk_object',
        [notas[lado].length ? notas[lado] : [0]],
      )
    )
      // Corrige integros: la nota de anulación hereda el CIIU de la factura (integros lo deja vacío
      // y el reteICA se liquida con el principal del proveedor); ESPERADA, al final.
      .map(({ rowid: _r, fk_object: f, ciiu_aplicado: _c, ...resto }) => ({
        doc: indice(f),
        ...sinReloj(resto),
      })),
    vinculos: (
      await q(
        db,
        `SELECT fk_source, sourcetype, fk_target, targettype FROM llx_element_element
         WHERE sourcetype = 'integros_anulacion' ORDER BY rowid`,
      )
    ).map((v) => ({ ...v, fk_source: indice(v.fk_source), fk_target: indice(v.fk_target) })),
    asientos: (
      await q(
        db,
        `SELECT * FROM llx_integros_accounting_bookkeeping
         WHERE doc_type = 'credit_note_supplier' AND piece_num IN (?)
         ORDER BY piece_num, numero_compte, sens, fk_centro_costos, debit, credit`,
        [notas[lado].length ? notas[lado] : [0]],
      )
    ).map(({ rowid: _r, label_operation: _l, ...resto }) => ({
      ...sinReloj(resto),
      piece_num: indice(resto.piece_num),
      fk_doc: indice(resto.fk_doc),
    })),
  };
};
/** El cruce de cada lado: pagos de Dolibarr (integros) o egresos de cruce con su asiento (erp-node). */
const cruces = async () => ({
  php: await q(
    dbPhp,
    `SELECT p.ref, pf.fk_facturefourn, f.ref AS doc, pf.amount
     FROM llx_paiementfourn p JOIN llx_paiementfourn_facturefourn pf ON pf.fk_paiementfourn = p.rowid
     JOIN llx_facture_fourn f ON f.rowid = pf.fk_facturefourn
     WHERE pf.fk_facturefourn IN (?) ORDER BY p.rowid`,
    [[F1, F2, ...notas.php]],
  ),
  erp: await q(
    dbErpPool,
    `SELECT e.ref, CAST(e.amount AS DECIMAL(24,2)) AS valor, f.ref AS doc, CAST(d.amount AS DECIMAL(24,2)) AS aplicado,
       (SELECT GROUP_CONCAT(CONCAT(b.numero_compte, ' ', b.sens, ' ', b.debit + b.credit) ORDER BY b.rowid SEPARATOR ' | ')
          FROM llx_integros_accounting_bookkeeping b WHERE b.doc_type = 'certificado_egreso' AND b.piece_num = e.rowid) AS asiento
     FROM llx_integros_comprobantes_egresos e JOIN llx_integros_comprobantes_egresos_detail d ON d.fk_egreso = e.rowid
     JOIN llx_facture_fourn f ON f.rowid = d.fk_facture
     WHERE d.fk_facture IN (?) AND e.estado = 10 ORDER BY e.rowid, d.rowid`,
    [[F1, F2, ...notas.erp]],
  ),
});

interface Op {
  nombre: string;
  op: 'anular' | 'validar';
  /** anular: la factura; validar: el índice de la nota creada. */
  id: number;
  esperada?: string;
}
const OPS: Op[] = [
  { nombre: `A1: anular ${ref(F1)} (sin notas)`, op: 'anular', id: F1 },
  { nombre: 'A1: validar la nota de anulación (se cruza)', op: 'validar', id: 0 },
  { nombre: `A3: anular ${ref(F2)} (con 2 unidades ya devueltas)`, op: 'anular', id: F2 },
  { nombre: `A2: anular otra vez ${ref(F2)} con la nota en borrador`, op: 'anular', id: F2 },
  { nombre: 'A3: validar la nota de anulación (se cruza por su valor)', op: 'validar', id: 1 },
  { nombre: `A4: anular otra vez ${ref(F1)}, ya anulada del todo`, op: 'anular', id: F1 },
];

const php = (o: Op) => {
  if (o.op === 'anular') {
    const r = phpJson('facturas-proveedor-copia.php', { op: 'anular', id: o.id });
    if (r.ok && r.nota) notas.php.push(r.nota);
    return r.ok ? 'aceptada' : `rechazada: ${r.error ?? ''}`;
  }
  const r = phpJson('validar-factura-proveedor-copia.php', { id: notas.php[o.id] });
  return r.ok
    ? `aceptada ${r.ref ?? ''}${r.cruce ? ` (${r.cruce})` : ''}`
    : `rechazada: ${r.error ?? ''}`;
};
const erp = async (o: Op) => {
  try {
    if (o.op === 'anular') {
      const r = await edicion.anularConNotaCredito(admin, o.id, todo);
      notas.erp.push(r.id);
      return 'aceptada';
    }
    const r = await validacion.validar(admin, notas.erp[o.id]!, todo);
    return `aceptada ${r.ref}${r.avisos.length ? ` (${r.avisos.join(' ')})` : ''}`;
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String((e as { cause?: unknown }).cause ?? e)}`;
  }
};

console.log(`Proveedor ${PROVEEDOR} · facturas ${F1} (${ref(F1)}) y ${F2} (${ref(F2)})`);
let diferencias = 0;
for (const o of OPS) {
  const p = php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp, 'php');
  const se = await estado(dbErpPool, 'erp');
  const respuesta =
    p.startsWith('aceptada') === e.startsWith('aceptada') &&
    (o.op !== 'validar' || !p.startsWith('aceptada') || p.split(' ')[1] === e.split(' ')[1]);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  if (respuesta && distintos.length === 0) {
    console.log(`  igual      ${o.nombre}\n               PHP ${p}\n               ERP ${e}`);
  } else {
    if (o.esperada) console.log(`  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} — ${o.esperada}`);
    else {
      diferencias++;
      console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${e}`);
    }
    for (const k of distintos) {
      const a = sp[k] as unknown[];
      const b = se[k] as unknown[];
      console.log(`    ${k}`);
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const fa = (a[i] ?? {}) as Record<string, unknown>;
        const fb = (b[i] ?? {}) as Record<string, unknown>;
        const campos = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter(
          (c) => JSON.stringify(fa[c]) !== JSON.stringify(fb[c]),
        );
        if (campos.length === 0) continue;
        console.log(
          `      [${i}] ${campos.map((c) => `${c}: PHP ${JSON.stringify(fa[c])} · ERP ${JSON.stringify(fb[c])}`).join(' | ')}`,
        );
      }
    }
  }
}
console.log(
  '\n  ESPERADA   CIIU de la nota de anulación: erp-node hereda el de la factura; integros lo deja vacío.',
);
const c = await cruces();
console.log('\n  ESPERADA   el cruce (decisión del usuario):');
for (const x of c.php)
  console.log(
    `    PHP pago de Dolibarr ${String(x.ref)}: ${String(x.doc)} ${String(x.amount)} (sin asiento)`,
  );
for (const x of c.erp)
  console.log(
    `    ERP egreso ${String(x.ref)} por ${String(x.valor)}: ${String(x.doc)} ${String(x.aplicado)} · asiento ${String(x.asiento)}`,
  );
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
