/**
 * Comparador de notas crédito de proveedor, etapa 4 (aplicarlas en el comprobante de egreso):
 * integros (php/egreso-proveedor-copia.php con "notas", como egresos_form.php con la nota en la
 * tabla de facturas: guardarPago + validarPago) contra erp-node (EgresosProveedorService.registrar
 * con la nota en `facturas`), cada uno en su COPIA de mercaboy con la misma nota validada (sin
 * factura de origen, del proveedor 137, creada y validada con los bancos PHP en las dos copias).
 *   E1  SI2611-0008 completa con parte de la nota: el banco sale por el neto.
 *   E2  SI2610-0014 completa con el resto de la nota: la nota queda aplicada del todo.
 *   E3  anular E1: la factura y la nota vuelven a tener saldo.
 * Compara el egreso (valor, estado), su detalle, el asiento certificado_egreso, las líneas de banco
 * y el estado de la factura y la nota. Los pagos de Dolibarr y integros_paiement_rel que integros
 * crea al validar no se comparan (erp-node no los usa: decisión 2026-12-04).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-notas-en-egreso-proveedor.mts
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
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_ncegr_php';
const COPIA_ERP = 'mercaboy_prueba_ncegr_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-ncegr-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-ncegr-erp');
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
const volcado = join(tmpdir(), `ncegr-${process.pid}.sql`);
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

// ---------------------------------------------------- la nota validada, en la copia PHP
volcar('mercaboy');
cargar(COPIA_PHP);
const id = (ref: string) =>
  Number(mysql(COPIA_PHP, `SELECT rowid FROM llx_facture_fourn WHERE ref = '${ref}'`));
const F1 = id('SI2611-0008');
const F2 = id('SI2610-0014');
const PROVEEDOR = 137;
const [producto, iva] = mysql(
  COPIA_PHP,
  `SELECT fk_product, tva_tx FROM llx_facture_fourn_det WHERE fk_facture_fourn = ${F1}
   AND fk_product IS NOT NULL ORDER BY rang LIMIT 1`,
).split('\t');
const nota = phpJson('facturas-proveedor-copia.php', {
  op: 'notacredito',
  proveedor: PROVEEDOR,
  refProveedor: 'NC-EGR',
  etiqueta: '',
  fecha: '2026-12-04',
  notaPublica: '',
  notaPrivada: '',
  condicionPago: '',
  modoPago: '',
  cuenta: 0,
});
if (!nota.ok) throw new Error(`Nota: ${nota.error ?? ''}`);
const NC = nota.id!;
const l = phpJson('facturas-proveedor-copia.php', {
  op: 'linea',
  id: NC,
  producto: Number(producto),
  cantidad: '10',
  precio: '20000.37',
  iva: String(Number(iva)),
});
if (!l.ok) throw new Error(`Línea: ${l.error ?? ''}`);
const v = phpJson('validar-factura-proveedor-copia.php', { id: NC });
if (!v.ok) throw new Error(`Validar la nota: ${v.error ?? ''}`);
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
const edicion = new FacturasProveedorEdicionService(
  new FacturasProveedorEdicionRepositorio(),
  new FacturasProveedorRepositorio(dbErp),
  new OrdenesCompraRepositorio(dbErp),
  transacciones,
  constantes,
  new AlcanceComprasService(constantes, almacenes),
  almacenes,
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  reloj,
  new RetencionesCompraService(new RetencionesCompraRepositorio(), constantes),
  new RetencionesCompraRepositorio(),
);
const servicio = new EgresosProveedorService(
  new EgresosProveedorRepositorio(dbErp),
  edicion,
  transacciones,
  constantes,
  periodos,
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

const total = (idDoc: number) =>
  Math.abs(
    Number(mysql(COPIA_PHP, `SELECT total_ttc FROM llx_facture_fourn WHERE rowid = ${idDoc}`)),
  );
const TOTAL_NC = total(NC);
const PARTE = Math.round(TOTAL_NC * 40) / 100; // 40 % de la nota en E1
const RESTO = Math.round((TOTAL_NC - PARTE) * 100) / 100;
const hoy = mysql(COPIA_PHP, 'SELECT CURDATE()');

const egresos = { php: [] as number[], erp: [] as number[] };
const estado = async (db: Pool, lado: 'php' | 'erp') => {
  const ids = egresos[lado].length ? egresos[lado] : [0];
  const indice = (x: unknown) => egresos[lado].indexOf(Number(x));
  return {
    egresos: (
      await q(
        db,
        `SELECT rowid, ref, tipo, estado, CAST(amount AS DECIMAL(24,2)) AS amount, fk_soc, observacion
         FROM llx_integros_comprobantes_egresos WHERE rowid IN (?) ORDER BY rowid`,
        [ids],
      )
    ).map(({ rowid: r, ...resto }) => ({ egreso: indice(r), ...resto })),
    detalle: (
      await q(
        db,
        `SELECT fk_egreso, fk_facture, CAST(amount AS DECIMAL(24,2)) AS amount
         FROM llx_integros_comprobantes_egresos_detail WHERE fk_egreso IN (?) ORDER BY rowid`,
        [ids],
      )
    ).map((d) => ({ ...d, fk_egreso: indice(d.fk_egreso) })),
    asiento: (
      await q(
        db,
        `SELECT piece_num, doc_ref, fk_doc, doc_amarre_ref, doc_amarre_type, numero_compte, label_compte,
                subledger_account, base, debit, credit, sens, fk_centro_costos
         FROM llx_integros_accounting_bookkeeping
         WHERE doc_type = 'certificado_egreso' AND piece_num IN (?)
         ORDER BY piece_num, numero_compte, sens, debit, credit`,
        [ids],
      )
    ).map((a) => ({ ...a, piece_num: indice(a.piece_num) })),
    banco: await q(
      db,
      `SELECT CAST(amount AS DECIMAL(24,2)) AS amount, fk_account, num_chq, label
       FROM llx_bank WHERE num_chq IN (SELECT ref FROM llx_integros_comprobantes_egresos WHERE rowid IN (?))
       ORDER BY rowid`,
      [ids],
    ),
    documentos: await q(
      db,
      'SELECT rowid, ref, fk_statut, paye FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid',
      [[F1, F2, NC]],
    ),
  };
};

interface Op {
  nombre: string;
  facturas?: Record<string, string>;
  notas?: Record<string, string>;
  medio?: string;
  /** Índice del egreso que se anula. */
  anular?: number;
}
const OPS: Op[] = [
  {
    nombre: `E1: ${String(F1)} completa con ${PARTE.toFixed(2)} de la nota`,
    facturas: { [F1]: total(F1).toFixed(2) },
    notas: { [NC]: PARTE.toFixed(2) },
    medio: (total(F1) - PARTE).toFixed(2),
  },
  {
    nombre: `E2: ${String(F2)} completa con el resto de la nota (${RESTO.toFixed(2)})`,
    facturas: { [F2]: total(F2).toFixed(2) },
    notas: { [NC]: RESTO.toFixed(2) },
    medio: (total(F2) - RESTO).toFixed(2),
  },
  { nombre: 'E3: anular E1', anular: 0 },
];

console.log(`Nota ${NC} (${TOTAL_NC}) del proveedor ${PROVEEDOR} · facturas ${F1} y ${F2}`);
let diferencias = 0;
for (const o of OPS) {
  let rp: string;
  let re: string;
  if (o.anular !== undefined) {
    const p = phpJson('egreso-proveedor-copia.php', { anular: egresos.php[o.anular] });
    rp = p.ok ? 'aceptada' : `rechazada: ${JSON.stringify(p.r)}`;
    try {
      await servicio.anular(admin, egresos.erp[o.anular]!, todo);
      re = 'aceptada';
    } catch (e) {
      re = `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
    }
  } else {
    const p = phpJson('egreso-proveedor-copia.php', {
      socid: PROVEEDOR,
      facturas: o.facturas,
      notas: o.notas,
      metodos: [{ metodoId: 5, valor: o.medio }],
      fecha: hoy,
      observacion: o.nombre,
    });
    if (p.ok && p.id) egresos.php.push(p.id);
    rp = p.ok ? `aceptada ${p.ref ?? ''}` : `rechazada: ${JSON.stringify(p.r)}`;
    try {
      const r = await servicio.registrar(
        admin,
        {
          idProveedor: PROVEEDOR,
          facturas: [
            ...Object.entries(o.facturas ?? {}).map(([k, x]) => ({ id: Number(k), valor: x })),
            ...Object.entries(o.notas ?? {}).map(([k, x]) => ({ id: Number(k), valor: x })),
          ],
          medios: [{ idCuenta: 5, valor: o.medio }],
          fecha: hoy,
          observacion: o.nombre,
        },
        todo,
      );
      egresos.erp.push(r.idEgreso);
      re = `aceptada ${r.ref}`;
    } catch (e) {
      re = `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
    }
  }
  const sp = await estado(dbPhp, 'php');
  const se = await estado(dbErpPool, 'erp');
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  if (rp === re && distintos.length === 0) console.log(`  igual      ${o.nombre}: ${re}`);
  else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}: PHP ${rp} · ERP ${re}`);
    for (const k of distintos)
      console.log(
        `    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`,
      );
  }
}
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
