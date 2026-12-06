/**
 * Comparador del documento soporte etapa DS5: validar la NOTA DE AJUSTE (factura de proveedor type 2
 * con cuenta_cobro = 1) en integros (fourn/card.php confirm_valid, con php/validar-factura-proveedor-copia.php:
 * getNextRefCC con la resolución de notas, retenciones tipo 5, asiento credit_note_supplier tipo 12 y
 * sp_pos_dian_armar_json_nc_cuenta_cobro_interna) contra erp-node, cada uno en su COPIA de mercaboy
 * con los mismos documentos soporte validados (en integros) y las mismas notas en borrador (creadas
 * con "Crear nota crédito" de integros y marcadas como cuenta de cobro, como lo hace el usuario).
 * Mercaboy no tiene plantillas tipo 12: las copias las siembran con las de nota crédito (tipo 5).
 *   A1 y A2: notas de ajuste totales de dos documentos soporte (con la resolución NAS).
 *   A3: la copia de erp-node sin plantillas tipo 12 (integros sí las tiene, iguales a las tipo 5):
 *       erp-node contabiliza con las de nota crédito y avisa: mismo asiento.
 * Después, solo erp-node: la nota de un documento soporte creada en erp-node hereda la marca.
 * Borra las copias al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-validar-nota-ajuste.mts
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
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { BloqueosPeriodosRepositorio } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.repositorio.js');
const { PeriodosCerradosService } =
  await import('../../libs/domain/src/contabilidad/periodos-cerrados.service.js');
const { AlcanceComprasService } =
  await import('../../libs/domain/src/compras/alcance-compras.service.js');
const { FacturasProveedorRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor.repositorio.js');
const { FacturasProveedorEdicionRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.repositorio.js');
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
const { FacturasProveedorEdicionService } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.service.js');
const { OrdenesCompraRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra.repositorio.js');
const { EgresosProveedorRepositorio } =
  await import('../../libs/domain/src/compras/egresos-proveedor.repositorio.js');
const { EgresosProveedorService } =
  await import('../../libs/domain/src/compras/egresos-proveedor.service.js');
const { DocumentoSoporteRepositorio } =
  await import('../../libs/domain/src/compras/documento-soporte.repositorio.js');
const { DocumentoSoporteService } =
  await import('../../libs/domain/src/compras/documento-soporte.service.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { TransaccionesDianRepositorio } =
  await import('../../libs/domain/src/facturacion/transacciones-dian.repositorio.js');
const { TransaccionesDianService } =
  await import('../../libs/domain/src/facturacion/transacciones-dian.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_naj_php';
const COPIA_ERP = 'mercaboy_prueba_naj_erp';
// Borrar las copias al salir, pase lo que pase (llenaron el disco de producción una vez).
process.on('exit', () => {
  for (const c of [COPIA_PHP, COPIA_ERP]) {
    try {
      execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${c}`], {
        env: mysqlEnv,
      });
    } catch {
      console.error(`No se pudo borrar ${c}: bórrela a mano.`);
    }
  }
});
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-naj-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-naj-erp');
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
const volcado = join(tmpdir(), `naj-${process.pid}.sql`);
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
  const r = spawnSync('php83', [`sql/diagnostico/php/${script}`], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS: DOCS_PHP,
      ENTRADA: JSON.stringify({ usuario: 1, ...entrada }),
    },
  });
  if (r.status !== 0) throw new Error(`PHP ${script}: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    id?: number;
    ref?: string;
    error?: string;
  };
};

// ------------------------------------------------- las facturas en borrador, en la copia PHP
volcar('mercaboy');
cargar(COPIA_PHP);
const PROVEEDOR = 136;
// Proveedor 136 no responsable de IVA (3, con plantillas tipo 3) y sin retenciones propias.
mysql(
  COPIA_PHP,
  `UPDATE llx_societe_extrafields SET clasificacion_tributaria = 3 WHERE fk_object = ${PROVEEDOR};
   UPDATE llx_societe SET ape = '1011' WHERE rowid = ${PROVEEDOR};
   UPDATE llx_societe_ciiu SET codigo = '1011' WHERE fk_soc = ${PROVEEDOR};
   INSERT INTO llx_facturacione_config_cuenta_cobro
     (prefijo, resolucion, tipo_factura, de, a, fecha_desde, fecha_hasta, date_creation, estado) VALUES
     ('DS', 18760000001, 1, 1, 100, '2026-01-01', '2027-12-31', NOW(), 1),
     ('DSB', 18760000002, 1, 50, 51, '2026-01-01', '2027-12-31', NOW(), 1);
   INSERT INTO llx_facturacione_config_creditnote_cuenta_cobro
     (prefijo, resolucion, tipo_factura, de, a, fecha_desde, fecha_hasta, date_creation, estado) VALUES
     ('NAS', 18760000010, 1, 1, 100, '2026-01-01', '2027-12-31', NOW(), 1);
   -- Mercaboy no tiene plantillas de documento soporte (tipo 3) con IVA: las de compra (tipo 1)
   -- de no responsables y responsables de IVA se copian como tipo 3 en las plantillas que no tienen.
   INSERT INTO llx_integros_plantillas_contables_cuentas
     (fk_plantilla, tipo_doc, tipo_contribuyente, forma_pago, cuenta, naturaleza, fk_grupo_cuenta_override)
     SELECT c.fk_plantilla, 3, c.tipo_contribuyente, c.forma_pago, c.cuenta, c.naturaleza, c.fk_grupo_cuenta_override
       FROM llx_integros_plantillas_contables_cuentas c
      WHERE c.tipo_doc = 1 AND c.tipo_contribuyente IN (2, 3)
        AND NOT EXISTS (SELECT 1 FROM llx_integros_plantillas_contables_cuentas x
                         WHERE x.fk_plantilla = c.fk_plantilla AND x.tipo_doc = 3
                           AND x.tipo_contribuyente = c.tipo_contribuyente);
   -- Ni tipo 12 (nota de ajuste): se siembran como las de nota crédito (tipo 5).
   INSERT INTO llx_integros_plantillas_contables_cuentas
     (fk_plantilla, tipo_doc, tipo_contribuyente, forma_pago, cuenta, naturaleza, fk_grupo_cuenta_override)
     SELECT c.fk_plantilla, 12, c.tipo_contribuyente, c.forma_pago, c.cuenta, c.naturaleza, c.fk_grupo_cuenta_override
       FROM llx_integros_plantillas_contables_cuentas c
      WHERE c.tipo_doc = 5
        AND NOT EXISTS (SELECT 1 FROM llx_integros_plantillas_contables_cuentas x
                         WHERE x.fk_plantilla = c.fk_plantilla AND x.tipo_doc = 12
                           AND x.tipo_contribuyente = c.tipo_contribuyente);
   INSERT INTO llx_const (name, entity, value, type, visible) VALUES ('GENERAR_JSON_SP', 1, 'SP', 'chaine', 0)
     ON DUPLICATE KEY UPDATE value = 'SP'`,
);
const resoluciones = new Map(
  mysql(COPIA_PHP, 'SELECT prefijo, rowid FROM llx_facturacione_config_cuenta_cobro')
    .split('\n')
    .map((l) => l.split('\t'))
    .map(([p, id]) => [p!, Number(id)]),
);
const NAS = Number(
  mysql(
    COPIA_PHP,
    "SELECT rowid FROM llx_facturacione_config_creditnote_cuenta_cobro WHERE prefijo = 'NAS'",
  ),
);
const activo = 0;

const crear = (proveedor: number, refProveedor: string) => {
  const r = phpJson('facturas-proveedor-copia.php', {
    op: 'crear',
    proveedor,
    refProveedor,
    etiqueta: '',
    fecha: '2026-12-02',
    notaPublica: '',
    notaPrivada: '',
    condicionPago: '',
    modoPago: '',
    cuenta: 0,
  });
  if (!r.ok) throw new Error(`Crear ${refProveedor}: ${r.error ?? ''}`);
  mysql(
    COPIA_PHP,
    `UPDATE llx_facture_fourn_extrafields SET cuenta_cobro = 1 WHERE fk_object = ${r.id!}`,
  );
  return r.id!;
};
const linea = (id: number, datos: Record<string, unknown>) => {
  const r = phpJson('facturas-proveedor-copia.php', { op: 'linea', id, ...datos });
  if (!r.ok) throw new Error(`Línea de ${id}: ${r.error ?? ''}`);
};

// Productos que se pueden cargar en un documento soporte de un no responsable de IVA (su plantilla
// tiene cuenta de IVA para el tipo de documento 3): se prueban en un borrador aparte.
const candidatos = mysql(
  COPIA_PHP,
  `SELECT DISTINCT p.rowid, p.tva_tx FROM llx_product_fournisseur_price pfp JOIN llx_product p ON p.rowid = pfp.fk_product
    WHERE pfp.fk_soc = ${PROVEEDOR} AND p.tobuy = 1 AND p.fk_product_type = 0 ORDER BY p.rowid`,
)
  .split('\n')
  .map((l) => l.split('\t'))
  .map(([id, iva]) => ({ id: Number(id), iva: String(Number(iva)) }));
const prueba = crear(PROVEEDOR, 'DS-PRUEBA');
const usables = candidatos.filter(
  (c) =>
    phpJson('facturas-proveedor-copia.php', {
      op: 'linea',
      id: prueba,
      producto: c.id,
      cantidad: '1',
      precio: '1000',
      iva: c.iva,
    }).ok,
);
if (usables.length < 2)
  throw new Error('El proveedor no tiene dos productos con plantilla para el documento soporte.');
const [{ id: productoA, iva: ivaA }, { id: productoC, iva: ivaC }] = usables as [
  { id: number; iva: string },
  { id: number; iva: string },
];

// Cuatro documentos soporte validados en integros (con la resolución DS).
const soportes: number[] = [];
for (const [i, l] of [
  [{ producto: productoA, cantidad: '10', precio: '5256', iva: ivaA }],
  [{ producto: productoC, cantidad: '3', precio: '8403.36', iva: ivaC, descuento: '10' }],
  [
    { producto: productoA, cantidad: '2', precio: '5256', iva: ivaA },
    { producto: productoC, cantidad: '1', precio: '8403.36', iva: ivaC },
  ],
  [{ producto: productoA, cantidad: '4', precio: '5256', iva: ivaA }],
].entries()) {
  const id = crear(PROVEEDOR, `DS-${i + 1}`);
  for (const x of l) linea(id, x);
  const v = phpJson('validar-factura-proveedor-copia.php', {
    id,
    resolucion: resoluciones.get('DS'),
  });
  if (!v.ok) throw new Error(`Validar DS-${i + 1} en integros: ${v.error ?? ''}`);
  soportes.push(id);
}
// Sus notas de ajuste en borrador: "Crear nota crédito" de integros con todas las líneas, marcada
// como cuenta de cobro (el usuario marca el extracampo en el formulario).
const notaAjuste = (origen: number, refProveedor: string) => {
  const r = phpJson('facturas-proveedor-copia.php', {
    op: 'notacredito',
    proveedor: PROVEEDOR,
    refProveedor,
    etiqueta: '',
    fecha: '2026-12-05',
    notaPublica: '',
    notaPrivada: '',
    condicionPago: '',
    modoPago: '',
    cuenta: 0,
    origen,
    conLineas: true,
  });
  if (!r.ok) throw new Error(`Nota ${refProveedor}: ${r.error ?? ''}`);
  mysql(
    COPIA_PHP,
    `UPDATE llx_facture_fourn_extrafields SET cuenta_cobro = 1 WHERE fk_object = ${r.id!}`,
  );
  return r.id!;
};
const f1 = notaAjuste(soportes[0]!, 'NA-1');
const f2 = notaAjuste(soportes[1]!, 'NA-2');
const f3 = notaAjuste(soportes[2]!, 'NA-3');

// La copia ERP parte de la misma base, con los mismos borradores.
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
  'sql/2026-12-06_documento-soporte.sql',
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
const repoValidacion = new FacturasProveedorValidacionRepositorio();
const periodos = new PeriodosCerradosService(
  new BloqueosPeriodosRepositorio(dbErp),
  constantes,
  transacciones,
);
const repoEdicion = new FacturasProveedorEdicionRepositorio();
const alcances = new AlcanceComprasService(constantes, almacenes);
const documentos = new DocumentosService(
  new DocumentosRepositorio(dbErp),
  transacciones,
  constantes,
  config,
  reloj,
);
const edicion = new FacturasProveedorEdicionService(
  repoEdicion,
  new FacturasProveedorRepositorio(dbErp),
  new OrdenesCompraRepositorio(dbErp),
  transacciones,
  constantes,
  alcances,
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
const dian = new TransaccionesDianService(
  new TransaccionesDianRepositorio(new ConsultasPdoLegado(dbErpServicios as never)),
  transacciones,
);
const servicio = new FacturasProveedorValidacionService(
  repoValidacion,
  repoEdicion,
  new FacturasProveedorRepositorio(dbErp),
  new EfectosValidacionCompraService(repoValidacion),
  new RetencionesCompraService(new RetencionesCompraRepositorio(), constantes),
  new AsientoCompraService(new AsientoCompraRepositorio(), periodos),
  transacciones,
  constantes,
  alcances,
  periodos,
  documentos,
  reloj,
  egresos,
  edicion,
  new DocumentoSoporteService(new DocumentoSoporteRepositorio(dbErp), reloj),
  dian,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

// ---------------------------------------------------------------------------------- estado
const RELOJ = [
  'tms',
  'datec',
  'date_valid',
  'fecha_ingreso',
  'date_modification',
  'date_creation',
  'date_lim_reglement',
];
const PROV = /PROV\d+/g;
const sinReloj = (f: Record<string, unknown>) => {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f))
    r[k] =
      RELOJ.includes(k) && v !== null
        ? 'fecha'
        : typeof v === 'string'
          ? v.replace(PROV, 'PROVn')
          : v;
  return r;
};
const facturas = [f1, f2, f3];
/**
 * Corrección de la etapa 2b (docs/pendientes-equipo.md): erp-node guarda reteICA y reteIVA de la
 * cabecera a 2 decimales, y así el total neto; se comparan ambos lados a 2 decimales.
 */
const A_2_DECIMALES = ['reteica', 'reteiva', 'retefuente', 'total_ttc', 'multicurrency_total_ttc'];
const redondear2 = (f: Record<string, unknown>) => {
  for (const c of A_2_DECIMALES)
    if (f[c] !== null && f[c] !== undefined)
      f[c] = (Math.round(Number(f[c]) * 100) / 100).toFixed(2);
  return f;
};
const productos = [productoA, productoC];
const maximos = async (db: Pool) => {
  const m = async (tabla: string, col = 'rowid') =>
    Number((await q(db, `SELECT COALESCE(MAX(${col}), 0) AS m FROM ${tabla}`))[0]!.m);
  return {
    ev: await m('llx_actioncomm', 'id'),
    log: await m('llx_product_fournisseur_price_log'),
    prop: await m('llx_integros_productos_precios'),
    ewm: await m('llx_ewm_bodega_inicial'),
  };
};
type Desde = Awaited<ReturnType<typeof maximos>>;
const estado = async (db: Pool, d: Desde) => {
  const indice = (v: unknown) => facturas.indexOf(Number(v));
  const sinId = (filas: Filas, ...quitar: string[]) =>
    filas.map((f) => {
      const r = { ...f };
      for (const k of quitar) delete r[k];
      return sinReloj(r);
    });
  return {
    facturas: (
      await q(db, 'SELECT * FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid', [facturas])
    ).map(({ rowid: r, ...resto }) => redondear2({ factura: indice(r), ...sinReloj(resto) })),
    extras: (
      await q(
        db,
        'SELECT * FROM llx_facture_fourn_extrafields WHERE fk_object IN (?) ORDER BY fk_object',
        [facturas],
      )
    ).map(({ rowid: _r, fk_object: f, ...resto }) =>
      redondear2({ factura: indice(f), ...sinReloj(resto) }),
    ),
    lineas: sinId(
      await q(
        db,
        `SELECT d.*, e.* FROM llx_facture_fourn_det d
         LEFT JOIN llx_facture_fourn_det_extrafields e ON e.fk_object = d.rowid
         WHERE d.fk_facture_fourn IN (?) ORDER BY d.fk_facture_fourn, d.rang, d.rowid`,
        [facturas],
      ),
      'rowid',
      'fk_object',
    ),
    preciosProveedor: sinId(
      await q(
        db,
        `SELECT p.*, e.* FROM llx_product_fournisseur_price p
         LEFT JOIN llx_product_fournisseur_price_extrafields e ON e.fk_object = p.rowid
         WHERE p.fk_product IN (?) ORDER BY p.fk_product, p.fk_soc, p.ref_fourn, p.quantity`,
        [productos],
      ),
      'rowid',
      'fk_object',
    ),
    historialPrecios: sinId(
      await q(
        db,
        `SELECT p.fk_product, p.ref_fourn, l.* FROM llx_product_fournisseur_price_log l
         JOIN llx_product_fournisseur_price p ON p.rowid = l.fk_product_fournisseur
         WHERE l.rowid > ? ORDER BY l.rowid`,
        [d.log],
      ),
      'rowid',
      'fk_product_fournisseur',
    ),
    productos: sinId(
      await q(
        db,
        `SELECT p.rowid AS producto, p.cost_price, p.pmp, p.price_ttc, e.* FROM llx_product p
         LEFT JOIN llx_product_extrafields e ON e.fk_object = p.rowid WHERE p.rowid IN (?) ORDER BY p.rowid`,
        [productos],
      ),
      'rowid',
    ),
    propuestas: sinId(
      await q(
        db,
        `SELECT * FROM llx_integros_productos_precios
         WHERE rowid > ? OR (id_producto IN (?) AND estado = 4) ORDER BY rowid`,
        [d.prop, productos],
      ),
      'rowid',
    ).map((f) => ({ ...f, fk_facture_fourn: indice(f.fk_facture_fourn) })),
    ewm: sinId(
      await q(db, 'SELECT * FROM llx_ewm_bodega_inicial WHERE rowid > ? ORDER BY rowid', [d.ewm]),
      'rowid',
    ).map((f) => ({ ...f, factura_id: indice(f.factura_id) })),
    activos: activo
      ? await q(db, 'SELECT rowid, estado FROM llx_integros_activosfijos WHERE rowid = ?', [activo])
      : [],
    asientos: sinId(
      await q(
        db,
        `SELECT * FROM llx_integros_accounting_bookkeeping
         WHERE doc_type = 'credit_note_supplier' AND piece_num IN (?)
         ORDER BY piece_num, numero_compte, sens, fk_centro_costos, debit, credit`,
        [facturas],
      ),
      'rowid',
      // Corrige integros: la ficha le pasa el modo de pago como descripción (queda vacía o con el id).
      'label_operation',
    ).map((f) => ({ ...f, piece_num: indice(f.piece_num), fk_doc: indice(f.fk_doc) })),
    dian: (
      await q(
        db,
        `SELECT * FROM llx_facturacione_config_cuenta_cobro_transaccion_dian
          WHERE fk_factura IN (?) ORDER BY fk_factura`,
        [facturas],
      )
    ).map(
      ({
        rowid: _r,
        fk_factura: f,
        json_dian: j,
        cufe: _c,
        qr: _q,
        remission_d: _d,
        remission_h: _h,
        date_creation: _dc,
        tms: _t,
        ...resto
      }) => {
        // Sin lo que depende de la hora (CUDS, QR, fecha y hora de emisión: erp-node usa la de
        // Bogotá; integros, la de MySQL en UTC).
        const json = (typeof j === 'string' ? JSON.parse(j) : j) as {
          dataFactura?: Record<string, unknown>;
        } | null;
        const d = json?.dataFactura ? { ...json.dataFactura } : null;
        if (d) for (const k of ['cude', 'qr', 'date', 'time']) delete d[k];
        return { factura: indice(f), ...resto, json: d };
      },
    ),
    consecutivos: (
      await q(
        db,
        `SELECT fk_config_resolution, fk_facture, consecutivo, estado
           FROM llx_facturacione_resolucion_cuenta_cobro_dian WHERE fk_facture IN (?) ORDER BY fk_facture`,
        [facturas],
      )
    ).map(({ fk_facture: f, ...resto }) => ({ factura: indice(f), ...resto })),
    eventos: (
      await q(
        db,
        `SELECT code, label, note, fk_soc, fk_user_author, fk_user_action, elementtype, fk_element, percent
         FROM llx_actioncomm WHERE id > ? ORDER BY id`,
        [d.ev],
      )
    ).map(({ fk_element: f, ...resto }) => ({ factura: indice(f), ...sinReloj(resto) })),
  };
};

interface Op {
  nombre: string;
  factura: number;
  resolucion: string;
  /** Escenario aplicado a las dos copias antes de validar. */
  sql?: string;
  /** Escenario aplicado solo a la copia de erp-node. */
  soloErp?: string;
  esperada?: string;
}
const OPS: Op[] = [
  { nombre: 'A1: nota de ajuste total de DS1 (NAS)', factura: 0, resolucion: 'NAS' },
  { nombre: 'A1 otra vez (ya validada)', factura: 0, resolucion: 'NAS' },
  { nombre: 'A2: nota de ajuste de DS2 (con descuento)', factura: 1, resolucion: 'NAS' },
  {
    nombre: 'A3: erp-node sin plantillas tipo 12 (usa las de nota crédito y avisa)',
    factura: 2,
    resolucion: 'NAS',
    soloErp: 'DELETE FROM llx_integros_plantillas_contables_cuentas WHERE tipo_doc = 12',
  },
];

console.log(
  `Documentos soporte ${soportes.join(', ')} · proveedor ${PROVEEDOR} · productos A ${productoA} (IVA ${ivaA}) y C ${productoC} (IVA ${ivaC}) · documentos ${facturas.join(', ')} · resoluciones ${[...resoluciones].map(([p, i]) => `${p}#${i}`).join(', ')}`,
);
let diferencias = 0;
let ewmPhp = 0;
let ewmErp = 0;
const desdeInicial = { php: await maximos(dbPhp), erp: await maximos(dbErpPool) };
for (const o of OPS) {
  const id = facturas[o.factura]!;
  if (o.sql) {
    mysql(COPIA_PHP, o.sql);
    mysql(COPIA_ERP, o.sql);
  }
  if (o.soloErp) mysql(COPIA_ERP, o.soloErp);
  const idResolucion = o.resolucion === 'NAS' ? NAS : resoluciones.get(o.resolucion)!;
  const p = phpJson('validar-factura-proveedor-copia.php', { id, resolucion: idResolucion });
  const rp = p.ok ? `aceptada ${p.ref ?? ''}` : `rechazada: ${p.error ?? ''}`;
  let re: string;
  try {
    const r = await servicio.validar(admin, id, todo, { resolucion: idResolucion });
    re = `aceptada ${r.ref}`;
    if (r.avisos.length > 0) console.log(`    avisos ERP: ${r.avisos.join(' ')}`);
    if (r.dian && !r.dian.listo) console.log(`    DIAN ERP: ${r.dian.mensaje}`);
  } catch (e) {
    re = `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String((e as { cause?: unknown }).cause ?? e)}`;
  }
  const sp = await estado(dbPhp, desdeInicial.php);
  const se = await estado(dbErpPool, desdeInicial.erp);
  const respuesta =
    rp.startsWith('aceptada') === re.startsWith('aceptada') &&
    (!rp.startsWith('aceptada') || rp === re);
  // EWM: integros registra las notas en la bodega inicial; erp-node no (la nota no es un ingreso de
  // mercancía; diferencia esperada de las notas crédito, etapa NC2).
  ewmPhp = sp.ewm.length;
  ewmErp = se.ewm.length;
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => k !== 'ewm' && JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  if (respuesta && distintos.length === 0) {
    console.log(`  igual      ${o.nombre}: ${re}${rp === re ? '' : ` (PHP ${rp})`}`);
  } else {
    if (o.esperada) console.log(`  ESPERADA   ${o.nombre}: PHP ${rp} · ERP ${re} — ${o.esperada}`);
    else {
      diferencias++;
      console.log(`  DIFERENCIA ${o.nombre}: PHP ${rp} · ERP ${re}`);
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
  `  ESPERADA   EWM: integros registró ${ewmPhp} filas de las notas en la bodega inicial; erp-node ${ewmErp} (la nota no es un ingreso de mercancía)`,
);

// Solo erp-node: la nota de un documento soporte creada en erp-node es su nota de ajuste.
try {
  const n = await edicion.crearNotaCredito(
    admin,
    {
      idOrigen: soportes[3],
      refProveedor: 'NA-4',
      fecha: '2026-12-05',
      lineas: [
        {
          idLinea: Number(
            mysql(
              COPIA_ERP,
              `SELECT rowid FROM llx_facture_fourn_det WHERE fk_facture_fourn = ${soportes[3]!} LIMIT 1`,
            ),
          ),
          cantidad: '1',
        },
      ],
    },
    todo,
  );
  const marca = mysql(
    COPIA_ERP,
    `SELECT CONCAT(f.type, '/', IFNULL(e.cuenta_cobro, 'NULL')) FROM llx_facture_fourn f
       LEFT JOIN llx_facture_fourn_extrafields e ON e.fk_object = f.rowid WHERE f.rowid = ${n.id}`,
  );
  if (marca === '2/1')
    console.log(`  igual      A4: nota ${n.ref} creada en erp-node: type 2 con cuenta_cobro 1`);
  else {
    diferencias++;
    console.log(`  DIFERENCIA A4: la nota creada en erp-node quedó ${marca} (se esperaba 2/1)`);
  }
  try {
    await edicion.anularConNotaCredito(admin, soportes[3]!, todo);
    diferencias++;
    console.log('  DIFERENCIA A5: "Anular" un documento soporte no debía crear la nota');
  } catch (e) {
    console.log(
      `  igual      A5: "Anular" un documento soporte: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`,
    );
  }
} catch (e) {
  diferencias++;
  console.log(
    `  DIFERENCIA A4: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`,
  );
}
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
