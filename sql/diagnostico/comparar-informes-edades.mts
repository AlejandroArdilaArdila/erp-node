/**
 * Prueba de SOLO LECTURA de las edades de cartera (clientes y proveedores) de la aplicación web
 * contra el informe REAL de Dolibarr (custom/informes EdadestercerosApi) sobre la misma base: mismas
 * filas, orden, conteo y totales; por tercero, proyección y ficha del tercero.
 *  - erp-node: el repositorio real con una conexión en `SET SESSION TRANSACTION READ ONLY`.
 *  - Dolibarr: php/informe-dolibarr.php (solo lectura), arrancado desde un envoltorio temporal que
 *    solo le da al usuario en memoria los permisos de ver los dos informes (verificarPermiso).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-informes-edades.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { EdadesRepositorio } =
  await import('../../libs/domain/src/informes/edades/edades.repositorio.js');
const { EdadesService } = await import('../../libs/domain/src/informes/edades/edades.service.js');
const { formatearFecha } = await import('../../libs/shared/src/tiempo/reloj.js');
const { phpHtmlEntityDecode } = await import('../../libs/shared/src/php/texto.js');

const env = process.env;
const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: env.LEGACY_DB_NAME,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
  connectionLimit: 2,
});
// Toda conexión del pool en solo lectura, antes de usarse.
pool.on('connection', (c) => {
  (c as unknown as { query: (s: string) => void }).query('SET SESSION TRANSACTION READ ONLY');
});
const [[ro]] = (await pool.query('SELECT @@SESSION.transaction_read_only AS ro')) as unknown as [
  Array<{ ro: number }>,
];
if (Number(ro?.ro) !== 1) throw new Error('La conexión no quedó en solo lectura');

const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const filas = async (s: string) => (await pool.query(s))[0] as Array<Record<string, unknown>>;
const servicio = new EdadesService(new EdadesRepositorio(db), { ahora: () => new Date() } as never);

// Envoltorio: carga Dolibarr y DolibarrApiAccess (no lo carga informe-dolibarr.php), le pone al
// usuario de la API solo los permisos de ver edades y sigue con informe-dolibarr.php.
const PHP = new URL('./php/informe-dolibarr.php', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'edades-'));
const envoltorio = join(dir, 'edades-dolibarr.php');
writeFileSync(
  envoltorio,
  `<?php
if (PHP_SAPI !== 'cli') exit(1);
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
require_once $raiz . 'master.inc.php';
require_once DOL_DOCUMENT_ROOT . '/includes/restler/framework/Luracast/Restler/AutoLoader.php';
spl_autoload_register(Luracast\\Restler\\AutoLoader::instance());
require_once DOL_DOCUMENT_ROOT . '/api/class/api_access.class.php';
DolibarrApiAccess::$user = (object) ['rights' => (object) ['informes' => (object) ['informes' => (object) [
  'ver_informe_edades_terceros' => 1, 'ver_informe_edades_proveedor' => 1]]]];
require ${JSON.stringify(PHP)};
`,
);

function dolibarr(metodo: string, cuerpo: unknown) {
  const salida = execFileSync(
    'php83',
    [envoltorio, 'edadesterceros', metodo, JSON.stringify(cuerpo), '{}'],
    {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
      env: { ...process.env, TEMPORALES: '0' },
    },
  );
  const linea = salida.trim().split('\n').pop() ?? '{}';
  return JSON.parse(linea) as Record<string, unknown>;
}

let fallas = 0;
let casos = 0;
const revisar = (nombre: string, ok: boolean, detalle?: unknown) => {
  casos++;
  if (!ok) fallas++;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}${ok ? '' : ` → ${JSON.stringify(detalle)}`}`);
};
const vacio = (a: unknown) => a === null || a === undefined || a === '';
/** Igualdad numérica a 2 decimales (null = null = ''). */
const igual = (a: unknown, b: unknown) =>
  vacio(a) ? vacio(b) : !vacio(b) && Math.abs(Number(a) - Number(b)) < 0.005;
const igualTexto = (a: unknown, b: unknown) =>
  vacio(a) ? vacio(b) : String(a) === String(b ?? '');

type Fila = Record<string, unknown>;
/** Compara filas en orden: [campo PHP, campo nuevo, numérico]. */
function compararFilas(real: Fila[], nuevo: Fila[], campos: Array<[string, string, boolean]>) {
  const dif: unknown[] = [];
  if (real.length !== nuevo.length) dif.push({ filas: { real: real.length, nuevo: nuevo.length } });
  real.forEach((r, i) => {
    const n = nuevo[i] ?? {};
    for (const [a, b, num] of campos) {
      if (num ? igual(r[a], n[b]) : igualTexto(r[a], n[b])) continue;
      dif.push({
        fila: i,
        campo: b,
        real: r[a],
        nuevo: n[b],
        ...(b.startsWith('pct')
          ? { saldo: n.saldo, notas: n.notas, vencido: n.vencido, cupo: n.cupo }
          : {}),
      });
    }
  });
  return dif;
}

const CAMPOS_DOC: Array<[string, string, boolean]> = [
  ['rowid', 'idAsiento', true],
  ['fk_doc', 'idDocumento', true],
  ['fk_soc', 'idTercero', true],
  ['cuenta', 'cuenta', false],
  ['tercero', 'tercero', false],
  ['identificacion', 'identificacion', false],
  ['documento', 'documento', false],
  ['fecha', 'fecha', false],
  ['fecha_vencida', 'fechaVencimiento', false],
  ['dias_mora', 'diasMora', true],
  ['valor', 'valor', true],
  ['abono_pago', 'abono', true],
  ['valor_vencido', 'valorVencido', true],
  ['valor_1_30', 'valor1a30', true],
  ['valor_31_60', 'valor31a60', true],
  ['valor_61_90', 'valor61a90', true],
  ['valor_mas_90', 'valorMas90', true],
  ['estado', 'estado', false],
  ['redondeo', 'posibleRedondeo', false],
];
const TOT_DOC: Array<[string, string]> = [
  ['valor', 'valor'],
  ['valor_1_30', 'valor1a30'],
  ['valor_31_60', 'valor31a60'],
  ['valor_61_90', 'valor61a90'],
  ['valor_mas_90', 'valorMas90'],
];
const CAMPOS_TERCERO: Array<[string, string, boolean]> = [
  ['fk_soc', 'idTercero', true],
  ['tercero', 'tercero', false],
  ['identificacion', 'identificacion', false],
  ['documentos', 'documentos', true],
  ['saldo', 'saldo', true],
  ['por_vencer', 'porVencer', true],
  ['vencido', 'vencido', true],
  ['notas', 'notas', true],
  ['pct_vencido', 'pctVencido', true],
  ['valor_1_30', 'valor1a30', true],
  ['valor_31_60', 'valor31a60', true],
  ['valor_61_90', 'valor61a90', true],
  ['valor_mas_90', 'valorMas90', true],
  ['mayor_mora', 'mayorMora', true],
  ['proximo_vencimiento', 'proximoVencimiento', false],
  ['calificacion', 'calificacion', false],
  ['facturado_12m', 'facturado12m', true],
  ['pagado_12m', 'pagado12m', true],
  ['plazo_promedio', 'plazoPromedio', true],
  ['dias_pago', 'diasPago', true],
  ['ultima_factura', 'ultimaFactura', false],
  ['ultimo_pago', 'ultimoPago', false],
  ['cupo', 'cupo', true],
  ['pct_cupo', 'pctCupo', true],
];
const TOT_TERCERO: Array<[string, string]> = [
  ['saldo', 'saldo'],
  ['por_vencer', 'porVencer'],
  ['vencido', 'vencido'],
  ['notas', 'notas'],
  ['valor_1_30', 'valor1a30'],
  ['valor_31_60', 'valor31a60'],
  ['valor_61_90', 'valor61a90'],
  ['valor_mas_90', 'valorMas90'],
  ['facturado_12m', 'facturado12m'],
  ['pagado_12m', 'pagado12m'],
  ['documentos', 'documentos'],
];
const SEM = [1, 2, 3, 4, 5, 6, 7, 8];
const CAMPOS_PROY: Array<[string, string, boolean]> = [
  ['fk_soc', 'idTercero', true],
  ['tercero', 'tercero', false],
  ['identificacion', 'identificacion', false],
  ['saldo', 'saldo', true],
  ['vencido', 'vencido', true],
  ...SEM.map((k) => [`sem_${k}`, `semana${k}`, true] as [string, string, boolean]),
  ['posterior', 'posterior', true],
  ['sin_vencimiento', 'sinVencimiento', true],
  ['notas', 'notas', true],
];
const TOT_PROY = CAMPOS_PROY.filter(([a]) => !['fk_soc', 'tercero', 'identificacion'].includes(a));

function totalesIguales(real: Fila, nuevo: Fila, campos: Array<[string, string]>) {
  return campos
    .filter(([a, b]) => !igual(real?.[a], nuevo?.[b]))
    .map(([a, b]) => ({ campo: b, real: real?.[a], nuevo: nuevo?.[b] }));
}

// ── Datos para los casos ──────────────────────────────────────────────────────────────────
const hoyLocal = formatearFecha(new Date());
const hoyUtc = new Date().toISOString().slice(0, 10);
const fechas = await filas(
  `SELECT DISTINCT DATE_FORMAT(datef, '%Y-%m-%d') AS d FROM (
     SELECT datef FROM llx_facture WHERE fk_statut > 0 UNION SELECT datef FROM llx_facture_fourn WHERE fk_statut > 0
   ) x ORDER BY d DESC LIMIT 4`,
);
const cortes = [
  ...new Set([
    ...fechas.map((f) => String(f.d)),
    '2026-11-30',
    '2026-12-04',
    '2027-01-15',
    '2027-03-31',
  ]),
].sort();
console.log(`Hoy local ${hoyLocal} (UTC ${hoyUtc}); cortes ${cortes.join(', ')}\n`);

for (const tipo of ['clientes', 'proveedores'] as const) {
  const metodo = tipo === 'clientes' ? 'listEdadesTerceros' : 'listEdadesSuplier';
  const campos: Array<[string, string, boolean]> =
    tipo === 'proveedores' ? [...CAMPOS_DOC, ['ref_proveedor', 'refProveedor', false]] : CAMPOS_DOC;

  const casosDoc: Array<{ nombre: string; php: Fila; nuevo: Fila }> = [];
  if (hoyLocal === hoyUtc) {
    casosDoc.push({
      nombre: 'corte hoy (sin fecha)',
      php: { take: 500 },
      nuevo: { cantidad: 500 },
    });
  }
  for (const corte of cortes) {
    casosDoc.push({
      nombre: `corte ${corte}`,
      php: { take: 500, fecha_corte: corte },
      nuevo: { cantidad: 500, parametros: { fechaCorte: corte } },
    });
  }
  const corteMedio = cortes[Math.floor(cortes.length / 2)];
  casosDoc.push(
    {
      nombre: `corte ${corteMedio}, orden por tercero asc, página 2 de 3`,
      php: {
        take: 3,
        skip: 3,
        fecha_corte: corteMedio,
        sorted: [{ name: 'tercero', direction: 'ascending' }],
      },
      nuevo: {
        desde: 3,
        cantidad: 3,
        orden: { campo: 'tercero', descendente: false },
        parametros: { fechaCorte: corteMedio },
      },
    },
    {
      nombre: `corte 2027-03-31, orden por saldo desc`,
      php: {
        take: 500,
        fecha_corte: '2027-03-31',
        sorted: [{ name: 'valor', direction: 'descending' }],
      },
      nuevo: {
        cantidad: 500,
        orden: { campo: 'valor', descendente: true },
        parametros: { fechaCorte: '2027-03-31' },
      },
    },
    {
      nombre: `corte 2027-03-31, filtro días de mora > 30 y tercero contiene "a"`,
      php: {
        take: 500,
        fecha_corte: '2027-03-31',
        where: [
          { field: 'dias_mora', operator: 'greaterthan', value: 30 },
          { field: 'tercero', operator: 'contains', value: 'a' },
        ],
      },
      nuevo: {
        cantidad: 500,
        filtros: [
          { campo: 'diasMora', operador: 'mayor', valores: [30] },
          { campo: 'tercero', operador: 'contiene', valores: ['a'] },
        ],
        parametros: { fechaCorte: '2027-03-31' },
      },
    },
    {
      nombre: 'página más allá del final (conteo y totales aparte)',
      php: { take: 50, skip: 5000, fecha_corte: '2027-03-31' },
      nuevo: { desde: 5000, cantidad: 50, parametros: { fechaCorte: '2027-03-31' } },
    },
  );
  for (const caso of casosDoc) {
    const real = dolibarr(metodo, caso.php);
    const nuevo = (await servicio.porDocumento(tipo, 1, caso.nuevo)) as unknown as Fila;
    const dif = [
      ...compararFilas(real.rowData as Fila[], nuevo.filas as Fila[], campos),
      ...(Number(real.count) === nuevo.total
        ? []
        : [{ count: { real: real.count, nuevo: nuevo.total } }]),
      ...totalesIguales(real.totals as Fila, nuevo.totales as Fila, TOT_DOC),
      ...(real.corte === nuevo.corte ? [] : [{ corte: { real: real.corte, nuevo: nuevo.corte } }]),
    ];
    revisar(
      `${tipo} por documento: ${caso.nombre} (${nuevo.total} docs)`,
      dif.length === 0,
      dif.slice(0, 6),
    );
  }

  // Ficha: lista de documentos del tercero (fk_soc).
  const conDocs = await servicio.porTercero(tipo, 1, {
    cantidad: 500,
    parametros: { fechaCorte: '2027-03-31' },
  });
  const terceros = conDocs.filas.map((f) => f.idTercero).filter((x): x is number => x !== null);
  for (const soc of terceros.slice(0, 2)) {
    const real = dolibarr(metodo, { take: 500, fecha_corte: '2027-03-31', fk_soc: soc });
    const nuevo = (await servicio.porDocumento(tipo, 1, {
      cantidad: 500,
      parametros: { fechaCorte: '2027-03-31', tercero: soc },
    })) as unknown as Fila;
    const dif = compararFilas(real.rowData as Fila[], nuevo.filas as Fila[], campos);
    revisar(`${tipo} documentos del tercero ${soc}`, dif.length === 0, dif.slice(0, 6));
  }

  // ── Por tercero y proyección ──
  for (const corte of cortes) {
    const real = dolibarr('edadesPorTercero', { tipo, take: 500, fecha_corte: corte });
    const nuevo = (await servicio.porTercero(tipo, 1, {
      cantidad: 500,
      parametros: { fechaCorte: corte },
    })) as unknown as Fila;
    const dif = [
      ...compararFilas(real.rowData as Fila[], nuevo.filas as Fila[], CAMPOS_TERCERO),
      ...(Number(real.count) === nuevo.total
        ? []
        : [{ count: { real: real.count, nuevo: nuevo.total } }]),
      ...totalesIguales(real.totals as Fila, nuevo.totales as Fila, TOT_TERCERO),
    ];
    revisar(
      `${tipo} por tercero: corte ${corte} (${nuevo.total})`,
      dif.length === 0,
      dif.slice(0, 6),
    );

    const realP = dolibarr('edadesProyeccion', { tipo, take: 500, fecha_corte: corte });
    const nuevoP = (await servicio.proyeccion(tipo, 1, {
      cantidad: 500,
      parametros: { fechaCorte: corte },
    })) as unknown as Fila;
    const semReal = realP.semanas as Record<string, Fila>;
    const semNuevo = nuevoP.semanas as Record<string, Fila>;
    const difP = [
      ...compararFilas(realP.rowData as Fila[], nuevoP.filas as Fila[], CAMPOS_PROY),
      ...(Number(realP.count) === nuevoP.total
        ? []
        : [{ count: { real: realP.count, nuevo: nuevoP.total } }]),
      ...totalesIguales(
        realP.totals as Fila,
        nuevoP.totales as Fila,
        TOT_PROY.map(([a, b]) => [a, b]),
      ),
      ...SEM.filter(
        (k) =>
          semReal[`sem_${k}`]?.desde !== semNuevo[`semana${k}`]?.desde ||
          semReal[`sem_${k}`]?.hasta !== semNuevo[`semana${k}`]?.hasta,
      ).map((k) => ({ semana: k })),
    ];
    revisar(
      `${tipo} proyección: corte ${corte} (${nuevoP.total})`,
      difP.length === 0,
      difP.slice(0, 6),
    );
  }
  {
    const php = {
      tipo,
      take: 2,
      skip: 1,
      fecha_corte: '2027-03-31',
      sorted: [{ name: 'tercero', direction: 'descending' }],
      where: [{ field: 'documentos', operator: 'greaterthanorequal', value: 1 }],
    };
    const nuevoCuerpo = {
      desde: 1,
      cantidad: 2,
      orden: { campo: 'tercero', descendente: true },
      filtros: [{ campo: 'documentos', operador: 'mayorIgual', valores: [1] }],
      parametros: { fechaCorte: '2027-03-31' },
    };
    const real = dolibarr('edadesPorTercero', php);
    const nuevo = (await servicio.porTercero(tipo, 1, nuevoCuerpo)) as unknown as Fila;
    const dif = [
      ...compararFilas(real.rowData as Fila[], nuevo.filas as Fila[], CAMPOS_TERCERO),
      ...totalesIguales(real.totals as Fila, nuevo.totales as Fila, TOT_TERCERO),
    ];
    revisar(`${tipo} por tercero: orden, filtro y página`, dif.length === 0, dif.slice(0, 6));
  }

  // ── Ficha del tercero ──
  const conMovimiento = await filas(
    `SELECT f.fk_soc AS id, COUNT(*) n FROM ${tipo === 'clientes' ? 'llx_facture' : 'llx_facture_fourn'} f
     WHERE f.fk_statut > 0 GROUP BY f.fk_soc ORDER BY n DESC LIMIT 3`,
  );
  const fichas = [...new Set([...terceros.slice(0, 2), ...conMovimiento.map((f) => Number(f.id))])];
  for (const soc of fichas) {
    for (const corte of ['2026-12-01', hoyLocal === hoyUtc ? hoyLocal : '2026-12-04']) {
      const real = dolibarr('fichaTerceroEdades', { tipo, fk_soc: soc, fecha_corte: corte });
      const nuevo = (await servicio.ficha(tipo, 1, soc, corte)) as unknown as Fila;
      const rt = real.tercero as Fila;
      const nt = nuevo.tercero as Fila;
      const dif: unknown[] = [];
      for (const [a, b, num] of [
        ['rowid', 'id', true],
        ['nom', 'nombre', false],
        ['siren', 'identificacion', false],
        ['phone', 'telefono', false],
        ['email', 'correo', false],
        ['address', 'direccion', false],
        ['town', 'ciudad', false],
        ['condicion_pago', 'condicionPago', false],
        ['medio_pago', 'medioPago', false],
        ['cupo', 'cupo', true],
      ] as Array<[string, string, boolean]>) {
        const vr = typeof rt[a] === 'string' ? phpHtmlEntityDecode(rt[a]) : rt[a];
        if (!(num ? igual(vr, nt[b]) : igualTexto(vr, nt[b])))
          dif.push({ tercero: b, real: rt[a], nuevo: nt[b] });
      }
      if (!real.resumen !== !nuevo.resumen)
        dif.push({ resumen: { real: real.resumen, nuevo: nuevo.resumen } });
      else if (real.resumen)
        dif.push(...compararFilas([real.resumen as Fila], [nuevo.resumen as Fila], CAMPOS_TERCERO));
      // Pagos: mismo conjunto (el original no desempata pagos con la misma fecha e id).
      const clave = (p: Fila, a: string[]) => a.map((k) => String(p[k] ?? '')).join('|');
      // El original pasa el medio por $langs->trans(), que lo devuelve con entidades HTML
      // (domiciliaci&oacute;n); erp-node devuelve el texto plano.
      const pr = (real.pagos as Fila[])
        .map((p) => ({ ...p, medio: phpHtmlEntityDecode(String(p.medio ?? '')) }))
        .map(
          (p) =>
            clave(p, [
              'fecha_pago',
              'pago',
              'fk_doc',
              'documento',
              'fecha_documento',
              'vencimiento',
              'dias_desde_factura',
              'dias_vs_vencimiento',
              'medio',
              'origen',
              'es_nota',
            ]) +
            '|' +
            Number(p.valor).toFixed(2),
        )
        .sort();
      const pn = (nuevo.pagos as Fila[])
        .map(
          (p) =>
            clave(p, [
              'fechaPago',
              'pago',
              'idDocumento',
              'documento',
              'fechaDocumento',
              'vencimiento',
              'diasDesdeFactura',
              'diasVsVencimiento',
              'medio',
              'origen',
              'esNota',
            ]) +
            '|' +
            Number(p.valor).toFixed(2),
        )
        .sort();
      if (JSON.stringify(pr) !== JSON.stringify(pn))
        dif.push({
          pagos: {
            real: pr.filter((x) => !pn.includes(x)).slice(0, 3),
            nuevo: pn.filter((x) => !pr.includes(x)).slice(0, 3),
            n: [pr.length, pn.length],
          },
        });
      dif.push(
        ...compararFilas(real.mensual as Fila[], nuevo.mensual as Fila[], [
          ['mes', 'mes', false],
          ['facturado', 'facturado', true],
          ['notas', 'notas', true],
          ['pagado', 'pagado', true],
        ]),
      );
      if (real.corte !== nuevo.corte) dif.push({ corte: [real.corte, nuevo.corte] });
      revisar(
        `${tipo} ficha del tercero ${soc}, corte ${corte} (${(nuevo.pagos as unknown[]).length} pagos)`,
        dif.length === 0,
        dif.slice(0, 6),
      );
    }
  }
}

await pool.end();
rmSync(dir, { recursive: true, force: true });
console.log(
  `\n${casos - fallas}/${casos} casos iguales${fallas ? `, ${fallas} con diferencias` : ''}.`,
);
process.exit(fallas ? 1 : 0);
