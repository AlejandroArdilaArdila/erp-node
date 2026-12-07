/**
 * Comparador del PDF de la nota contable (y del cierre fiscal, que es el mismo PDF): integros
 * (php/nota-contable-pdf.php: el Documentos::descargarDocumento real con un TCPDF que anota cada
 * celda) contra erp-node (maquetarNotaContable con los datos de NotasContablesRepositorio.datosPdf,
 * leídos con los permisos de producción). En una COPIA de mercaboy crea notas de prueba (en
 * producción todavía no hay) y compara, celda por celda, página, posición, tamaño, fuente y texto.
 * Las correcciones (docs/pendientes-equipo.md) se marcan ESPERADA. Al terminar borra la copia.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nota-contable-pdf.mts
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
const { NotasContablesRepositorio } =
  await import('../../libs/domain/src/contabilidad/notas-contables.repositorio.js');
const { maquetarNotaContable } =
  await import('../../libs/domain/src/contabilidad/nota-contable-pdf.js');
const { htmlATextoPlano } = await import('../../libs/dolibarr/src/pdf/integros-pdf.js');
const { phpHtmlEntityDecode } = await import('../../libs/shared/src/php/texto.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_ncpdf';
const DOCS = join(tmpdir(), 'documentos-prueba-ncpdf');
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
const volcado = join(tmpdir(), `ncpdf-${process.pid}.sql`);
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

// ---------------------------------------------------------------- notas de prueba en la copia
const cuentas = await q(
  `SELECT codigo, nombre FROM llx_cuentas_contables WHERE estado = 1 ORDER BY LENGTH(nombre) DESC, codigo LIMIT 60`,
);
const terceros = await q(
  `SELECT rowid FROM llx_societe WHERE status = 1 ORDER BY LENGTH(nom) DESC, rowid LIMIT 40`,
);
const usuario = Number(
  (await q(`SELECT MIN(rowid) AS id FROM llx_user WHERE statut = 1 AND rowid > 1`))[0]!.id,
);

async function nota(
  ref: string,
  estado: number,
  observacion: string | null,
  tipo: string | null,
  lineas: Array<{
    cuenta: string;
    tercero: number;
    tipoTercero: number;
    etiqueta: string;
    amarre: string | null;
    debito: number;
    credito: number;
    docType?: string;
  }>,
): Promise<number> {
  const r = (await admin.query(
    `INSERT INTO llx_integros_notas_contables (ref, entity, observacion, tipo_nota, estado, fecha_recibido,
       fk_user_creat, date_creation, date_modif) VALUES (?, 1, ?, ?, ?, '2026-11-30 10:00:00', 1, NOW(), NOW())`,
    [ref, observacion, tipo, estado],
  )) as unknown as [{ insertId: number }];
  const id = r[0].insertId;
  for (const l of lineas) {
    await admin.query(
      `INSERT INTO llx_integros_accounting_bookkeeping (entity, piece_num, doc_date, doc_type, doc_ref, fk_doc,
         doc_amarre_ref, fk_docdet, tipo_tercero, fk_tercero, numero_compte, label_compte, label_operation,
         debit, credit, fk_user_author, code_journal, date_creation)
       VALUES (1, ?, '2026-11-30', ?, ?, ?, ?, 0, ?, ?, ?, '', ?, ?, ?, 1, 'NC', NOW())`,
      [
        l.docType === undefined ? id : 999999,
        l.docType ?? 'nota_contable',
        ref,
        id,
        l.amarre,
        l.tipoTercero,
        l.tercero,
        l.cuenta,
        l.etiqueta,
        l.debito,
        l.credito,
      ],
    );
  }
  return id;
}
const cuenta = (i: number) => String(cuentas[i % cuentas.length]!.codigo);
const tercero = (i: number) => Number(terceros[i % terceros.length]!.rowid);
const corta = [
  {
    cuenta: cuenta(0),
    tercero: tercero(0),
    tipoTercero: 2,
    etiqueta: 'Ajuste de inventario por diferencia',
    amarre: null,
    debito: 1250000.5,
    credito: 0,
  },
  {
    cuenta: cuenta(1),
    tercero: usuario,
    tipoTercero: 3,
    etiqueta: 'Anticipo empleado',
    amarre: 'FV2611-0001',
    debito: 0,
    credito: 300000,
  },
  {
    cuenta: '99999999',
    tercero: tercero(1),
    tipoTercero: 2,
    etiqueta: 'Cuenta que no está en el PUC',
    amarre: '',
    debito: 0,
    credito: 950000.5,
  },
  {
    cuenta: cuenta(2),
    tercero: 0,
    tipoTercero: 0,
    etiqueta:
      'Línea sin tercero, con un detalle bastante largo para que la columna Detalle tenga que partir el texto en varias líneas',
    amarre: null,
    debito: 0,
    credito: 0,
  },
];
const ids = {
  corta: await nota(
    'NC2699-0001',
    1,
    'Ajuste &quot;mensual&quot; de <b>inventario</b><br>Segunda línea con tildes: áéíóú ñ y un texto largo que tiene que partirse en el ancho de la celda de observaciones del documento',
    null,
    corta,
  ),
  larga: await nota(
    'NC2699-0013',
    1,
    'Cierre fiscal 2026. '.repeat(30),
    'cierre_fiscal',
    Array.from({ length: 320 }, (_, i) => ({
      cuenta: cuenta(i),
      tercero: i % 7 === 3 ? usuario : tercero(i),
      tipoTercero: i % 7 === 3 ? 3 : 2,
      etiqueta: `Cierre de la cuenta ${cuenta(i)}`,
      amarre: i % 2 === 0 ? null : 'CIERRE',
      debito: i % 2 === 0 ? 1000 * (i + 1) + 0.49 : 0,
      credito: i % 2 === 1 ? 999 * (i + 1) : 0,
    })),
  ),
  borrador: await nota('(PROV9901)', 0, null, null, []),
  ruido: await nota('NC2611-0002', 1, '', null, [
    ...corta.slice(0, 2),
    { ...corta[0]!, etiqueta: 'Factura con la misma ref', docType: 'customer_invoice' },
  ]),
};

// ---------------------------------------------------------------- casos
interface Caso {
  nombre: string;
  id: number;
  tipoDoc: 'LETTER' | 'LEGAL';
  copias: 1 | 2;
  detalle: '0' | '1';
  cuenta: '0' | '1';
  esperada?: string;
}
const CASOS: Caso[] = [
  {
    nombre: 'corta, carta, 1 copia',
    id: ids.corta,
    tipoDoc: 'LETTER',
    copias: 1,
    detalle: '0',
    cuenta: '1',
  },
  {
    nombre: 'corta con detalle y sin cuenta',
    id: ids.corta,
    tipoDoc: 'LETTER',
    copias: 1,
    detalle: '1',
    cuenta: '0',
  },
  {
    nombre: 'corta, oficio',
    id: ids.corta,
    tipoDoc: 'LEGAL',
    copias: 1,
    detalle: '1',
    cuenta: '1',
  },
  {
    nombre: 'corta, 2 copias',
    id: ids.corta,
    tipoDoc: 'LETTER',
    copias: 2,
    detalle: '0',
    cuenta: '1',
    esperada:
      'Corrige integros: la ref y la fecha de la segunda copia iban encima de las de la primera',
  },
  {
    nombre: 'cierre de 320 líneas, carta',
    id: ids.larga,
    tipoDoc: 'LETTER',
    copias: 1,
    detalle: '0',
    cuenta: '1',
  },
  {
    nombre: 'cierre de 320 líneas, oficio, con detalle',
    id: ids.larga,
    tipoDoc: 'LEGAL',
    copias: 1,
    detalle: '1',
    cuenta: '1',
  },
  {
    nombre: 'borrador sin asiento',
    id: ids.borrador,
    tipoDoc: 'LETTER',
    copias: 1,
    detalle: '0',
    cuenta: '1',
  },
  {
    nombre: 'otro documento con la misma ref',
    id: ids.ruido,
    tipoDoc: 'LETTER',
    copias: 1,
    detalle: '0',
    cuenta: '1',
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

function php(c: Caso): Celda[] {
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=America/Bogota', 'sql/diagnostico/php/nota-contable-pdf.php'],
    {
      env: {
        ...env,
        COPIA,
        DOCUMENTOS: DOCS,
        ENTRADA: JSON.stringify({
          id: c.id,
          tipoDoc: c.tipoDoc,
          cantidadPaginas: c.copias,
          mostrarDetalle: c.detalle,
          mostrarCuenta: c.cuenta,
        }),
      },
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop()!) as { celdas: Celda[] };
  return s.celdas.map((x) => ({ ...x, borde: x.borde === '0' ? '' : x.borde }));
}

// ---------------------------------------------------------------- erp-node
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, []);
const dbServicios = pool(limitado.usuario, limitado.clave);
const db = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const repo = new NotasContablesRepositorio(db);
const constantes = new ConstantesService(new ConstantesRepositorio(db), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);

async function erp(c: Caso): Promise<Celda[]> {
  const d = await repo.datosPdf(c.id);
  if (!d) throw new Error('sin nota');
  const v = await constantes.valores([
    'MAIN_INFO_SOCIETE_NOM',
    'MAIN_INFO_SIREN',
    'MAIN_INFO_SOCIETE_ADDRESS',
    'MAIN_INFO_SOCIETE_STATE',
    'MAIN_INFO_SOCIETE_COUNTRY',
  ]);
  const lienzo = maquetarNotaContable(
    {
      ref: d.ref,
      fecha: d.fecha,
      observacion: d.observacion,
      empresa: {
        nombre: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
        nit: v.get('MAIN_INFO_SIREN') ?? '',
        direccion: v.get('MAIN_INFO_SOCIETE_ADDRESS') ?? '',
        departamento: (v.get('MAIN_INFO_SOCIETE_STATE') ?? '').split(':')[2] ?? '',
        pais: (v.get('MAIN_INFO_SOCIETE_COUNTRY') ?? '').split(':')[2] ?? '',
      },
      movimientos: d.movimientos,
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
    ...lienzo.celdas.map((x): Celda => ({
      tipo: x.tipo,
      pagina: x.pagina,
      x: x.x,
      y: x.y,
      w: x.w,
      h: x.h,
      texto: x.texto,
      fuente: `${x.fuente} ${x.puntos}`,
      borde: x.borde,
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
console.log(`Celdas donde integros cortaba la última línea (erp-node la dibuja): ${cortadas}.`);
console.log(diferencias === 0 ? 'Cero diferencias.' : `${diferencias} diferencias.`);
