/**
 * Sonda del documento soporte etapa DS6 (PDF y correo) sobre una COPIA de mercaboy, con un
 * FACTURADOR FALSO y un SERVIDOR SMTP FALSO locales (nunca los reales) y los permisos de producción
 * de erp_node más los scripts de compras, documento soporte, envío y cola DIAN:
 *   1. DS1 validado y aceptado por la DIAN: su PDF trae el CUDS, el QR, la resolución y el proveedor.
 *   2. Nota de ajuste de DS2 creada y validada en erp-node (resolución NAS) y aceptada: su PDF se
 *      titula "Nota de ajuste", trae su propio CUDS y el documento soporte que corrige.
 *   3. Borrador: el PDF dice "No validado" y no se envía por correo.
 *   4. Correo de DS1 al proveedor: sale por SMTP con el PDF adjunto y queda el evento
 *      AC_BILL_SUPPLIER_SENTBYMAIL con remitente, destinatario y asunto.
 * Borra la copia al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-pdf-documento-soporte.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync, mkdirSync, readFileSync } = await import('node:fs');
const http = await import('node:http');
const PUERTO = 39431;
const PUERTO_SMTP = 39432;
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
const { EnvioDianRepositorio } =
  await import('../../libs/domain/src/facturacion/envio-dian.repositorio.js');
const { EnvioDianService } =
  await import('../../libs/domain/src/facturacion/envio-dian.service.js');
const { FacturadorDianCliente } =
  await import('../../libs/domain/src/facturacion/facturador-dian.cliente.js');
const { ColaDianRepositorio } =
  await import('../../libs/domain/src/facturacion/cola-dian.repositorio.js');
const { ColaDianService } = await import('../../libs/domain/src/facturacion/cola-dian.service.js');
const { FacturasProveedorService } =
  await import('../../libs/domain/src/compras/facturas-proveedor.service.js');
const { DocumentoSoportePdfService } =
  await import('../../libs/domain/src/compras/documento-soporte-pdf.service.js');
const { contenidoDocumentoSoporte } =
  await import('../../libs/domain/src/compras/documento-soporte-pdf.js');
const { CorreoDolibarrService } =
  await import('../../libs/domain/src/configuracion/correo-dolibarr.service.js');
const net = await import('node:net');
const { EnvioDocumentoSoporteService } =
  await import('../../libs/domain/src/compras/envio-documento-soporte.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_dspdf';
const COPIA_ERP = COPIA_PHP;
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
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-dspdf-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-dspdf-erp');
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
const volcado = join(tmpdir(), `dspdf-${process.pid}.sql`);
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
   UPDATE llx_societe SET email = 'proveedor136@prueba.local' WHERE rowid = 136;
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
   INSERT INTO llx_const (name, entity, value, type, visible) VALUES ('GENERAR_JSON_SP', 1, 'SP', 'chaine', 0)
     ON DUPLICATE KEY UPDATE value = 'SP'`,
);
const resoluciones = new Map(
  mysql(COPIA_PHP, 'SELECT prefijo, rowid FROM llx_facturacione_config_cuenta_cobro')
    .split('\n')
    .map((l) => l.split('\t'))
    .map(([p, id]) => [p!, Number(id)]),
);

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

const f1 = crear(PROVEEDOR, 'DS-1');
linea(f1, { producto: productoA, cantidad: '10', precio: '5256', iva: ivaA });
linea(f1, { producto: productoC, cantidad: '3', precio: '8403.36', iva: ivaC, descuento: '10' });
const f2 = crear(PROVEEDOR, 'DS-2');
linea(f2, { producto: productoA, cantidad: '5', precio: '5256', iva: ivaA });
const f3 = crear(PROVEEDOR, 'DS-3');
linea(f3, { producto: productoC, cantidad: '7', precio: '8403.36', iva: ivaC });
const f4 = crear(PROVEEDOR, 'DS-4');
linea(f4, { producto: productoA, cantidad: '1', precio: '5256', iva: ivaA });
const f5 = crear(PROVEEDOR, 'DS-5');
linea(f5, { producto: productoC, cantidad: '2', precio: '8403.36', iva: ivaC });

const facturas = [f1, f2, f3, f4, f5];
rmSync(volcado, { force: true });
// Tabla de control de la cola (script de la cola DIAN).
const scriptCola = readFileSync('sql/2026-11-30_cola-dian.sql', 'utf8');
const crearCola = scriptCola.slice(
  scriptCola.indexOf('CREATE TABLE'),
  scriptCola.indexOf(';', scriptCola.indexOf('CREATE TABLE')) + 1,
);
mysql(COPIA_PHP, crearCola);
mysql(
  COPIA_PHP,
  `DELETE FROM llx_const WHERE name IN ('FACTURACIONE_MYPARAM8','FACTURACIONE_API_USUARIO','FACTURACIONE_API_CLAVE','INTEGROS_DIAN_SIMULAR_ENVIO');
   INSERT INTO llx_const (name, entity, value, type, visible) VALUES
     ('FACTURACIONE_MYPARAM8', 1, 'http://127.0.0.1:${PUERTO}/api', 'chaine', 0),
     ('FACTURACIONE_API_USUARIO', 1, 'prueba', 'chaine', 0),
     ('FACTURACIONE_API_CLAVE', 1, 'clave-prueba', 'chaine', 0);
   DELETE FROM llx_const WHERE name IN ('MAIN_MAIL_SENDMODE','MAIN_MAIL_SMTP_SERVER','MAIN_MAIL_SMTP_PORT',
     'MAIN_MAIL_SMTPS_ID','MAIN_MAIL_SMTPS_PW','MAIN_MAIL_EMAIL_TLS','MAIN_MAIL_EMAIL_FROM',
     'MAIN_MODULE_AGENDA','MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_SENTBYMAIL');
   INSERT INTO llx_const (name, entity, value, type, visible) VALUES
     ('MAIN_MAIL_SENDMODE', 1, 'smtps', 'chaine', 0),
     ('MAIN_MAIL_SMTP_SERVER', 1, '127.0.0.1', 'chaine', 0),
     ('MAIN_MAIL_SMTP_PORT', 1, '${PUERTO_SMTP}', 'chaine', 0),
     ('MAIN_MAIL_EMAIL_TLS', 1, '0', 'chaine', 0),
     ('MAIN_MAIL_EMAIL_FROM', 1, 'facturas@prueba.local', 'chaine', 0),
     ('MAIN_MODULE_AGENDA', 1, '1', 'chaine', 0),
     ('MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_SENTBYMAIL', 1, '1', 'chaine', 0)`,
);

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
  'sql/2026-11-30_envio-dian.sql',
  'sql/2026-11-30_cola-dian.sql',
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

// ---------------------------------------------------------------- facturador falso
/** Respuesta por número de documento: 'aceptar' o 'rechazar' (una vez, luego acepta). */
const rechazarUnaVez = new Set<string>();
const envios: Array<{ url: string; numero: string; tipo: string; factura: string }> = [];
const servidor = http.createServer((req, res) => {
  let cuerpo = '';
  req.on('data', (c: Buffer) => (cuerpo += c.toString('utf8')));
  req.on('end', () => {
    if (req.url === '/api/login_check') {
      res.writeHead(200).end(JSON.stringify({ token: 'T' }));
      return;
    }
    let d: Record<string, unknown> = {};
    try {
      const j = JSON.parse(cuerpo) as Record<string, unknown> & {
        dataFactura?: Record<string, unknown>;
      };
      d = j.dataFactura ?? j;
    } catch {
      /* no JSON */
    }
    const numero = String(d.number ?? '');
    envios.push({
      url: req.url ?? '',
      numero,
      tipo: String(d.type_document ?? ''),
      factura: String(d.factura ?? ''),
    });
    // Lenta: el botón y la cola se solapan de verdad.
    setTimeout(() => {
      if (rechazarUnaVez.delete(numero)) {
        res.writeHead(200).end(
          JSON.stringify({
            status: 0,
            statusCode: '99',
            statusDescription: 'Validación contiene errores en campos mandatorios.',
            message: 'Rechazado',
          }),
        );
      } else {
        res.writeHead(200).end(
          JSON.stringify({
            status: 1,
            statusCode: '00',
            statusDescription: 'Procesado Correctamente.',
            message: 'ok',
            fileNameXml: `ds${numero}.xml`,
            fileNameAd: `ad${numero}`,
          }),
        );
      }
    }, 300);
  });
});
await new Promise<void>((ok) => servidor.listen(PUERTO, '127.0.0.1', ok));

const consultasPdo = new ConsultasPdoLegado(dbErpServicios as never);
const envioDian = new EnvioDianService(
  new EnvioDianRepositorio(consultasPdo, transacciones),
  new FacturadorDianCliente(),
  constantes,
  { dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '' } as never,
  reloj,
);
const cola = new ColaDianService(
  consultasPdo,
  new ColaDianRepositorio(),
  envioDian,
  { dianEnvioCola: false, dianEnvioIntervaloSegundos: 60, dianEnvioDesde: null } as never,
  reloj,
);
const facturasServicio = new FacturasProveedorService(
  new FacturasProveedorRepositorio(dbErp),
  constantes,
  alcances,
  { documentoDeCompra: async () => null } as never,
  documentos,
);
const envioSoporte = new EnvioDocumentoSoporteService(
  facturasServicio,
  new FacturasProveedorRepositorio(dbErp),
  repoEdicion,
  servicio,
  transacciones,
  dian,
  cola,
  reloj,
);

const fallas: string[] = [];
const comprobar = (ok: boolean, texto: string) => {
  console.log(`${ok ? '✔' : '✘'} ${texto}`);
  if (!ok) fallas.push(texto);
};
const errorDe = (e: unknown) =>
  (e as { response?: { error?: string } }).response?.error ?? (e as Error).message;
const TX = 'llx_facturacione_config_cuenta_cobro_transaccion_dian';
const transaccion = async (id: number) =>
  (
    await q(
      dbPhp,
      `SELECT estado, id_dian, CAST(remission_d AS CHAR) AS d, remission_h AS h, cufe,
              JSON_UNQUOTE(COALESCE(json_dian->'$.dataFactura.type_document', json_dian->'$.type_document')) AS tipo
         FROM ${TX} WHERE fk_factura = ?`,
      [id],
    )
  )[0];

// ---------------------------------------------------------------- servidor SMTP falso
const correos: Array<{ de: string; para: string[]; datos: string }> = [];
const smtp = net.createServer((sock) => {
  let de = '';
  let para: string[] = [];
  let enDatos = false;
  let datos = '';
  let resto = '';
  sock.write('220 prueba ESMTP\r\n');
  sock.on('data', (b: Buffer) => {
    resto += b.toString('latin1');
    for (;;) {
      if (enDatos) {
        const fin = resto.indexOf('\r\n.\r\n');
        if (fin < 0) return;
        datos += resto.slice(0, fin);
        resto = resto.slice(fin + 5);
        enDatos = false;
        correos.push({ de, para, datos });
        sock.write('250 OK\r\n');
        continue;
      }
      const n = resto.indexOf('\r\n');
      if (n < 0) return;
      const linea = resto.slice(0, n);
      resto = resto.slice(n + 2);
      const cmd = linea.slice(0, 4).toUpperCase();
      if (cmd === 'EHLO' || cmd === 'HELO') sock.write('250-prueba\r\n250 OK\r\n');
      else if (cmd === 'MAIL') {
        de = linea;
        para = [];
        datos = '';
        sock.write('250 OK\r\n');
      } else if (cmd === 'RCPT') {
        para.push(linea.replace(/^RCPT TO:\s*<?|>.*$/gi, ''));
        sock.write('250 OK\r\n');
      } else if (cmd === 'DATA') {
        enDatos = true;
        sock.write('354 fin con .\r\n');
      } else if (cmd === 'QUIT') {
        sock.end('221 adios\r\n');
        return;
      } else sock.write('250 OK\r\n');
    }
  });
});
await new Promise<void>((ok) => smtp.listen(PUERTO_SMTP, '127.0.0.1', ok));

const pdfServicio = new DocumentoSoportePdfService(
  facturasServicio,
  new FacturasProveedorRepositorio(dbErp),
  repoEdicion,
  transacciones,
  constantes,
  new CorreoDolibarrService(
    constantes,
    {} as never,
    {
      dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
    } as never,
  ),
  config,
  reloj,
);

try {
  const [a, b] = facturas as [number, number, number, number, number];
  const NAS = Number(
    mysql(
      COPIA_PHP,
      "SELECT rowid FROM llx_facturacione_config_creditnote_cuenta_cobro WHERE prefijo = 'NAS'",
    ),
  );
  // DS1 y DS2 validados y aceptados por la DIAN (facturador falso).
  for (const id of [a, b]) {
    await servicio.validar(admin, id, todo, { resolucion: resoluciones.get('DS')! });
    const e = await envioSoporte.enviar(admin, id, todo);
    if (!e.aceptado) throw new Error(`El envío de ${id} no fue aceptado: ${e.mensaje}`);
  }

  // 1. PDF de DS1.
  const p1 = await pdfServicio.pdf(admin, a, todo);
  const c1 = contenidoDocumentoSoporte(p1.datos);
  const cuds1 = String(
    (await q(dbPhp, `SELECT cufe FROM ${TX} WHERE fk_factura = ?`, [a]))[0]?.cufe ?? '',
  );
  comprobar(
    p1.contenido.subarray(0, 5).toString() === '%PDF-' && p1.nombre === 'DS1.pdf',
    `PDF de DS1 (${p1.contenido.length} bytes)`,
  );
  comprobar(
    c1.titulo.startsWith('Documento soporte') &&
      c1.numero === 'No. DS1' &&
      cuds1 !== '' &&
      c1.cuds === cuds1 &&
      c1.qr !== null &&
      c1.autorizacion[1] === 'No 18760000001 de 2026-01-01 - 2027-12-31 autoriza DS-1 a DS-100',
    `DS1: CUDS ${c1.cuds?.slice(0, 12) ?? ''}…, QR y "${c1.autorizacion[1] ?? ''}"`,
  );
  comprobar(
    c1.proveedor.lineas.includes('Correo: proveedor136@prueba.local') &&
      c1.totales.at(-1)?.[0] === 'Total a pagar',
    `DS1: proveedor "${c1.proveedor.nombre}" y totales ${c1.totales.map(([e, v]) => `${e} ${v}`).join(' · ')}`,
  );

  // 2. Nota de ajuste de DS2: creada y validada en erp-node, aceptada y en PDF.
  const linea2 = Number(
    mysql(
      COPIA_PHP,
      `SELECT rowid FROM llx_facture_fourn_det WHERE fk_facture_fourn = ${b} LIMIT 1`,
    ),
  );
  const nota = await edicion.crearNotaCredito(
    admin,
    {
      idOrigen: b,
      refProveedor: 'NA-PDF',
      fecha: '2026-12-05',
      lineas: [{ idLinea: linea2, cantidad: '1' }],
    },
    todo,
  );
  const vn = await servicio.validar(admin, nota.id, todo, { resolucion: NAS });
  const en = await envioSoporte.enviar(admin, nota.id, todo);
  const pn = await pdfServicio.pdf(admin, nota.id, todo);
  const cn = contenidoDocumentoSoporte(pn.datos);
  const cudsNota = String(
    (await q(dbPhp, `SELECT cufe FROM ${TX} WHERE fk_factura = ?`, [nota.id]))[0]?.cufe ?? '',
  );
  comprobar(
    vn.ref === 'NAS1' && en.aceptado && envios.at(-1)?.tipo !== '',
    `nota de ajuste ${vn.ref} validada y aceptada (tipo ${envios.at(-1)?.tipo ?? ''} al facturador)`,
  );
  comprobar(
    cn.titulo === 'Nota de ajuste del documento soporte' &&
      cn.numero === 'No. NAS1' &&
      cn.cuds === cudsNota &&
      cn.cuds !== cuds1 &&
      cn.datos[0]?.[1] === 'DS2' &&
      cn.datos[1]?.[0] === 'CUDS asociado' &&
      cn.autorizacion[0] === 'Autorización nota de ajuste del documento soporte',
    `PDF de la nota: su CUDS, el documento soporte DS2 y su resolución NAS (${cn.autorizacion[1] ?? ''})`,
  );

  // 3. Borrador: "No validado" y sin correo.
  const borrador = facturas[4]!;
  const pb = await pdfServicio.pdf(admin, borrador, todo);
  comprobar(
    contenidoDocumentoSoporte(pb.datos).numero === 'No. No validado',
    'borrador: el PDF dice "No validado"',
  );
  try {
    await pdfServicio.enviarCorreo(admin, borrador, { para: 'x@prueba.local' }, todo);
    comprobar(false, 'borrador: no se envía por correo');
  } catch (err) {
    comprobar(/en borrador/.test(errorDe(err)), `borrador: "${errorDe(err)}"`);
  }

  // 4. Correo de DS1 al proveedor.
  const propuesta = await pdfServicio.propuestaCorreo(admin, a, todo);
  const rc = await pdfServicio.enviarCorreo(admin, a, { para: propuesta.para }, todo);
  const m = correos.at(-1);
  comprobar(
    rc.para === 'proveedor136@prueba.local' &&
      m !== undefined &&
      m.para.includes('proveedor136@prueba.local') &&
      /filename="?DS1\.pdf/.test(m.datos) &&
      /Content-Type: application\/pdf/i.test(m.datos),
    `correo enviado a ${rc.para} con DS1.pdf adjunto (asunto "${propuesta.asunto}")`,
  );
  const ev = await q(
    dbPhp,
    `SELECT code, email_from, email_to, email_subject, elementtype FROM llx_actioncomm
      WHERE fk_element = ? AND code = 'AC_BILL_SUPPLIER_SENTBYMAIL'`,
    [a],
  );
  comprobar(
    ev.length === 1 &&
      ev[0]?.email_from === 'facturas@prueba.local' &&
      ev[0]?.email_to === 'proveedor136@prueba.local' &&
      ev[0]?.elementtype === 'invoice_supplier',
    `evento AC_BILL_SUPPLIER_SENTBYMAIL con remitente, destinatario y asunto "${String(ev[0]?.email_subject ?? '')}"`,
  );
} catch (err) {
  comprobar(false, `error inesperado: ${errorDe(err)}`);
} finally {
  servidor.close();
  smtp.close();
  await dbPhp.end();
  await dbErpPool.end().catch(() => undefined);
  await dbErpServicios.end();
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
}
console.log(fallas.length === 0 ? '\nPRUEBA APROBADA' : `\nFALLAS: ${fallas.length}`);
process.exit(fallas.length === 0 ? 0 : 1);
