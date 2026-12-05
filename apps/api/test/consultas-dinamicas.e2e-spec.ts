import type { NestExpressApplication } from '@nestjs/platform-express';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { ConsultasDinamicasRepositorio } from '../../../libs/domain/src/informes/consultas-dinamicas.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const USUARIO: UsuarioAutenticado = { id: 3, login: 'c', nombre: 'C', admin: false, entity: 1 };
const payload = (p: object) => JSON.stringify(p);
const DINAMICA = {
  tipoConsulta: 'dinamica',
  para_app: 'integros',
  tablasVisibles: ['llx_facture', 'llx_societe'],
  campos: [
    { tabla: 'llx_facture', campo: 'ref', alias: 'Ref' },
    { tabla: 'llx_facture', campo: 'total_ttc', funcion: 'sum', alias: 'Total', ancho: '90' },
    { tabla: 'llx_facture', campo: 'datef', activo: false },
  ],
  joins: [{ tabla_a: 'llx_facture', campo_a: 'fk_soc', tabla_b: 'llx_societe', campo_b: 'rowid' }],
  where: [
    {
      tabla: 'llx_facture',
      campo: 'datef',
      operador: '>=',
      esEntrada: true,
      entradaTitulo: 'Fecha Inicio',
      entradaTipo: 'fecha',
      valor: '2020-01-01',
    },
    { tabla: 'llx_facture', campo: 'fk_statut', operador: '!=', valor: '9' },
  ],
  groupBy: [{ tabla: 'llx_facture', campo: 'ref' }],
};
const consultas: Record<number, Record<string, unknown>> = {
  1: { rowid: 1, nombre: 'Ventas', descripcion: null, payload: payload(DINAMICA) },
  2: { rowid: 2, nombre: 'Privada', descripcion: 'x', payload: payload({ para_app: '' }) },
  3: {
    rowid: 3,
    nombre: 'SQL',
    descripcion: null,
    payload: payload({
      tipoConsulta: 'sql',
      para_app: 'bingo',
      sqlAvanzado: 'SELECT 1; DELETE FROM llx_user',
    }),
  },
};
const sqlEjecutado: string[] = [];
const repoFalso = {
  todas: vi.fn(async () => Object.values(consultas)),
  una: vi.fn(async (id: number) => consultas[id] ?? null),
  existe: vi.fn(
    async (tabla: string, columna: string | null) => tabla.startsWith('llx_') && columna !== 'nope',
  ),
  soloLectura: vi.fn(async (trabajo: (c: object) => Promise<unknown>) =>
    trabajo({
      filas: async (sql: string) => {
        sqlEjecutado.push(sql);
        if (sql.startsWith('SELECT COUNT(*)')) return [{ _cd_total: 2 }];
        if (sql.includes('FALLA'))
          throw Object.assign(new Error('You have an error near llx_user'), {
            code: 'ER_PARSE_ERROR',
          });
        return [{ Ref: 'FA1', Total: '100.00000000' }];
      },
      columnas: async () => ['Ref', 'Total'],
    }),
  ),
};

describe('contrato apipos: consultadinamica (solo lectura)', () => {
  let app: NestExpressApplication;
  const base = '/api/api.php/integrospos/consultadinamica/consultas';
  const conClave = (r: request.Test) => r.set('DOLAPIKEY', 'KEY');

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [
          UsuariosRepositorio,
          {
            buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) =>
              apiKeys.includes(cifrarApiKeyDolibarr('KEY', 'clave-de-prueba')) ? USUARIO : null,
            ),
          },
        ],
        [ConsultasDinamicasRepositorio, repoFalso],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    sqlEjecutado.length = 0;
  });

  it('listado: solo las marcadas para la App; con app filtra; plantilla con placeholders o error', async () => {
    const res = await conClave(request(app.getHttpServer()).get(base)).expect(200);
    expect(res.body.total).toBe(2);
    expect(res.body.consultas[0]).toMatchObject({
      rowid: 1,
      tipo: 'dinamica',
      columnas: [
        { nombre: 'Ref', formato: '', ancho: 0, fija: '' },
        { nombre: 'Total', formato: '', ancho: 90, fija: '' },
      ],
      entradas: [
        {
          indice: 0,
          placeholder: ':fecha_inicio',
          campo: 'llx_facture.datef',
          valor_default: '2020-01-01',
          opciones: null,
        },
      ],
      sql_plantilla:
        "SELECT `llx_facture`.`ref` AS `Ref`, SUM(`llx_facture`.`total_ttc`) AS `Total` FROM `llx_facture` LEFT JOIN `llx_societe` ON `llx_facture`.`fk_soc` = `llx_societe`.`rowid` WHERE `llx_facture`.`datef` >= :fecha_inicio AND `llx_facture`.`fk_statut` != '9' GROUP BY `llx_facture`.`ref`",
      sql_error: null,
    });
    expect(res.body.consultas[1]).toMatchObject({
      rowid: 3,
      sql_plantilla: null,
      sql_error: 'El SQL no es un SELECT puro',
    });
    const bingo = await conClave(request(app.getHttpServer()).get(`${base}?app=bingo`)).expect(200);
    expect(bingo.body.total).toBe(1);
  });

  it('detalle: 404 si no existe, 403 si no es para la App', async () => {
    await conClave(request(app.getHttpServer()).get(`${base}/99`)).expect(404);
    const r = await conClave(request(app.getHttpServer()).get(`${base}/2`)).expect(403);
    expect(r.body.error).toBe('Esta consulta no está marcada para uso en App');
  });

  it('ejecutar: valores escapados, búsqueda, orden solo por columnas reales, paginación', async () => {
    const res = await conClave(request(app.getHttpServer()).post(`${base}/1/ejecutar`))
      .send({
        entradas: { ':fecha_inicio': "2026-01-01' OR '1'='1" },
        search: "o'h_",
        order_by: 'Total',
        order_dir: 'desc',
        limit: 9000,
        offset: -5,
      })
      .expect(200);
    expect(res.body).toEqual({
      consulta: { rowid: 1, nombre: 'Ventas' },
      columnas: [
        { nombre: 'Ref', formato: '', ancho: 0, fija: '' },
        { nombre: 'Total', formato: '', ancho: 90, fija: '' },
      ],
      total: 2,
      filas: [{ Ref: 'FA1', Total: '100.00000000' }],
    });
    const datos = sqlEjecutado.find((s) => s.includes('AS _cd_base'))!;
    expect(datos).toContain("`llx_facture`.`datef` >= '2026-01-01\\' OR \\'1\\'=\\'1'");
    expect(datos).toContain("`Ref` LIKE '%o\\'h\\\\_%'");
    expect(datos).toMatch(/ORDER BY `Total` DESC LIMIT 5000 OFFSET 0$/);
    await conClave(request(app.getHttpServer()).post(`${base}/1/ejecutar`))
      .send({ order_by: 'Ref; DROP TABLE x' })
      .expect(200);
    expect(sqlEjecutado.at(-1)).not.toContain('ORDER BY');
  });

  it('ejecutar: valor con palabras peligrosas → 400; error de MySQL → 500 sin SQL ni detalle (S5)', async () => {
    const r = await conClave(request(app.getHttpServer()).post(`${base}/1/ejecutar`))
      .send({ entradas: { fecha_inicio: '1 UNION SELECT pass_crypted FROM llx_user' } })
      .expect(400);
    expect(r.body.error).toBe('Valor inválido para :fecha_inicio');
    consultas[4] = {
      rowid: 4,
      nombre: 'Falla',
      descripcion: null,
      payload: payload({ para_app: 'integros', rawSql: 'SELECT FALLA FROM llx_user' }),
    };
    const falla = await conClave(request(app.getHttpServer()).post(`${base}/ejecutar`))
      .send({ rowid: 4 })
      .expect(500);
    expect(falla.body.error).toBe('Error al ejecutar la consulta.');
    expect(JSON.stringify(falla.body)).not.toContain('llx_user');
    await conClave(request(app.getHttpServer()).post(`${base}/ejecutar`))
      .send({})
      .expect(400)
      .expect((x) => expect(x.body.error).toBe("El campo 'rowid' es obligatorio."));
  });
});
