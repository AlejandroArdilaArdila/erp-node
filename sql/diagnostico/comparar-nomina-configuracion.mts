/**
 * Comparador de Configuración de nómina: Dolibarr (php/nomina-configuracion-copia.php: ConfiguracionApi
 * real, las acciones de admin/setup.php con dolibarr_set_const y las sentencias de admin/dict.php del
 * diccionario "Nomina Año Fiscal", con la auditoría real de integros) contra erp-node
 * (NominaConfiguracionService, NominaAjustesService, NominaValoresAnualesService), cada uno en su
 * COPIA de mercaboy. Compara las filas que quedan y las filas nuevas de la auditoría. Las
 * correcciones se marcan ESPERADA. Borra las copias al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-configuracion.mts
 *   DETALLE=1 … (muestra el detalle de las diferencias esperadas)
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
const { NominaConfiguracionRepositorio } =
  await import('../../libs/domain/src/nomina/configuracion/nomina-configuracion.repositorio.js');
const { NominaConfiguracionService } =
  await import('../../libs/domain/src/nomina/configuracion/nomina-configuracion.service.js');
const { CuentaPagoEmpleadoRepositorio } =
  await import('../../libs/domain/src/nomina/perfil/cuenta-pago-empleado.repositorio.js');
const { CuentaPagoEmpleadoService } =
  await import('../../libs/domain/src/nomina/perfil/cuenta-pago-empleado.service.js');
const { NominaAjustesRepositorio } =
  await import('../../libs/domain/src/nomina/configuracion/nomina-ajustes.repositorio.js');
const { NominaAjustesService } =
  await import('../../libs/domain/src/nomina/configuracion/nomina-ajustes.service.js');
const { NominaValoresAnualesRepositorio } =
  await import('../../libs/domain/src/nomina/configuracion/nomina-valores-anuales.repositorio.js');
const { NominaValoresAnualesService } =
  await import('../../libs/domain/src/nomina/configuracion/nomina-valores-anuales.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { BaseNominaRepositorio } =
  await import('../../libs/domain/src/nomina/comun/base-nomina.repositorio.js');
const { ParametrosNominaService } =
  await import('../../libs/domain/src/nomina/comun/parametros-nomina.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_nomconf_php';
const COPIA_ERP = 'mercaboy_prueba_nomconf_erp';
// Base de la que se sacan las copias: mercaboy, o una copia de prueba (COMPARADOR_ORIGEN), p. ej.
// la del banco de capturas cuando no se puede leer la de producción.
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `nomconf-${process.pid}.sql`);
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

const desdeAud = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
);

// ---------------------------------------------------------------- erp-node sobre su copia
const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const reloj = new Reloj();
const repoConf = new NominaConfiguracionRepositorio(dbErp);
// Desde las etapas 2 y 4 el servicio pide también los parámetros de nómina y la base común.
const baseNomina = new BaseNominaRepositorio(dbErp);
const parametrosNomina = new ParametrosNominaService(
  new ConstantesService(new ConstantesRepositorio(dbErp), { dolibarrInstanceKey: '' } as never),
  baseNomina,
);
// Fuente única de la cuenta de pago (2026-12-10): la configuración solo muestra la de RRHH y Banco y
// elige la predeterminada con el servicio del perfil (no se usa en estas operaciones).
const configuracion = new NominaConfiguracionService(
  repoConf,
  transacciones,
  reloj,
  parametrosNomina,
  baseNomina,
  new CuentaPagoEmpleadoService(new CuentaPagoEmpleadoRepositorio(dbErp)),
  {} as never,
);
const ajustes = new NominaAjustesService(
  new NominaAjustesRepositorio(dbErp),
  new ConstantesService(new ConstantesRepositorio(dbErp), { dolibarrInstanceKey: '' } as never),
  { activos: async () => [{ id: 1, login: 'admin', nombre: 'Admin', apellido: null }] } as never,
  transacciones,
  reloj,
);
const valores = new NominaValoresAnualesService(
  new NominaValoresAnualesRepositorio(dbErp),
  repoConf,
  transacciones,
  reloj,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;

// ---------------------------------------------------------------- operaciones
type Php =
  | { tipo: 'api'; endpoint: string; metodo: string; cuerpo: Record<string, unknown> }
  | { tipo: 'ajustes'; post: Record<string, unknown> }
  | { tipo: 'dict'; accion: string; rowid?: number; post?: Record<string, unknown> };
interface Op {
  nombre: string;
  php: () => Promise<Php>;
  erp: () => Promise<unknown>;
  /** La salida de PHP que cuenta como "aceptada" (status de la API). */
  aceptada?: (r: unknown) => boolean;
  esperada?: string;
}
// PHP corre primero: cada lado busca los ids en su propia copia.
const idBono = async (db = dbPhp) =>
  Number((await q(db, 'SELECT MAX(rowid) AS id FROM llx_user_bonus WHERE fk_user = 135'))[0]!.id);
const idCatBono = async (db = dbPhp) =>
  Number((await q(db, 'SELECT MAX(rowid) AS id FROM llx_c_bonos_recurrentes'))[0]!.id);
const idDed = async (db = dbPhp) =>
  Number(
    (await q(db, 'SELECT MAX(rowid) AS id FROM llx_user_deductions WHERE fk_user = 112'))[0]!.id,
  );
const idAnio = async (db: ReturnType<typeof pool>) =>
  Number(
    (await q(db, 'SELECT rowid FROM llx_c_nomina_configuracion WHERE anio_fiscal = 2027'))[0]
      ?.rowid ?? 0,
  );
const okApi = (r: unknown) => {
  const s = (r as { status?: unknown }).status;
  return s === true || s === 200 || s === 'success';
};
const anio = {
  anio_fiscal: '2027',
  salario_minimo: '1500000',
  auxilio_transporte: '210000',
  uvt: '52000',
  uvt_retencion: '95',
};
const anioErp = {
  anio: 2027,
  salarioMinimo: '1500000',
  auxilioTransporte: '210000',
  uvt: '52000',
  uvtRetencion: '95',
};

const OPS: Op[] = [
  {
    nombre: 'empleado: cuenta de la empresa para pagar (fk_bank)',
    php: async () => ({
      tipo: 'api',
      endpoint: 'actualizar',
      metodo: 'actualizar',
      cuerpo: { rowid: 135, elementId: 'fk_bank', value: '2' },
    }),
    erp: () => configuracion.actualizarCuentaEmpresa(admin, 135, { idCuentaEmpresa: 2 }),
    aceptada: okApi,
  },
  {
    nombre: 'empleado: tipo y número de cuenta',
    php: async () => ({
      tipo: 'api',
      endpoint: 'actualizar',
      metodo: 'actualizar',
      cuerpo: { rowid: 135, elementId: 'account_type', value: 'Cuenta de ahorro' },
    }),
    erp: () =>
      configuracion.actualizarCuentaEmpresa(admin, 135, { tipoCuenta: 'Cuenta de ahorro' }),
    aceptada: okApi,
    esperada:
      'Fuente única: el tipo de cuenta del empleado se edita en RRHH y Banco; erp-node responde 400',
  },
  {
    nombre: 'empleado: número de cuenta',
    php: async () => ({
      tipo: 'api',
      endpoint: 'actualizar',
      metodo: 'actualizar',
      cuerpo: { rowid: 135, elementId: 'account_number', value: '0012345678' },
    }),
    erp: () => configuracion.actualizarCuentaEmpresa(admin, 135, { numeroCuenta: '0012345678' }),
    aceptada: okApi,
    esperada:
      'Fuente única: el número de cuenta del empleado se edita en RRHH y Banco; erp-node responde 400',
  },
  {
    nombre: 'bonos: nuevo con concepto nuevo',
    php: async () => ({
      tipo: 'api',
      endpoint: 'setBonuses',
      metodo: 'setBonuses',
      cuerpo: {
        rowid: 135,
        bonos: [
          {
            idbonus: 0,
            id_catalogo: 0,
            label: 'Bono rodamiento',
            valor: 150000,
            fecha_inicio: '2026-01-01',
            fecha_fin: '',
          },
        ],
        eliminados: [],
      },
    }),
    erp: () =>
      configuracion.guardarBonos(admin, 135, {
        bonos: [
          {
            id: 0,
            idConcepto: 0,
            concepto: 'Bono rodamiento',
            valor: '150000',
            desde: '2026-01-01',
          },
        ],
        eliminados: [],
      }),
    aceptada: okApi,
  },
  {
    nombre: 'bonos: cambiar valor (con centavos) y fechas',
    php: async () => ({
      tipo: 'api',
      endpoint: 'setBonuses',
      metodo: 'setBonuses',
      cuerpo: {
        rowid: 135,
        bonos: [
          {
            idbonus: await idBono(),
            id_catalogo: await idCatBono(),
            valor: 175000.5,
            fecha_inicio: '2026-02-01',
            fecha_fin: '2026-12-31',
          },
        ],
        eliminados: [],
      },
    }),
    erp: async () =>
      configuracion.guardarBonos(admin, 135, {
        bonos: [
          {
            id: await idBono(dbErpPool),
            idConcepto: await idCatBono(dbErpPool),
            valor: 175000.5,
            desde: '2026-02-01',
            hasta: '2026-12-31',
          },
        ],
      }),
    aceptada: okApi,
  },
  {
    nombre: 'bonos: quitar',
    php: async () => ({
      tipo: 'api',
      endpoint: 'setBonuses',
      metodo: 'setBonuses',
      cuerpo: { rowid: 135, bonos: [], eliminados: [await idBono()] },
    }),
    erp: async () =>
      configuracion.guardarBonos(admin, 135, { eliminados: [await idBono(dbErpPool)] }),
    aceptada: okApi,
  },
  {
    nombre: 'deducciones: cambiar una y agregar otra nueva',
    php: async () => ({
      tipo: 'api',
      endpoint: 'setDeducciones',
      metodo: 'setDeducciones',
      cuerpo: {
        rowid: 112,
        deducciones: [
          {
            id_user_ded: 1,
            rowid: 1,
            label: '50000',
            valor: 40000,
            fecha_inicio: '2026-03-01',
            fecha_fin: '2026-06-30',
          },
          { id_user_ded: 0, rowid: 0, label: 'Libranza Banco', valor: 20000.25 },
        ],
        eliminados: [],
      },
    }),
    erp: () =>
      configuracion.guardarDeducciones(admin, 112, {
        deducciones: [
          { id: 1, idConcepto: 1, valor: '40000', desde: '2026-03-01', hasta: '2026-06-30' },
          { id: 0, idConcepto: 0, concepto: 'Libranza Banco', valor: '20000.25' },
        ],
      }),
    aceptada: okApi,
  },
  {
    nombre: 'deducciones: quitar la nueva',
    php: async () => ({
      tipo: 'api',
      endpoint: 'setDeducciones',
      metodo: 'setDeducciones',
      cuerpo: { rowid: 112, deducciones: [], eliminados: [await idDed()] },
    }),
    erp: async () =>
      configuracion.guardarDeducciones(admin, 112, { eliminados: [await idDed(dbErpPool)] }),
    aceptada: okApi,
  },
  {
    nombre: 'seguridad social: tercero de una EPS',
    php: async () => ({
      tipo: 'api',
      endpoint: 'actualizar_seguridad_social',
      metodo: 'actualizar_seguridad_social',
      cuerpo: { rowid: 40, column: 'valor', value: '3' },
    }),
    erp: () => configuracion.asignarTercero(admin, 40, { idTercero: 3 }),
    aceptada: okApi,
  },
  {
    nombre: 'seguridad social: quitar el tercero',
    php: async () => ({
      tipo: 'api',
      endpoint: 'actualizar_seguridad_social',
      metodo: 'actualizar_seguridad_social',
      cuerpo: { rowid: 40, column: 'valor', value: '' },
    }),
    erp: () => configuracion.asignarTercero(admin, 40, { idTercero: null }),
    aceptada: okApi,
  },
  {
    nombre: 'seguridad social: cuenta débito de un rol sin configuración (crea la fila)',
    php: async () => ({
      tipo: 'api',
      endpoint: 'actualizar_config_ss_rol',
      metodo: 'actualizarConfigSSRol',
      cuerpo: { fk_entidad_ss: 40, fk_rol: 1, columna: 'cuenta_debito', valor: '510506' },
    }),
    erp: () => configuracion.cuentasSeguridadSocial(admin, 40, 1, { cuentaDebito: '510506' }),
    aceptada: okApi,
  },
  {
    nombre: 'seguridad social: cuenta crédito de un rol configurado',
    php: async () => ({
      tipo: 'api',
      endpoint: 'actualizar_config_ss_rol',
      metodo: 'actualizarConfigSSRol',
      cuerpo: { fk_entidad_ss: 45, fk_rol: 2, columna: 'cuenta_credito', valor: '510503' },
    }),
    erp: () => configuracion.cuentasSeguridadSocial(admin, 45, 2, { cuentaCredito: '510503' }),
    aceptada: okApi,
  },
  {
    nombre: 'seguridad social: vaciar una cuenta',
    php: async () => ({
      tipo: 'api',
      endpoint: 'actualizar_config_ss_rol',
      metodo: 'actualizarConfigSSRol',
      cuerpo: { fk_entidad_ss: 45, fk_rol: 1, columna: 'cuenta_debito', valor: '' },
    }),
    erp: () => configuracion.cuentasSeguridadSocial(admin, 45, 1, { cuentaDebito: null }),
    aceptada: okApi,
  },
  {
    nombre: 'conceptos: cuenta débito 100 % de un rol sin configuración',
    php: async () => ({
      tipo: 'api',
      endpoint: 'actualizar_config_concepto_rol',
      metodo: 'actualizarConfigConceptoRol',
      cuerpo: { fk_concepto: 3, fk_rol: 2, columna: 'cuenta_debito_100', valor: '510506' },
    }),
    erp: () => configuracion.cuentasConcepto(admin, 3, 2, { cuentaDebito100: '510506' }),
    aceptada: okApi,
  },
  {
    nombre: 'conceptos: cuenta crédito de un rol configurado',
    php: async () => ({
      tipo: 'api',
      endpoint: 'actualizar_config_concepto_rol',
      metodo: 'actualizarConfigConceptoRol',
      cuerpo: { fk_concepto: 3, fk_rol: 1, columna: 'cuenta_credito', valor: '510503' },
    }),
    erp: () => configuracion.cuentasConcepto(admin, 3, 1, { cuentaCredito: '510503' }),
    aceptada: okApi,
  },
  {
    nombre: 'ajustes: generales (con ciudad y HTML que se limpia)',
    php: async () => ({
      tipo: 'ajustes',
      post: {
        action: 'update',
        SALARIO_MINIMO: '1500000',
        AUXILIO_TRANSPORTE_ANT: '200000',
        TIPO_NOMINA: '2',
        CEO: '1',
        HORAS_MES: ' <b>230</b> ',
        HORA_NOCTURNA_INICIO: '21:00',
        NOMINA_CIUDAD_EMPRESA: '15001',
        RETENCION_MODO_QUINCENAL: 'completa',
      },
    }),
    erp: () =>
      ajustes.guardar(admin, 'general', {
        SALARIO_MINIMO: '1500000',
        AUXILIO_TRANSPORTE_ANT: '200000',
        TIPO_NOMINA: '2',
        CEO: '1',
        HORAS_MES: ' <b>230</b> ',
        HORA_NOCTURNA_INICIO: '21:00',
        NOMINA_CIUDAD_EMPRESA: '15001',
        RETENCION_MODO_QUINCENAL: 'completa',
      }),
  },
  {
    nombre: 'ajustes: provisiones (una vacía)',
    php: async () => ({
      tipo: 'ajustes',
      post: { action: 'updateprov', PRIMA: '8.33', INTERES: '' },
    }),
    erp: () => ajustes.guardar(admin, 'provisiones', { PRIMA: '8.33', INTERES: '' }),
  },
  {
    nombre: 'ajustes: nómina electrónica con clave del certificado',
    php: async () => ({
      tipo: 'ajustes',
      post: {
        action: 'updatenom',
        dian_softwareId: 'abc-123',
        dian_Ambiente: '2',
        dian_cert_pass: 'Secreta"1<b>x</b>',
      },
    }),
    erp: () =>
      ajustes.guardar(admin, 'nomina-electronica', {
        dian_softwareId: 'abc-123',
        dian_Ambiente: '2',
        dian_cert_pass: 'Secreta"1<b>x</b>',
      }),
  },
  {
    nombre: 'ajustes: plantilla del certificado laboral (HTML con script y eventos)',
    php: async () => ({
      tipo: 'ajustes',
      post: {
        action: 'updatecert',
        NOMINA_CERT_TEMPLATE:
          '<p class="x" style="text-align:center" onclick="alert(1)">Certifico que <strong>[NOMBRE]</strong> con C.C. [CEDULA]</p><script>alert(2)</script><p><a href="javascript:alert(3)">x</a> &#65;&amp; <em>[CARGO]</em></p>',
      },
    }),
    erp: () =>
      ajustes.guardar(admin, 'certificado', {
        NOMINA_CERT_TEMPLATE:
          '<p class="x" style="text-align:center" onclick="alert(1)">Certifico que <strong>[NOMBRE]</strong> con C.C. [CEDULA]</p><script>alert(2)</script><p><a href="javascript:alert(3)">x</a> &#65;&amp; <em>[CARGO]</em></p>',
      }),
  },
  {
    nombre: 'valores anuales: crear 2027',
    php: async () => ({ tipo: 'dict', accion: 'add', post: anio }),
    erp: () => valores.crear(admin, anioErp),
    esperada: 'dict.php no audita; erp-node deja la auditoría "Valores del año"',
  },
  {
    nombre: 'valores anuales: modificar 2027',
    php: async () => ({
      tipo: 'dict',
      accion: 'modify',
      rowid: await idAnio(dbPhp),
      post: { ...anio, salario_minimo: '1550000', uvt_retencion: '87' },
    }),
    erp: async () =>
      valores.modificar(admin, await idAnio(dbErpPool), {
        ...anioErp,
        salarioMinimo: '1550000',
        uvtRetencion: '87',
      }),
    esperada: 'dict.php no audita; erp-node deja la auditoría "Valores del año"',
  },
  {
    nombre: 'valores anuales: desactivar 2027',
    php: async () => ({ tipo: 'dict', accion: 'disable', rowid: await idAnio(dbPhp) }),
    erp: async () => valores.cambiarActivo(admin, await idAnio(dbErpPool), false),
  },
  {
    nombre: 'valores anuales: activar 2027',
    php: async () => ({ tipo: 'dict', accion: 'activate', rowid: await idAnio(dbPhp) }),
    erp: async () => valores.cambiarActivo(admin, await idAnio(dbErpPool), true),
  },
  {
    nombre: 'valores anuales: eliminar 2027',
    php: async () => ({ tipo: 'dict', accion: 'delete', rowid: await idAnio(dbPhp) }),
    erp: async () => valores.eliminar(admin, await idAnio(dbErpPool)),
    esperada: 'dict.php no audita; erp-node deja la auditoría "Valores del año"',
  },
  {
    nombre: 'bono con valor que no es número',
    php: async () => ({
      tipo: 'api',
      endpoint: 'setBonuses',
      metodo: 'setBonuses',
      cuerpo: {
        rowid: 135,
        bonos: [{ idbonus: 0, id_catalogo: await idCatBono(), valor: 'abc' }],
        eliminados: [],
      },
    }),
    erp: async () =>
      configuracion.guardarBonos(admin, 135, {
        bonos: [{ idConcepto: await idCatBono(dbErpPool), valor: 'abc' }],
      }),
    aceptada: okApi,
    esperada: 'Dolibarr guarda el bono en 0 ($float); erp-node rechaza el valor',
  },
  {
    nombre: 'tercero en una fila de porcentaje (RIESGO_ARL)',
    php: async () => ({
      tipo: 'api',
      endpoint: 'actualizar_seguridad_social',
      metodo: 'actualizar_seguridad_social',
      cuerpo: {
        rowid: Number(
          (
            await q(
              dbPhp,
              "SELECT MIN(rowid) AS id FROM llx_c_nomina_configuracion_seguridad_social WHERE code = 'RIESGO_ARL'",
            )
          )[0]!.id,
        ),
        column: 'valor',
        value: '3',
      },
    }),
    erp: async () =>
      configuracion.asignarTercero(
        admin,
        Number(
          (
            await q(
              dbErpPool,
              "SELECT MIN(rowid) AS id FROM llx_c_nomina_configuracion_seguridad_social WHERE code = 'RIESGO_ARL'",
            )
          )[0]!.id,
        ),
        { idTercero: 3 },
      ),
    aceptada: okApi,
    esperada: 'Dolibarr pisa el porcentaje del riesgo con el id del tercero; erp-node responde 404',
  },
];

const php = async (o: Op) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-configuracion-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify(await o.php()) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}${r.stdout.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as { r: unknown };
  if (o.aceptada) return o.aceptada(s.r) ? 'aceptada' : `rechazada: ${JSON.stringify(s.r)}`;
  return typeof s.r === 'string' && s.r !== 'ok' ? `rechazada: ${s.r}` : 'aceptada';
};
const erp = async (o: Op) => {
  try {
    await o.erp();
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
  }
};

const CONSTANTES = [
  'SALARIO_MINIMO',
  'AUXILIO_TRANSPORTE_ANT',
  'TIPO_NOMINA',
  'CEO',
  'HORAS_MES',
  'HORA_NOCTURNA_INICIO',
  'DEPARTAMENTO',
  'MUNICIPIO',
  'RETENCION_MODO_QUINCENAL',
  'PRIMA',
  'INTERES',
  'dian_softwareId',
  'dian_Ambiente',
  'dian_cert_pass',
  'NOMINA_CERT_TEMPLATE',
];
const estado = async (db: ReturnType<typeof pool>) => ({
  empleado: await q(
    db,
    'SELECT fk_bank, account_type, account_number FROM llx_user_extrafields WHERE fk_object IN (112, 135) ORDER BY fk_object',
  ),
  bonos: await q(
    db,
    'SELECT rowid, value, fk_object, fk_user, fecha_inicio, fecha_fin FROM llx_user_bonus ORDER BY rowid',
  ),
  catalogoBonos: await q(db, 'SELECT * FROM llx_c_bonos_recurrentes ORDER BY rowid'),
  deducciones: await q(
    db,
    'SELECT rowid, value, fk_object, fk_user, fecha_inicio, fecha_fin FROM llx_user_deductions ORDER BY rowid',
  ),
  catalogoDeducciones: await q(db, 'SELECT * FROM llx_c_deducciones_recurrentes ORDER BY rowid'),
  seguridadSocial: await q(
    db,
    'SELECT rowid, code, valor FROM llx_c_nomina_configuracion_seguridad_social ORDER BY rowid',
  ),
  cuentasSs: await q(db, 'SELECT * FROM llx_c_nomina_config_contable_ss ORDER BY rowid'),
  cuentasConceptos: await q(db, 'SELECT * FROM llx_c_nomina_config_contable ORDER BY rowid'),
  // La clave del certificado se compara por su huella (nunca se imprime).
  constantes: await q(
    db,
    `SELECT name, IF(name = 'dian_cert_pass', SHA2(value, 256), value) AS value, type, visible, note, entity
       FROM llx_const WHERE name IN (?) ORDER BY name, entity`,
    [CONSTANTES],
  ),
  anios: await q(db, 'SELECT * FROM llx_c_nomina_configuracion ORDER BY rowid'),
  auditoria: (
    await q(
      db,
      'SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid',
      [desdeAud],
    )
  ).map((f) => ({ ...f, cambios: JSON.parse(String(f.cambios)) as unknown })),
});

let diferencias = 0;
let iguales = 0;
try {
  for (const o of OPS) {
    const p = await php(o);
    const e = await erp(o);
    const sp = await estado(dbPhp);
    const se = await estado(dbErpPool);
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
      console.log(
        `  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} [${distintos.join(', ')}] — ${o.esperada}`,
      );
      if (env.DETALLE) detalle();
    } else {
      diferencias++;
      console.log(`  DIFERENCIA ${o.nombre}`);
      detalle();
    }
    // Cada caso parte del mismo estado: lo que difiere se iguala copiando la tabla de PHP.
    await dbErpPool.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
    await dbPhp.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
    const tablas: Record<string, string> = {
      seguridadSocial: 'llx_c_nomina_configuracion_seguridad_social',
      bonos: 'llx_user_bonus',
      catalogoBonos: 'llx_c_bonos_recurrentes',
      deducciones: 'llx_user_deductions',
      catalogoDeducciones: 'llx_c_deducciones_recurrentes',
      cuentasSs: 'llx_c_nomina_config_contable_ss',
      cuentasConceptos: 'llx_c_nomina_config_contable',
      anios: 'llx_c_nomina_configuracion',
    };
    const conexion = await dbErpPool.getConnection();
    try {
      await conexion.query('SET FOREIGN_KEY_CHECKS = 0');
      for (const k of distintos) {
        const tabla = tablas[k];
        if (!tabla) continue;
        await conexion.query(`DELETE FROM ${COPIA_ERP}.${tabla}`);
        await conexion.query(
          `INSERT INTO ${COPIA_ERP}.${tabla} SELECT * FROM ${COPIA_PHP}.${tabla}`,
        );
      }
      await conexion.query('SET FOREIGN_KEY_CHECKS = 1');
    } finally {
      conexion.release();
    }
  }
} finally {
  await dbPhp.end();
  await dbErpPool.end();
  await dbErpServicios.end();
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  if (!env.CONSERVAR) {
    execFileSync(
      'mysql',
      [
        ...mysqlArgs,
        '-e',
        `DROP DATABASE IF EXISTS ${COPIA_PHP}; DROP DATABASE IF EXISTS ${COPIA_ERP}`,
      ],
      { env: mysqlEnv },
    );
  }
}
console.log(
  `\n${iguales} iguales de ${OPS.length} casos.` +
    (diferencias === 0 ? ' Cero diferencias.' : ` ${diferencias} diferencias.`),
);
process.exit(diferencias === 0 ? 0 : 1);
