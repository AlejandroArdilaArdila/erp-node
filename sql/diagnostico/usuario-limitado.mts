/**
 * Usuario de MySQL con los permisos de producción, para que los diagnósticos corran los servicios
 * de erp-node como corre la aplicación: los que erp_node tiene hoy en mercaboy más los GRANT de los
 * scripts nuevos, pasados a la copia. Así un permiso que falta falla aquí y no en producción (las
 * sondas con el usuario administrador no lo detectan).
 *
 *   const { usuario, clave } = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, ['sql/…sql']);
 *   createPool({ socketPath, user: usuario, password: clave, database: COPIA, … });
 *
 * El usuario es '<copia>_ts'@'localhost' (se recrea en cada corrida); borrarlo al terminar con
 * borrarUsuarioLimitado.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function usuarioLimitado(
  mysqlArgs: string[],
  mysqlEnv: NodeJS.ProcessEnv,
  copia: string,
  scripts: string[],
): { usuario: string; clave: string } {
  if (!copia.includes('prueba')) throw new Error('Solo para copias de prueba');
  const usuario = `${copia}_ts`.slice(-32);
  // Sufijo para la política de contraseñas de MySQL (mayúscula, minúscula, dígito y símbolo).
  const clave = `${randomBytes(18).toString('base64url')}Aa1#`;
  const actuales = execFileSync(
    'mysql',
    [...mysqlArgs, '-N', '-e', "SHOW GRANTS FOR 'erp_node'@'127.0.0.1'"],
    { env: mysqlEnv },
  )
    .toString()
    .split('\n')
    .filter((l) => l.includes('`mercaboy`.`'))
    .map((l) => l.trim());
  const nuevos = scripts.flatMap((f) =>
    readFileSync(f, 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('GRANT')),
  );
  const permisos = [...actuales, ...nuevos]
    .map((l) =>
      l
        .replace(/`mercaboy`/g, `\`${copia}\``)
        .replace(/TO [`']erp_node[`']@[`']127\.0\.0\.1[`'].*$/, `TO '${usuario}'@'localhost';`),
    )
    .join('\n');
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP USER IF EXISTS '${usuario}'@'localhost';
       CREATE USER '${usuario}'@'localhost' IDENTIFIED BY '${clave}';
       GRANT SELECT, CREATE TEMPORARY TABLES ON \`${copia}\`.* TO '${usuario}'@'localhost';
       ${permisos}`,
    ],
    { env: mysqlEnv },
  );
  return { usuario, clave };
}

export function borrarUsuarioLimitado(
  mysqlArgs: string[],
  mysqlEnv: NodeJS.ProcessEnv,
  usuario: string,
): void {
  execFileSync('mysql', [...mysqlArgs, '-e', `DROP USER IF EXISTS '${usuario}'@'localhost'`], {
    env: mysqlEnv,
  });
}
