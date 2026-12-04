/**
 * Prueba de la ficha de terceros de la aplicación web (FichaTerceroService) sobre una COPIA de
 * mercaboy, con un usuario MySQL que solo tiene SELECT más los permisos de
 * sql/2026-12-01_ficha-terceros-web.sql (así también se prueban los GRANT). Comprueba:
 *  1. Crear: documento normalizado, código CU siguiente, ciudad → DANE y departamento, campos
 *     adicionales, CIIU, comercial y evento AC_COMPANY_CREATE.
 *  2. Dos altas a la vez sin código reciben códigos distintos.
 *  3. Documento repetido → 409.
 *  4. Editar: auditoría (evento + llx_integros_auditoria_cambios), cola de e-commerce, y conserva
 *     los campos adicionales que la ficha no edita (autorizacion_credito, fk_depto).
 *  5. Tercero del POS con departamento equivocado ("Mascara"): al guardar queda el de su ciudad.
 *  6. Recalcular cupo.
 *  7. Eliminar: con facturas no se puede; uno nuevo se borra con sus datos propios y deja
 *     AC_COMPANY_DELETE.
 *  8. Contactos: crear con roles y e-commerce, editar (evento con nombre y auditoría), desactivar,
 *     no eliminar si está en un documento, eliminar uno sin usos.
 *  9. Pestaña Cliente: condiciones/forma de pago con auditoría, descuento relativo con historial,
 *     resumen de ventas del cliente con facturas.
 * 10. Notas (auditoría), documentos (en una carpeta temporal, con índice en llx_ecm_files) y
 *     eventos de la agenda del tercero.
 * 11. Proveedor: condiciones de compra con auditoría sin tocar el anticipo del cliente, descuento
 *     de proveedor con historial y resumen de compras.
 * 12. Cuentas: la primera queda principal, marcar otra, eliminar la principal pasa la marca, y la
 *     consulta de los lotes ACH (default_rib = 1 + banco ACH) la encuentra.
 * Los avisos a los POS se registran en memoria (no se llama a ningún WSS).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-ficha-terceros.mts
 *
 * Usa las credenciales de .env y deja la copia mercaboy_prueba_terceros para revisarla.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { randomBytes } = await import('node:crypto');
const { readFileSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { UsuariosRepositorio } = await import('../../libs/domain/src/auth/usuarios.repositorio.js');
const { DirectorioUsuariosService } =
  await import('../../libs/domain/src/auth/directorio-usuarios.service.js');
const { CarteraRepositorio } =
  await import('../../libs/domain/src/facturacion/cartera.repositorio.js');
const { CarteraService } = await import('../../libs/domain/src/facturacion/cartera.service.js');
const { FichaTerceroRepositorio } =
  await import('../../libs/domain/src/terceros/ficha-tercero.repositorio.js');
const { FichaTerceroService } =
  await import('../../libs/domain/src/terceros/ficha-tercero.service.js');
const { ContactosTerceroRepositorio } =
  await import('../../libs/domain/src/terceros/contactos-tercero.repositorio.js');
const { ContactosTerceroService } =
  await import('../../libs/domain/src/terceros/contactos-tercero.service.js');
const { ClienteTerceroRepositorio } =
  await import('../../libs/domain/src/terceros/cliente-tercero.repositorio.js');
const { ClienteTerceroService } =
  await import('../../libs/domain/src/terceros/cliente-tercero.service.js');
const { DocumentosClienteRepositorio } =
  await import('../../libs/domain/src/facturacion/documentos-cliente.repositorio.js');
const { ResumenClienteService } =
  await import('../../libs/domain/src/facturacion/resumen-cliente.service.js');
const { PestanasTerceroService } =
  await import('../../libs/domain/src/terceros/pestanas-tercero.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { mkdtemp } = await import('node:fs/promises');
const { ProveedorTerceroRepositorio } =
  await import('../../libs/domain/src/terceros/proveedor-tercero.repositorio.js');
const { ProveedorTerceroService } =
  await import('../../libs/domain/src/terceros/proveedor-tercero.service.js');
const { CuentasTerceroRepositorio } =
  await import('../../libs/domain/src/terceros/cuentas-tercero.repositorio.js');
const { CuentasTerceroService } =
  await import('../../libs/domain/src/terceros/cuentas-tercero.service.js');
const { DocumentosProveedorRepositorio } =
  await import('../../libs/domain/src/facturacion/documentos-proveedor.repositorio.js');
const { ResumenProveedorService } =
  await import('../../libs/domain/src/facturacion/resumen-proveedor.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_terceros';
const USUARIO = 'erp_terceros_prueba';
const CLAVE = `Pr-${randomBytes(12).toString('base64url')}#9x`;
const SOCKET = '/var/lib/mysql/mysql.sock';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (sql: string, base?: string) =>
  execFileSync('mysql', [...mysqlArgs, ...(base ? [base] : []), '-e', sql], { env: mysqlEnv });

// ---------------------------------------------------------------- copia y permisos
const volcado = join(tmpdir(), `terceros-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
mysql(
  `DROP DATABASE IF EXISTS ${COPIA}; CREATE DATABASE ${COPIA} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
);
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], { env: mysqlEnv });
rmSync(volcado);
const permisos = [
  'sql/2026-12-01_ficha-terceros-web.sql',
  'sql/2026-12-01_terceros-proveedor-cuentas.sql',
  // Vínculos de categorías (categorie_societe y categorie_fournisseur).
  'sql/2026-12-01_categorias-web.sql',
]
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n')
  .split('\n')
  .filter((l) => l.startsWith('GRANT'))
  .map((l) =>
    l
      .replace('`mercaboy`', `\`${COPIA}\``)
      .replace("'erp_node'@'127.0.0.1'", `'${USUARIO}'@'localhost'`),
  )
  .join('\n');
mysql(
  `DROP USER IF EXISTS '${USUARIO}'@'localhost'; CREATE USER '${USUARIO}'@'localhost' IDENTIFIED BY '${CLAVE}';
   GRANT SELECT ON \`${COPIA}\`.* TO '${USUARIO}'@'localhost';
   ${permisos}`,
);

// ---------------------------------------------------------------- servicio con el usuario limitado
const pool = createPool({
  socketPath: SOCKET,
  user: USUARIO,
  password: CLAVE,
  database: COPIA,
  connectionLimit: 6,
  charset: 'utf8mb4',
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
const admin = createPool({
  socketPath: SOCKET,
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: COPIA,
  dateStrings: true,
});
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const avisos: unknown[] = [];
const servicio = new FichaTerceroService(
  new FichaTerceroRepositorio(db),
  new TransaccionesLegado(db, pool as never),
  new DirectorioUsuariosService(new UsuariosRepositorio(db, new ConsultasPdoLegado(pool as never))),
  new ConstantesService(new ConstantesRepositorio(db)),
  new CarteraService(new CarteraRepositorio(db)),
  {} as never,
  { avisar: (a: unknown) => avisos.push(a) } as never,
  new Reloj(),
);
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };

const uno = async <T,>(sql: string, params: unknown[] = []): Promise<T> =>
  ((await admin.query(sql, params))[0] as T[])[0] as T;
let fallas = 0;
const revisar = (nombre: string, ok: boolean, detalle?: unknown) => {
  if (!ok) fallas++;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}${ok ? '' : ` → ${JSON.stringify(detalle)}`}`);
};
const error = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return {
      status: (e as { status?: number }).status,
      cuerpo: (e as { response?: unknown }).response,
    };
  }
};

const medellin = await uno<{ rowid: number }>(
  "SELECT rowid FROM llx_c_ciudades_fe WHERE code = '05001' LIMIT 1",
);
const antioquia = await uno<{ rowid: number }>(
  "SELECT d.rowid FROM llx_c_departements d JOIN llx_c_regions r ON r.code_region = d.fk_region WHERE r.fk_pays = 70 AND d.nom = 'Antioquia'",
);
const maxAntes = await uno<{ m: number | null }>(
  "SELECT MAX(CAST(SUBSTRING(code_client FROM 8) AS SIGNED)) AS m FROM llx_societe WHERE code_client LIKE 'CU____-%'",
);

// 1. Crear
const nuevo = await servicio.crear(actor, {
  nombre: 'Prueba Ficha Web SAS',
  tipoDocumento: 'NIT',
  documento: '901.555.444',
  cliente: 1,
  proveedor: true,
  idPais: 70,
  idCiudad: medellin.rowid,
  idDepartamento: 250,
  correo: 'compras@prueba.co',
  ciiu: ['4631', '4610'],
  idsComerciales: [1],
  cupoBase: '2500000',
  idClasificacionTributaria: 2,
});
const fila = await uno<Record<string, unknown>>(
  'SELECT siren, code_client, code_fournisseur, zip, town, fk_departement, ape, fk_user_creat FROM llx_societe WHERE rowid = ?',
  [nuevo.id],
);
const esperadoCU = `CU${String(new Date().getFullYear() % 100).padStart(2, '0')}${String(new Date().getMonth() + 1).padStart(2, '0')}-${String((Number(maxAntes.m) || 0) + 1).padStart(5, '0')}`;
revisar('crear: documento sin puntos', fila.siren === '901555444', fila);
revisar(`crear: código cliente ${esperadoCU}`, fila.code_client === esperadoCU, fila);
revisar('crear: código proveedor SU…', /^SU\d{4}-\d{5}$/.test(String(fila.code_fournisseur)), fila);
revisar(
  'crear: ciudad → DANE 05001 y Antioquia',
  fila.zip === '05001' && Number(fila.fk_departement) === antioquia.rowid,
  fila,
);
revisar('crear: CIIU principal en ape', fila.ape === '4631', fila);
const ciiu = await uno<{ n: number }>('SELECT COUNT(*) n FROM llx_societe_ciiu WHERE fk_soc = ?', [
  nuevo.id,
]);
revisar('crear: 2 CIIU', Number(ciiu.n) === 2, ciiu);
const extras = await uno<Record<string, unknown>>(
  'SELECT CAST(cupo_base AS DECIMAL(24,2)) cb, clasificacion_tributaria ct, retefuente FROM llx_societe_extrafields WHERE fk_object = ?',
  [nuevo.id],
);
revisar(
  'crear: extrafields',
  extras.cb === '2500000.00' && extras.ct === '2' && Number(extras.retefuente) === 1,
  extras,
);
const com = await uno<{ n: number }>(
  'SELECT COUNT(*) n FROM llx_societe_commerciaux WHERE fk_soc = ? AND fk_user = 1',
  [nuevo.id],
);
revisar('crear: comercial', Number(com.n) === 1, com);
const evCrear = await uno<{ n: number }>(
  "SELECT COUNT(*) n FROM llx_actioncomm WHERE fk_soc = ? AND code = 'AC_COMPANY_CREATE'",
  [nuevo.id],
);
revisar('crear: evento AC_COMPANY_CREATE', Number(evCrear.n) === 1, evCrear);
revisar('crear: DV en la vista', nuevo.dv !== null, nuevo.dv);

// 2. Dos altas a la vez
const [a, b] = await Promise.all([
  servicio.crear(actor, { nombre: 'Concurrente A', cliente: 1, proveedor: false }),
  servicio.crear(actor, { nombre: 'Concurrente B', cliente: 1, proveedor: false }),
]);
revisar('concurrencia: códigos distintos', a.codigoCliente !== b.codigoCliente, [
  a.codigoCliente,
  b.codigoCliente,
]);

// 3. Documento repetido
const dup = await error(
  servicio.crear(actor, {
    nombre: 'Duplicado',
    documento: '901555444',
    cliente: 1,
    proveedor: false,
  }),
);
revisar('documento repetido → 409', dup?.status === 409, dup);

// 4. Editar
await admin.query(
  'UPDATE llx_societe_extrafields SET autorizacion_credito = 1, fk_depto = 7 WHERE fk_object = ?',
  [nuevo.id],
);
const { id: _i, ...resto } = nuevo;
void _i;
const datos = Object.fromEntries(
  Object.entries(resto).filter(
    ([k]) =>
      ![
        'pais',
        'codigoPais',
        'departamento',
        'ciudad',
        'cupoActual',
        'creado',
        'modificado',
        'creadoPor',
        'idCreadoPor',
        'dv',
      ].includes(k),
  ),
);
avisos.length = 0;
await servicio.actualizar(actor, nuevo.id, {
  ...datos,
  nombre: 'Prueba Ficha Web S.A.S.',
  sincronizarEcommerce: true,
  idTipoTercero: 8,
});
const audit = await uno<Record<string, unknown>>(
  "SELECT fk_actioncomm, cambios FROM llx_integros_auditoria_cambios WHERE elementtype = 'societe' AND fk_element = ? ORDER BY rowid DESC LIMIT 1",
  [nuevo.id],
);
const cambios = JSON.parse(String(audit?.cambios ?? '[]')) as Array<{ campo: string }>;
revisar(
  'editar: auditoría con evento y los 3 cambios',
  Boolean(audit?.fk_actioncomm) &&
    cambios.map((c) => c.campo).join(',') === 'nombre,idTipoTercero,sincronizarEcommerce',
  audit,
);
const tienda = await uno<{ pending: number } | undefined>(
  "SELECT pending FROM llx_integrosecommerce_customer WHERE element = 'societe' AND fk_object = ?",
  [nuevo.id],
);
revisar('editar: cola de e-commerce', Number(tienda?.pending) === 1, tienda);
const conservados = await uno<Record<string, unknown>>(
  'SELECT autorizacion_credito, fk_depto, sync_ecommerce FROM llx_societe_extrafields WHERE fk_object = ?',
  [nuevo.id],
);
revisar(
  'editar: conserva autorizacion_credito y fk_depto',
  Number(conservados.autorizacion_credito) === 1 && Number(conservados.fk_depto) === 7,
  conservados,
);
revisar('editar: aviso a los POS', avisos.length === 1, avisos.length);

// 4b. Categorías de cliente y de proveedor
const nuevaCat = async (tipo: number, label: string) =>
  Number(
    (
      (await admin.query(
        'INSERT INTO llx_categorie (entity, fk_parent, label, type, description) VALUES (1, 0, ?, ?, ?)',
        [label, tipo, ''],
      )) as unknown as [{ insertId: number }]
    )[0].insertId,
  );
const idCatCliente = await nuevaCat(2, 'Clientes prueba web');
const idCatProveedor = await nuevaCat(1, 'Proveedores prueba web');
const catalogo = await servicio.catalogos(actor);
revisar(
  'categorías: el catálogo trae las de cliente y de proveedor',
  catalogo.categoriasCliente.some((c) => c.id === idCatCliente) &&
    catalogo.categoriasProveedor.some((c) => c.id === idCatProveedor),
  { cliente: catalogo.categoriasCliente.length, proveedor: catalogo.categoriasProveedor.length },
);
const conCategorias = await servicio.actualizar(actor, nuevo.id, {
  ...datos,
  nombre: 'Prueba Ficha Web S.A.S.',
  sincronizarEcommerce: true,
  idTipoTercero: 8,
  idsCategoriasCliente: [idCatCliente],
  idsCategoriasProveedor: [idCatProveedor],
});
const vinculos = await uno<{ c: number; p: number }>(
  `SELECT (SELECT COUNT(*) FROM llx_categorie_societe WHERE fk_soc = ? AND fk_categorie = ?) c,
          (SELECT COUNT(*) FROM llx_categorie_fournisseur WHERE fk_soc = ? AND fk_categorie = ?) p`,
  [nuevo.id, idCatCliente, nuevo.id, idCatProveedor],
);
revisar(
  'categorías: se guardan en categorie_societe y categorie_fournisseur',
  Number(vinculos.c) === 1 &&
    Number(vinculos.p) === 1 &&
    conCategorias.idsCategoriasCliente.join() === String(idCatCliente),
  vinculos,
);
const sinLista = await servicio.actualizar(actor, nuevo.id, {
  ...datos,
  nombre: 'Prueba Ficha Web S.A.S.',
  sincronizarEcommerce: true,
  idTipoTercero: 8,
  telefono: '6015550000',
  idsCategoriasCliente: null,
  idsCategoriasProveedor: null,
});
revisar(
  'categorías: guardar sin enviarlas las conserva',
  sinLista.idsCategoriasCliente.join() === String(idCatCliente) &&
    sinLista.idsCategoriasProveedor.join() === String(idCatProveedor),
  sinLista,
);

// 5. Tercero del POS con departamento equivocado
const pos = await servicio.ficha(actor, 3);
const { id: _p, ...restoPos } = pos;
void _p;
const datosPos = Object.fromEntries(
  Object.entries(restoPos).filter(
    ([k]) =>
      ![
        'pais',
        'codigoPais',
        'departamento',
        'ciudad',
        'cupoActual',
        'creado',
        'modificado',
        'creadoPor',
        'idCreadoPor',
        'dv',
      ].includes(k),
  ),
);
await servicio.actualizar(actor, 3, { ...datosPos, telefono: '3000000000' });
const depto = await uno<{ nom: string }>(
  'SELECT d.nom FROM llx_societe s JOIN llx_c_departements d ON d.rowid = s.fk_departement WHERE s.rowid = 3',
);
revisar(
  'POS: el departamento queda el de la ciudad (no "Mascara")',
  depto.nom !== 'Mascara',
  depto,
);

// 6. Recalcular cupo
const cupo = await servicio.recalcularCupo(actor, nuevo.id);
revisar(
  'recalcular: sin deudas, cupo actual = base',
  cupo.cupoActual === '2500000.00',
  cupo.cupoActual,
);

// 7. Eliminar
const conFacturas = await uno<{ fk_soc: number } | undefined>(
  'SELECT fk_soc FROM llx_facture GROUP BY fk_soc ORDER BY COUNT(*) DESC LIMIT 1',
);
if (conFacturas) {
  const r = await servicio.eliminable(actor, conFacturas.fk_soc);
  revisar(
    `eliminable: el tercero ${conFacturas.fk_soc} tiene facturas`,
    !r.eliminable && r.motivos.includes('facturas de venta'),
    r,
  );
  const e = await error(servicio.eliminar(actor, conFacturas.fk_soc));
  revisar('eliminar con facturas → 409', e?.status === 409, e);
}
await servicio.eliminar(actor, a.id);
const quedan = await uno<Record<string, number>>(
  `SELECT (SELECT COUNT(*) FROM llx_societe WHERE rowid = ?) s,
          (SELECT COUNT(*) FROM llx_societe_extrafields WHERE fk_object = ?) e,
          (SELECT COUNT(*) FROM llx_actioncomm WHERE fk_soc = ?) ev,
          (SELECT COUNT(*) FROM llx_actioncomm WHERE code = 'AC_COMPANY_DELETE' AND note LIKE ?) del`,
  [a.id, a.id, a.id, `%(id ${a.id},%`],
);
revisar(
  'eliminar: borra tercero, extras y agenda; deja AC_COMPANY_DELETE',
  Number(quedan.s) === 0 &&
    Number(quedan.e) === 0 &&
    Number(quedan.ev) === 0 &&
    Number(quedan.del) === 1,
  quedan,
);

// 8. Contactos
const directorio = new DirectorioUsuariosService(
  new UsuariosRepositorio(db, new ConsultasPdoLegado(pool as never)),
);
const transacciones = new TransaccionesLegado(db, pool as never);
const constantes = new ConstantesService(new ConstantesRepositorio(db));
const repoTerceros = new FichaTerceroRepositorio(db);
const contactos = new ContactosTerceroService(
  new ContactosTerceroRepositorio(db),
  repoTerceros,
  transacciones,
  constantes,
  new Reloj(),
);
const catContactos = await contactos.catalogos();
const rolFactura = catContactos.roles.find((r) => r.texto === 'Facturación');
const c1 = await contactos.crear(actor, nuevo.id, {
  nombre: 'Laura',
  apellido: 'Gómez',
  cargo: 'Compras',
  correo: 'laura@prueba.co',
  roles: rolFactura ? [rolFactura.id] : [],
  sincronizarEcommerce: true,
});
const rolGuardado = await uno<{ n: number }>(
  'SELECT COUNT(*) n FROM llx_societe_contacts WHERE fk_socpeople = ? AND fk_soc = ?',
  [c1.id, nuevo.id],
);
const tiendaC = await uno<{ pending: number } | undefined>(
  "SELECT pending FROM llx_integrosecommerce_customer WHERE element = 'contact' AND fk_object = ?",
  [c1.id],
);
revisar(
  'contacto: rol y cola de e-commerce desde el alta',
  Number(rolGuardado.n) === 1 && Number(tiendaC?.pending) === 1,
  { rolGuardado, tiendaC },
);
const {
  id: _c,
  idTercero: _t,
  activo: _a,
  creado: _cr,
  modificado: _m,
  idCreadoPor: _icp,
  ...datosC
} = c1;
void [_c, _t, _a, _cr, _m, _icp];
await contactos.actualizar(actor, nuevo.id, c1.id, { ...datosC, cargo: 'Gerente de compras' });
const evC = await uno<{ label: string }>(
  "SELECT label FROM llx_actioncomm WHERE code = 'AC_CONTACT_MODIFY' AND fk_contact = ? ORDER BY id DESC LIMIT 1",
  [c1.id],
);
revisar(
  'contacto: evento de modificación con el nombre',
  evC?.label === 'Contacto Laura Gómez modificado',
  evC,
);
await contactos.cambiarEstado(actor, nuevo.id, c1.id, { activo: false });
const est = await uno<{ statut: number }>('SELECT statut FROM llx_socpeople WHERE rowid = ?', [
  c1.id,
]);
revisar('contacto: desactivar', Number(est.statut) === 0, est);
// En un documento: no se puede eliminar.
if (conFacturas) {
  const [fac] = (
    await admin.query('SELECT rowid FROM llx_facture WHERE fk_soc = ? LIMIT 1', [
      conFacturas.fk_soc,
    ])
  )[0] as Array<{ rowid: number }>;
  if (fac && rolFactura) {
    await admin.query(
      'INSERT INTO llx_element_contact (datecreate, statut, element_id, fk_c_type_contact, fk_socpeople) VALUES (NOW(), 4, ?, ?, ?)',
      [fac.rowid, rolFactura.id, c1.id],
    );
    const e = await error(contactos.eliminar(actor, nuevo.id, c1.id));
    revisar('contacto en un documento → 409', e?.status === 409, e);
  }
}
const c2 = await contactos.crear(actor, nuevo.id, { apellido: 'Temporal' });
await contactos.eliminar(actor, nuevo.id, c2.id);
const quedaC = await uno<{ n: number }>('SELECT COUNT(*) n FROM llx_socpeople WHERE rowid = ?', [
  c2.id,
]);
revisar('contacto sin usos: se elimina', Number(quedaC.n) === 0, quedaC);

// 9. Pestaña Cliente
const fichas = new FichaTerceroService(
  repoTerceros,
  transacciones,
  directorio,
  constantes,
  new CarteraService(new CarteraRepositorio(db)),
  {} as never,
  { avisar: (x: unknown) => avisos.push(x) } as never,
  new Reloj(),
);
const clientes = new ClienteTerceroService(
  new ClienteTerceroRepositorio(db),
  repoTerceros,
  fichas,
  new ResumenClienteService(
    new DocumentosClienteRepositorio(db),
    new CarteraRepositorio(db),
    new Reloj(),
  ),
  directorio,
  transacciones,
  constantes,
  new Reloj(),
);
const catCliente = await clientes.catalogos();
const treinta = catCliente.condicionesPago.find((x) => x.texto === '30 días');
const credito = catCliente.modosPago.find((x) => x.texto === 'Crédito');
avisos.length = 0;
await clientes.actualizar(actor, nuevo.id, {
  idCondicionPago: treinta?.id,
  idModoPago: credito?.id,
  limiteCredito: '3000000',
  estadoProspeccion: 0,
});
const fc = await uno<Record<string, unknown>>(
  'SELECT cond_reglement, mode_reglement, CAST(outstanding_limit AS DECIMAL(24,2)) lim FROM llx_societe WHERE rowid = ?',
  [nuevo.id],
);
const audCli = await uno<{ cambios: string }>(
  "SELECT cambios FROM llx_integros_auditoria_cambios WHERE card = '/comm/card.php' AND fk_element = ? ORDER BY rowid DESC LIMIT 1",
  [nuevo.id],
);
revisar(
  'cliente: condiciones, forma de pago y límite, con auditoría y un aviso',
  Number(fc.cond_reglement) === treinta?.id &&
    Number(fc.mode_reglement) === credito?.id &&
    fc.lim === '3000000.00' &&
    String(audCli?.cambios).includes('30 días') &&
    avisos.length === 1,
  { fc, audCli, avisos: avisos.length },
);
await clientes.cambiarDescuento(actor, nuevo.id, { porcentaje: '7.5', nota: 'Prueba mayorista' });
const desc = await uno<Record<string, unknown>>(
  `SELECT CAST(s.remise_client AS DECIMAL(7,2)) r,
     (SELECT COUNT(*) FROM llx_societe_remise WHERE fk_soc = s.rowid) h
   FROM llx_societe s WHERE s.rowid = ?`,
  [nuevo.id],
);
revisar('cliente: descuento relativo e historial', desc.r === '7.50' && Number(desc.h) === 1, desc);
if (conFacturas) {
  const v = await clientes.vista(actor, conFacturas.fk_soc);
  revisar(
    `cliente: resumen del tercero ${conFacturas.fk_soc} (facturas: ${v.resumen.facturas.cantidad}, pendiente ${v.resumen.saldoPendiente})`,
    v.resumen.facturas.cantidad > 0 && v.resumen.facturas.ultimos.length <= 3,
    v.resumen.facturas,
  );
}

// 10. Notas, documentos y eventos
const raizDocs = await mkdtemp(join(tmpdir(), 'terceros-docs-'));
const pestanas = new PestanasTerceroService(
  repoTerceros,
  new DocumentosService(
    new DocumentosRepositorio(db),
    transacciones,
    constantes,
    { dolibarrDocumentsRoot: raizDocs } as never,
    new Reloj(),
  ),
  transacciones,
  constantes,
  new Reloj(),
);
const todo = () => true;
await pestanas.guardarNotas(actor, nuevo.id, { publica: 'Atiende de 8 a 12', privada: null }, todo);
const nota = await uno<Record<string, unknown>>(
  `SELECT s.note_public,
     (SELECT COUNT(*) FROM llx_integros_auditoria_cambios WHERE card = '/societe/note.php' AND fk_element = s.rowid) a
   FROM llx_societe s WHERE s.rowid = ?`,
  [nuevo.id],
);
revisar(
  'notas: guardadas con auditoría',
  nota.note_public === 'Atiende de 8 a 12' && Number(nota.a) === 1,
  nota,
);
await pestanas.subirDocumento(
  actor,
  nuevo.id,
  { originalname: 'rut.pdf', buffer: Buffer.from('%PDF'), size: 4 },
  todo,
);
const lista = await pestanas.listarDocumentos(actor, nuevo.id, todo);
const ecm = await uno<{ n: number }>(
  "SELECT COUNT(*) n FROM llx_ecm_files WHERE filepath = ? AND src_object_type = 'societe'",
  [`societe/${nuevo.id}`],
);
revisar(
  'documentos: subido a societe/<id> e indexado',
  lista.documentos.length === 1 && Number(ecm.n) === 1,
  { lista: lista.documentos, ecm },
);
await pestanas.eliminarDocumento(actor, nuevo.id, 'rut.pdf', todo);
const ev = await pestanas.eventos(actor, nuevo.id, {}, todo);
revisar(
  `eventos del tercero (${ev.total}): creación y modificaciones`,
  ev.total >= 3 && ev.eventos.some((e) => e.codigo === 'AC_COMPANY_CREATE'),
  ev.eventos.map((e) => e.codigo),
);
rmSync(raizDocs, { recursive: true, force: true });

// 11. Proveedor (el tercero nuevo es proveedor)
const proveedores = new ProveedorTerceroService(
  new ProveedorTerceroRepositorio(db),
  repoTerceros,
  fichas,
  clientes,
  new ResumenProveedorService(new DocumentosProveedorRepositorio(db), new Reloj()),
  directorio,
  transacciones,
  constantes,
  new Reloj(),
);
await admin.query('UPDATE llx_societe SET deposit_percent = ? WHERE rowid = ?', ['30', nuevo.id]);
await proveedores.actualizar(actor, nuevo.id, {
  idCondicionPago: treinta?.id,
  idModoPago: credito?.id,
  codigoContable: '22050501',
});
const fp = await uno<Record<string, unknown>>(
  'SELECT cond_reglement_supplier c, mode_reglement_supplier m, code_compta_fournisseur cc, deposit_percent dp FROM llx_societe WHERE rowid = ?',
  [nuevo.id],
);
const audProv = await uno<{ n: number }>(
  "SELECT COUNT(*) n FROM llx_integros_auditoria_cambios WHERE card = '/fourn/card.php' AND fk_element = ?",
  [nuevo.id],
);
revisar(
  'proveedor: condiciones con auditoría, sin tocar el anticipo del cliente',
  Number(fp.c) === treinta?.id && fp.cc === '22050501' && fp.dp === '30' && Number(audProv.n) === 1,
  { fp, audProv },
);
await proveedores.cambiarDescuento(actor, nuevo.id, { porcentaje: '3', nota: 'Acuerdo anual' });
const vp = await proveedores.vista(actor, nuevo.id);
revisar(
  'proveedor: descuento con historial y resumen',
  vp.datos.descuentoRelativo === '3.00' &&
    vp.historialDescuento.length === 1 &&
    vp.resumen.saldoPendiente === '0.00',
  { d: vp.datos.descuentoRelativo, h: vp.historialDescuento.length },
);

// 12. Cuentas bancarias
const cuentas = new CuentasTerceroService(
  new CuentasTerceroRepositorio(db),
  repoTerceros,
  transacciones,
  new Reloj(),
);
const [bancoAch] = await cuentas.bancosAch();
let lista2 = await cuentas.crear(actor, nuevo.id, {
  etiqueta: 'Pagos',
  numero: '123-456-789',
  idBancoAch: bancoAch?.id,
  tipoCuenta: 'D',
});
lista2 = await cuentas.crear(actor, nuevo.id, { etiqueta: 'Otra', numero: '987654321' });
revisar(
  'cuentas: la primera queda principal',
  lista2.length === 2 &&
    lista2[0]?.etiqueta === 'Pagos' &&
    lista2[0]?.principal === true &&
    lista2[1]?.principal === false,
  lista2,
);
const ach = await uno<Record<string, unknown> | undefined>(
  `SELECT sr.number, COALESCE(b.codigo, sref.codigo_banco_pago) AS banco, sref.tipo_cuenta
   FROM llx_societe s
   JOIN llx_societe_rib sr ON sr.fk_soc = s.rowid AND sr.default_rib = 1
   LEFT JOIN llx_societe_rib_extrafields sref ON sref.fk_object = sr.rowid
   LEFT JOIN llx_c_bancos_ach b ON b.rowid = sref.fk_banco_pago
   WHERE s.rowid = ?`,
  [nuevo.id],
);
revisar(
  'cuentas: la consulta de los lotes ACH encuentra cuenta, banco y tipo',
  ach?.number === '123456789' && ach?.banco === bancoAch?.codigo && ach?.tipo_cuenta === 'D',
  ach,
);
const otra = lista2[1]?.id ?? 0;
lista2 = await cuentas.marcarPrincipal(actor, nuevo.id, otra);
revisar(
  'cuentas: marcar otra como principal',
  lista2[0]?.id === otra && lista2.filter((c) => c.principal).length === 1,
  lista2,
);
lista2 = await cuentas.eliminar(actor, nuevo.id, otra);
revisar(
  'cuentas: eliminar la principal pasa la marca a la siguiente',
  lista2.length === 1 && lista2[0]?.principal === true,
  lista2,
);

await pool.end();
await admin.end();
mysql(`DROP USER IF EXISTS '${USUARIO}'@'localhost'`);
console.log(fallas === 0 ? '\nTodo bien.' : `\n${fallas} fallas.`);
process.exit(fallas === 0 ? 0 : 1);
