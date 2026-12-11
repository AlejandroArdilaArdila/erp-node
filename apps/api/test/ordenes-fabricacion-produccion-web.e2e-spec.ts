import type { NestExpressApplication } from '@nestjs/platform-express';
import { TransaccionesLegado } from '@erp/database';
import { SesionWebService } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { DocumentosService } from '@erp/domain/documentos';
import { MovimientosStockService } from '@erp/domain/inventario';
import request from 'supertest';
import { ListasMaterialesEdicionRepositorio } from '../../../libs/domain/src/fabricacion/listas-materiales-edicion.repositorio.js';
import { ListasMaterialesService } from '../../../libs/domain/src/fabricacion/listas-materiales.service.js';
import { OrdenesFabricacionProduccionRepositorio } from '../../../libs/domain/src/fabricacion/ordenes-fabricacion-produccion.repositorio.js';
import { OrdenesFabricacionRepositorio } from '../../../libs/domain/src/fabricacion/ordenes-fabricacion.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const EDITOR = 'e'.repeat(64);
const SIN_COSTO = 's'.repeat(64);
const BORRA = 'd'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const TOKENS: Record<string, number> = { [LECTOR]: 5, [EDITOR]: 6, [SIN_COSTO]: 7, [BORRA]: 8 };
const PERMISOS: Record<number, string[]> = {
  5: ['mrp.read'],
  6: ['mrp.read', 'mrp.write', 'bom.read'],
  7: ['mrp.read', 'mrp.write'],
  8: ['mrp.read', 'mrp.write', 'mrp.delete', 'bom.read'],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: TOKENS[t] } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};

type Fila = {
  id: number;
  rol: string;
  posicion: number;
  idProducto: number;
  cantidad: string;
  sinStock: boolean;
  idBodega: number | null;
  idLineaPlaneada: number | null;
  idMovimiento: number | null;
  origen: string | null;
};
const fila = (f: Partial<Fila> & { id: number; rol: string; idProducto: number }): Fila => ({
  posicion: 0,
  cantidad: '1',
  sinStock: false,
  idBodega: null,
  idLineaPlaneada: null,
  idMovimiento: null,
  origen: null,
  ...f,
});
/** Orden 7 validada (como MO2612-0007): canasta 6845 a producir, cinta 6834 y servicio 6856 a consumir. */
const inicial = (): Fila[] => [
  fila({ id: 11, rol: 'toproduce', idProducto: 6845, cantidad: '12' }),
  fila({ id: 12, rol: 'toconsume', idProducto: 6834, cantidad: '12' }),
  fila({ id: 14, rol: 'toconsume', idProducto: 6856, cantidad: '3', sinStock: true }),
];
let filas: Fila[] = inicial();
let estadoOrden = 1;
/** Registro de lo que ocurre dentro de la transacción: orden de bloqueos y movimientos. */
const traza: string[] = [];

const PRODUCTOS = [
  { id: 6845, ref: 'CANASTA', tipo: 0, bodega: null },
  { id: 6834, ref: 'CINTA', tipo: 0, bodega: 6 },
  { id: 6856, ref: 'ENSAMBLE', tipo: 1, bodega: null },
].map((p) => ({
  id: p.id,
  ref: p.ref,
  nombre: p.ref,
  tipo: p.tipo,
  porLotes: false,
  esKit: false,
  inventariable: true,
  costo: p.id === 6834 ? '3.5' : null,
  pmp: null,
  idBodegaPredeterminada: p.bodega,
}));

const ficha = () => ({
  id: 7,
  ref: 'MO2612-0007',
  etiqueta: null,
  tipo: 0,
  estado: estadoOrden,
  idProducto: 6845,
  idLista: null,
  cantidad: '12',
  idBodega: 6,
  aConsumir: filas
    .filter((f) => f.rol === 'toconsume')
    .map((f) => ({
      id: f.id,
      idProducto: f.idProducto,
      refProducto: PRODUCTOS.find((p) => p.id === f.idProducto)?.ref,
      nombreProducto: null,
      servicio: f.idProducto === 6856,
      sinMovimientoStock: f.sinStock,
      cantidad: f.cantidad,
      hecho: filas
        .filter((h) => h.idLineaPlaneada === f.id)
        .reduce((s, h) => s + Number(h.cantidad), 0)
        .toString(),
    })),
  aProducir: filas
    .filter((f) => f.rol === 'toproduce')
    .map((f) => ({
      id: f.id,
      idProducto: f.idProducto,
      refProducto: 'CANASTA',
      nombreProducto: null,
      servicio: false,
      sinMovimientoStock: false,
      cantidad: f.cantidad,
      hecho: '0',
    })),
  movimientos: [],
  tieneMovimientos: filas.some((f) => f.rol === 'consumed' || f.rol === 'produced'),
});

const repo = {
  cabecera: vi.fn(async (id: number) => (id === 7 ? { ...ficha(), existeProducto: true } : null)),
  lineasFicha: vi.fn(async () =>
    filas.map((f) => ({
      id: f.id,
      rol: f.rol,
      posicion: f.posicion,
      idProducto: f.idProducto,
      refProducto: PRODUCTOS.find((p) => p.id === f.idProducto)?.ref ?? null,
      nombreProducto: null,
      tipoProducto: f.idProducto === 6856 ? 1 : 0,
      cantidad: f.cantidad,
      congelada: false,
      sinStock: f.sinStock,
      idBodega: f.idBodega,
      bodega: null,
      lote: null,
      idUnidad: null,
      unidad: null,
      idPuesto: null,
      puesto: null,
      origen: null,
      idLineaPlaneada: f.idLineaPlaneada,
      idMovimiento: f.idMovimiento,
      creado: null,
      creadoPor: null,
    })),
  ),
  bloquear: vi.fn(async (_tx: unknown, id: number) => {
    traza.push('orden');
    return id === 7
      ? {
          id,
          ref: 'MO2612-0007',
          etiqueta: null,
          estado: estadoOrden,
          tipo: 0,
          idProducto: 6845,
          idLista: null,
          cantidad: '12',
          idBodega: 6,
          idTercero: null,
          idProyecto: null,
          creado: '2026-12-10 14:04:50',
        }
      : null;
  }),
  lineas: vi.fn(async () =>
    filas.map((f) => ({
      id: f.id,
      rol: f.rol,
      idProducto: f.idProducto,
      tipoProducto: f.idProducto === 6856 ? 1 : 0,
      cantidad: f.cantidad,
      congelada: false,
      idBodega: f.idBodega,
      idPuesto: null,
      idLineaPlaneada: f.idLineaPlaneada,
    })),
  ),
  producto: vi.fn(async (_e: unknown, id: number) =>
    id === 6834
      ? {
          id,
          ref: 'CINTA',
          nombre: 'Cinta',
          tipo: 0,
          fabricado: 0,
          idUnidad: null,
          idPuesto: null,
          duracion: null,
        }
      : null,
  ),
  insertarLineas: vi.fn(async () => undefined),
  cambiarEstado: vi.fn(async (_tx: unknown, _id: number, e: number) => {
    estadoOrden = e;
  }),
  datosFoto: vi.fn(async () => null),
  registrarEvento: vi.fn(async () => 900),
  registrarAuditoria: vi.fn(async () => undefined),
};
const listas = {
  bodegas: vi.fn(async () => [
    { id: 6, nombre: 'SEDE 1', abierta: true },
    { id: 9, nombre: 'BODEGA 2', abierta: true },
  ]),
  bodegaExiste: vi.fn(async () => true),
};
const produccion = {
  ejecutorLectura: vi.fn(() => 'DB'),
  lineas: vi.fn(async () => filas),
  productos: vi.fn(async (_e: unknown, ids: number[]) =>
    PRODUCTOS.filter((p) => ids.includes(p.id)),
  ),
  existencias: vi.fn(async () => [
    { idProducto: 6834, idBodega: 6, bodega: 'SEDE 1', cantidad: '40.00000000' },
  ]),
  bodegasExistentes: vi.fn(async (_e: unknown, ids: number[]) => ids.filter((i) => i !== 77)),
  insertarRegistrada: vi.fn(
    async (
      _tx: unknown,
      l: {
        rol: string;
        idProducto: number;
        cantidad: string;
        idBodega: number | null;
        idLineaPlaneada: number;
        idMovimiento: number | null;
      },
    ) => {
      filas.push(
        fila({
          id: 200 + filas.length,
          rol: l.rol,
          idProducto: l.idProducto,
          cantidad: l.cantidad,
          idBodega: l.idBodega,
          idLineaPlaneada: l.idLineaPlaneada,
          idMovimiento: l.idMovimiento,
        }),
      );
      return 1;
    },
  ),
  movimiento: vi.fn(async (_e: unknown, id: number) => ({
    id,
    idProducto: id === 502 ? 6845 : 6834,
    idBodega: 6,
    cantidad: id === 502 ? '12' : '-12',
    lote: null,
  })),
  borrarLinea: vi.fn(async (_tx: unknown, id: number) => {
    filas = filas.filter((f) => f.id !== id);
  }),
};
const movimientos = {
  existencia: vi.fn(async (_tx: unknown, p: number) => {
    traza.push(`existencia:${p}`);
    return 40;
  }),
  bloquearProducto: vi.fn(async (_tx: unknown, p: number) => {
    traza.push(`producto:${p}`);
    return { pmp: 0, costo: 0, porLotes: false };
  }),
  registrar: vi.fn(async (_tx: unknown, m: { idProducto: number; cantidad: number }) => {
    traza.push(`registrar:${m.idProducto}:${m.cantidad}`);
    return 500 + traza.length;
  }),
};
const transacciones = {
  ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')),
  ejecutarConBloqueo: vi.fn(async (n: string, fn: (tx: unknown) => unknown) => {
    traza.push(`candado:${n}`);
    return fn('TX');
  }),
};
const constantes = {
  valores: vi.fn(async () => new Map([['MAIN_MAX_DECIMALS_UNIT', '2']])),
};
const documentos = { renombrarCarpeta: vi.fn(), eliminarCarpeta: vi.fn() };
const listasMateriales = { ficha: vi.fn(async () => ({ costo: { unitario: '99' } })) };

describe('Órdenes de fabricación: consumir y producir (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [OrdenesFabricacionRepositorio, repo],
        [OrdenesFabricacionProduccionRepositorio, produccion],
        [ListasMaterialesEdicionRepositorio, listas],
        [ListasMaterialesService, listasMateriales],
        [MovimientosStockService, movimientos],
        [TransaccionesLegado, transacciones],
        [ConstantesService, constantes],
        [DocumentosService, documentos],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    filas = inicial();
    estadoOrden = 1;
    traza.length = 0;
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const BASE = '/api/web/fabricacion/ordenes/7';
  const error = (r: request.Response) => (r.body as { error: string }).error;
  const TODO = {
    consumos: [
      { idLinea: 12, cantidad: '12', idBodega: 6 },
      { idLinea: 14, cantidad: '3' },
    ],
    producciones: [{ idLinea: 11, cantidad: '12', idBodega: 6, precio: '83200' }],
  };

  it('permisos: leer no basta; anular y eliminar líneas exigen mrp.delete (como el clásico)', async () => {
    for (const r of [
      http().get(`${BASE}/produccion`),
      http().post(`${BASE}/produccion`),
      http().post(`${BASE}/produccion/lineas`),
      http().delete(`${BASE}/produccion/lineas/12`),
      http().delete(`${BASE}/produccion/registros/30`),
      http().post(`${BASE}/cerrar`),
    ]) {
      expect((await con(r, LECTOR).send({})).status).toBe(403);
    }
    // mrp.write sin mrp.delete: no anula.
    expect((await con(http().delete(`${BASE}/produccion/registros/30`), EDITOR)).status).toBe(403);
    expect((await con(http().delete(`${BASE}/produccion/lineas/12`), EDITOR)).status).toBe(403);
    expect(movimientos.registrar).not.toHaveBeenCalled();
  });

  it('panel: pendiente, bodega y costo propuestos; el costo solo con bom.read', async () => {
    const r = await con(http().get(`${BASE}/produccion`), EDITOR).expect(200);
    const b = r.body as {
      puedeProducir: boolean;
      etiquetaSugerida: string;
      aConsumir: Array<Record<string, unknown>>;
      aProducir: Array<Record<string, unknown>>;
    };
    expect(b.puedeProducir).toBe(true);
    expect(b.etiquetaSugerida).toBe('Producción de MO2612-0007');
    expect(b.aConsumir[0]).toMatchObject({
      idLinea: 12,
      pendiente: '12',
      idBodegaSugerida: 6,
      existencias: [{ idBodega: 6, bodega: 'SEDE 1', cantidad: '40' }],
      costoSugerido: null,
    });
    // El servicio no mueve stock: sin bodega ni existencias.
    expect(b.aConsumir[1]).toMatchObject({ idLinea: 14, sinStock: true, idBodegaSugerida: null });
    // 12 × 3.5 / 12 = 3.5 (costo de la línea a consumir).
    expect(b.aProducir[0]).toMatchObject({
      idLinea: 11,
      idBodegaSugerida: 6,
      costoSugerido: '3.5',
    });
    const sin = await con(http().get(`${BASE}/produccion`), SIN_COSTO).expect(200);
    expect((sin.body as typeof b).aProducir[0].costoSugerido).toBeNull();
    await con(http().get('/api/web/fabricacion/ordenes/99/produccion'), EDITOR).expect(404);
  });

  it('consumir y producir todo: candado de la orden, bloqueos en orden de id y orden producida', async () => {
    const r = await con(http().post(`${BASE}/produccion`), EDITOR)
      .send(TODO)
      .expect(200);
    expect(r.body).toMatchObject({ id: 7 });
    expect(traza).toEqual([
      'candado:orden-fabricacion:7',
      'orden',
      'existencia:6834',
      'existencia:6845',
      'producto:6834',
      'producto:6845',
      'registrar:6834:-12',
      'registrar:6845:12',
    ]);
    expect(movimientos.registrar.mock.calls[1][1]).toMatchObject({
      precio: 83200,
      tipo: 3,
      origen: { tipo: 'mo', id: 7 },
      causa: null,
      idAlmacen: 6,
    });
    expect(estadoOrden).toBe(3);
    // 3 filas registradas: el consumo, el servicio (sin movimiento) y la producción.
    expect(produccion.insertarRegistrada).toHaveBeenCalledTimes(3);
  });

  it('sin bom.read el costo del producido es 0 (el PMP no cambia)', async () => {
    await con(http().post(`${BASE}/produccion`), SIN_COSTO)
      .send(TODO)
      .expect(200);
    expect(movimientos.registrar.mock.calls[1][1]).toMatchObject({ precio: 0 });
  });

  it('parcial queda en curso; un segundo envío con la orden producida es 409 (sin doble movimiento)', async () => {
    await con(http().post(`${BASE}/produccion`), EDITOR)
      .send({ consumos: [{ idLinea: 12, cantidad: '5', idBodega: 6 }] })
      .expect(200);
    expect(estadoOrden).toBe(2);
    estadoOrden = 3;
    movimientos.registrar.mockClear();
    const r = await con(http().post(`${BASE}/produccion`), EDITOR)
      .send(TODO)
      .expect(409);
    expect(error(r)).toMatch(/no está validada ni en curso/);
    expect(movimientos.registrar).not.toHaveBeenCalled();
  });

  it('errores de datos: sin cantidades, sin bodega, bodega inexistente, producción negativa', async () => {
    const mal = (cuerpo: object) => con(http().post(`${BASE}/produccion`), EDITOR).send(cuerpo);
    expect((await mal({})).status).toBe(400);
    const sinBodega = await mal({ consumos: [{ idLinea: 12, cantidad: '1' }] });
    expect(sinBodega.status).toBe(400);
    expect(error(sinBodega)).toMatch(/Falta la bodega de CINTA/);
    expect((await mal({ consumos: [{ idLinea: 12, cantidad: '1', idBodega: 77 }] })).status).toBe(
      400,
    );
    const neg = await mal({ producciones: [{ idLinea: 11, cantidad: '-1', idBodega: 6 }] });
    expect(neg.status).toBe(400);
    expect(error(neg)).toMatch(/papelera/);
    expect(movimientos.registrar).not.toHaveBeenCalled();
    expect(estadoOrden).toBe(1);
  });

  it('un fallo de stock a mitad de camino no cambia el estado de la orden', async () => {
    movimientos.registrar.mockImplementationOnce(async () => {
      throw new Error('falla');
    });
    const r = await con(http().post(`${BASE}/produccion`), EDITOR).send(TODO);
    expect(r.status).toBe(500);
    expect(repo.cambiarEstado).not.toHaveBeenCalled();
  });

  it('agregar una línea a una orden validada: no repite un producto con el mismo rol', async () => {
    const ok = await con(http().post(`${BASE}/produccion/lineas`), EDITOR)
      .send({ rol: 'toproduce', idProducto: 6834, cantidad: '2', idBodega: 6 })
      .expect(201);
    expect(ok.body).toMatchObject({ id: 7 });
    expect(repo.insertarLineas).toHaveBeenCalled();
    const repetido = await con(http().post(`${BASE}/produccion/lineas`), EDITOR)
      .send({ rol: 'toconsume', idProducto: 6834, cantidad: '2' })
      .expect(409);
    expect(error(repetido)).toMatch(/ya está en la orden/);
    estadoOrden = 3;
    const producida = await con(http().post(`${BASE}/produccion/lineas`), EDITOR)
      .send({ rol: 'toproduce', idProducto: 6834, cantidad: '2' })
      .expect(409);
    expect(error(producida)).toMatch(/validadas o en curso/);
  });

  describe('anular', () => {
    beforeEach(() => {
      filas = [
        ...inicial(),
        fila({
          id: 30,
          rol: 'consumed',
          idProducto: 6834,
          cantidad: '12',
          idLineaPlaneada: 12,
          idMovimiento: 501,
        }),
        fila({
          id: 31,
          rol: 'produced',
          idProducto: 6845,
          cantidad: '12',
          idLineaPlaneada: 11,
          idMovimiento: 502,
        }),
      ];
      estadoOrden = 2;
    });

    it('un consumo se revierte con una entrada y una producción con una salida', async () => {
      await con(http().delete(`${BASE}/produccion/registros/30`), BORRA).expect(200);
      expect(movimientos.registrar.mock.calls[0][1]).toMatchObject({
        idProducto: 6834,
        cantidad: 12,
        tipo: 3,
        precio: 0,
      });
      movimientos.registrar.mockClear();
      await con(http().delete(`${BASE}/produccion/registros/31`), BORRA).expect(200);
      expect(movimientos.registrar.mock.calls[0][1]).toMatchObject({
        idProducto: 6845,
        cantidad: -12,
        tipo: 2,
        precio: 0,
      });
      expect(produccion.borrarLinea).toHaveBeenCalledTimes(2);
      expect(estadoOrden).toBe(2);
    });

    it('una línea planeada no se anula; no se elimina una línea con registros (integros)', async () => {
      const planeada = await con(http().delete(`${BASE}/produccion/registros/12`), BORRA).expect(
        409,
      );
      expect(error(planeada)).toMatch(/consumo o una producción/);
      const conProduccion = await con(http().delete(`${BASE}/produccion/lineas/11`), BORRA).expect(
        409,
      );
      expect(error(conProduccion)).toMatch(/ya tiene producción/);
      const conConsumo = await con(http().delete(`${BASE}/produccion/lineas/12`), BORRA).expect(
        409,
      );
      expect(error(conConsumo)).toMatch(/ya tiene consumos o producción/);
      await con(http().delete(`${BASE}/produccion/lineas/14`), BORRA).expect(200);
      expect(produccion.borrarLinea).toHaveBeenCalledTimes(1);
      await con(http().delete(`${BASE}/produccion/registros/999`), BORRA).expect(404);
    });

    it('cancelar devolviendo el stock: revierte todo y deja la orden cancelada', async () => {
      await con(http().post(`${BASE}/produccion/cancelar`), EDITOR).expect(200);
      expect(movimientos.registrar.mock.calls.map((c) => c[1])).toMatchObject([
        { idProducto: 6834, cantidad: 12, tipo: 3 },
        { idProducto: 6845, cantidad: -12, tipo: 2 },
      ]);
      expect(produccion.borrarLinea).toHaveBeenCalledTimes(2);
      expect(estadoOrden).toBe(9);
      await con(http().post(`${BASE}/produccion/cancelar`), EDITOR).expect(409);
    });
  });

  it('cerrar: exige producción y deja la orden producida', async () => {
    estadoOrden = 2;
    expect(error(await con(http().post(`${BASE}/cerrar`), EDITOR).expect(409))).toMatch(
      /producción/,
    );
    filas.push(
      fila({ id: 31, rol: 'produced', idProducto: 6845, cantidad: '2', idLineaPlaneada: 11 }),
    );
    await con(http().post(`${BASE}/cerrar`), EDITOR).expect(200);
    expect(estadoOrden).toBe(3);
  });
});
