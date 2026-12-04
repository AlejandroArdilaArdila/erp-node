import { AccesoTercerosService } from '@erp/domain/terceros';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { ListadoTercerosRepositorio } from '../../../libs/domain/src/terceros/listado-terceros.repositorio.js';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const VE_TODOS = { comercial: () => null, puedeVer: async () => true };

const CON_PERMISO = 'c'.repeat(64);
const SIN_PERMISO = 's'.repeat(64);
const usuario = (id: number) => ({
  id,
  login: `u${id}`,
  nombre: 'Prueba',
  admin: false,
  entity: 1,
});

const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === CON_PERMISO
      ? { usuario: usuario(5), idToken: 1 }
      : t === SIN_PERMISO
        ? { usuario: usuario(6), idToken: 2 }
        : null,
  ),
  tienePermiso: vi.fn(
    async (u: { id: number }, permiso: string) => u.id === 5 && permiso === 'societe.lire',
  ),
};

const FILA = {
  id: 7,
  documento: '900123456',
  nombre: 'Tienda Uno',
  alias: null,
  correo: null,
  direccion: null,
  telefono: null,
  ciudad: 'Bogotá',
  departamento: null,
  region: null,
  pais: 'CO',
  tipoTercero: null,
  url: null,
  codigoCliente: 'CU0001',
  codigoProveedor: null,
  fechaCreacion: '2026-11-30 10:00:00',
  estado: 1,
  naturaleza: 'Cliente',
};
const repo = { consultar: vi.fn(async () => ({ filas: [FILA], total: 1 })) };

describe('Terceros web (e2e): POST /api/web/terceros/consulta', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        // Ve todos los terceros (la restricción por comercial se prueba en acceso-comercial).
        [AccesoTercerosService, VE_TODOS],
        [SesionWebService, sesiones],
        [ListadoTercerosRepositorio, repo],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });

  const consulta = (cuerpo: object, token = CON_PERMISO) =>
    request(app.getHttpServer())
      .post('/api/web/terceros/consulta')
      .set('x-erp-web', '1')
      .set('Cookie', `erp_sesion=${token}`)
      .send(cuerpo);

  it('200 con filas y total; pasa al repositorio la consulta validada', async () => {
    const res = await consulta({
      desde: 0,
      cantidad: 100,
      orden: { campo: 'nombre', descendente: true },
      filtros: [{ campo: 'ciudad', operador: 'igual', valores: ['Bogotá', 'Cali'] }],
    }).expect(200);
    expect(res.body).toEqual({ filas: [FILA], total: 1 });
    expect(repo.consultar).toHaveBeenLastCalledWith(
      {
        desde: 0,
        cantidad: 100,
        orden: { campo: 'nombre', descendente: true },
        filtros: [{ campo: 'ciudad', operador: 'igual', valores: ['Bogotá', 'Cali'] }],
      },
      { entidad: 1, comercial: null },
    );
  });

  it('consulta inválida (columna fuera de la lista): 400 { error } sin tocar la base', async () => {
    repo.consultar.mockClear();
    const res = await consulta({ orden: { campo: 's.nom; DROP TABLE llx_societe' } }).expect(400);
    expect(res.body.error).toMatch(/^Consulta inválida/);
    expect(repo.consultar).not.toHaveBeenCalled();
  });

  it('sin el permiso societe.lire: 403', async () => {
    await consulta({}, SIN_PERMISO).expect(403);
  });

  it('sin sesión: 401; sin la cabecera x-erp-web: 403', async () => {
    await request(app.getHttpServer())
      .post('/api/web/terceros/consulta')
      .set('x-erp-web', '1')
      .send({})
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/web/terceros/consulta')
      .set('Cookie', `erp_sesion=${CON_PERMISO}`)
      .send({})
      .expect(403);
  });
});
