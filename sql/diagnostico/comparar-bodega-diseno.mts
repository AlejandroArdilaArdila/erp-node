/**
 * Comparador de Bodega (EWM) · Diseño de la bodega: las funciones reales de
 * custom/integrosewm/lib/pasillos.lib.php (por php/bodega-copia.php) contra erp-node (BodegaService,
 * con los permisos de producción más sql/2026-12-10_bodega-diseno.sql), cada lado en su copia.
 * Compara los pasillos y racks que quedan guardados después de cada operación.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bodega-diseno.mts
 *
 * Con SIN_SCRIPT=1 el usuario limitado no recibe el script nuevo (para ver que hace falta).
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { BodegaRepositorio } = await import('../../libs/domain/src/bodega/bodega.repositorio.js');
const { BodegaService } = await import('../../libs/domain/src/bodega/bodega.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const P = 'mercaboy_prueba_bod_php';
const E = 'mercaboy_prueba_bod_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `bodega-${process.pid}.sql`);
const copiar = (de: string, a: string) => {
  execFileSync(
    'sh',
    [
      '-c',
      `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${de} > ${volcado}`,
    ],
    { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
  );
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${a}; CREATE DATABASE ${a} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${a} < ${volcado}`], { env: mysqlEnv });
  rmSync(volcado);
};
let limpio = false;
let borrarLimitado = () => {};
const limpiar = () => {
  if (limpio) return;
  limpio = true;
  borrarLimitado();
  rmSync(join(tmpdir(), 'documentos-prueba-bodega'), { recursive: true, force: true });
  if (!env.CONSERVAR_COPIAS) {
    execFileSync(
      'mysql',
      [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${P}; DROP DATABASE IF EXISTS ${E}`],
      { env: mysqlEnv },
    );
  }
};
process.on('exit', limpiar);
copiar(ORIGEN, P);

const pool = (database: string, user = env.LEGACY_DB_USER, password = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user,
    password,
    database,
    dateStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
type Pool = ReturnType<typeof pool>;
const q = async (d: Pool, s: string, p: unknown[] = []) =>
  ((await d.query(s, p)) as unknown as [Filas])[0];

// ── Siembra: bodega vacía y dos categorías de rack ──────────────────────────────────────────
const dbP0 = pool(P);
await dbP0.query('DELETE FROM llx_ewm_product_ubicacion');
await dbP0.query('DELETE FROM llx_ewm_rack');
await dbP0.query('DELETE FROM llx_ewm_pasillo');
await dbP0.query('DELETE FROM llx_c_categorias_rack');
await dbP0.query(
  `INSERT INTO llx_c_categorias_rack (rowid, label, active) VALUES (1, 'Secos', 1), (2, 'Viejos', 0)`,
);
const [alm] = await q(
  dbP0,
  'SELECT rowid FROM llx_entrepot WHERE statut = 1 ORDER BY rowid LIMIT 1',
);
const ALMACEN = Number(alm?.rowid);
const [prod] = await q(dbP0, 'SELECT rowid FROM llx_product ORDER BY rowid LIMIT 1');
const PRODUCTO = Number(prod?.rowid);
await dbP0.end();
copiar(P, E);

const dbP = pool(P);
const dbE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(
  mysqlArgs,
  mysqlEnv,
  E,
  env.SIN_SCRIPT ? [] : ['sql/2026-12-10_bodega-diseno.sql'],
);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(E, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const transacciones = new TransaccionesLegado(dbErp, dbServicios as never);
const almacenes = {
  todosConEstado: async () =>
    (await q(dbE, 'SELECT rowid, ref, fk_parent, statut FROM llx_entrepot')).map((a) => ({
      id: Number(a.rowid),
      nombre: String(a.ref),
      idPadre: Number(a.fk_parent ?? 0),
      abierto: Number(a.statut) === 1,
    })),
};
const bodega = new BodegaService(
  new BodegaRepositorio(dbErp),
  almacenes as never,
  transacciones,
  new Reloj(),
);
const admin = { id: 1, login: 'Integros365', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

const php = (o: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=UTC', '-d', 'error_reporting=0', 'sql/diagnostico/php/bodega-copia.php'],
    { env: { ...env, COPIA: P, PETICION: JSON.stringify(o) }, maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return (JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as { salida: unknown })
    .salida as Record<string, unknown> | null;
};
const erp = <T,>(p: Promise<T>) =>
  p.then(
    (r) => r as unknown,
    (e: { getResponse?: () => { error: string } }) => ({
      error: e.getResponse?.().error ?? String(e),
    }),
  );

let iguales = 0;
let diferencias = 0;
let esperadas = 0;
const comparar = (nombre: string, a: unknown, b: unknown, esperada?: string) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb && !esperada) {
    iguales++;
    console.log(`  = ${nombre}`);
  } else if (esperada) {
    esperadas++;
    console.log(`  ~ ${nombre} (ESPERADA: ${esperada})${ja === jb ? ' [ahora iguales]' : ''}`);
    if (ja !== jb) console.log(`      PHP ${ja.slice(0, 900)}\n      ERP ${jb.slice(0, 900)}`);
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 2500)}\n      ERP ${jb.slice(0, 2500)}`);
  }
};

/** Pasillos y racks guardados, sin ids ni fechas (claves estables: código y lado). */
const estado = async (d: Pool) => {
  const ps = await q(
    d,
    `SELECT rowid, almacen_id, name, type, capacity, color, rack_i, rack_d, usuario_creacion,
            usuario_edicion, dataposicion FROM llx_ewm_pasillo ORDER BY name, rowid`,
  );
  const rs = await q(
    d,
    `SELECT r.pasillo_id, p.name, r.orientacion, r.niveles, r.estibas, r.capacidad, r.categoria
       FROM llx_ewm_rack r LEFT JOIN llx_ewm_pasillo p ON p.rowid = r.pasillo_id
      ORDER BY p.name, r.orientacion, r.rowid`,
  );
  return {
    pasillos: ps.map((p) => {
      const pos = (
        typeof p.dataposicion === 'string' ? JSON.parse(p.dataposicion) : p.dataposicion
      ) as Record<string, unknown> | null;
      return {
        almacen: Number(p.almacen_id),
        codigo: p.name,
        tipo: p.type,
        capacidad: p.capacity === null ? null : Number(p.capacity),
        color: p.color,
        racks: [Number(p.rack_i), Number(p.rack_d)],
        usuarios: [Number(p.usuario_creacion), Number(p.usuario_edicion)],
        // Solo el de A: los demás nacen en otro punto (ver la comparación de la posición inicial).
        plano:
          pos && p.name === 'A'
            ? {
                left: Number(pos.left),
                top: Number(pos.top),
                angle: Number(pos.angle ?? 0),
              }
            : null,
      };
    }),
    racks: rs.map((r) => ({
      pasillo: r.name ?? `(suelto ${String(r.pasillo_id)})`,
      lado: Number(r.orientacion),
      niveles: Number(r.niveles),
      estibas: Number(r.estibas),
      capacidad: Number(r.capacidad),
      categoria: Number(r.categoria),
    })),
  };
};
const idDe = async (d: Pool, codigo: string) =>
  Number(
    (
      await q(d, 'SELECT rowid FROM llx_ewm_pasillo WHERE name = ? ORDER BY rowid LIMIT 1', [
        codigo,
      ])
    )[0]?.rowid,
  );
const rackDe = async (d: Pool, codigo: string, orientacion: number) =>
  Number(
    (
      await q(
        d,
        `SELECT r.rowid FROM llx_ewm_rack r JOIN llx_ewm_pasillo p ON p.rowid = r.pasillo_id
          WHERE p.name = ? AND r.orientacion = ? ORDER BY r.rowid LIMIT 1`,
        [codigo, orientacion],
      )
    )[0]?.rowid ?? 0,
  );
const paso = async (nombre: string, accion: () => Promise<void>, esperada?: string) => {
  await accion();
  comparar(nombre, await estado(dbP), await estado(dbE), esperada);
};

/** Lo que manda el formulario del ERP clásico al crear o editar (checkbox marcado = "on"). */
const formulario = (o: {
  codigo: string;
  tipo?: string;
  capacidad?: number;
  color: string;
  izq: boolean;
  der: boolean;
}) => ({
  storage: ALMACEN,
  aisleCode: o.codigo,
  type: o.tipo ?? '',
  capacity: o.capacidad ?? '',
  color: o.color,
  ...(o.izq ? { 'rack-i': 'on' } : {}),
  ...(o.der ? { 'rack-d': 'on' } : {}),
});
const entrada = (o: Parameters<typeof formulario>[0]) => ({
  idAlmacen: ALMACEN,
  codigo: o.codigo,
  tipo: o.tipo ?? '',
  capacidad: o.capacidad ?? null,
  color: o.color,
  rackIzquierdo: o.izq,
  rackDerecho: o.der,
});
const racksPhp = async (
  codigo: string,
  lados: Array<{
    lado: 'izq' | 'derech';
    niveles: number;
    estibas: number;
    capacidad: number;
    cat: number;
  }>,
) => {
  const id = await idDe(dbP, codigo);
  const ids = await Promise.all(lados.map((l) => rackDe(dbP, codigo, l.lado === 'izq' ? 1 : 2)));
  php({
    funcion: 'saveconfiguracion',
    post: {
      lado: lados.map((l) => l.lado),
      idpasillo: lados.map(() => id),
      niveles: lados.map((l) => l.niveles),
      estibas: lados.map((l) => l.estibas),
      capacidad: lados.map((l) => l.capacidad),
      idrack: ids.map((i) => (i ? i : '')),
      categorias: lados.map((l) => l.cat),
    },
  });
};

console.log(`Diseño de la bodega (almacén ${ALMACEN})`);
const A = { codigo: 'A', tipo: 'Secos', capacidad: 500, color: '#0d6efd', izq: true, der: true };
const B = { codigo: 'B', color: '#ff0000', izq: true, der: false };
await paso('crear el pasillo A con dos racks', async () => {
  php({ funcion: 'sendDataAisleCode', post: formulario(A) });
  await erp(bodega.guardarPasillo(admin, todo, null, entrada(A)));
});
await paso('crear el pasillo B con rack izquierdo', async () => {
  php({ funcion: 'sendDataAisleCode', post: formulario(B) });
  await erp(bodega.guardarPasillo(admin, todo, null, entrada(B)));
});
const inicial = async (d: Pool) =>
  (await q(d, `SELECT dataposicion FROM llx_ewm_pasillo WHERE name = 'B'`)).map((f) => {
    const o = (
      typeof f.dataposicion === 'string' ? JSON.parse(f.dataposicion) : f.dataposicion
    ) as {
      left: number;
      top: number;
    };
    return [o.left, o.top];
  });
comparar(
  'posición inicial del segundo pasillo',
  await inicial(dbP),
  await inicial(dbE),
  'el PHP lo pone encima del primero (100, 100); erp-node, a su derecha',
);
await paso('configurar los dos racks de A', async () => {
  await racksPhp('A', [
    { lado: 'izq', niveles: 4, estibas: 10, capacidad: 400, cat: 1 },
    { lado: 'derech', niveles: 3, estibas: 8, capacidad: 240, cat: 1 },
  ]);
  await erp(
    bodega.guardarRacks(admin, todo, await idDe(dbE, 'A'), {
      izquierdo: { niveles: 4, estibas: 10, capacidad: 400, idCategoria: 1 },
      derecho: { niveles: 3, estibas: 8, capacidad: 240, idCategoria: 1 },
    }),
  );
});
await paso('cambiar el rack izquierdo de A a 5 niveles', async () => {
  await racksPhp('A', [{ lado: 'izq', niveles: 5, estibas: 10, capacidad: 500, cat: 1 }]);
  await erp(
    bodega.guardarRacks(admin, todo, await idDe(dbE, 'A'), {
      izquierdo: { niveles: 5, estibas: 10, capacidad: 500, idCategoria: 1 },
    }),
  );
});
await paso('configurar el rack de B', async () => {
  await racksPhp('B', [{ lado: 'izq', niveles: 2, estibas: 6, capacidad: 60, cat: 1 }]);
  await erp(
    bodega.guardarRacks(admin, todo, await idDe(dbE, 'B'), {
      izquierdo: { niveles: 2, estibas: 6, capacidad: 60, idCategoria: 1 },
    }),
  );
});

// El listado que pinta el plano: mismos pasillos con los mismos racks.
const listaP = php({ funcion: 'listDatapasillos', almacen: ALMACEN }) as unknown as Array<
  Record<string, unknown>
>;
const listaE = await bodega.vista(admin, todo, ALMACEN);
comparar(
  'listado del plano: pasillos y racks',
  listaP.map((p) => ({
    codigo: p.name,
    racks: (p.racks as Array<Record<string, unknown>>).map((r) => [
      Number(r.orientacion),
      Number(r.niveles),
      Number(r.estibas),
      Number(r.capacidad),
      Number(r.categorias),
    ]),
  })),
  listaE.pasillos.map((p) => ({
    codigo: p.codigo,
    racks: p.racks.map((r) => [
      r.lado === 'izquierdo' ? 1 : 2,
      r.niveles,
      r.estibas,
      r.capacidad,
      r.idCategoria,
    ]),
  })),
);

await paso('mover y girar el pasillo A', async () => {
  const id = await idDe(dbP, 'A');
  php({
    funcion: 'editAction',
    get: { id },
    post: {
      dataposicion: JSON.stringify({
        id,
        top: 150,
        left: 220,
        width: 172,
        height: 195,
        color: '#eaeaea',
        angle: 90,
        scaleX: 1,
        scaleY: 1,
      }),
    },
  });
  await erp(
    bodega.moverPasillo(admin, todo, await idDe(dbE, 'A'), { left: 220, top: 150, angle: 90 }),
  );
});
await paso('editar A: tipo, capacidad y color, y quitar el rack derecho (vacío)', async () => {
  const cambio = { ...A, tipo: 'Secos y granos', capacidad: 650, color: '#2e9d4f', der: false };
  php({
    funcion: 'updateAisleCodeEdit',
    post: { id: await idDe(dbP, 'A'), ...formulario(cambio) },
  });
  await erp(bodega.guardarPasillo(admin, todo, await idDe(dbE, 'A'), entrada(cambio)));
});

// Producto ubicado en el rack izquierdo de A (nivel 4, estiba 7) en las dos copias.
for (const d of [dbP, dbE]) {
  const rack = await rackDe(d, 'A', 1);
  const pasillo = await idDe(d, 'A');
  await d.query(
    `INSERT INTO llx_ewm_product_ubicacion (product_id, ubicacion_id, qty, fecha_asignacion, coordenada)
     VALUES (?, ?, 12, NOW(), ?)`,
    [PRODUCTO, rack, JSON.stringify({ nivel: 4, estiba: 7, rack_id: rack, pasillo_id: pasillo })],
  );
}
await paso(
  'reducir a 3 niveles el rack con producto en el nivel 4',
  async () => {
    await racksPhp('A', [{ lado: 'izq', niveles: 3, estibas: 10, capacidad: 500, cat: 1 }]);
    await erp(
      bodega.guardarRacks(admin, todo, await idDe(dbE, 'A'), {
        izquierdo: { niveles: 3, estibas: 10, capacidad: 500, idCategoria: 1 },
      }),
    );
  },
  'el PHP lo deja en 3 niveles y el producto queda fuera del rack; erp-node lo rechaza',
);
await paso(
  'quitar el rack izquierdo de A (con producto)',
  async () => {
    const cambio = { ...A, der: false, izq: false };
    php({
      funcion: 'updateAisleCodeEdit',
      post: { id: await idDe(dbP, 'A'), ...formulario(cambio) },
    });
    await erp(bodega.guardarPasillo(admin, todo, await idDe(dbE, 'A'), entrada(cambio)));
  },
  'la revisión del PHP une mal las tablas: deja quitarlo y el producto queda sin rack; erp-node lo rechaza',
);
await paso(
  'eliminar el pasillo A (con producto)',
  async () => {
    php({ funcion: 'deletePasillo', post: { id: await idDe(dbP, 'A') } });
    await erp(bodega.eliminarPasillo(admin, todo, await idDe(dbE, 'A')));
  },
  'el PHP lo elimina con producto y deja su rack suelto; erp-node lo rechaza',
);
await paso(
  'eliminar el pasillo B (vacío)',
  async () => {
    php({ funcion: 'deletePasillo', post: { id: await idDe(dbP, 'B') } });
    await erp(bodega.eliminarPasillo(admin, todo, await idDe(dbE, 'B')));
  },
  'el PHP deja suelto el rack de B; erp-node lo borra con el pasillo',
);
await paso(
  'crear dos veces el pasillo C en el mismo almacén',
  async () => {
    php({ funcion: 'sendDataAisleCode', post: formulario({ ...B, codigo: 'C' }) });
    php({ funcion: 'sendDataAisleCode', post: formulario({ ...B, codigo: 'C' }) });
    await erp(bodega.guardarPasillo(admin, todo, null, entrada({ ...B, codigo: 'C' })));
    const r = await erp(bodega.guardarPasillo(admin, todo, null, entrada({ ...B, codigo: 'C' })));
    console.log(`    ERP: ${JSON.stringify(r)}`);
  },
  'el PHP crea dos pasillos C (solo lo revisaba el navegador); erp-node rechaza el segundo',
);

console.log(`\nResultado: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`);
await Promise.all([dbP.end(), dbE.end(), dbServicios.end()]);
limpiar();
process.exit(diferencias > 0 ? 1 : 0);
