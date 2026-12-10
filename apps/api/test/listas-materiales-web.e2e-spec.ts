import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import request from 'supertest';
import { ListasMaterialesRepositorio } from '../../../libs/domain/src/fabricacion/listas-materiales.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const SIN_PERMISO = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['bom.read'],
  6: ['produit.lire', 'mrp.read'],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === LECTOR
      ? { usuario: usuario(5), idToken: 1 }
      : t === SIN_PERMISO
        ? { usuario: usuario(6), idToken: 2 }
        : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};

/** Como en mercavil031126: la lista y dos de sus líneas apuntan a productos borrados. */
const CABECERA = {
  id: 1,
  ref: 'BOM2604-0001',
  etiqueta: 'Combo 1',
  tipo: 0,
  estado: 1,
  idProducto: 20,
  refProducto: null,
  nombreProducto: null,
  cantidad: '1.00000000',
  eficiencia: '1.00000000',
  idBodega: 1,
  bodega: null,
  creado: '2026-04-20 09:18:26',
  validado: '2026-04-20 09:23:35',
  creadoPor: 'admin',
  validadoPor: 'admin',
};
const linea = (id: number, idProducto: number, existe: boolean, extra: object = {}) => ({
  id,
  idLista: 1,
  posicion: id,
  idProducto,
  refProducto: existe ? '001461' : null,
  nombreProducto: existe ? 'Gaseosa' : null,
  tipoProducto: existe ? 0 : null,
  precioCosto: existe ? '4260.00000000' : null,
  pmp: existe ? '4260.00000000' : null,
  duracion: existe ? '' : null,
  cantidad: '1.00000000',
  cantidadCongelada: false,
  sinMovimientoStock: false,
  eficiencia: '1.00000000',
  idUnidad: null,
  unidad: null,
  idSublista: null,
  refSublista: null,
  idPuesto: null,
  puesto: null,
  ...extra,
});
const repositorio = {
  consultar: vi.fn(async () => ({ filas: [], total: 0 })),
  cabecera: vi.fn(async (id: number) => (id === 1 ? CABECERA : null)),
  cantidades: vi.fn(async () => new Map()),
  lineas: vi.fn(async () => [
    linea(1, 3, true),
    linea(2, 15, false),
    linea(3, 14, false),
    linea(4, 30, true, {
      refProducto: 'MO-1',
      nombreProducto: 'Mano de obra',
      tipoProducto: 1,
      precioCosto: '20000.00000000',
      duracion: '1h',
      cantidad: '30.00000000',
      idUnidad: 31,
      unidad: { corta: 'mn', etiqueta: 'minute', escala: 60, tipo: 'time' },
      idPuesto: 1,
      puesto: {
        ref: 'WKSTATION-0001',
        etiqueta: 'PRUEBA',
        tarifaOperario: null,
        tarifaMaquina: null,
      },
    }),
  ]),
  preciosProveedor: vi.fn(async () => []),
};
const constantes = {
  valores: vi.fn(
    async () =>
      new Map([
        ['MAIN_MAX_DECIMALS_UNIT', '2'],
        ['MAIN_MAX_DECIMALS_TOT', '2'],
        ['MAIN_MODULE_WORKSTATION', '1'],
      ]),
  ),
};

describe('Listas de materiales web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [ListasMaterialesRepositorio, repositorio],
        [ConstantesService, constantes],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('listado con bom.read: consulta validada y entidad del usuario', async () => {
    await con(http().post('/api/web/fabricacion/listas-materiales/consulta'), LECTOR)
      .send({ cantidad: 20, filtros: [{ campo: 'estado', operador: 'igual', valores: ['1'] }] })
      .expect(200, { filas: [], total: 0 });
    expect(repositorio.consultar).toHaveBeenCalledWith(
      {
        desde: 0,
        cantidad: 20,
        orden: null,
        filtros: [{ campo: 'estado', operador: 'igual', valores: ['1'] }],
      },
      1,
    );
    await con(http().post('/api/web/fabricacion/listas-materiales/consulta'), LECTOR)
      .send({ filtros: [{ campo: 'nota', operador: 'igual', valores: ['x'] }] })
      .expect(400);
  });

  it('ficha con producto a fabricar y componentes que ya no existen: sin error, con costo', async () => {
    const r = await con(http().get('/api/web/fabricacion/listas-materiales/1'), LECTOR).expect(200);
    const f = r.body as {
      existeProducto: boolean;
      cantidad: string;
      productos: Array<{ idProducto: number; existeProducto: boolean; costoTotal: string }>;
      servicios: Array<{ idProducto: number; calculo: string; horas: string; costoTotal: string }>;
      costo: { total: string; unitario: string; puestosActivos: boolean };
    };
    expect(f.existeProducto).toBe(false);
    expect(f.cantidad).toBe('1');
    expect(f.productos.map((l) => [l.idProducto, l.existeProducto, l.costoTotal])).toEqual([
      [3, true, '4260'],
      [15, false, '0'],
      [14, false, '0'],
    ]);
    // Servicio con puesto sin tarifas: 0,5 h × 0.
    expect(f.servicios).toMatchObject([
      { idProducto: 30, calculo: 'puesto', horas: '0.5', costoTotal: '0' },
    ]);
    expect(f.costo).toEqual({
      total: '4260',
      unitario: '4260',
      decimalesTotal: 2,
      decimalesUnitario: 2,
      puestosActivos: true,
    });
    expect(repositorio.cabecera).toHaveBeenCalledWith(1, 1);
  });

  it('404 si no existe; 400 si el id no es número', async () => {
    const r = await con(http().get('/api/web/fabricacion/listas-materiales/99'), LECTOR).expect(
      404,
    );
    expect((r.body as { error: string }).error).toBe('La lista de materiales no existe.');
    await con(http().get('/api/web/fabricacion/listas-materiales/abc'), LECTOR).expect(400);
  });

  it('permiso denegado sin bom.read; 401 sin sesión', async () => {
    repositorio.consultar.mockClear();
    repositorio.cabecera.mockClear();
    await con(http().post('/api/web/fabricacion/listas-materiales/consulta'), SIN_PERMISO)
      .send({})
      .expect(403);
    await con(http().get('/api/web/fabricacion/listas-materiales/1'), SIN_PERMISO).expect(403);
    expect(repositorio.consultar).not.toHaveBeenCalled();
    expect(repositorio.cabecera).not.toHaveBeenCalled();
    await http().get('/api/web/fabricacion/listas-materiales/1').set('x-erp-web', '1').expect(401);
  });
});
