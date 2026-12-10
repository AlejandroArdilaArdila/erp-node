/**
 * Comparador del perfil de nómina y las cuentas bancarias del usuario: Dolibarr (PerfilApi de
 * custom/nomina/class/api_perfil.class.php vía php/nomina-perfil-copia.php, una operación por
 * proceso, con la auditoría de integros al cerrar) contra erp-node (PerfilNominaService y
 * CuentasUsuarioService), cada uno en su COPIA de mercaboy con la misma secuencia. Tras cada
 * escritura compara el usuario, sus campos adicionales, cuentas, libranzas, el historial de
 * operaciones, la auditoría (llx_integros_auditoria_cambios) y sus eventos de agenda. Al final
 * compara las lecturas (configuracion-nomina, bancos-usuario, liquidaciones). Las correcciones
 * (docs/pendientes-equipo.md) se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-perfil.mts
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
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { AuditoriaUsuarioNominaRepositorio } =
  await import('../../libs/domain/src/nomina/perfil/auditoria-usuario-nomina.repositorio.js');
const { AuditoriaUsuarioNominaService } =
  await import('../../libs/domain/src/nomina/perfil/auditoria-usuario-nomina.service.js');
const { CuentaPagoEmpleadoRepositorio } =
  await import('../../libs/domain/src/nomina/perfil/cuenta-pago-empleado.repositorio.js');
const { CuentaPagoEmpleadoService } =
  await import('../../libs/domain/src/nomina/perfil/cuenta-pago-empleado.service.js');
const { PerfilNominaRepositorio } =
  await import('../../libs/domain/src/nomina/perfil/perfil-nomina.repositorio.js');
const { PerfilNominaService } =
  await import('../../libs/domain/src/nomina/perfil/perfil-nomina.service.js');
const { CuentasUsuarioRepositorio } =
  await import('../../libs/domain/src/nomina/perfil/cuentas-usuario.repositorio.js');
const { CuentasUsuarioService } =
  await import('../../libs/domain/src/nomina/perfil/cuentas-usuario.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_nomperfil_php';
const COPIA_ERP = 'mercaboy_prueba_nomperfil_erp';
// Base de la que se sacan las copias: mercaboy, o una copia de prueba (COMPARADOR_ORIGEN), p. ej.
// la del banco de capturas cuando no se puede leer la de producción.
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `nomperfil-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${ORIGEN} > ${volcado}`,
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

const pool = (database: string, user = env.LEGACY_DB_USER, password = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user,
    password,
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
// Los servicios de erp-node corren con los permisos de producción (erp_node) más el script de
// nómina: un GRANT que falte falla aquí y no en producción.
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-08_nomina-escrituras.sql',
]);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const q = async (db: ReturnType<typeof pool>, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// ---------------------------------------------------------------- datos (iguales en las dos)
const EMPLEADO = 3; // con salario y campos adicionales
const OTRO = 4;
const SIN_FILA = 79; // se le quita la fila de campos adicionales
for (const db of [dbPhp, dbErpPool]) {
  await db.query('DELETE FROM llx_user_extrafields WHERE fk_object = ?', [SIN_FILA]);
  await db.query(
    "INSERT INTO llx_integros_centros_costos (rowid, fk_padre, titulo, descripcion) VALUES (900, NULL, 'Administración', 'Prueba')",
  );
  await db.query(
    "INSERT INTO llx_c_ica (rowid, label, city, uvt, concept, value, active) VALUES (900, 'Comercio al por menor', 'Tunja', 0, 'Comercial', 0.966, 1), (901, 'Servicios', 'Tunja', 0, 'Servicios', 1.1, 1), (902, 'Industria', 'Duitama', 0, 'Industrial', 0.7, 1)",
  );
}
const max = async (tabla: string, col = 'rowid') =>
  Number((await q(dbPhp, `SELECT COALESCE(MAX(${col}), 0) AS m FROM ${tabla}`))[0]!.m);
const desdeAud = await max('llx_integros_auditoria_cambios');
const desdeEvento = await max('llx_actioncomm', 'id');
const desdeOperacion = await max('llx_nomina_operaciones');
const desdeHistorial = await max('llx_user_historial');

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: '',
} as never);
const auditoria = new AuditoriaUsuarioNominaService(
  new AuditoriaUsuarioNominaRepositorio(dbErp),
  constantes,
);
const repoPerfil = new PerfilNominaRepositorio(dbErp);
const repoCuentas = new CuentasUsuarioRepositorio(dbErp);
const reloj = new Reloj();
// Fuente única de la cuenta de pago: copia la predeterminada a account_number / account_type.
const cuentaPago = new CuentaPagoEmpleadoService(new CuentaPagoEmpleadoRepositorio(dbErp));
const perfil = new PerfilNominaService(
  repoPerfil,
  repoCuentas,
  auditoria,
  transacciones,
  reloj,
  cuentaPago,
);
const cuentas = new CuentasUsuarioService(
  repoCuentas,
  repoPerfil,
  auditoria,
  transacciones,
  reloj,
  cuentaPago,
);
/**
 * Compatibilidad con el ERP clásico (fuente única, 2026-12-10): erp-node copia la cuenta de pago a
 * llx_user_extrafields.account_number / account_type (y la auditoría de la pestaña lo registra);
 * Dolibarr no. Solo cuando cambia la cuenta que manda.
 */
const COPIA_CLASICO =
  'erp-node copia la cuenta predeterminada a account_number / account_type (ERP clásico); Dolibarr no';
const admin = { id: 1, login: 'Integros365', nombre: 'Admin', admin: true, entity: 1 } as never;
const todo = () => true;

interface Op {
  nombre: string;
  /** Método de PerfilApi y ruta (para la auditoría de integros). */
  php: { metodo: string; ruta: string; cuerpo: Record<string, unknown> };
  erp: () => Promise<unknown>;
  /** Usuario cuyo estado se compara. */
  usuario: number;
  esperada?: string;
}

const phpOk = (metodo: string, r: Record<string, unknown> | null) => {
  if (!r) return 'sin respuesta';
  if ('excepcion' in r) return `rechazada: ${String(r.msg)}`;
  const s = r.status;
  if (metodo === 'guardarDeducciones')
    return s === 200 ? 'aceptada' : `rechazada: ${String(r.message)}`;
  return s === 1 ? 'aceptada' : `rechazada: ${String(r.msg)}`;
};
const php = (o: Op['php']) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-perfil-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify(o) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}${r.stdout.toString()}`);
  const linea = r.stdout.toString().trim().split('\n').pop() ?? 'null';
  return JSON.parse(linea) as Record<string, unknown> | null;
};
const erp = async (f: () => Promise<unknown>) => {
  try {
    await f();
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
  }
};

/** Valor anterior que el navegador manda en previousValue (el guardado). */
const anterior = async (col: string, id: number) => {
  const [o] =
    col === 'salary'
      ? await q(dbPhp, 'SELECT CAST(salary AS CHAR) AS v FROM llx_user WHERE rowid = ?', [id])
      : await q(
          dbPhp,
          `SELECT CAST(${col} AS CHAR) AS v FROM llx_user_extrafields WHERE fk_object = ?`,
          [id],
        );
  return (o?.v as string | null) ?? '';
};
const actualizar = async (
  id: number,
  elemento: string,
  valor: unknown,
  extra: Partial<Op> = {},
): Promise<Op> => {
  const col = elemento === 'ica' ? 'ica_percent' : elemento;
  const conLog = ['salary', 'arl', 'afp', 'caja', 'eps'].includes(elemento);
  return {
    nombre: `actualizar ${elemento} = ${JSON.stringify(valor)} (usuario ${id})`,
    php: {
      metodo: 'actualizar',
      ruta: 'actualizar',
      cuerpo: {
        elemento,
        valor,
        idUser: id,
        actualUser: 1,
        previousValue: conLog ? await anterior(col, id) : '',
      },
    },
    erp: () => perfil.actualizarCampo(admin, id, elemento, { valor }),
    usuario: id,
    ...extra,
  };
};

const SIN_ARCHIVO =
  'sin soporte Dolibarr guarda "Sin_archivo" como archivo de la deducción (compara "Sin archivo" después de cambiar espacios por _); erp-node no toca el archivo';

const libranzaDe = async (id: number, desc: string) =>
  Number(
    (
      await q(dbPhp, 'SELECT rowid FROM llx_libranzas WHERE fk_user = ? AND descripcion = ?', [
        id,
        desc,
      ])
    )[0]?.rowid ?? 0,
  );
const cuentaDe = async (id: number, numero: string) =>
  Number(
    (
      await q(dbPhp, 'SELECT rowid FROM llx_user_rib WHERE fk_user = ? AND number = ?', [
        id,
        numero,
      ])
    )[0]?.rowid ?? 0,
  );

// Las operaciones se arman justo antes de correrlas (algunas usan ids creados por las anteriores).
const OPS: Array<() => Promise<Op>> = [
  () => actualizar(EMPLEADO, 'salary', 3500000),
  () => actualizar(EMPLEADO, 'salary', '3500000.50'),
  () => actualizar(EMPLEADO, 'eps', '41'),
  () => actualizar(EMPLEADO, 'arl', '6'),
  () => actualizar(EMPLEADO, 'afp', '98'),
  () => actualizar(EMPLEADO, 'caja', '10'),
  () => actualizar(EMPLEADO, 'withholdingaply', true),
  () => actualizar(EMPLEADO, 'withholdingaply', 0),
  () => actualizar(EMPLEADO, 'notlivefar', '1'),
  () => actualizar(EMPLEADO, 'es_rotativo', 1),
  () => actualizar(EMPLEADO, 'fechaingreso', Math.floor(new Date(2019, 9, 12).getTime() / 1000)),
  () => actualizar(EMPLEADO, 'fechaingreso', '15/03/2020'),
  () => actualizar(EMPLEADO, 'tipo_contrato', '110'),
  () => actualizar(EMPLEADO, 'dias_parcial', 15),
  () => actualizar(EMPLEADO, 'semana_habil', '2'),
  () => actualizar(EMPLEADO, 'dia_descanso', 0),
  () => actualizar(EMPLEADO, 'withholdingmethod', '1'),
  () => actualizar(EMPLEADO, 'fk_soc', '3'),
  () => actualizar(EMPLEADO, 'fk_centro_costo', '900'),
  () => actualizar(EMPLEADO, 'rol_nomina', '2'),
  () => actualizar(EMPLEADO, 'ica_percent', '900'),
  () => actualizar(EMPLEADO, 'tipo_contrato', ''),
  () =>
    actualizar(EMPLEADO, 'semana_habil', '', {
      esperada:
        'Dolibarr manda "" a una columna INT (falla en modo estricto y responde éxito); erp-node guarda NULL',
    }),
  () =>
    actualizar(EMPLEADO, 'ica', '901', {
      esperada: 'Dolibarr escribe la columna "ica", que no existe; erp-node guarda ica_percent',
    }),
  () =>
    actualizar(SIN_FILA, 'tipo_contrato', '104', {
      nombre: 'actualizar tipo_contrato a un usuario sin fila de campos adicionales (la crea)',
    }),
  () =>
    actualizar(SIN_FILA, 'semana_habil', '3', {
      nombre: 'actualizar semana_habil a un usuario sin fila (ya creada)',
    }),
  async () => {
    for (const db of [dbPhp, dbErpPool])
      await db.query('DELETE FROM llx_user_extrafields WHERE fk_object = ?', [SIN_FILA]);
    return actualizar(SIN_FILA, 'fk_soc', '3', {
      esperada:
        'sin fila de campos adicionales Dolibarr inserta en la columna fk_soc (no existe) y no guarda; erp-node guarda fk_societe',
    });
  },
  () =>
    actualizar(EMPLEADO, 'fechaingreso', '', {
      esperada:
        'Dolibarr arma la fecha "--" (falla y responde éxito); erp-node la deja vacía (NULL)',
    }),
  async () => ({
    nombre: 'agregar libranza con tercero',
    php: {
      metodo: 'agregarLibranza',
      ruta: 'agregar-libranza',
      cuerpo: {
        idUser: EMPLEADO,
        actualUser: 1,
        valor: 150000,
        cuotas: 10,
        pagadas: 2,
        fk_tercero: 3,
        descripcion: 'Crédito libre inversión',
      },
    },
    erp: () =>
      perfil.agregarLibranza(admin, EMPLEADO, {
        valor: 150000,
        cuotas: 10,
        pagadas: 2,
        fk_tercero: 3,
        descripcion: 'Crédito libre inversión',
      }),
    usuario: EMPLEADO,
  }),
  async () => ({
    nombre: 'agregar libranza sin tercero',
    php: {
      metodo: 'agregarLibranza',
      ruta: 'agregar-libranza',
      cuerpo: {
        idUser: EMPLEADO,
        actualUser: 1,
        valor: '80000',
        cuotas: 4,
        pagadas: 0,
        fk_tercero: 0,
        descripcion: 'Celular',
      },
    },
    erp: () =>
      perfil.agregarLibranza(admin, EMPLEADO, {
        valor: '80000',
        cuotas: 4,
        pagadas: 0,
        fk_tercero: 0,
        descripcion: 'Celular',
      }),
    usuario: EMPLEADO,
  }),
  async () => {
    const id = await libranzaDe(EMPLEADO, 'Celular');
    return {
      nombre: 'eliminar libranza (anular)',
      php: {
        metodo: 'eliminarLibranza',
        ruta: 'eliminar-libranza',
        cuerpo: { id, idUser: EMPLEADO },
      },
      erp: () => perfil.eliminarLibranza(admin, EMPLEADO, id),
      usuario: EMPLEADO,
    };
  },
  async () => {
    const id = await libranzaDe(EMPLEADO, 'Crédito libre inversión');
    return {
      nombre: 'eliminar libranza de otro empleado',
      php: { metodo: 'eliminarLibranza', ruta: 'eliminar-libranza', cuerpo: { id, idUser: OTRO } },
      erp: () => perfil.eliminarLibranza(admin, OTRO, id),
      usuario: EMPLEADO,
      esperada: 'Dolibarr anula la libranza aunque sea de otro empleado; erp-node responde 404',
    };
  },
  async () => ({
    nombre: 'deducción dependientes',
    php: {
      metodo: 'guardarDeducciones',
      ruta: 'guardar-deduccion',
      cuerpo: {
        idUser: EMPLEADO,
        valueContainerName: 'dependents',
        valueContainer: 2,
        soporte: 'Sin archivo',
      },
    },
    erp: () => perfil.guardarDeduccion(admin, EMPLEADO, 'dependents', { valor: 2 }),
    usuario: EMPLEADO,
    esperada: SIN_ARCHIVO,
  }),
  async () => ({
    nombre: 'deducción intereses de vivienda con decimales',
    php: {
      metodo: 'guardarDeducciones',
      ruta: 'guardar-deduccion',
      cuerpo: {
        idUser: EMPLEADO,
        valueContainerName: 'housingInterest',
        valueContainer: '1500000.5',
        soporte: 'Sin archivo',
      },
    },
    erp: () => perfil.guardarDeduccion(admin, EMPLEADO, 'housingInterest', { valor: '1500000.5' }),
    usuario: EMPLEADO,
    esperada: SIN_ARCHIVO,
  }),
  async () => ({
    nombre: 'deducción con contenedor inválido',
    php: {
      metodo: 'guardarDeducciones',
      ruta: 'guardar-deduccion',
      cuerpo: {
        idUser: EMPLEADO,
        valueContainerName: 'otro',
        valueContainer: 1,
        soporte: 'Sin archivo',
      },
    },
    erp: () => perfil.guardarDeduccion(admin, EMPLEADO, 'otro', { valor: 1 }),
    usuario: EMPLEADO,
  }),
  async () => ({
    nombre: 'crear cuenta bancaria (corriente, banco ACH)',
    php: {
      metodo: 'guardarBancoUsuario',
      ruta: 'guardar-banco-usuario',
      cuerpo: {
        userId: EMPLEADO,
        label: 'Nómina',
        bank: 'Bancolombia',
        number: '123-456',
        iban: '',
        bic: 'COLOCOBM',
        fk_banco_pago: 1,
        tipo_cuenta: 'D',
      },
    },
    erp: () =>
      cuentas.guardar(
        admin,
        EMPLEADO,
        null,
        {
          label: 'Nómina',
          bank: 'Bancolombia',
          number: '123-456',
          iban: '',
          bic: 'COLOCOBM',
          fk_banco_pago: 1,
          tipo_cuenta: 'D',
        },
        todo,
      ),
    usuario: EMPLEADO,
    esperada: COPIA_CLASICO,
  }),
  async () => ({
    nombre: 'crear segunda cuenta (tipo inválido → ahorros)',
    php: {
      metodo: 'guardarBancoUsuario',
      ruta: 'guardar-banco-usuario',
      cuerpo: {
        userId: EMPLEADO,
        label: 'Ahorros',
        bank: 'Davivienda',
        number: '999',
        tipo_cuenta: 'X',
      },
    },
    erp: () =>
      cuentas.guardar(
        admin,
        EMPLEADO,
        null,
        { label: 'Ahorros', bank: 'Davivienda', number: '999', tipo_cuenta: 'X' },
        todo,
      ),
    usuario: EMPLEADO,
    esperada:
      'Dolibarr deja dos cuentas predeterminadas (default_rib = 1); erp-node deja solo la nueva (y la copia: ' +
      COPIA_CLASICO +
      ')',
  }),
  async () => {
    const id = await cuentaDe(EMPLEADO, '123-456');
    const datos = {
      label: 'Nómina 2',
      bank: 'Bancolombia S.A.',
      number: '123-456',
      iban: 'CO12',
      bic: '',
      fk_banco_pago: 2,
      tipo_cuenta: 'S',
    };
    return {
      nombre: 'editar cuenta',
      php: {
        metodo: 'guardarBancoUsuario',
        ruta: 'guardar-banco-usuario',
        cuerpo: { userId: EMPLEADO, rowid: id, ...datos },
      },
      erp: () => cuentas.guardar(admin, EMPLEADO, id, datos, todo),
      usuario: EMPLEADO,
      esperada: COPIA_CLASICO,
    };
  },
  async () => {
    const id = await cuentaDe(EMPLEADO, '123-456');
    return actualizar(EMPLEADO, 'selectfk_bank', id, {
      nombre: 'cuenta predeterminada (selectfk_bank)',
      esperada: COPIA_CLASICO,
    });
  },
  async () => {
    const id = await cuentaDe(EMPLEADO, '123-456');
    return actualizar(OTRO, 'selectfk_bank', id, {
      nombre: 'cuenta predeterminada con una cuenta de otro usuario',
      esperada:
        'Dolibarr quita la predeterminada a todas las cuentas del usuario y no marca ninguna; erp-node responde 404',
      usuario: EMPLEADO,
    });
  },
  async () => {
    const id = await cuentaDe(EMPLEADO, '999');
    return {
      nombre: 'eliminar cuenta',
      php: {
        metodo: 'eliminarBancoUsuario',
        ruta: 'eliminar-banco-usuario',
        cuerpo: { rowid: id },
      },
      erp: () => cuentas.eliminar(admin, EMPLEADO, id, todo),
      usuario: EMPLEADO,
      esperada: COPIA_CLASICO,
    };
  },
  async () => ({
    nombre: 'crear cuenta con etiqueta de más de 30 caracteres',
    php: {
      metodo: 'guardarBancoUsuario',
      ruta: 'guardar-banco-usuario',
      cuerpo: { userId: EMPLEADO, label: 'x'.repeat(40), bank: 'B', number: '1' },
    },
    erp: () =>
      cuentas.guardar(
        admin,
        EMPLEADO,
        null,
        { label: 'x'.repeat(40), bank: 'B', number: '1' },
        todo,
      ),
    usuario: EMPLEADO,
    esperada:
      'Dolibarr: el INSERT falla en modo estricto, responde éxito y crea campos adicionales de la cuenta 0; erp-node responde 400',
  }),
];

/** Estado comparable de un usuario y lo nuevo de la auditoría y los historiales. */
const estado = async (db: ReturnType<typeof pool>, id: number) => ({
  usuario: await q(
    db,
    'SELECT CAST(salary AS CHAR) AS salary, is_assistant FROM llx_user WHERE rowid = ?',
    [id],
  ),
  extras: (await q(db, 'SELECT * FROM llx_user_extrafields WHERE fk_object = ?', [id])).map(
    ({ tms: _t, rowid: _r, ...f }) => f,
  ),
  extrasSueltos: await q(
    db,
    'SELECT fk_object, fk_banco_pago, tipo_cuenta, codigo_banco_pago FROM llx_user_rib_extrafields WHERE fk_object NOT IN (SELECT rowid FROM llx_user_rib) ORDER BY rowid',
  ),
  cuentas: await q(
    db,
    `SELECT ur.rowid, ur.fk_user, ur.entity, ur.label, ur.bank, ur.number, ur.iban_prefix, ur.bic,
            ur.default_rib, ur.datec, e.fk_banco_pago, e.tipo_cuenta, e.codigo_banco_pago
     FROM llx_user_rib ur LEFT JOIN llx_user_rib_extrafields e ON e.fk_object = ur.rowid
     ORDER BY ur.rowid`,
  ),
  libranzas: await q(
    db,
    'SELECT rowid, fk_user_creat, valor, cuotas, cuotas_pagadas, descripcion, fk_user, status, fk_tercero FROM llx_libranzas ORDER BY rowid',
  ),
  operaciones: await q(
    db,
    'SELECT fk_user, fk_user_creat, anterior, nuevo, tipo FROM llx_nomina_operaciones WHERE rowid > ? ORDER BY rowid',
    [desdeOperacion],
  ),
  auditoria: (
    await q(
      db,
      'SELECT modulo, card, elementtype, fk_element, fk_actioncomm IS NOT NULL AS con_evento, fk_user, cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid',
      [desdeAud],
    )
  ).map((f) => ({ ...f, cambios: JSON.parse(String(f.cambios)) as unknown })),
  eventos: await q(
    db,
    `SELECT code, label, note, fk_element, elementtype, fk_user_author, fk_user_action, percent,
            entity, (SELECT COUNT(*) FROM llx_actioncomm_resources r WHERE r.fk_actioncomm = a.id) AS recursos
     FROM llx_actioncomm a WHERE id > ? ORDER BY id`,
    [desdeEvento],
  ),
});

let diferencias = 0;
let iguales = 0;
let esperadas = 0;
for (const armar of OPS) {
  const o = await armar();
  const rp = php(o.php);
  const p = phpOk(o.php.metodo, rp);
  const e = await erp(o.erp);
  const sp = await estado(dbPhp, o.usuario);
  const se = await estado(dbErpPool, o.usuario);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = p.split(':')[0] === e.split(':')[0] && distintos.length === 0;
  const detalle = () => {
    console.log(`    PHP ${p}\n    ERP ${e}`);
    for (const k of distintos)
      console.log(
        `    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`,
      );
  };
  if (igual) {
    iguales++;
    console.log(`  igual      ${o.nombre}: ${e}`);
  } else if (o.esperada) {
    esperadas++;
    console.log(
      `  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} [${distintos.join(', ')}] — ${o.esperada}`,
    );
    if (env.DETALLE) detalle();
    // Se iguala el estado para que la diferencia esperada no arrastre las siguientes operaciones.
    await igualar(o.usuario);
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}`);
    detalle();
    await igualar(o.usuario);
  }
  for (const db of [dbPhp, dbErpPool]) {
    await db.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
    await db.query('DELETE FROM llx_actioncomm_resources WHERE fk_actioncomm > ?', [desdeEvento]);
    await db.query('DELETE FROM llx_actioncomm WHERE id > ?', [desdeEvento]);
    await db.query('DELETE FROM llx_nomina_operaciones WHERE rowid > ?', [desdeOperacion]);
  }
}

/** Copia a la base de erp-node las filas del usuario como quedaron en la de Dolibarr. */
async function igualar(id: number) {
  const copiar = async (tabla: string, donde: string) => {
    await dbErpPool.query(`DELETE FROM ${COPIA_ERP}.${tabla} WHERE ${donde}`);
    await dbErpPool.query(
      `INSERT INTO ${COPIA_ERP}.${tabla} SELECT * FROM ${COPIA_PHP}.${tabla} WHERE ${donde}`,
    );
  };
  await copiar('llx_user_extrafields', `fk_object = ${id}`);
  await copiar('llx_user_rib_extrafields', '1 = 1');
  await copiar('llx_user_rib', '1 = 1');
  await copiar('llx_libranzas', '1 = 1');
  await dbErpPool.query(
    `UPDATE ${COPIA_ERP}.llx_user e JOIN ${COPIA_PHP}.llx_user p ON p.rowid = e.rowid
     SET e.salary = p.salary, e.is_assistant = p.is_assistant WHERE e.rowid = ${id}`,
  );
}

// ---------------------------------------------------------------- lecturas
/** Números a texto (PHP y erp-node escriben distinto los tipos, no los valores). */
const normal = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(normal)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normal(x)]))
      : typeof v === 'number' || typeof v === 'boolean'
        ? String(typeof v === 'boolean' ? Number(v) : v)
        : v;
const comparar = (nombre: string, a: unknown, b: unknown, esperada?: string) => {
  const ja = JSON.stringify(normal(a));
  const jb = JSON.stringify(normal(b));
  if (ja === jb) {
    iguales++;
    console.log(`  igual      ${nombre}`);
  } else if (esperada) {
    esperadas++;
    console.log(`  ESPERADA   ${nombre} — ${esperada}`);
    if (env.DETALLE) console.log(`    PHP ${ja}\n    ERP ${jb}`);
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${nombre}\n    PHP ${ja}\n    ERP ${jb}`);
  }
};

// Mismo estado en las dos para las lecturas.
await igualar(EMPLEADO);
for (const id of [EMPLEADO, 78, SIN_FILA]) {
  await igualar(id);
  const p = php({ metodo: 'configuracion', ruta: 'configuracion-nomina', cuerpo: { id } }) ?? {};
  const e = (await perfil.perfil(admin, id)) as unknown as Record<string, unknown>;
  // libranzas_list: Dolibarr no castea id; dinero como número.
  // options: misma información; erp-node da las fechas vacías como null y los DOUBLE sin los
  // ceros de relleno de mysqli ("2.00" → "2"). Se comparan ordenadas y por valor.
  const opciones = (o: unknown) =>
    Object.fromEntries(
      Object.entries((o ?? {}) as Record<string, unknown>)
        .map(([k, v]) => [
          k,
          v === '' ? null : typeof v === 'string' && /^-?\d+\.\d+$/.test(v) ? String(Number(v)) : v,
        ])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
    );
  p.options = opciones(p.options);
  e.options = opciones(e.options);
  for (const k of Object.keys(p)) {
    comparar(`configuracion-nomina usuario ${id}: ${k}`, p[k], e[k]);
  }
  const ph = php({ metodo: 'historial', ruta: '', cuerpo: { id } });
  void ph;
  const hist = async (db: ReturnType<typeof pool>) =>
    q(
      db,
      'SELECT fk_user_creat, descripcion, fk_user FROM llx_user_historial WHERE rowid > ? ORDER BY rowid',
      [desdeHistorial],
    );
  comparar(`historial "consultó Perfil de Nómina" ${id}`, await hist(dbPhp), await hist(dbErpPool));
  for (const db of [dbPhp, dbErpPool])
    await db.query('DELETE FROM llx_user_historial WHERE rowid > ?', [desdeHistorial]);
  const bp = php({
    metodo: 'getBancosUsuario',
    ruta: 'bancos-usuario',
    cuerpo: {},
    get: { userId: id },
  } as never);
  const be = await cuentas.listar(admin, id, todo);
  comparar(`bancos-usuario ${id}: ribs`, bp?.ribs, be.ribs);
  comparar(`bancos-usuario ${id}: bancos`, bp?.bancos, be.bancos);
}
for (const id of [78, EMPLEADO]) {
  const lp = php({
    metodo: 'liquidaciones',
    ruta: 'liquidaciones',
    cuerpo: { usuario: id, skip: 0, take: 500 },
  });
  const le = await perfil.liquidaciones(admin, id, { desde: 0, cantidad: 500 });
  comparar(`liquidaciones ${id}: filas`, lp?.rowData, le.filas);
  comparar(
    `liquidaciones ${id}: total`,
    lp?.count,
    le.total,
    le.total > 500 ? 'Dolibarr cuenta solo la página' : undefined,
  );
}

await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
for (const copia of [COPIA_PHP, COPIA_ERP]) {
  execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${copia}`], {
    env: mysqlEnv,
  });
}
console.log(
  `\n${iguales} iguales, ${esperadas} esperadas, ${diferencias} diferencias (de ${iguales + esperadas + diferencias}).`,
);
process.exit(diferencias === 0 ? 0 : 1);
