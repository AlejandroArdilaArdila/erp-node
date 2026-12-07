/**
 * Comparador de crear y editar presupuestos (cotizaciones): integros (php/presupuestos-copia.php,
 * una operación por proceso, con las llamadas de su ficha y la foto de auditoría de su hook) contra
 * erp-node (PresupuestosEdicionService), cada uno en su COPIA de mercaboy con la misma secuencia.
 * Tras cada operación compara el presupuesto (sin reloj), sus líneas, los eventos de agenda nuevos
 * y las filas de auditoría nuevas. Las correcciones (docs/pendientes-equipo.md, presupuestos etapa
 * B) se marcan ESPERADA. Al terminar borra las dos copias.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-presupuestos.mts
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
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { PresupuestosRepositorio } =
  await import('../../libs/domain/src/facturacion/presupuestos.repositorio.js');
const { PresupuestosEdicionRepositorio } =
  await import('../../libs/domain/src/facturacion/presupuestos-edicion.repositorio.js');
const { PresupuestosEdicionService } =
  await import('../../libs/domain/src/facturacion/presupuestos-edicion.service.js');
const { PresupuestosService } =
  await import('../../libs/domain/src/facturacion/presupuestos.service.js');
const { PresupuestosDocumentoRepositorio } =
  await import('../../libs/domain/src/facturacion/presupuestos-documento.repositorio.js');
const { FacturaDesdePresupuestoRepositorio } =
  await import('../../libs/domain/src/facturacion/factura-desde-presupuesto.repositorio.js');
const { FacturaDesdePresupuestoService } =
  await import('../../libs/domain/src/facturacion/factura-desde-presupuesto.service.js');
const { PresupuestosDocumentoService } =
  await import('../../libs/domain/src/facturacion/presupuestos-documento.service.js');
const { contenidoPresupuesto } =
  await import('../../libs/domain/src/facturacion/presupuesto-pdf.js');
const { PedidoDesdePresupuestoRepositorio } =
  await import('../../libs/domain/src/pedidos/pedido-desde-presupuesto.repositorio.js');
const { PedidoDesdePresupuestoService } =
  await import('../../libs/domain/src/pedidos/pedido-desde-presupuesto.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { phpHtmlEntityDecode } = await import('../../libs/shared/src/php/texto.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_presup_php';
const COPIA_ERP = 'mercaboy_prueba_presup_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-presup-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-presup-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
// Las copias ocupan espacio en el disco de producción: se borran siempre al salir.
process.on('exit', () => {
  for (const copia of [COPIA_PHP, COPIA_ERP]) {
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${copia}`], {
      env: mysqlEnv,
    });
  }
  for (const d of [DOCS_PHP, DOCS_ERP]) rmSync(d, { recursive: true, force: true });
});
const volcado = join(tmpdir(), `presup-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
for (const copia of [COPIA_PHP, COPIA_ERP]) {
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
}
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
const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
// Los servicios de erp-node corren con los permisos de producción (erp_node + el script nuevo).
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-07_presupuestos-escrituras.sql',
  'sql/2026-12-07_presupuestos-cierre.sql',
]);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const q = async (db: ReturnType<typeof pool>, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// ---------------------------------------------------------------- datos (iguales en las dos)
const cliente = Number(
  (
    await q(dbPhp, 'SELECT MIN(rowid) AS id FROM llx_societe WHERE client IN (1, 3) AND status = 1')
  )[0]!.id,
);
const productos = (
  await q(
    dbPhp,
    `SELECT rowid FROM llx_product WHERE tosell = 1 AND price > 0 AND price_min = 0 AND price_min_ttc = 0
     ORDER BY rowid LIMIT 3`,
  )
).map((f) => Number(f.rowid));
const conMinimo = Number(
  (
    await q(
      dbPhp,
      'SELECT MIN(rowid) AS id FROM llx_product WHERE tosell = 1 AND (price_min > 0 OR price_min_ttc > 0)',
    )
  )[0]!.id,
);

// Correo: el usuario 1 con correo y firma, el cliente con correo y un contacto suyo con correo.
for (const db of [dbPhp, dbErpPool]) {
  await q(
    db,
    "UPDATE llx_user SET email = 'admin@prueba.co', signature = '<p>Firma <b>Admin</b></p>' WHERE rowid = 1",
  );
  await q(db, "UPDATE llx_societe SET email = 'cliente@prueba.co' WHERE rowid = ?", [cliente]);
  await q(
    db,
    `INSERT INTO llx_socpeople (datec, fk_soc, entity, lastname, firstname, email, statut, fk_user_creat)
     VALUES (NOW(), ?, 1, 'Pérez, Gómez', 'Ana', 'ana@prueba.co', 1, 1)`,
    [cliente],
  );
}
const contacto = Number(
  (await q(dbPhp, 'SELECT MAX(rowid) AS id FROM llx_socpeople WHERE fk_soc = ?', [cliente]))[0]!.id,
);
// URL pública de Dolibarr (la de su conf.php): la usa el enlace de aprobación del correo.
const urlPublica = execFileSync('php83', [
  '-r',
  'include "/var/www/erp-mercaboy/erp/htdocs/conf/conf.php"; echo $dolibarr_main_url_root;',
]).toString();

interface Op {
  nombre: string;
  op:
    | 'crear'
    | 'linea'
    | 'editar'
    | 'quitar'
    | 'fecha'
    | 'validez'
    | 'entrega'
    | 'refcliente'
    | 'condicion'
    | 'modo'
    | 'notas'
    | 'validar'
    | 'borrador'
    | 'cerrar'
    | 'facturada'
    | 'reabrir'
    | 'pdf'
    | 'enviar'
    | 'borrar';
  datos?: Record<string, unknown>;
  /** Índice de la línea (0, 1…) en el orden en que se agregaron. */
  linea?: number;
  esperada?: string;
}
/** Fecha de hoy en Bogotá (AAAA-MM-DD). */
const HOY = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Bogota' });
const OPS: Op[] = [
  {
    nombre: 'crear borrador',
    op: 'crear',
    datos: { fecha: '2026-12-07', notaPublica: 'Hola', condicionPago: 1, modoPago: 4 },
  },
  {
    nombre: 'línea con el precio del producto',
    op: 'linea',
    datos: { producto: productos[0], cantidad: '2', iva: '0' },
  },
  {
    nombre: 'línea con precio con IVA, descuento y descripción',
    op: 'linea',
    datos: {
      producto: productos[1],
      cantidad: '3',
      precio: '11900',
      conIva: true,
      descuento: '5',
      iva: '19',
      descripcion: 'extra',
    },
  },
  {
    nombre: 'línea con precio sin IVA y descuento en pesos',
    op: 'linea',
    datos: {
      producto: productos[2],
      cantidad: '1',
      precio: '1000',
      iva: '19',
      descuentoMonto: '100',
    },
  },
  {
    nombre: 'línea bajo el precio mínimo',
    op: 'linea',
    datos: { producto: conMinimo, cantidad: '1', descuento: '10', iva: '0' },
  },
  {
    nombre: 'línea con precio mínimo',
    op: 'linea',
    datos: { producto: conMinimo, cantidad: '1', iva: '0' },
  },
  {
    nombre: 'editar la primera (precio sin IVA)',
    op: 'editar',
    linea: 0,
    datos: { cantidad: '4', precio: '9000', iva: '19' },
  },
  {
    nombre: 'editar la segunda (precio con IVA)',
    op: 'editar',
    linea: 1,
    datos: { cantidad: '2', precio: '5000', conIva: true, iva: '19', descuento: '2' },
  },
  {
    nombre: 'editar la segunda sin precio',
    op: 'editar',
    linea: 1,
    datos: { cantidad: '3' },
    esperada:
      'integros la pasa a precio sin IVA (subprice_ttc 0); erp-node conserva el precio con IVA',
  },
  {
    nombre: 'editar la segunda de nuevo con IVA',
    op: 'editar',
    linea: 1,
    datos: { cantidad: '3', precio: '5000', conIva: true, iva: '19', descuento: '2' },
  },
  {
    nombre: 'editar bajo el precio mínimo',
    op: 'editar',
    linea: 3,
    datos: { cantidad: '1', precio: '2000', conIva: true, iva: '0' },
    esperada: 'integros no revisa el mínimo al editar; erp-node sí',
  },
  {
    nombre: 'quitar la línea del mínimo',
    op: 'quitar',
    linea: 3,
    esperada: 'la foto de antes trae el precio que integros sí cambió',
  },
  { nombre: 'quitar la primera', op: 'quitar', linea: 0 },
  { nombre: 'cambiar la fecha', op: 'fecha', datos: { fecha: '2026-12-08' } },
  { nombre: 'cambiar la validez', op: 'validez', datos: { validez: '2026-12-31' } },
  { nombre: 'fecha de entrega', op: 'entrega', datos: { entrega: '2026-12-20' } },
  { nombre: 'ref. del cliente', op: 'refcliente', datos: { refCliente: 'OC-1' } },
  { nombre: 'condición de pago', op: 'condicion', datos: { condicionPago: 2 } },
  { nombre: 'modo de pago', op: 'modo', datos: { modoPago: 2 } },
  { nombre: 'nota privada', op: 'notas', datos: { notaPrivada: 'priv' } },
  {
    nombre: 'nota pública con variables',
    op: 'notas',
    datos: {
      notaPublica:
        '<p>Gracias por <strong>su</strong> interés &amp; confianza.</p><p>Pago: __CONDICION_PAGO__</p><p>Envío: __METODO_ENVIO__</p>',
    },
  },
  { nombre: 'PDF en borrador', op: 'pdf' },
  { nombre: 'validar', op: 'validar' },
  { nombre: 'PDF validado', op: 'pdf' },
  {
    nombre: 'enviar al cliente y a un contacto, con copia y el PDF',
    op: 'enviar',
    datos: { destinatarios: ['thirdparty', 'contacto'], copia: 'copia@prueba.co', adjuntar: true },
  },
  { nombre: 'ref. del cliente validado', op: 'refcliente', datos: { refCliente: 'OC-2' } },
  { nombre: 'nota pública validado', op: 'notas', datos: { notaPublica: 'Chao' } },
  { nombre: 'volver a borrador', op: 'borrador' },
  { nombre: 'validar de nuevo (conserva la ref)', op: 'validar' },
  {
    nombre: 'cerrar firmado con nota (crea el pedido)',
    op: 'cerrar',
    datos: { estado: 2, nota: 'Aprobada por teléfono' },
  },
  { nombre: 'clasificar facturado', op: 'facturada' },
  { nombre: 'reabrir desde facturado', op: 'reabrir' },
  { nombre: 'cerrar no firmado', op: 'cerrar', datos: { estado: 3, nota: 'Muy caro' } },
  {
    nombre: 'facturar no firmado',
    op: 'facturar',
    datos: { fecha: HOY, condicionPago: 2 },
  },
  { nombre: 'reabrir desde no firmado', op: 'reabrir' },
  { nombre: 'cerrar firmado otra vez (ya tiene pedido)', op: 'cerrar', datos: { estado: 2 } },
  {
    nombre: 'facturar con fecha futura',
    op: 'facturar',
    datos: { fecha: '2099-01-01', condicionPago: 2 },
  },
  {
    nombre: 'facturar todas las líneas, con cuenta y contacto',
    op: 'facturar',
    datos: { fecha: HOY, condicionPago: 2, cuenta: 3, contacto: 'contacto' },
  },
  {
    nombre: 'facturar solo la primera línea, con notas y otro CIIU',
    op: 'facturar',
    datos: {
      fecha: HOY,
      condicionPago: 1,
      // Índice 1: la línea con IVA, descuento y descripción (la 0 ya se quitó).
      lineas: [1],
      notaPublica: ' Pública ',
      notaPrivada: 'Privada',
      ciiu: '47111',
    },
  },
  {
    nombre: 'enviar firmado a un correo escrito, sin PDF',
    op: 'enviar',
    datos: { destinatarios: [], paraLibre: 'otro@prueba.co', adjuntar: false },
  },
  {
    nombre: 'borrar',
    op: 'borrar',
    esperada: 'Corrige integros: no borra un presupuesto del que ya salió un pedido',
  },
];

const ids: Record<'php' | 'erp', number> = { php: 0, erp: 0 };
const lineas: Record<'php' | 'erp', number[]> = { php: [], erp: [] };

const php = (o: Op) => {
  const entrada: Record<string, unknown> = {
    op: o.op,
    usuario: 1,
    id: ids.php,
    cliente,
    validez: 15,
    ...o.datos,
  };
  if (o.linea !== undefined) entrada.linea = lineas.php[o.linea];
  if (Array.isArray(entrada.lineas))
    entrada.lineas = (entrada.lineas as number[]).map((i) => lineas.php[i]);
  if (entrada.contacto === 'contacto') entrada.contacto = contacto;
  if (Array.isArray(entrada.destinatarios)) {
    entrada.destinatarios = (entrada.destinatarios as string[]).map((d) =>
      d === 'contacto' ? contacto : d,
    );
  }
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=America/Bogota', 'sql/diagnostico/php/presupuestos-copia.php'],
    {
      env: { ...env, COPIA: COPIA_PHP, DOCUMENTOS: DOCS_PHP, ENTRADA: JSON.stringify(entrada) },
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    error?: string;
    id?: number;
    idLinea?: number;
    contenido?: unknown;
    asunto?: string;
    mensaje?: string;
  };
  if (o.op === 'pdf' && s.ok) return `contenido ${normalizarPdf(s.contenido)}`;
  if (o.op === 'enviar' && s.ok)
    return `aceptada\n${normalizarCorreo(s.asunto ?? '', s.mensaje ?? '')}`;
  if (o.op === 'crear' && s.ok) ids.php = s.id ?? 0;
  if (o.op === 'linea' && s.ok) lineas.php.push(s.idLinea ?? 0);
  // La ficha muestra el mensaje en HTML: se compara el texto que ve el usuario.
  return s.ok ? 'aceptada' : `rechazada: ${phpHtmlEntityDecode(s.error ?? '')}`;
};

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const reloj = new Reloj();
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? DOCS_ERP : env[k]),
} as never);
const servicio = new PresupuestosEdicionService(
  new PresupuestosEdicionRepositorio(),
  new PresupuestosRepositorio(dbErp),
  transacciones,
  constantes,
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  reloj,
);
const pedidos = new PedidoDesdePresupuestoService(
  new PedidoDesdePresupuestoRepositorio(),
  constantes,
);
const configCorreo = new AppConfig({
  get: (k: string) =>
    k === 'DOL_DOCUMENTS_ROOT' ? DOCS_ERP : k === 'DOLIBARR_URL_PUBLICA' ? urlPublica : env[k],
} as never);
let enviado: Record<string, unknown> | null = null;
const correoFalso = {
  transporte: () => ({
    sendMail: (m: Record<string, unknown>) => {
      enviado = m;
      return Promise.resolve({ messageId: m.messageId });
    },
  }),
};
const documento = new PresupuestosDocumentoService(
  new PresupuestosService(new PresupuestosRepositorio(dbErp)),
  new PresupuestosDocumentoRepositorio(dbErp),
  servicio,
  constantes,
  correoFalso as never,
  configCorreo,
);
const facturas = new FacturaDesdePresupuestoService(
  new FacturaDesdePresupuestoRepositorio(),
  new PresupuestosEdicionRepositorio(),
  new PresupuestosRepositorio(dbErp),
  transacciones,
  constantes,
  reloj,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

/** Texto plano del PDF para comparar (párrafos unidos y sin espacios de más). */
const plano = (t: string) =>
  t
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .join('\n');
function normalizarPdf(c: unknown): string {
  const x = c as Record<string, unknown>;
  return JSON.stringify({
    ...x,
    // Corrección: integros junta en una línea los saltos de la descripción (dol_string_nohtmltag
    // con removelinefeed); erp-node los conserva. Se compara el texto.
    filas: (x.filas as string[][]).map((f) =>
      f.map((celda, j) =>
        j === 2
          ? celda.replace(
              /^([^\n]*\n)([\s\S]*)$/,
              (_, a: string, b: string) => a + b.replace(/\s*\n\s*/g, ' '),
            )
          : celda,
      ),
    ),
    intro: plano(String(x.intro ?? '')),
    condiciones: plano((x.condiciones as string[]).join('\n')),
  });
}
/** La clave del enlace de firma no se imprime: se cambia por su hash corto. */
const sinClave = (t: string) =>
  t.replace(/securekey=([0-9a-f]+)/g, (_, k: string) => `securekey=<${k.length}:${k.slice(-4)}>`);
const normalizarCorreo = (asunto: string, mensaje: string) =>
  sinClave(`asunto: ${asunto}\nmensaje: ${mensaje}`);
const erp = async (o: Op) => {
  try {
    const d = o.datos ?? {};
    const linea = o.linea !== undefined ? lineas.erp[o.linea]! : 0;
    const cabecera = (c: Record<string, unknown>) =>
      servicio.editarCabecera(admin, ids.erp, c, todo);
    if (o.op === 'crear') {
      ids.erp = (await servicio.crear(admin, { idCliente: cliente, ...d }, todo)).id;
    } else if (o.op === 'linea') {
      const r = await servicio.agregarLinea(
        admin,
        ids.erp,
        {
          idProducto: d.producto,
          cantidad: d.cantidad,
          precio: d.precio,
          precioIncluyeIva: d.conIva,
          descuento: d.descuento,
          descuentoMonto: d.descuentoMonto,
          iva: d.iva,
          descripcion: d.descripcion,
        },
        todo,
      );
      lineas.erp.push(r.idLinea);
    } else if (o.op === 'editar') {
      await servicio.editarLinea(
        admin,
        ids.erp,
        linea,
        {
          cantidad: d.cantidad,
          precio: d.precio,
          precioIncluyeIva: d.conIva,
          descuento: d.descuento,
          iva: d.iva,
        },
        todo,
      );
    } else if (o.op === 'quitar') await servicio.borrarLinea(admin, ids.erp, linea, todo);
    else if (o.op === 'fecha') await cabecera({ fecha: d.fecha });
    else if (o.op === 'validez') await cabecera({ finValidez: d.validez });
    else if (o.op === 'entrega') await cabecera({ entrega: d.entrega });
    else if (o.op === 'refcliente') await cabecera({ refCliente: d.refCliente });
    else if (o.op === 'condicion') await cabecera({ condicionPago: d.condicionPago });
    else if (o.op === 'modo') await cabecera({ modoPago: d.modoPago });
    else if (o.op === 'notas') await cabecera(d);
    else if (o.op === 'validar') await servicio.validar(admin, ids.erp, todo);
    else if (o.op === 'borrador') await servicio.aBorrador(admin, ids.erp, todo);
    else if (o.op === 'cerrar') {
      const estado = d.estado === 2 ? 'firmado' : 'no_firmado';
      await servicio.cerrar(admin, ids.erp, { estado, nota: d.nota }, todo, pedidos);
    } else if (o.op === 'facturada') await servicio.clasificarFacturado(admin, ids.erp, todo);
    else if (o.op === 'reabrir') await servicio.reabrir(admin, ids.erp, todo);
    else if (o.op === 'pdf') {
      const { datos } = await documento.datosPdf(admin, ids.erp, todo);
      return `contenido ${normalizarPdf(contenidoPresupuesto(datos))}`;
    } else if (o.op === 'enviar') {
      const f = await documento.formularioCorreo(admin, ids.erp, null, todo);
      enviado = null;
      await documento.enviarCorreo(
        admin,
        ids.erp,
        {
          remitente: 'user',
          destinatarios: ((d.destinatarios as string[]) ?? []).map((x) =>
            x === 'contacto' ? contacto : x,
          ),
          paraLibre: d.paraLibre ?? '',
          copia: d.copia ?? '',
          asunto: f.asunto,
          mensaje: f.mensaje,
          adjuntar: d.adjuntar,
        },
        todo,
      );
      const m = enviado as Record<string, unknown> | null;
      return `aceptada\n${normalizarCorreo(String(m?.subject ?? ''), String(m?.html ?? m?.text ?? ''))}`;
    } else if (o.op === 'facturar') {
      await facturas.crear(
        admin,
        ids.erp,
        {
          fecha: d.fecha,
          condicionPago: d.condicionPago,
          cuenta: d.cuenta ?? null,
          contacto: d.contacto === 'contacto' ? contacto : null,
          lineas: Array.isArray(d.lineas)
            ? (d.lineas as number[]).map((i) => lineas.erp[i]!)
            : undefined,
          notaPublica: d.notaPublica ?? '',
          notaPrivada: d.notaPrivada ?? '',
          ciiu: d.ciiu ?? null,
          tipoFactura: d.tipoFac ?? null,
        },
        todo,
      );
    } else await servicio.borrar(admin, ids.erp, todo);
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String((e as { cause?: unknown }).cause ?? e)}`;
  }
};

const sinReloj = (f: Record<string, unknown>) => {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) {
    if (
      ['tms', 'datec', 'date_valid', 'date_signature', 'date_cloture', 'date_creation'].includes(k)
    )
      r[k] = v === null ? null : 'fecha';
    else r[k] = v;
  }
  return r;
};
const ultimo = async (db: ReturnType<typeof pool>) => ({
  evento: Number((await q(db, 'SELECT COALESCE(MAX(id), 0) AS m FROM llx_actioncomm'))[0]!.m),
  auditoria: Number(
    (await q(db, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
  ),
});
/**
 * Lo que dejó la operación (eventos y auditoría desde lo último visto en esa copia). Los ids de
 * evento van relativos a ese punto: tras una diferencia ESPERADA las copias quedan corridas.
 */
const estado = async (
  db: ReturnType<typeof pool>,
  id: number,
  desde: { evento: number; auditoria: number },
) => {
  const rel = (v: unknown) => (v === null ? null : `+${Number(v) - desde.evento}`);
  const f = await estadoCrudo(db, id, desde);
  return {
    ...f,
    eventos: f.eventos.map((e) => ({ ...e, id: rel(e.id), ref: rel(e.ref) })),
    recursos: f.recursos.map((r) => ({ ...r, fk_actioncomm: rel(r.fk_actioncomm) })),
    auditoria: f.auditoria.map((a) => ({
      ...a,
      fk_actioncomm: rel(a.fk_actioncomm),
      // correo_<id del evento>: relativo, como los demás ids de evento.
      cambios: String(a.cambios).replace(/correo_(\d+)/g, (_, n: string) => `correo_${rel(n)}`),
    })),
  };
};
const estadoCrudo = async (
  db: ReturnType<typeof pool>,
  id: number,
  desde: { evento: number; auditoria: number },
) => ({
  presupuesto: (await q(db, 'SELECT * FROM llx_propal WHERE rowid = ?', [id])).map((f) =>
    sinReloj(f),
  ),
  extras: await q(db, 'SELECT * FROM llx_propal_extrafields WHERE fk_object = ?', [id]),
  lineas: (await q(db, 'SELECT * FROM llx_propaldet WHERE fk_propal = ? ORDER BY rang', [id])).map(
    ({ tms: _t, ...resto }) => resto,
  ),
  cliente: await q(db, 'SELECT client FROM llx_societe WHERE rowid = ?', [cliente]),
  vinculos: (
    await q(
      db,
      `SELECT * FROM llx_element_element
       WHERE (sourcetype = 'propal' AND fk_source = ?) OR (targettype = 'propal' AND fk_target = ?)`,
      [id, id],
    )
  ).map(({ rowid: _r, ...resto }) => resto),
  pedidos: (
    await q(
      db,
      `SELECT c.* FROM llx_commande c JOIN llx_element_element e ON e.fk_target = c.rowid
       AND e.targettype = 'commande' AND e.sourcetype = 'propal' AND e.fk_source = ? ORDER BY c.rowid`,
      [id],
    )
  ).map((f) => sinReloj(f)),
  lineasPedido: (
    await q(
      db,
      `SELECT d.* FROM llx_commandedet d JOIN llx_element_element e ON e.fk_target = d.fk_commande
       AND e.targettype = 'commande' AND e.sourcetype = 'propal' AND e.fk_source = ? ORDER BY d.rowid`,
      [id],
    )
  ).map(({ rowid: _r, ...resto }) => resto),
  extrasPedido: (
    await q(
      db,
      `SELECT x.* FROM llx_commande_extrafields x JOIN llx_element_element e ON e.fk_target = x.fk_object
       AND e.targettype = 'commande' AND e.sourcetype = 'propal' AND e.fk_source = ?`,
      [id],
    )
  ).map(({ rowid: _r, tms: _t, ...resto }) => resto),
  facturas: (
    await q(
      db,
      `SELECT f.* FROM llx_facture f JOIN llx_element_element e ON e.fk_target = f.rowid
       AND e.targettype = 'facture' AND e.sourcetype = 'propal' AND e.fk_source = ? ORDER BY f.rowid`,
      [id],
    )
  ).map((f) => sinReloj(f)),
  lineasFactura: (
    await q(
      db,
      `SELECT d.* FROM llx_facturedet d JOIN llx_element_element e ON e.fk_target = d.fk_facture
       AND e.targettype = 'facture' AND e.sourcetype = 'propal' AND e.fk_source = ? ORDER BY d.rowid`,
      [id],
    )
  ).map(({ rowid: _r, fecha_creacion: c, ...resto }) => ({
    ...resto,
    fecha_creacion: c ? 'fecha' : c,
  })),
  extrasFactura: (
    await q(
      db,
      `SELECT x.* FROM llx_facture_extrafields x JOIN llx_element_element e ON e.fk_target = x.fk_object
       AND e.targettype = 'facture' AND e.sourcetype = 'propal' AND e.fk_source = ?`,
      [id],
    )
  ).map(({ rowid: _r, tms: _t, fechas: f, ...resto }) => ({ ...resto, fechas: f ? 'fecha' : f })),
  extrasLineasFactura: (
    await q(
      db,
      `SELECT x.* FROM llx_facturedet_extrafields x JOIN llx_facturedet d ON d.rowid = x.fk_object
       JOIN llx_element_element e ON e.fk_target = d.fk_facture
       AND e.targettype = 'facture' AND e.sourcetype = 'propal' AND e.fk_source = ? ORDER BY x.fk_object`,
      [id],
    )
  ).map(({ rowid: _r, tms: _t, ...resto }) => resto),
  eventos: await q(
    db,
    `SELECT id, ref, code, fk_action, label, note, fk_soc, fk_user_author, fk_user_action, elementtype,
            fk_element, percent, fk_contact, email_from, email_to, email_tocc, email_tobcc,
            email_subject, email_msgid FROM llx_actioncomm WHERE id > ? ORDER BY id`,
    [desde.evento],
  ).then((filas) =>
    filas.map((f) => ({
      ...f,
      note: typeof f.note === 'string' ? sinClave(f.note) : f.note,
      // uniqid de CMailFile: cambia en cada envío.
      email_msgid:
        typeof f.email_msgid === 'string'
          ? f.email_msgid.replace(/^[0-9a-f]{13}\d\.\d{8}/, 'uniqid')
          : f.email_msgid,
    })),
  ),
  recursos: await q(
    db,
    `SELECT fk_actioncomm, element_type, fk_element, answer_status, mandatory, transparency
     FROM llx_actioncomm_resources WHERE fk_actioncomm > ? ORDER BY fk_actioncomm, element_type, fk_element`,
    [desde.evento],
  ),
  auditoria: await q(
    db,
    `SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios
     FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid`,
    [desde.auditoria],
  ),
});

let diferencias = 0;
for (const o of OPS) {
  const [dp, de] = [await ultimo(dbPhp), await ultimo(dbErpPool)];
  const p = php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp, ids.php, dp);
  const se = await estado(dbErpPool, ids.erp, de);
  const respuesta = p === e;
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = respuesta && distintos.length === 0;
  if (igual) console.log(`  igual      ${o.nombre}: ${e}`);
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
}
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
