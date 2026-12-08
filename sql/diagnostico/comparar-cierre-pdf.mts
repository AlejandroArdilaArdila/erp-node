/**
 * Comparador de los PDF de cierre de caja (Punto de venta › Aperturas y cierres, etapa P3):
 * integros (php/cierre-pdf-copia.php con downloadPdfFilaDB, downloadPdfFilaAgrupadoDB y el informe
 * del rango, downloadPdf, de CierresApi) contra erp-node (CierreCajaPdfService), en una COPIA de mercaboy. Se compara el texto
 * de cada celda del cuerpo, en orden (sin encabezado ni pie), y se informa el número de hojas.
 * erp-node corre con el usuario MySQL limitado (permisos de producción): solo lee.
 *
 * Escenario en la copia:
 *  - Sesión 4: cuadre cerrado (documento válido, columna «CUADRE ✓»).
 *  - Sesión 13: entradas/salidas de caja (una con medio de pago).
 *  - Sesión 14 (cuadre abierto): una factura pasada a nota crédito y lo que el POS reportó sin
 *    sincronizar (una factura, una nota y una salida que no están en el ERP).
 *  - Sesión 2 movida al 2 de diciembre: el cajero 1 tiene ese día las sesiones 2 y 13 (bases
 *    50.000 y 30.000).
 * Casos iguales: PDF de las sesiones 4, 13, 14 y 15 (caja abierta) y el del día detallado; informe
 * comprimido del 27 al 30 de noviembre (un bloque por sesión); informe detallado del 2 al 3 de
 * diciembre (la hoja del resumen contra la de integros y las de cada sesión contra el PDF de la
 * sesión de integros: su detallado arma las hojas con lo que reportó el POS).
 * Esperadas (corrigen integros):
 *  - Sesión 1: el POS marcó sin sincronizar una factura que sí llegó (integros la pinta como
 *    pendiente y la suma otra vez al sistema; erp-node no).
 *  - Día agrupado: integros no evalúa el cuadre (sin columna CUADRE ni «NO VÁLIDO»), suma el
 *    contado vacío como $0 y omite impuestos y observaciones.
 *  - Informe comprimido de todo el rango: el bloque del cajero 1 el 2 de diciembre lleva la base
 *    de las dos sesiones (integros, la de la última).
 *  - Informe de un rango sin sesiones: integros arma un PDF vacío; erp-node responde 404.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-cierre-pdf.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { CierreCajaPdfService } =
  await import('../../libs/domain/src/pos/cierre-caja-pdf.service.js');
const { InformeCierreService } =
  await import('../../libs/domain/src/pos/informe-cierre.service.js');
const { AperturasRepositorio } = await import('../../libs/domain/src/pos/aperturas.repositorio.js');
const { AperturasWebRepositorio } =
  await import('../../libs/domain/src/pos/aperturas-web.repositorio.js');
const { MovimientosCajaRepositorio } =
  await import('../../libs/domain/src/pos/movimientos-caja.repositorio.js');
const { CuadreCajaRepositorio } =
  await import('../../libs/domain/src/pos/cuadre-caja.repositorio.js');
const { UbicacionesCaja } = await import('../../libs/domain/src/pos/ubicaciones-caja.js');
const { FacturasPosRepositorio } =
  await import('../../libs/domain/src/facturacion/facturas-pos.repositorio.js');
const { FacturasPosService } =
  await import('../../libs/domain/src/facturacion/facturas-pos.service.js');
const { ResumenCierreProductosRepositorio } =
  await import('../../libs/domain/src/productos/resumen-cierre-productos.repositorio.js');
const { ResumenCierreProductosService } =
  await import('../../libs/domain/src/productos/resumen-cierre-productos.service.js');
const { UsuariosRepositorio } = await import('../../libs/domain/src/auth/usuarios.repositorio.js');
const { DirectorioUsuariosService } =
  await import('../../libs/domain/src/auth/directorio-usuarios.service.js');
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA = 'mercaboy_prueba_cierre_pdf';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };

let limitadoCreado: { usuario: string } | null = null;
process.on('exit', () => {
  if (env.MANTENER_COPIA) return;
  try {
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
      env: mysqlEnv,
    });
  } catch {
    console.error(`No se pudo borrar ${COPIA}: bórrela a mano.`);
  }
  if (limitadoCreado) borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitadoCreado.usuario);
  rmSync(join(tmpdir(), 'documentos-prueba-cierre-pdf'), { recursive: true, force: true });
});

const volcado = join(tmpdir(), `cierre-pdf-cmp-${process.pid}.sql`);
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
const raiz = pool();
const q = (s: string, p: unknown[] = []) => raiz.query(s, p);

// ── Escenario ─────────────────────────────────────────────────────────────
await q(`UPDATE llx_integrospos_terminal_aperturacierre
            SET cuadre = CAST('[{"id": 3, "label": "Efectivo", "valor": 100000}, {"id": 12, "label": "CREDIBANCO", "valor": 2500.5}]' AS JSON),
                cuadre_estado = 1, monto_contado_cajero = 102500.50, efectivo_entregado = 100000
          WHERE rowid = 4`);
await q(`INSERT INTO llx_pos_entrada_salidas (ref, monto, tipo, fecha, fk_usuario, descripcion, fk_apertura, metodos_pago)
         VALUES ('CMP-E1', 50000, 1, '2026-12-02 16:00:00', 1, 'Base adicional', 13, '{"idMetodo": 3}'),
                ('CMP-S1', 20000, 2, '2026-12-02 17:30:00', 1, 'Pago domicilio', 13, NULL),
                ('CMP-S2', 1234.5, 2, '2026-12-02 18:10:00', 1, 'Hielo', 13, '[{"idMetodo": 12}]')`);
await q(`UPDATE llx_facture f JOIN llx_facture_extrafields fe ON fe.fk_object = f.rowid
            SET f.type = 2, f.total_ttc = -f.total_ttc, f.total_ht = -f.total_ht, f.total_tva = -f.total_tva
          WHERE f.rowid = (SELECT m FROM (SELECT MAX(f2.rowid) m FROM llx_facture f2
                              JOIN llx_facture_extrafields fe2 ON fe2.fk_object = f2.rowid
                             WHERE fe2.fk_apertura = 14) x)`);
await q(`UPDATE llx_facturedet fd JOIN llx_facture f ON f.rowid = fd.fk_facture
            SET fd.total_ht = -ABS(fd.total_ht), fd.total_tva = -ABS(fd.total_tva), fd.total_ttc = -ABS(fd.total_ttc), fd.qty = -ABS(fd.qty)
          WHERE f.type = 2`);
await q(`UPDATE llx_integrospos_terminal_aperturacierre
            SET datos = JSON_SET(datos,
              '$.facturas', JSON_ARRAY_APPEND(datos->'$.facturas', '$', CAST('{"ref": "POS-PEND-1", "tipo": "POS", "fecha": "2026-12-02", "valor": 15000, "metodo": "Efectivo", "sincronizado": 0}' AS JSON)),
              '$.notas', CAST('[{"ref": "NC-PEND-1", "fecha": "2026-12-02", "valor": 5000, "sincronizado": 0}]' AS JSON),
              '$.entradasalida', CAST('[{"tipo": "salida", "monto": 7000, "descripcion": "Hielo", "fecha": "2026-12-02 18:00", "sincronizado": 0}]' AS JSON))
          WHERE rowid = 14`);
await q(`UPDATE llx_integrospos_terminal_aperturacierre
            SET datos = JSON_SET(datos, '$.facturas', JSON_ARRAY_APPEND(datos->'$.facturas', '$',
              CAST('{"ref": "1-271126150809-0001", "tipo": "POS", "fecha": "2026-11-27", "valor": 1250, "metodo": "Efectivo", "sincronizado": 0}' AS JSON)))
          WHERE rowid = 1`);
await q(
  `UPDATE llx_integrospos_terminal_aperturacierre SET fecha_apertura = '2026-12-02 08:00:00', base = 50000 WHERE rowid = 2`,
);
await q(`UPDATE llx_integrospos_terminal_aperturacierre SET base = 30000 WHERE rowid = 13`);

// ── erp-node ──────────────────────────────────────────────────────────────
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, []);
limitadoCreado = limitado;
const poolErp = pool(limitado.usuario, limitado.clave);
const db = drizzle({ client: poolErp, schema: esquema, mode: 'default' }) as never;
const facturas = new FacturasPosService(new FacturasPosRepositorio(db));
const constantes = {
  valores: async (nombres: string[]) => {
    const [f] = (await raiz.query(
      `SELECT name, value FROM llx_const WHERE name IN (?) AND entity IN (0, 1) ORDER BY entity`,
      [nombres],
    )) as unknown as [Array<{ name: string; value: string }>];
    return new Map(f.map((x) => [x.name, x.value]));
  },
};
const servicio = new CierreCajaPdfService(
  new InformeCierreService(
    new AperturasRepositorio(db),
    new MovimientosCajaRepositorio(db),
    new UbicacionesCaja(
      new AperturasRepositorio(db),
      new AlmacenesService(new AlmacenesRepositorio(db)),
    ),
    facturas,
    new DirectorioUsuariosService(new UsuariosRepositorio(db, {} as never)),
  ),
  new CuadreCajaRepositorio(db),
  new AperturasWebRepositorio(db),
  facturas,
  new ResumenCierreProductosService(new ResumenCierreProductosRepositorio(db)),
  constantes as never,
  { dolibarrDocumentsRoot: '' } as never,
  new Reloj(),
);

interface Resultado {
  textos?: string[];
  posiciones?: Array<[number, number]>;
  paginas?: number;
  error?: string;
}

function php(accion: 'fila' | 'dia' | 'rango', post: Record<string, unknown>): Resultado {
  const r = spawnSync('php83', ['sql/diagnostico/php/cierre-pdf-copia.php'], {
    env: { ...env, COPIA, ENTRADA: JSON.stringify({ usuario: 1, accion, post }) },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const linea =
    r.stdout
      .trim()
      .split('\n')
      .filter((l) => l.trim().startsWith('{'))
      .pop() ?? '';
  try {
    return JSON.parse(linea) as Resultado;
  } catch {
    throw new Error(`integros no respondió JSON: ${r.stdout.slice(-400)} ${r.stderr.slice(-800)}`);
  }
}

const paginas = (b: Buffer) => (b.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;
let guardados = 0;
type Registro = { textos: string[]; posiciones: Array<[number, number]> };
async function erp(f: (registro: Registro) => Promise<{ contenido: Buffer }>): Promise<Resultado> {
  const registro: Registro = { textos: [], posiciones: [] };
  try {
    const r = await f(registro);
    // GUARDAR_PDF=<carpeta>: deja los PDF de erp-node para mirarlos.
    if (env.GUARDAR_PDF) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(join(env.GUARDAR_PDF, `erp-${++guardados}.pdf`), r.contenido);
    }
    return { ...registro, paginas: paginas(r.contenido) };
  } catch (e) {
    const x = e as { getResponse?: () => { error: string } };
    if (x.getResponse) return { error: x.getResponse().error };
    throw e;
  }
}

let fallas = 0;
let esperadas = 0;
/** Primeras diferencias entre las dos listas de textos (alineadas por posición). */
function diferencias(a: string[], b: string[]) {
  const r: Array<[number, string | undefined, string | undefined]> = [];
  for (let i = 0; i < Math.max(a.length, b.length) && r.length < 12; i++) {
    if (a[i] !== b[i]) r.push([i, a[i], b[i]]);
  }
  return r;
}
function comparar(nombre: string, p: Resultado, e: Resultado, esperada = false) {
  // Corrige integros: el nombre del cajero sin el espacio de CONCAT(firstname, ' ', lastname)
  // cuando el nombre está vacío (las etiquetas con sangría llevan dos espacios).
  if (p.textos) p.textos = p.textos.map((t) => (/^ \S/.test(t) ? t.slice(1) : t));
  let igual =
    p.error !== undefined || e.error !== undefined
      ? p.error === e.error
      : JSON.stringify(p.textos) === JSON.stringify(e.textos);
  // Misma hoja y altura de cada texto (los saltos de hoja deben coincidir).
  let posicion = '';
  if (p.posiciones && e.posiciones) {
    const i = p.posiciones.findIndex(
      (x, k) => x[0] !== e.posiciones![k]?.[0] || Math.abs(x[1] - e.posiciones![k][1]) > 0.3,
    );
    if (i >= 0) {
      igual = false;
      posicion = `    posición de «${p.textos![i]}» (#${i}): integros ${JSON.stringify(p.posiciones[i])}, erp-node ${JSON.stringify(e.posiciones[i])}`;
    }
  }
  const hojas =
    p.paginas !== undefined ? ` (hojas: integros ${p.paginas}, erp-node ${e.paginas})` : '';
  if (igual && !esperada) {
    console.log(`  igual      ${nombre}${hojas}${p.textos ? `, ${p.textos.length} textos` : ''}`);
    return;
  }
  if (esperada && !igual) esperadas++;
  else fallas++;
  console.log(
    `  ${esperada ? (igual ? 'IGUAL (se esperaba diferencia)' : 'esperada  ') : 'DIFERENTE '} ${nombre}${hojas}`,
  );
  if (posicion) console.log(posicion);
  if (!igual) {
    if (p.error !== undefined || e.error !== undefined)
      console.log(`    integros: ${p.error}  erp-node: ${e.error}`);
    else {
      const sp = new Set(p.textos);
      const se = new Set(e.textos);
      console.log(
        `    solo integros: ${JSON.stringify(p.textos!.filter((t) => !se.has(t))).slice(0, 900)}`,
      );
      console.log(
        `    solo erp-node: ${JSON.stringify(e.textos!.filter((t) => !sp.has(t))).slice(0, 900)}`,
      );
      if (!esperada)
        console.log(`    primeras: ${JSON.stringify(diferencias(p.textos!, e.textos!))}`);
    }
  }
}

console.log('PDF de cierre de caja: integros vs erp-node');
for (const id of [4, 13, 14, 15]) {
  comparar(`sesión ${id}`, php('fila', { rowid: id }), await erp((r) => servicio.sesion(id, r)));
}
comparar(
  'sesión 1 (factura «sin sincronizar» que sí llegó)',
  php('fila', { rowid: 1 }),
  await erp((r) => servicio.sesion(1, r)),
  true,
);
comparar(
  'sesión inexistente',
  php('fila', { rowid: 999 }),
  await erp((r) => servicio.sesion(999, r)),
);
comparar(
  'día detallado (cajero 1, 2026-12-02: sesiones 2 y 13)',
  php('dia', { fk_user: 1, fecha_dia: '2026-12-02', modo: 'detallado' }),
  await erp((r) => servicio.dia(1, '2026-12-02', 'detallado', r)),
);
comparar(
  'día detallado (cajero 4, 2026-12-02: sesión 14)',
  php('dia', { fk_user: 4, fecha_dia: '2026-12-02', modo: 'detallado' }),
  await erp((r) => servicio.dia(4, '2026-12-02', 'detallado', r)),
);
comparar(
  'día agrupado (cajero 1, 2026-12-02)',
  php('dia', { fk_user: 1, fecha_dia: '2026-12-02', modo: 'agrupado' }),
  await erp((r) => servicio.dia(1, '2026-12-02', 'agrupado', r)),
  true,
);
comparar(
  'día sin sesiones',
  php('dia', { fk_user: 1, fecha_dia: '2026-10-01', modo: 'detallado' }),
  await erp((r) => servicio.dia(1, '2026-10-01', 'detallado', r)),
);

// ── Informe de cierres del rango ──────────────────────────────────────────
const rango = (desde: string, hasta: string, modo: string) =>
  php('rango', {
    modo,
    agrupado: 1,
    startApertura: `${desde} 00:00:00`,
    endApertura: `${hasta} 23:59:59`,
  });
comparar(
  'informe comprimido 2026-11-27 a 2026-11-30',
  rango('2026-11-27', '2026-11-30', 'comprimido'),
  await erp((r) => servicio.rango({ desde: '2026-11-27', hasta: '2026-11-30' }, r)),
);
comparar(
  'informe comprimido de todo el rango (base del día sumada)',
  rango('2026-11-01', '2026-12-08', 'comprimido'),
  await erp((r) => servicio.rango({ desde: '2026-11-01', hasta: '2026-12-08' }, r)),
  true,
);
{
  // Detallado: la hoja 1 (resumen) de integros y luego el PDF de cada sesión de integros.
  const p = rango('2026-12-02', '2026-12-03', 'detallado');
  const unido: Resultado = { textos: [], posiciones: [], paginas: 1 };
  p.posiciones?.forEach((x, i) => {
    if (x[0] !== 1) return;
    unido.textos!.push(p.textos![i]);
    unido.posiciones!.push(x);
  });
  const [filas] = (await raiz.query(
    `SELECT rowid FROM llx_integrospos_terminal_aperturacierre
      WHERE fecha_apertura >= '2026-12-02' AND fecha_apertura < '2026-12-04' ORDER BY rowid DESC`,
  )) as unknown as [Array<{ rowid: number }>];
  for (const { rowid } of filas) {
    const f = php('fila', { rowid });
    const desplazar = unido.paginas!;
    f.textos?.forEach((t, i) => {
      unido.textos!.push(t);
      unido.posiciones!.push([f.posiciones![i][0] + desplazar, f.posiciones![i][1]]);
    });
    unido.paginas! += f.paginas ?? 0;
  }
  comparar(
    `informe detallado 2026-12-02 a 2026-12-03 (sesiones ${filas.map((x) => x.rowid).join(', ')})`,
    unido,
    await erp((r) =>
      servicio.rango({ desde: '2026-12-02', hasta: '2026-12-03', modo: 'detallado' }, r),
    ),
  );
}
comparar(
  'informe de un rango sin sesiones',
  rango('2026-10-01', '2026-10-02', 'comprimido'),
  await erp((r) => servicio.rango({ desde: '2026-10-01', hasta: '2026-10-02' }, r)),
  true,
);

await raiz.end();
await poolErp.end();
console.log(`\n${fallas} diferencias, ${esperadas} esperadas.`);
process.exit(fallas > 0 ? 1 : 0);
