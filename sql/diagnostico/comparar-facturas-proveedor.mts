/**
 * Comparador de facturas de proveedor etapas 2a y 2b (crear el borrador desde una orden de compra,
 * cambiar la cabecera, eliminar; agregar, cambiar y quitar líneas y recalcular retefuente, reteIVA
 * y reteICA): integros (php/facturas-proveedor-copia.php, una operación por
 * proceso, con las llamadas de custom/integros/fourn/card.php) contra erp-node
 * (FacturasProveedorEdicionService), cada uno en su COPIA de mercaboy con la misma orden: pedida,
 * con 40 de 100 recibidos en la línea A y la línea B (2.5) sin recibir. Tras cada operación
 * compara las facturas (sin reloj), sus líneas, los extrafields de ambas, el vínculo con la orden, los
 * eventos nuevos (código, etiqueta y nota) y las filas de auditoría de integros. Las
 * correcciones (docs/pendientes-equipo.md, facturas de proveedor etapas 2a y 2b) se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-facturas-proveedor.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { readFileSync, rmSync, mkdirSync } = await import('node:fs');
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
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_ffourn_php';
const COPIA_ERP = 'mercaboy_prueba_ffourn_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-ffourn-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-ffourn-erp');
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
const volcado = join(tmpdir(), `ffourn-${process.pid}.sql`);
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

// ------------------------------------------- la orden, con el banco de órdenes, en la copia PHP
volcar('mercaboy');
cargar(COPIA_PHP);
const scriptLinea = readFileSync('sql/2026-12-04_ordenes-compra-linea.sql', 'utf8')
  .split('\n')
  .filter((l) => !l.startsWith('GRANT'))
  .join('\n');
mysql(COPIA_PHP, scriptLinea);
const orden = (entrada: Record<string, unknown>) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/ordenes-compra-copia.php'], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS: DOCS_PHP,
      ENTRADA: JSON.stringify({ usuario: 1, ...entrada }),
    },
  });
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    id?: number;
    error?: string;
  };
  if (r.status !== 0 || !s.ok)
    throw new Error(`Orden ${String(entrada.op)}: ${s.error ?? r.stderr.toString()}`);
  return s;
};
const [proveedor, productoA] = mysql(
  COPIA_PHP,
  `SELECT pfp.fk_soc, pfp.fk_product FROM llx_product_fournisseur_price pfp JOIN llx_product p ON p.rowid = pfp.fk_product
   WHERE pfp.fk_soc = 136 AND p.tobuy = 1 AND p.fk_product_type = 0 AND pfp.quantity BETWEEN 2 AND 100 ORDER BY pfp.rowid LIMIT 1`,
)
  .split('\t')
  .map(Number);
const productoB = Number(
  mysql(
    COPIA_PHP,
    `SELECT pfp.fk_product FROM llx_product_fournisseur_price pfp JOIN llx_product p ON p.rowid = pfp.fk_product
     WHERE pfp.fk_soc = 136 AND p.tobuy = 1 AND p.fk_product_type = 0 AND pfp.quantity BETWEEN 2 AND 100 ORDER BY pfp.rowid LIMIT 1, 1`,
  ),
);
const productoC = Number(
  mysql(
    COPIA_PHP,
    `SELECT pfp.fk_product FROM llx_product_fournisseur_price pfp JOIN llx_product p ON p.rowid = pfp.fk_product
     WHERE pfp.fk_soc = 136 AND p.tobuy = 1 AND p.fk_product_type = 0 AND p.rowid NOT IN (${productoA}, ${productoB})
     ORDER BY pfp.rowid LIMIT 1`,
  ),
);
const ivaDe = (producto: number) =>
  String(Number(mysql(COPIA_PHP, `SELECT tva_tx FROM llx_product WHERE rowid = ${producto}`)));
const ivaA = ivaDe(productoA);
const ivaC = ivaDe(productoC);
const bodega = Number(
  mysql(
    COPIA_PHP,
    `SELECT MIN(e.rowid) FROM llx_entrepot e WHERE e.statut = 1 AND (e.fk_parent IS NULL OR e.fk_parent = 0)
       AND NOT EXISTS (SELECT 1 FROM llx_entrepot h WHERE h.fk_parent = e.rowid AND h.statut = 1)`,
  ),
);
const idOrden = orden({
  op: 'crear',
  proveedor,
  refProveedor: 'COT-F1',
  almacen: bodega,
}).id!;
orden({ op: 'linea', id: idOrden, producto: productoA, cantidad: '100' });
orden({
  op: 'linea',
  id: idOrden,
  producto: productoB,
  cantidad: '2.5',
  precio: '12345.67',
  descuento: '10',
});
orden({ op: 'validar', id: idOrden });
orden({ op: 'aprobar', id: idOrden });
orden({ op: 'pedir', id: idOrden, fecha: '2026-12-03', metodo: 4 });
const [lineaA, lineaB] = mysql(
  COPIA_PHP,
  `SELECT rowid FROM llx_commande_fournisseurdet WHERE fk_commande = ${idOrden} ORDER BY rang, rowid`,
)
  .split('\n')
  .map(Number);
orden({
  op: 'recibir',
  id: idOrden,
  lineas: [{ linea: lineaA, cantidad: '40', almacen: bodega }],
  cerrar: true,
});
// La copia ERP parte de la misma base, con la orden ya recibida en parte.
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
// Los servicios de erp-node corren con los permisos de producción (erp_node + scripts nuevos).
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-04_ordenes-compra-linea.sql',
  'sql/2026-12-04_ordenes-compra-escrituras.sql',
  'sql/2026-12-05_facturas-proveedor-borrador.sql',
  'sql/2026-12-05_facturas-proveedor-lineas.sql',
]);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

const desdeEvento = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(id), 0) AS m FROM llx_actioncomm'))[0]!.m,
);
const desdeAuditoria = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
);

// ------------------------------------------------------------------------------ operaciones
interface Op {
  nombre: string;
  op:
    | 'crear'
    | 'ref'
    | 'etiqueta'
    | 'fecha'
    | 'vencimiento'
    | 'condicion'
    | 'modo'
    | 'cuenta'
    | 'ciiu';
  /** Índice de la factura (en el orden en que se crearon). */
  factura?: number;
  datos?: Record<string, unknown>;
  esperada?: string;
}
type OpLinea = 'linea' | 'editarlinea' | 'quitarlinea' | 'retenciones' | 'escenario';
type OpCualquiera = Omit<Op, 'op'> & { op: Op['op'] | 'notas' | 'borrar' | OpLinea };
const cabecera = {
  etiqueta: 'Compra de diciembre',
  fecha: '2026-12-01',
  condicionPago: 3,
  modoPago: 2,
  cuenta: 1,
  notaPublica: 'Entregar en bodega',
  notaPrivada: 'Revisar precios',
};
/** Correcciones de la etapa 2b (docs/pendientes-equipo.md). */
const REDONDEO =
  'erp-node guarda reteICA/reteIVA de la cabecera a 2 decimales (integros sin redondear: 217,5984), y así el total y la auditoría';
const ARRASTRA = `arrastra lo anterior: ${REDONDEO}; pu_ttc actualizado en las líneas editadas`;
const OPS: OpCualquiera[] = [
  {
    nombre: 'crear desde la orden (40 de A, 2.5 de B)',
    op: 'crear',
    datos: {
      ...cabecera,
      refProveedor: 'FV-100',
      lineas: [
        { idLinea: lineaA, cantidad: '40' },
        { idLinea: lineaB, cantidad: '2.5' },
      ],
    },
  },
  { nombre: 'ref. del proveedor', op: 'ref', factura: 0, datos: { valor: 'FV-101' } },
  { nombre: 'etiqueta', op: 'etiqueta', factura: 0, datos: { valor: 'Compra diciembre (2)' } },
  {
    nombre: 'fecha (recalcula el vencimiento a fin de mes)',
    op: 'fecha',
    factura: 0,
    datos: { valor: '2026-11-15' },
  },
  { nombre: 'condición de pago (30 días)', op: 'condicion', factura: 0, datos: { valor: 2 } },
  { nombre: 'modo de pago', op: 'modo', factura: 0, datos: { valor: 7 } },
  { nombre: 'cuenta', op: 'cuenta', factura: 0, datos: { valor: 2 } },
  {
    nombre: 'notas',
    op: 'notas',
    factura: 0,
    datos: { publica: 'Nota pública nueva', privada: '' },
  },
  { nombre: 'vencimiento', op: 'vencimiento', factura: 0, datos: { valor: '2027-01-20' } },
  {
    nombre: 'segunda factura (60 de A)',
    op: 'crear',
    datos: {
      ...cabecera,
      refProveedor: 'FV-200',
      condicionPago: null,
      modoPago: null,
      cuenta: null,
      lineas: [{ idLinea: lineaA, cantidad: '60' }],
    },
  },
  {
    nombre: 'tercera con la ref. repetida',
    op: 'crear',
    datos: {
      ...cabecera,
      refProveedor: 'FV-101',
      lineas: [{ idLinea: lineaB, cantidad: '1' }],
    },
  },
  {
    nombre: 'ref. de la otra factura',
    op: 'ref',
    factura: 1,
    datos: { valor: 'FV-101' },
  },
  {
    nombre: 'ref. vacía',
    op: 'ref',
    factura: 1,
    datos: { valor: '' },
    esperada: 'integros la deja vacía; erp-node exige la ref. del proveedor',
  },
  {
    nombre: 'eliminar la segunda',
    op: 'borrar',
    factura: 1,
    esperada:
      'sigue del paso anterior: en integros quedó sin ref., así que la auditoría no la lista',
  },
  { nombre: 'eliminar la primera', op: 'borrar', factura: 0 },
  // ------------------------------------------------ etapa 2b: crear sin orden
  {
    nombre: 'crear sin orden',
    op: 'crear',
    datos: {
      ...cabecera,
      proveedor,
      refProveedor: 'FV-400',
      condicionPago: 2,
      modoPago: 7,
      cuenta: 2,
    },
  },
  {
    nombre: 'crear sin orden, sin condición ni modo de pago y con vencimiento',
    op: 'crear',
    datos: {
      ...cabecera,
      proveedor,
      refProveedor: 'FV-401',
      etiqueta: '',
      notaPublica: '',
      notaPrivada: '',
      condicionPago: null,
      modoPago: null,
      cuenta: null,
      vencimiento: '2027-02-15',
    },
  },
  {
    nombre: 'crear sin orden con la ref. repetida',
    op: 'crear',
    datos: { ...cabecera, proveedor, refProveedor: 'FV-400' },
  },
  {
    nombre: 'agregar un producto a la factura sin orden',
    op: 'linea',
    factura: -2,
    datos: { producto: productoA, cantidad: '12', precio: '5256', iva: ivaA },
  },
  {
    nombre: 'cambiar la etiqueta de la factura sin orden',
    op: 'etiqueta',
    factura: -1,
    datos: { valor: 'Sin orden' },
  },
  { nombre: 'eliminar la factura sin orden', op: 'borrar', factura: -1 },
  // ------------------------------------------------ etapa 2b: líneas y retenciones
  {
    // La plantilla contable de los productos retiene en la fuente e ICA a la clasificación 2 y
    // reteIVA a la 5 (más abajo).
    nombre: 'escenario: proveedor clasificación 2 con retefuente, reteICA y reteIVA (15 %)',
    op: 'escenario',
    datos: {
      // CIIU 1011 (agrupación 101, ICA 4,14 por mil) y sin base mínima, para que el ICA retenga.
      sql: `UPDATE llx_societe_extrafields SET clasificacion_tributaria = 2, retefuente = 1, reteica = 1,
              reteiva = 1, fk_reteiva = 3
            WHERE fk_object = ${proveedor};
            UPDATE llx_societe SET ape = '1011' WHERE rowid = ${proveedor};
            UPDATE llx_societe_ciiu SET codigo = '1011' WHERE fk_soc = ${proveedor};
            UPDATE llx_c_actividad_economica_ica SET base_imponible = 0
            WHERE agrupacion = (SELECT agrupacion FROM llx_c_codigos_ciiu WHERE codigo = '1011')`,
    },
  },
  {
    nombre: 'factura para las líneas (10 de A)',
    op: 'crear',
    datos: {
      ...cabecera,
      refProveedor: 'FV-300',
      lineas: [{ idLinea: lineaA, cantidad: '10' }],
    },
  },
  {
    nombre: 'retenciones sin cambiar nada',
    op: 'retenciones',
    factura: -1,
    esperada: REDONDEO,
  },
  {
    nombre: 'agregar producto C (300 × 8.403,36: ajuste al TTC entero)',
    op: 'linea',
    factura: -1,
    datos: { producto: productoC, cantidad: '300', precio: '8403.36', iva: ivaC },
    esperada: REDONDEO,
  },
  {
    nombre: 'agregar producto A con descuento y texto adicional',
    op: 'linea',
    factura: -1,
    datos: {
      producto: productoA,
      cantidad: '120',
      precio: '9337.07',
      descuento: '10',
      iva: ivaA,
      descripcion: 'Lote de diciembre',
    },
    esperada: REDONDEO,
  },
  {
    nombre: 'IVA que no va con la plantilla',
    op: 'linea',
    factura: -1,
    datos: { producto: productoA, cantidad: '1', precio: '100', iva: ivaA === '5' ? '19' : '5' },
    esperada: REDONDEO,
  },
  {
    nombre: 'agregar línea libre (servicio)',
    op: 'linea',
    factura: -1,
    datos: { tipo: 1, cantidad: '1', precio: '250000', iva: '19', descripcion: 'Transporte' },
    esperada: `${REDONDEO}; además erp-node recalcula las retenciones con una línea libre (integros no)`,
  },
  {
    nombre: 'cambiar la cantidad de la línea 2',
    op: 'editarlinea',
    factura: -1,
    datos: { linea: 2, cantidad: '20' },
    esperada: `${REDONDEO}; además erp-node actualiza el precio con IVA (pu_ttc), integros deja el de antes`,
  },
  {
    nombre: 'cambiar precio y descuento de la línea 3',
    op: 'editarlinea',
    factura: -1,
    datos: { linea: 3, precio: '9000', descuento: '5' },
    esperada: `${REDONDEO}; además erp-node actualiza el precio con IVA (pu_ttc), integros deja el de antes`,
  },
  {
    nombre: 'quitar la línea 1',
    op: 'quitarlinea',
    factura: -1,
    datos: { linea: 1 },
    esperada: ARRASTRA,
  },
  {
    nombre: 'recalcular retenciones',
    op: 'retenciones',
    factura: -1,
    esperada: ARRASTRA,
  },
  {
    nombre: 'escenario: proveedor clasificación 5 (reteIVA)',
    op: 'escenario',
    datos: {
      sql: `UPDATE llx_societe_extrafields SET clasificacion_tributaria = 5 WHERE fk_object = ${proveedor}`,
    },
    esperada: ARRASTRA,
  },
  {
    nombre: 'recalcular retenciones (reteIVA)',
    op: 'retenciones',
    factura: -1,
    esperada: ARRASTRA,
  },
  {
    nombre: 'escenario: proveedor sin clasificación tributaria',
    op: 'escenario',
    datos: {
      sql: `UPDATE llx_societe_extrafields SET clasificacion_tributaria = NULL WHERE fk_object = ${proveedor}`,
    },
    esperada: ARRASTRA,
  },
  {
    nombre: 'recalcular retenciones sin clasificación',
    op: 'retenciones',
    factura: -1,
    esperada: ARRASTRA,
  },
  {
    nombre: 'quitar una línea sin clasificación (se deshace)',
    op: 'quitarlinea',
    factura: -1,
    datos: { linea: 1 },
    esperada: ARRASTRA,
  },
  // ------------------------------------------------ etapa 2b: CIIU aplicado
  {
    // Segundo CIIU del proveedor: 5611 (servicios, ICA 13,8 por mil, sin base mínima).
    nombre: 'escenario: proveedor clasificación 2 con un segundo CIIU (5611)',
    op: 'escenario',
    datos: {
      sql: `UPDATE llx_societe_extrafields SET clasificacion_tributaria = 2 WHERE fk_object = ${proveedor};
            INSERT INTO llx_societe_ciiu (fk_soc, codigo, datec) VALUES (${proveedor}, '5611', NOW())`,
    },
    esperada: ARRASTRA,
  },
  {
    nombre: 'CIIU aplicado 5611 (recalcula el reteICA)',
    op: 'ciiu',
    factura: -1,
    datos: { valor: '5611' },
    esperada: ARRASTRA,
  },
  {
    nombre: 'CIIU que el proveedor no tiene',
    op: 'ciiu',
    factura: -1,
    datos: { valor: '4631' },
    esperada: ARRASTRA,
  },
  {
    nombre: 'CIIU aplicado vacío (el principal)',
    op: 'ciiu',
    factura: -1,
    datos: { valor: '' },
    esperada: ARRASTRA,
  },
  {
    nombre: 'CIIU aplicado 1011',
    op: 'ciiu',
    factura: -1,
    datos: { valor: '1011' },
    esperada: ARRASTRA,
  },
  {
    nombre: 'escenario: proveedor sin clasificación tributaria (2)',
    op: 'escenario',
    datos: {
      sql: `UPDATE llx_societe_extrafields SET clasificacion_tributaria = NULL WHERE fk_object = ${proveedor}`,
    },
    esperada: ARRASTRA,
  },
  {
    nombre: 'CIIU aplicado sin clasificación (se deshace)',
    op: 'ciiu',
    factura: -1,
    datos: { valor: '5611' },
    esperada: `${ARRASTRA}; además erp-node no guarda el CIIU si las retenciones fallan (integros lo deja guardado)`,
  },
];

const facturas: Record<'php' | 'erp', number[]> = { php: [], erp: [] };
/** Id de la factura de la operación en un lado (-1: la última creada). */
const factura = (lado: 'php' | 'erp', o: OpCualquiera) => {
  const i = o.factura ?? 0;
  return facturas[lado][i < 0 ? facturas[lado].length + i : i] ?? 0;
};

const php = async (o: OpCualquiera) => {
  const d = o.datos ?? {};
  const entrada: Record<string, unknown> =
    o.op === 'crear'
      ? {
          op: 'crear',
          usuario: 1,
          // Con proveedor: sin orden (action=add sin origin).
          orden: d.proveedor ? undefined : idOrden,
          ...d,
          notaPublica: d.notaPublica,
          notaPrivada: d.notaPrivada,
          condicionPago: d.condicionPago ?? '',
          modoPago: d.modoPago ?? '',
          cuenta: d.cuenta ?? 0,
        }
      : { op: o.op, usuario: 1, id: factura('php', o), ...d };
  if (o.op === 'escenario') {
    mysql(COPIA_PHP, String(d.sql));
    mysql(COPIA_ERP, String(d.sql));
    return 'aceptada';
  }
  if (o.op === 'editarlinea') {
    // La ficha manda todos los campos: lo que no cambia va con el valor guardado.
    const l = (
      await q(
        dbPhp,
        `SELECT qty, pu_ht, remise_percent, tva_tx, description, COALESCE(fk_product, 0) AS producto, product_type, COALESCE(ref, '') AS ref
         FROM llx_facture_fourn_det WHERE fk_facture_fourn = ? ORDER BY rang, rowid LIMIT 1 OFFSET ?`,
        [factura('php', o), Number(d.linea) - 1],
      )
    )[0]!;
    Object.assign(entrada, {
      cantidad: l.qty,
      precio: l.pu_ht,
      descuento: l.remise_percent,
      iva: l.tva_tx,
      descripcion: l.description,
      producto: Number(l.producto),
      tipo: Number(l.product_type),
      refProveedor: l.ref,
      ...d,
    });
  }
  const r = spawnSync('php83', ['sql/diagnostico/php/facturas-proveedor-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, DOCUMENTOS: DOCS_PHP, ENTRADA: JSON.stringify(entrada) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    error?: string;
    id?: number;
  };
  if (o.op === 'crear' && s.ok) facturas.php.push(s.id ?? 0);
  return s.ok ? 'aceptada' : `rechazada: ${s.error ?? ''}`;
};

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
const servicio = new FacturasProveedorEdicionService(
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
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
const CAMPO: Record<string, string> = {
  ref: 'refProveedor',
  etiqueta: 'etiqueta',
  fecha: 'fecha',
  vencimiento: 'vencimiento',
  condicion: 'condicionPago',
  modo: 'modoPago',
  cuenta: 'cuenta',
  ciiu: 'ciiu',
};
const erp = async (o: OpCualquiera) => {
  try {
    const d = o.datos ?? {};
    const id = factura('erp', o);
    const idLinea = async () =>
      Number(
        (
          await q(
            dbErpPool,
            'SELECT rowid FROM llx_facture_fourn_det WHERE fk_facture_fourn = ? ORDER BY rang, rowid LIMIT 1 OFFSET ?',
            [id, Number(d.linea) - 1],
          )
        )[0]?.rowid ?? 0,
      );
    if (o.op === 'escenario') return 'aceptada';
    if (o.op === 'linea') {
      await servicio.agregarLinea(
        admin,
        id,
        {
          idProducto: d.producto ?? null,
          tipo: d.tipo ?? 0,
          cantidad: d.cantidad,
          precio: d.precio,
          descuento: d.descuento ?? '0',
          iva: d.iva,
          descripcion: d.descripcion ?? '',
        },
        todo,
      );
    } else if (o.op === 'editarlinea') {
      const { linea: _l, ...cambios } = d;
      await servicio.editarLinea(admin, id, await idLinea(), cambios, todo);
    } else if (o.op === 'quitarlinea') await servicio.quitarLinea(admin, id, await idLinea(), todo);
    else if (o.op === 'retenciones') await servicio.recalcularRetenciones(admin, id, todo);
    else if (o.op === 'crear' && d.proveedor) {
      const { proveedor: idProveedor, ...cabeceraNueva } = d;
      facturas.erp.push((await servicio.crear(admin, { idProveedor, ...cabeceraNueva }, todo)).id);
    } else if (o.op === 'crear') {
      facturas.erp.push((await servicio.crearDesdeOrden(admin, idOrden, d, todo)).id);
    } else if (o.op === 'notas') {
      await servicio.editarCabecera(
        admin,
        id,
        { notaPublica: d.publica, notaPrivada: d.privada },
        todo,
      );
    } else if (o.op === 'borrar') await servicio.borrar(admin, id, todo);
    else await servicio.editarCabecera(admin, id, { [CAMPO[o.op]!]: d.valor }, todo);
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String((e as { cause?: unknown }).cause ?? e)}`;
  }
};

// ---------------------------------------------------------------------------------- estado
const RELOJ = ['tms', 'datec', 'date_valid', 'date_closing'];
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
const ultimo = async (db: Pool, tabla: string, col: string) =>
  Number((await q(db, `SELECT COALESCE(MAX(${col}), 0) AS m FROM ${tabla}`))[0]!.m);
const estado = async (db: Pool, lado: 'php' | 'erp', desde: { ev: number; au: number }) => {
  const ids = facturas[lado].length ? facturas[lado] : [0];
  const indice = (v: unknown) => facturas[lado].indexOf(Number(v));
  return {
    facturas: (
      await q(db, 'SELECT * FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid', [ids])
    ).map(({ rowid: r, ...resto }) => ({ factura: indice(r), ...sinReloj(resto) })),
    lineas: (
      await q(
        db,
        'SELECT * FROM llx_facture_fourn_det WHERE fk_facture_fourn IN (?) ORDER BY fk_facture_fourn, rang, rowid',
        [ids],
      )
    ).map(({ rowid: _r, fk_facture_fourn: f, ...resto }) => ({
      factura: indice(f),
      ...sinReloj(resto),
    })),
    extrasLineas: (
      await q(
        db,
        `SELECT d.fk_facture_fourn AS factura_id, d.rang AS linea_rang, e.*
         FROM llx_facture_fourn_det_extrafields e JOIN llx_facture_fourn_det d ON d.rowid = e.fk_object
         WHERE d.fk_facture_fourn IN (?) ORDER BY d.fk_facture_fourn, d.rang, d.rowid`,
        [ids],
      )
    ).map(({ rowid: _r, fk_object: _o, factura_id: f, ...resto }) => ({
      factura: indice(f),
      ...sinReloj(resto),
    })),
    extras: (
      await q(
        db,
        'SELECT * FROM llx_facture_fourn_extrafields WHERE fk_object IN (?) ORDER BY fk_object',
        [ids],
      )
    ).map(({ rowid: _r, fk_object: f, ...resto }) => ({ factura: indice(f), ...sinReloj(resto) })),
    vinculos: (
      await q(
        db,
        `SELECT fk_source, sourcetype, fk_target, targettype FROM llx_element_element
         WHERE targettype = 'invoice_supplier' AND fk_target IN (?) ORDER BY fk_target`,
        [ids],
      )
    ).map(({ fk_target: f, ...resto }) => ({ factura: indice(f), ...resto })),
    eventos: (
      await q(
        db,
        `SELECT code, label, note, fk_soc, fk_user_author, fk_user_action, elementtype, fk_element, percent
         FROM llx_actioncomm WHERE id > ? ORDER BY id`,
        [desde.ev],
      )
    ).map(({ fk_element: f, ...resto }) => ({ factura: indice(f), ...sinReloj(resto) })),
    auditoria: (
      await q(
        db,
        `SELECT modulo, card, elementtype, fk_element, fk_user, fk_actioncomm IS NOT NULL AS con_evento, cambios
         FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid`,
        [desde.au],
      )
    ).map(({ fk_element: f, ...resto }) => ({ factura: indice(f), ...sinReloj(resto) })),
  };
};

// ----------------------------------------------------------------- propuesta de erp-node
const propuesta = async (cuando: string, esperado: Array<[number, string]>) => {
  const p = await servicio.propuesta(admin, idOrden, todo);
  const obtenido = p.lineas.map((l) => [l.idLinea, l.propuesta] as [number, string]);
  const bien = JSON.stringify(obtenido) === JSON.stringify(esperado);
  console.log(
    `  ${bien ? 'igual     ' : 'DIFERENCIA'} propuesta ${cuando}: ${JSON.stringify(obtenido)}${bien ? '' : ` (se esperaba ${JSON.stringify(esperado)})`}`,
  );
  return bien ? 0 : 1;
};

console.log(`Orden ${idOrden} · proveedor ${proveedor} · bodega ${bodega}`);
let diferencias = 0;
diferencias += await propuesta('antes de facturar (lo recibido: 40 de A)', [
  [lineaA, '40'],
  [lineaB, '0'],
]);
for (const o of OPS) {
  const dp = {
    ev: Math.max(desdeEvento, await ultimo(dbPhp, 'llx_actioncomm', 'id')),
    au: Math.max(desdeAuditoria, await ultimo(dbPhp, 'llx_integros_auditoria_cambios', 'rowid')),
  };
  const de = {
    ev: Math.max(desdeEvento, await ultimo(dbErpPool, 'llx_actioncomm', 'id')),
    au: Math.max(
      desdeAuditoria,
      await ultimo(dbErpPool, 'llx_integros_auditoria_cambios', 'rowid'),
    ),
  };
  const p = await php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp, 'php', dp);
  const se = await estado(dbErpPool, 'erp', de);
  const respuesta = p.startsWith('aceptada') === e.startsWith('aceptada');
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  if (respuesta && distintos.length === 0) console.log(`  igual      ${o.nombre}: ${e}`);
  else {
    if (o.esperada) console.log(`  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} — ${o.esperada}`);
    else {
      diferencias++;
      console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${e}`);
    }
    for (const k of distintos)
      console.log(
        `    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`,
      );
  }
  if (o.nombre.startsWith('crear desde'))
    diferencias += await propuesta('tras la primera (todo lo recibido ya facturado)', [
      [lineaA, '0'],
      [lineaB, '0'],
    ]);
}
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
