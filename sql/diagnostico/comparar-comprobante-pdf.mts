/**
 * Comparador del PDF del comprobante de egreso y del recibo de caja: integros
 * (php/comprobante-pdf.php: el Documentos::descargarDocumento real, tipos 1 y 2, con un TCPDF que
 * anota cada celda) contra erp-node (maquetarComprobante con los datos de
 * EgresosListadoRepositorio.datosPdf y RecibosCajaRepositorio.datosPdf, leídos con los permisos de
 * producción). Usa egresos reales de una COPIA de mercaboy y crea recibos de prueba; compara celda
 * por celda. Las correcciones (docs/pendientes-equipo.md) se marcan ESPERADA. Al terminar borra la
 * copia.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-comprobante-pdf.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync, mkdirSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { RecibosCajaRepositorio } =
  await import('../../libs/domain/src/facturacion/recibos-caja.repositorio.js');
const { EgresosListadoRepositorio } =
  await import('../../libs/domain/src/compras/egresos-listado.repositorio.js');
const { maquetarComprobante } =
  await import('../../libs/domain/src/contabilidad/comprobante-pdf.js');
const { htmlATextoPlano } = await import('../../libs/dolibarr/src/pdf/integros-pdf.js');
const { phpHtmlEntityDecode } = await import('../../libs/shared/src/php/texto.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_cepdf';
const DOCS = join(tmpdir(), 'documentos-prueba-cepdf');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCS, { recursive: true, force: true });
mkdirSync(DOCS, { recursive: true });
process.on('exit', () => {
  execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
    env: mysqlEnv,
  });
  rmSync(DOCS, { recursive: true, force: true });
});
const volcado = join(tmpdir(), `cepdf-${process.pid}.sql`);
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
rmSync(volcado);

const pool = (usuario = env.LEGACY_DB_USER, clave = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: usuario,
    password: clave,
    database: COPIA,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
const admin = pool();
const q = async (s: string, p: unknown[] = []) =>
  ((await admin.query(s, p)) as unknown as [Filas])[0];

// ---------------------------------------------------------------- documentos de la copia
const entero = async (s: string) => Number((await q(s))[0]?.id ?? 0);
// Egresos reales con asiento: a un tercero, a un usuario (tipo 3), con nota contable amarrada y el
// de más líneas.
const conAsiento = `EXISTS (SELECT 1 FROM llx_integros_accounting_bookkeeping b
  WHERE b.doc_type = 'certificado_egreso' AND b.piece_num = e.rowid AND b.doc_ref = e.ref)`;
const egTercero = await entero(
  `SELECT MAX(e.rowid) AS id FROM llx_integros_comprobantes_egresos e
    WHERE e.tipo_fk_soc IN (1, 2) AND e.entity = 1 AND ${conAsiento}`,
);
const egUsuario = await entero(
  `SELECT MAX(e.rowid) AS id FROM llx_integros_comprobantes_egresos e
    WHERE e.tipo_fk_soc = 3 AND e.entity = 1 AND ${conAsiento}`,
);
const egNota = await entero(
  `SELECT MAX(d.fk_egreso) AS id FROM llx_integros_comprobantes_egresos_detail d
     JOIN llx_integros_comprobantes_egresos e ON e.rowid = d.fk_egreso
    WHERE d.fk_nota_contable IS NOT NULL AND e.entity = 1 AND ${conAsiento}`,
);
const egLargo = await entero(
  `SELECT b.piece_num AS id FROM llx_integros_accounting_bookkeeping b
     JOIN llx_integros_comprobantes_egresos e ON e.rowid = b.piece_num AND e.ref = b.doc_ref
    WHERE b.doc_type = 'certificado_egreso' AND e.entity = 1
    GROUP BY b.piece_num ORDER BY COUNT(*) DESC, b.piece_num DESC LIMIT 1`,
);
// Con factura de proveedor amarrada (ref externa distinta de la interna).
const egFactura = await entero(
  `SELECT MAX(b.piece_num) AS id FROM llx_integros_accounting_bookkeeping b
     JOIN llx_integros_comprobantes_egresos e ON e.rowid = b.piece_num AND e.ref = b.doc_ref
     JOIN llx_facture_fourn ff ON ff.ref = b.doc_amarre_ref AND ff.entity = b.entity
    WHERE b.doc_type = 'certificado_egreso' AND e.entity = 1 AND COALESCE(ff.ref_supplier, '') != ''`,
);

// Recibos de caja de prueba (la copia del banco no tiene).
const cuentas = await q(
  `SELECT codigo FROM llx_cuentas_contables WHERE estado = 1 ORDER BY LENGTH(nombre) DESC, codigo LIMIT 20`,
);
const cliente = await entero(
  `SELECT MIN(s.rowid) AS id FROM llx_societe s JOIN llx_c_ciudades_fe c ON c.code = s.zip
    WHERE s.status = 1 AND s.client IN (1, 3) AND COALESCE(s.phone, '') != ''`,
);
const bancos = (await q(`SELECT rowid FROM llx_bank_account ORDER BY rowid LIMIT 3`)).map((f) =>
  Number(f.rowid),
);
async function recibo(
  ref: string,
  valor: number,
  observacion: string,
  medios: number[],
  lineas: Array<{ amarre: string | null; etiqueta: string; debito: number; credito: number }>,
  ruido = false,
): Promise<number> {
  const r = (await admin.query(
    `INSERT INTO llx_integros_recibo_caja (ref, entity, fk_soc, tipo_fk_soc, tipo, amount, observacion, estado,
       fecha_recibido, fk_user_creat, date_creation, date_modif)
     VALUES (?, 1, ?, 1, 1, ?, ?, 1, '2026-11-28 15:30:00', 1, NOW(), NOW())`,
    [ref, cliente, valor, observacion],
  )) as unknown as [{ insertId: number }];
  const id = r[0].insertId;
  for (const m of medios) {
    await admin.query(
      `INSERT INTO llx_integros_recibo_caja_metodos_pago (fk_recibo_caja, entity, amount, fk_metodo_pago)
       VALUES (?, 1, ?, ?)`,
      [id, valor / medios.length, m],
    );
  }
  const asiento = async (l: (typeof lineas)[number], i: number, tipo: string, pieza: number) =>
    admin.query(
      `INSERT INTO llx_integros_accounting_bookkeeping (entity, piece_num, doc_date, doc_type, doc_ref, fk_doc,
         doc_amarre_ref, fk_docdet, tipo_tercero, fk_tercero, numero_compte, label_compte, label_operation,
         debit, credit, fk_user_author, code_journal, date_creation)
       VALUES (1, ?, '2026-11-28', ?, ?, ?, ?, 0, 1, ?, ?, '', ?, ?, ?, 1, 'RC', NOW())`,
      [
        pieza,
        tipo,
        ref,
        id,
        l.amarre,
        cliente,
        String(cuentas[i % cuentas.length]!.codigo),
        l.etiqueta,
        l.debito,
        l.credito,
      ],
    );
  for (const [i, l] of lineas.entries()) await asiento(l, i, 'recibo_caja', id);
  if (ruido) await asiento(lineas[0]!, 7, 'customer_invoice', 999999);
  return id;
}
const rcCorto = cliente
  ? await recibo(
      'RC2611-9001',
      1250000,
      'Abono a facturas de noviembre',
      [bancos[0]!],
      [
        { amarre: null, etiqueta: 'Recaudo en caja', debito: 1250000, credito: 0 },
        { amarre: 'FV2611-0101', etiqueta: 'Pago factura', debito: 0, credito: 750000 },
        { amarre: 'FV2611-0102', etiqueta: 'Abono factura', debito: 0, credito: 500000 },
      ],
    )
  : 0;
const rcMedios = cliente
  ? await recibo(
      'RC2611-9002',
      921300.5,
      'Pago con <b>dos</b> medios &amp; nota larga que ocupa más de una línea en la caja de observaciones del recibo de caja',
      bancos.slice(0, 2),
      [
        { amarre: null, etiqueta: 'Recaudo banco', debito: 921300.5, credito: 0 },
        { amarre: 'FV2611-0103', etiqueta: '', debito: 0, credito: 921300.5 },
      ],
    )
  : 0;
const rcRuido = cliente
  ? await recibo(
      'RC2611-9003',
      21000000,
      '',
      [bancos[0]!],
      [
        { amarre: null, etiqueta: 'Recaudo', debito: 21000000, credito: 0 },
        { amarre: 'FV2611-0104', etiqueta: 'Pago', debito: 0, credito: 21000000 },
      ],
      true,
    )
  : 0;
const rcLargo = cliente
  ? await recibo(
      'RC2611-9004',
      1300000,
      'Abono a varias facturas',
      [bancos[0]!],
      [
        { amarre: null, etiqueta: 'Recaudo', debito: 1300000, credito: 0 },
        ...Array.from({ length: 13 }, (_, i) => ({
          amarre: `FV2611-02${String(i).padStart(2, '0')}`,
          etiqueta: '',
          debito: 0,
          credito: 100000,
        })),
      ],
    )
  : 0;
console.log(
  `Egresos: tercero ${egTercero}, usuario ${egUsuario}, nota ${egNota}, largo ${egLargo}, factura ${egFactura}. Recibos: ${rcCorto}, ${rcMedios}, ${rcRuido}.`,
);

// ---------------------------------------------------------------- casos
interface Caso {
  nombre: string;
  tipo: 'egreso' | 'recibo';
  id: number;
  tipoDoc: 'LETTER' | 'LEGAL';
  copias: 1 | 2;
  detalle: '0' | '1';
  cuenta: '0' | '1';
  referencia: 'interna' | 'externa' | 'ambas';
  esperada?: string;
}
const base = {
  tipoDoc: 'LETTER',
  copias: 1,
  detalle: '0',
  cuenta: '1',
  referencia: 'externa',
} as const;
const CASOS: Caso[] = [
  { ...base, nombre: 'egreso a tercero', tipo: 'egreso', id: egTercero },
  { ...base, nombre: 'egreso a usuario', tipo: 'egreso', id: egUsuario },
  { ...base, nombre: 'egreso con nota contable', tipo: 'egreso', id: egNota },
  {
    ...base,
    nombre: 'egreso con factura, ref interna',
    tipo: 'egreso',
    id: egFactura,
    referencia: 'interna',
  },
  {
    ...base,
    nombre: 'egreso con factura, ambas refs',
    tipo: 'egreso',
    id: egFactura,
    referencia: 'ambas',
  },
  {
    ...base,
    nombre: 'egreso largo, oficio, detalle',
    tipo: 'egreso',
    id: egLargo,
    tipoDoc: 'LEGAL',
    detalle: '1',
  },
  {
    ...base,
    nombre: 'egreso, 2 copias sin cuenta',
    tipo: 'egreso',
    id: egTercero,
    copias: 2,
    cuenta: '0',
  },
  { ...base, nombre: 'recibo corto', tipo: 'recibo', id: rcCorto },
  {
    ...base,
    nombre: 'recibo con dos medios y observación',
    tipo: 'recibo',
    id: rcMedios,
    detalle: '1',
  },
  {
    ...base,
    nombre: 'recibo con dos medios, 2 copias, carta',
    tipo: 'recibo',
    id: rcMedios,
    copias: 2,
  },
  {
    ...base,
    nombre: 'recibo de 14 líneas, 2 copias (no caben en la hoja)',
    tipo: 'recibo',
    id: rcLargo,
    copias: 2,
  },
  {
    ...base,
    nombre: 'recibo, 2 copias, oficio',
    tipo: 'recibo',
    id: rcCorto,
    copias: 2,
    tipoDoc: 'LEGAL',
  },
  {
    ...base,
    nombre: 'recibo con otro documento de la misma ref',
    tipo: 'recibo',
    id: rcRuido,
    esperada:
      'Corrige integros: el asiento se busca por tipo y número de documento, no solo por la ref',
  },
];

// ---------------------------------------------------------------- integros
interface Celda {
  tipo: string;
  pagina?: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  texto?: string;
  fuente?: string;
  borde?: string;
  alinea?: string;
  yDespues?: number;
  paginas?: number;
  lineas?: string[];
}
const r2 = (v: number | undefined) =>
  v === undefined ? '' : (Math.round(v * 100) / 100).toFixed(2);
/** El texto de la celda HTML como se ve: sin etiquetas y con los espacios juntos. */
const textoHtml = (t: string) =>
  htmlATextoPlano(phpHtmlEntityDecode(t))
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .join('\n');
const partes = (c: Celda) =>
  c.lineas && c.lineas.length > 0
    ? ` ⟨${c.lineas.map((l) => l.replace(/\s+$/u, '')).join(' ⏎ ')}⟩`
    : '';
const linea = (c: Celda) =>
  c.tipo === 'Fin'
    ? `Fin páginas=${c.paginas}`
    : c.tipo === 'HTML'
      ? `HTML p${c.pagina} x${r2(c.x)} y${r2(c.y)} w${r2(c.w)} →y${r2(c.yDespues)} | ${textoHtml(c.texto ?? '')}`
      : `${c.tipo} p${c.pagina} x${r2(c.x)} y${r2(c.y)} w${r2(c.w)} h${r2(c.h)} ${c.fuente} [${c.borde ?? ''}${c.alinea ?? ''}] | ${c.texto ?? ''}${partes(c)}`;

let guionesSuaves = 0;
function php(c: Caso): Celda[] {
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=America/Bogota', 'sql/diagnostico/php/comprobante-pdf.php'],
    {
      env: {
        ...env,
        COPIA,
        DOCUMENTOS: DOCS,
        TIPO: c.tipo === 'egreso' ? '1' : '2',
        ENTRADA: JSON.stringify({
          id: c.id,
          tipoDoc: c.tipoDoc,
          cantidadPaginas: c.copias,
          mostrarDetalle: c.detalle,
          mostrarCuenta: c.cuenta,
          tipoReferencia: c.referencia,
        }),
      },
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop()!) as { celdas: Celda[] };
  return s.celdas.map((x) => {
    // Corrige integros: ICU deja un guion suave (U+00AD) en «nove\u00ADcientos» del valor en letras.
    const texto = x.texto?.replaceAll('\u00AD', '');
    if (texto !== x.texto) guionesSuaves++;
    return { ...x, texto, borde: x.borde === '0' ? '' : x.borde };
  });
}

// ---------------------------------------------------------------- erp-node
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, []);
const dbServicios = pool(limitado.usuario, limitado.clave);
const db = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const recibos = new RecibosCajaRepositorio(db);
const egresos = new EgresosListadoRepositorio(db);
const constantes = new ConstantesService(new ConstantesRepositorio(db), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);

async function erp(c: Caso): Promise<Celda[]> {
  const d =
    c.tipo === 'egreso'
      ? await egresos.datosPdf(c.id, 1, c.referencia)
      : await recibos.datosPdf(c.id, 1);
  if (!d) throw new Error(`sin ${c.tipo} ${c.id}`);
  const v = await constantes.valores([
    'MAIN_INFO_SOCIETE_NOM',
    'MAIN_INFO_SIREN',
    'MAIN_INFO_SOCIETE_ADDRESS',
    'MAIN_INFO_SOCIETE_STATE',
    'MAIN_INFO_SOCIETE_COUNTRY',
  ]);
  const lienzo = maquetarComprobante(
    c.tipo,
    {
      ...d,
      empresa: {
        nombre: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
        nit: v.get('MAIN_INFO_SIREN') ?? '',
        direccion: v.get('MAIN_INFO_SOCIETE_ADDRESS') ?? '',
        departamento: (v.get('MAIN_INFO_SOCIETE_STATE') ?? '').split(':')[2] ?? '',
        pais: (v.get('MAIN_INFO_SOCIETE_COUNTRY') ?? '').split(':')[2] ?? '',
      },
    },
    {
      papel: c.tipoDoc,
      copias: c.copias,
      mostrarCuenta: c.cuenta === '1',
      mostrarDetalle: c.detalle === '1',
      // El banco no tiene el logo (DOL_DATA_ROOT de prueba).
      logo: null,
    },
  );
  return [
    // El grabador de integros no anota Rect (el marco de cada forma de pago).
    ...lienzo.celdas
      .filter((x) => x.tipo !== 'Rect')
      .map((x): Celda => ({
        tipo: x.tipo,
        pagina: x.pagina,
        x: x.x,
        y: x.y,
        w: x.w,
        h: x.h,
        texto: x.texto,
        fuente: `${x.fuente} ${x.puntos}`,
        borde: x.borde === '0' ? '' : x.borde,
        alinea: x.alinea,
        yDespues: x.y + x.h,
        lineas: x.lineas,
      })),
    { tipo: 'Fin', paginas: lienzo.paginas },
  ];
}

// ---------------------------------------------------------------- comparar
let diferencias = 0;
let cortadas = 0;
/**
 * Corrige integros: en una celda de varias líneas TCPDF dibuja una menos cuando el alto de la fila
 * es justo el del texto (maxh = alto y redondeo), y la última línea no sale; erp-node las dibuja
 * todas. Si lo de integros es el comienzo de lo de erp-node, se toma como igual (y se cuenta).
 */
function igualarCortadas(a: Celda[], b: Celda[]): Celda[] {
  return b.map((y, i) => {
    const x = a[i];
    if (
      x?.tipo === 'MultiCell' &&
      y.tipo === 'MultiCell' &&
      x.lineas &&
      y.lineas &&
      x.lineas.length < y.lineas.length &&
      x.lineas.every((l, j) => l.replace(/\s+$/u, '') === y.lineas![j]!.replace(/\s+$/u, ''))
    ) {
      cortadas++;
      return { ...y, lineas: x.lineas };
    }
    return y;
  });
}
/** Iguales salvo diferencias de redondeo de punto flotante (±0.011 mm) en las medidas. */
function iguales(x: Celda | undefined, y: Celda | undefined): boolean {
  if (!x || !y) return x === y;
  const cerca = (a?: number, b?: number) =>
    a === undefined || b === undefined ? a === b : Math.abs(a - b) <= 0.011;
  const sinMedidas = (c: Celda) =>
    linea({ ...c, x: 0, y: 0, w: 0, h: 0, yDespues: c.tipo === 'HTML' ? 0 : c.yDespues });
  return (
    cerca(x.x, y.x) &&
    cerca(x.y, y.y) &&
    cerca(x.w, y.w) &&
    (x.tipo === 'HTML' || cerca(x.h, y.h)) &&
    (x.tipo !== 'HTML' || cerca(x.yDespues, y.yDespues)) &&
    sinMedidas(x) === sinMedidas(y)
  );
}
for (const c of CASOS) {
  if (!c.id) {
    console.log(`  (sin datos) ${c.nombre}`);
    continue;
  }
  const pa = php(c);
  const pb = igualarCortadas(pa, await erp(c));
  const a = pa.map(linea);
  const b = pb.map(linea);
  const distintas: string[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (!iguales(pa[i], pb[i]))
      distintas.push(`    #${i}\n      PHP ${a[i] ?? '(nada)'}\n      ERP ${b[i] ?? '(nada)'}`);
  }
  if (distintas.length === 0) {
    console.log(`  igual      ${c.nombre}: ${a.length} celdas`);
  } else if (c.esperada) {
    console.log(`  ESPERADA   ${c.nombre}: ${distintas.length} celdas distintas — ${c.esperada}`);
    for (const d of distintas.slice(0, 6)) console.log(d);
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${c.nombre}: ${distintas.length} celdas distintas de ${a.length}`);
    for (const d of distintas.slice(0, 12)) console.log(d);
  }
}
await dbServicios.end();
await admin.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, COPIA);
console.log(
  `Valores en letras con el guion suave de integros (erp-node lo quita): ${guionesSuaves}.`,
);
console.log(`Celdas donde integros cortaba la última línea (erp-node la dibuja): ${cortadas}.`);
console.log(diferencias === 0 ? 'Cero diferencias.' : `${diferencias} diferencias.`);
