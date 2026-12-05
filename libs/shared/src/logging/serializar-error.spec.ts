import { mensajeSeguro, serializarErrorSeguro } from './serializar-error.js';

const SECRETO = 'api-key-super-secreta';

/** Simula DrizzleQueryError: mensaje "Failed query: ...\nparams: ..." + propiedades. */
function errorDeConsulta(): Error {
  const causa = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), {
    code: 'ECONNREFUSED',
    sql: `select * from llx_user where api_key = '${SECRETO}'`,
  });
  return Object.assign(
    new Error(
      `Failed query: select 1 from llx_user where api_key in (?, ?)\nparams: 1,${SECRETO}`,
      {
        cause: causa,
      },
    ),
    {
      name: 'DrizzleQueryError',
      query: 'select 1 from llx_user where api_key in (?, ?)',
      params: [1, SECRETO],
    },
  );
}

describe('serializarErrorSeguro', () => {
  it('no deja ningún parámetro de la consulta en el resultado', () => {
    const resultado = JSON.stringify(serializarErrorSeguro(errorDeConsulta()));
    expect(resultado).not.toContain(SECRETO);
    expect(resultado).toContain('Failed query: select 1 from llx_user');
    expect(resultado).toContain('params: [oculto]');
  });

  it('conserva errores normales intactos', () => {
    const resultado = serializarErrorSeguro(new Error('Algo falló'));
    expect(resultado.message).toBe('Algo falló');
    expect(resultado.stack).toContain('Algo falló');
  });
});

describe('mensajeSeguro', () => {
  it('quita los parámetros del mensaje', () => {
    expect(mensajeSeguro(errorDeConsulta())).not.toContain(SECRETO);
  });
});

describe('serializarErrorSeguro con valores que no son Error', () => {
  it('un objeto lanzado: tipo, claves y campos de diagnóstico, sin sql ni parámetros', () => {
    const lanzado = {
      code: 'ER_CANT_AGGREGATE_2COLLATIONS',
      errno: 1267,
      sqlState: 'HY000',
      sqlMessage: 'Illegal mix of collations',
      sql: "SELECT * FROM llx_user WHERE api_key = 'secreta'",
      values: ['secreta'],
    };
    const r = serializarErrorSeguro(lanzado);
    expect(r).toMatchObject({
      type: 'Object',
      code: 'ER_CANT_AGGREGATE_2COLLATIONS',
      errno: 1267,
      sqlState: 'HY000',
      sqlMessage: 'Illegal mix of collations',
    });
    expect(JSON.stringify(r)).not.toContain('secreta');
  });

  it('un texto lanzado: su texto como message', () => {
    expect(serializarErrorSeguro('falló')).toEqual({ message: 'falló' });
  });
});
