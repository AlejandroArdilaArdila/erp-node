import type { NestExpressApplication } from '@nestjs/platform-express';
import { TransaccionesLegado } from '@erp/database';
import { SesionWebService } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { DocumentosService } from '@erp/domain/documentos';
import request from 'supertest';
import { ListasMaterialesEdicionRepositorio } from '../../../libs/domain/src/fabricacion/listas-materiales-edicion.repositorio.js';
import { OrdenesFabricacionRepositorio } from '../../../libs/domain/src/fabricacion/ordenes-fabricacion.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const EDITOR = 'e'.repeat(64);
const BORRADOR = 'b'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const TOKENS: Record<string, number> = { [LECTOR]: 5, [EDITOR]: 6, [BORRADOR]: 7 };
const PERMISOS: Record<number, string[]> = {
  5: ['mrp.read'],
  6: ['mrp.read', 'mrp.write'],
  7: ['mrp.read', 'mrp.delete'],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: TOKENS[t] } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};

/** Orden 5 en borrador (PROV5) y 3 validada, como en mercavil031126; lista 3 validada. */
const estados: Record<number, number> = { 5: 0, 3: 1, 9: 3 };
const ref = (id: number) => (estados[id] === 0 ? `(PROV${id})` : `MO2612-000${id}`);
const cabecera = (id: number) => ({
  id,
  ref: ref(id),
  etiqueta: 'Canastas',
  tipo: 0,
  estado: estados[id],
  idProducto: 6845,
  refProducto: 'FAB-CANASTA-REG',
  nombreProducto: 'Canasta de regalo navideña',
  idLista: 3,
  refLista: 'BOM2612-0001',
  etiquetaLista: 'Canasta',
  cantidad: '10.00000000',
  idBodega: 6,
  bodega: 'SEDE 1',
  idTercero: null,
  tercero: null,
  idProyecto: null,
  proyecto: null,
  inicioPrevisto: null,
  finPrevisto: null,
  notaPublica: null,
  notaPrivada: null,
  idOrdenPadre: null,
  refOrdenPadre: null,
  creado: '2026-12-10 14:04:50',
  validado: null,
  modificado: null,
  creadoPor: 'admin',
  validadoPor: null,
  modificadoPor: null,
});
const leida = {
  posicion: 1,
  refProducto: 'X',
  nombreProducto: 'X',
  tipoProducto: 0,
  congelada: false,
  sinStock: false,
  idBodega: null,
  bodega: null,
  lote: null,
  idUnidad: null,
  unidad: null,
  idPuesto: null,
  puesto: null,
  idMovimiento: null,
  creado: null,
  creadoPor: null,
};
const lineasEdicion = [
  {
    id: 40,
    rol: 'toproduce',
    idProducto: 6845,
    tipoProducto: 0,
    cantidad: '10',
    congelada: false,
    idBodega: 6,
    idPuesto: null,
    idLineaPlaneada: null,
  },
  {
    id: 41,
    rol: 'toconsume',
    idProducto: 6834,
    tipoProducto: 0,
    cantidad: '20',
    congelada: false,
    idBodega: null,
    idPuesto: null,
    idLineaPlaneada: null,
  },
  {
    id: 42,
    rol: 'toconsume',
    idProducto: 6850,
    tipoProducto: 0,
    cantidad: '1',
    congelada: true,
    idBodega: null,
    idPuesto: null,
    idLineaPlaneada: null,
  },
];
const listaElegible = {
  id: 3,
  ref: 'BOM2612-0001',
  etiqueta: 'Canasta',
  estado: 1,
  tipo: 0,
  idProducto: 6845,
  refProducto: 'FAB-CANASTA-REG',
  nombreProducto: 'Canasta',
  cantidad: '2',
  idBodega: 6,
};
const repo = {
  consultar: vi.fn(async () => ({ filas: [], total: 0 })),
  cabecera: vi.fn(async (id: number) => (id in estados ? cabecera(id) : null)),
  lineasFicha: vi.fn(async () => [
    {
      ...leida,
      id: 40,
      rol: 'toproduce',
      idProducto: 6845,
      cantidad: '10.00000000',
      origen: null,
      idLineaPlaneada: null,
    },
    {
      ...leida,
      id: 41,
      rol: 'toconsume',
      idProducto: 6834,
      cantidad: '20.00000000',
      origen: 'bomline',
      idLineaPlaneada: null,
    },
    {
      ...leida,
      id: 50,
      rol: 'consumed',
      idProducto: 6834,
      cantidad: '4.50000000',
      origen: null,
      idLineaPlaneada: 41,
      idMovimiento: 77,
    },
    {
      ...leida,
      id: 51,
      rol: 'consumed',
      idProducto: 6834,
      cantidad: '0.5',
      origen: null,
      idLineaPlaneada: 41,
      idMovimiento: 78,
    },
  ]),
  bloquear: vi.fn(async (_tx: unknown, id: number) =>
    id in estados
      ? {
          id,
          ref: ref(id),
          etiqueta: 'Canastas',
          estado: estados[id],
          tipo: 0,
          idProducto: 6845,
          idLista: 3,
          cantidad: '10',
          idBodega: 6,
          idTercero: null,
          idProyecto: null,
          creado: '2026-12-10 14:04:50',
        }
      : null,
  ),
  lineas: vi.fn(async () => lineasEdicion),
  contarMovimientos: vi.fn(async () => 0),
  contarHijas: vi.fn(async () => 0),
  producto: vi.fn(async (_e: unknown, id: number) =>
    id === 6845
      ? {
          id,
          ref: 'FAB-CANASTA-REG',
          nombre: 'Canasta',
          tipo: 0,
          fabricado: 1,
          idUnidad: 28,
          idPuesto: null,
          duracion: null,
        }
      : id === 6856
        ? {
            id,
            ref: 'FAB-SRV-ENSAMBLE',
            nombre: 'Ensamble',
            tipo: 1,
            fabricado: null,
            idUnidad: null,
            idPuesto: 2,
            duracion: '0.5h',
          }
        : id === 6834
          ? {
              id,
              ref: 'CINTA',
              nombre: 'Cinta',
              tipo: 0,
              fabricado: 0,
              idUnidad: 28,
              idPuesto: null,
              duracion: null,
            }
          : null,
  ),
  esKit: vi.fn(async () => false),
  unidadTiempo: vi.fn(async () => 32),
  lista: vi.fn(async (_e: unknown, id: number) =>
    id === 3 ? listaElegible : id === 4 ? { ...listaElegible, id: 4, estado: 0 } : null,
  ),
  listasValidadas: vi.fn(async () => [listaElegible]),
  listasParaOrden: vi.fn(
    async () =>
      new Map([
        [
          3,
          {
            id: 3,
            ref: 'BOM2612-0001',
            cantidad: '2',
            tipo: 0,
            lineas: [
              {
                id: 7,
                posicion: 1,
                idProducto: 6834,
                idSublista: null,
                cantidad: '3',
                eficiencia: '0.8',
                congelada: false,
                sinStock: false,
                idUnidad: 28,
                idPuesto: null,
              },
              {
                id: 8,
                posicion: 2,
                idProducto: 6856,
                idSublista: null,
                cantidad: '1',
                eficiencia: '1',
                congelada: true,
                sinStock: true,
                idUnidad: 32,
                idPuesto: 2,
              },
            ],
          },
        ],
      ]),
  ),
  terceroExiste: vi.fn(async () => true),
  buscarTerceros: vi.fn(async () => [{ id: 1, nombre: 'Distribuidora' }]),
  proyecto: vi.fn(async () => null),
  proyectosAbiertos: vi.fn(async () => []),
  maxNumeroRef: vi.fn(async () => 9),
  refEnUso: vi.fn(async () => false),
  hayCategorias: vi.fn(async () => false),
  crear: vi.fn(async () => 5),
  actualizar: vi.fn(async () => undefined),
  insertarLineas: vi.fn(async () => undefined),
  borrarLineas: vi.fn(async () => undefined),
  actualizarLinea: vi.fn(async () => undefined),
  actualizarCantidades: vi.fn(async () => undefined),
  eliminarLinea: vi.fn(async () => undefined),
  validar: vi.fn(async () => undefined),
  cambiarEstado: vi.fn(async () => undefined),
  clonar: vi.fn(async () => 5),
  eliminar: vi.fn(async () => undefined),
  registrarEvento: vi.fn(async () => 900),
  registrarAuditoria: vi.fn(async () => undefined),
  datosFoto: vi.fn(async () => null),
};
const listas = {
  bodegas: vi.fn(async () => [{ id: 6, nombre: 'SEDE 1', abierta: true }]),
  bodegaExiste: vi.fn(async () => true),
  puesto: vi.fn(async (_e: unknown, id: number) => (id === 2 ? { id: 2, activo: true } : null)),
  puestosActivos: vi.fn(async () => [{ id: 2, nombre: 'EST-ENSAMBLE - Ensamble' }]),
  buscarProductos: vi.fn(async () => []),
};
const transacciones = {
  ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')),
  ejecutarConBloqueo: vi.fn(async (_n: string, fn: (tx: unknown) => unknown) => fn('TX')),
};
const constantes = {
  valores: vi.fn(
    async () =>
      new Map([
        ['MAIN_MODULE_AGENDA', '1'],
        ['MAIN_MODULE_WORKSTATION', '1'],
        ['MRP_MO_ADDON', 'mod_mo_standard'],
        ['MAIN_AGENDA_ACTIONAUTO_MRP_MO_VALIDATE', '1'],
        ['MAIN_AGENDA_ACTIONAUTO_MRP_MO_CANCEL', '1'],
      ]),
  ),
};
const documentos = {
  renombrarCarpeta: vi.fn(async () => undefined),
  eliminarCarpeta: vi.fn(async () => undefined),
};

describe('Órdenes de fabricación web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [OrdenesFabricacionRepositorio, repo],
        [ListasMaterialesEdicionRepositorio, listas],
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
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const BASE = '/api/web/fabricacion/ordenes';
  const error = (r: request.Response) => (r.body as { error: string }).error;

  it('sin sesión 401; lectura con mrp.read; escrituras exigen mrp.write', async () => {
    await http().post(`${BASE}/consulta`).set('x-erp-web', '1').send({}).expect(401);
    await con(http().post(`${BASE}/consulta`), LECTOR)
      .send({ desde: 0, cantidad: 50 })
      .expect(200);
    for (const r of [
      http().get(`${BASE}/opciones`),
      http().post(`${BASE}/productos`),
      http().post(`${BASE}/terceros`),
      http().post(BASE),
      http().put(`${BASE}/5`),
      http().post(`${BASE}/5/regenerar`),
      http().post(`${BASE}/5/lineas`),
      http().put(`${BASE}/5/lineas/41`),
      http().delete(`${BASE}/5/lineas/41`),
      http().post(`${BASE}/5/validar`),
      http().post(`${BASE}/3/borrador`),
      http().post(`${BASE}/3/cancelar`),
      http().post(`${BASE}/9/reabrir`),
      http().post(`${BASE}/3/clonar`),
    ]) {
      expect((await con(r, LECTOR).send({})).status).toBe(403);
    }
    expect(repo.crear).not.toHaveBeenCalled();
  });

  it('ficha: líneas con lo consumido y los movimientos (solo lectura)', async () => {
    const r = await con(http().get(`${BASE}/3`), LECTOR).expect(200);
    expect(r.body).toMatchObject({ id: 3, cantidad: '10', tieneMovimientos: true });
    const b = r.body as { aConsumir: unknown[]; aProducir: unknown[]; movimientos: unknown[] };
    expect(b.aProducir).toEqual([
      expect.objectContaining({ id: 40, hecho: '0', origen: 'principal' }),
    ]);
    expect(b.aConsumir).toEqual([
      expect.objectContaining({ id: 41, cantidad: '20', hecho: '5', origen: 'lista' }),
    ]);
    expect(b.movimientos).toHaveLength(2);
    await con(http().get(`${BASE}/99`), LECTOR).expect(404);
  });

  it('opciones', async () => {
    const o = await con(http().get(`${BASE}/opciones`), EDITOR).expect(200);
    expect(o.body).toEqual({
      bodegas: [{ id: 6, nombre: 'SEDE 1', abierta: true }],
      listas: [listaElegible],
      proyectos: [],
      proyectosActivos: false,
      puestos: [{ id: 2, nombre: 'EST-ENSAMBLE - Ensamble' }],
      puestosActivos: true,
      numeracionDisponible: true,
    });
  });

  it('crear desde la lista: líneas escaladas como Mo::createProduction', async () => {
    const r = await con(http().post(BASE), EDITOR)
      .send({ idLista: 3, cantidad: '5', idBodega: 6, etiqueta: 'Canastas' })
      .expect(201);
    expect(r.body).toMatchObject({ id: 5, ref: '(PROV5)' });
    expect(transacciones.ejecutarConBloqueo).toHaveBeenCalledWith(
      'ordenes-fabricacion',
      expect.any(Function),
    );
    expect(repo.crear).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({
        idProducto: 6845,
        tipo: 0,
        cantidad: '5',
        idLista: 3,
        entity: 1,
        idUsuario: 6,
      }),
    );
    // 3 / 2 × 5 / 0.8 = 9.375; la fija queda en 1; la principal con la cantidad de la orden.
    expect(repo.insertarLineas).toHaveBeenCalledWith(
      'TX',
      5,
      [
        expect.objectContaining({
          rol: 'toproduce',
          idProducto: 6845,
          cantidad: '5',
          idBodega: 6,
          posicion: 1,
        }),
        expect.objectContaining({
          rol: 'toconsume',
          idProducto: 6834,
          cantidad: '9.375',
          idBodega: null,
          idLineaLista: 7,
        }),
        expect.objectContaining({
          rol: 'toconsume',
          idProducto: 6856,
          cantidad: '1',
          congelada: 1,
          sinStock: 1,
          idPuesto: 2,
        }),
      ],
      expect.anything(),
    );
  });

  it('crear: validaciones (400)', async () => {
    const casos: Array<[Record<string, unknown>, string]> = [
      [{ idLista: 3, cantidad: '0' }, 'Cantidad: número mayor que 0, hasta 8 decimales.'],
      [{ idLista: 4, cantidad: '1' }, 'La lista de materiales BOM2612-0001 no está validada.'],
      [
        { idLista: 3, idProducto: 6834, cantidad: '1' },
        'El producto no es el que fabrica la lista BOM2612-0001.',
      ],
      [{ cantidad: '1' }, 'El producto es obligatorio.'],
      [
        { idLista: 3, cantidad: '1', inicioPrevisto: '2026-12-20', finPrevisto: '2026-12-19' },
        'El fin previsto no puede ser antes del inicio.',
      ],
      [
        { idLista: 3, cantidad: '1', inicioPrevisto: '2026-02-30' },
        'Inicio previsto: fecha inválida.',
      ],
    ];
    for (const [cuerpo, mensaje] of casos) {
      const r = await con(http().post(BASE), EDITOR).send(cuerpo).expect(400);
      expect(error(r)).toBe(mensaje);
    }
    expect(repo.crear).not.toHaveBeenCalled();
  });

  it('editar la cantidad escala las líneas no fijas; 409 si no está en borrador', async () => {
    await con(http().put(`${BASE}/5`), EDITOR)
      .send({ idLista: 3, cantidad: '5', idBodega: 6 })
      .expect(200);
    expect(repo.borrarLineas).not.toHaveBeenCalled();
    expect(repo.actualizarCantidades).toHaveBeenCalledWith(
      'TX',
      expect.arrayContaining([
        { id: 40, cantidad: '5' },
        { id: 41, cantidad: '10' },
      ]),
      6,
    );
    const r = await con(http().put(`${BASE}/3`), EDITOR)
      .send({ idLista: 3, cantidad: '5' })
      .expect(409);
    expect(error(r)).toBe(
      'Solo se pueden modificar órdenes en borrador: vuelva la orden a borrador primero.',
    );
  });

  it('regenerar borra y genera de nuevo; 409 con movimientos', async () => {
    await con(http().post(`${BASE}/5/regenerar`), EDITOR).expect(200);
    expect(repo.borrarLineas).toHaveBeenCalledWith('TX', 5);
    expect(repo.insertarLineas).toHaveBeenCalled();
    repo.contarMovimientos.mockResolvedValueOnce(2);
    await con(http().post(`${BASE}/5/regenerar`), EDITOR).expect(409);
  });

  it('líneas: servicio con su duración, puesto y sin stock; duplicado 409; editar y eliminar', async () => {
    await con(http().post(`${BASE}/5/lineas`), EDITOR)
      .send({ rol: 'toconsume', idProducto: 6856 })
      .expect(201);
    expect(repo.insertarLineas).toHaveBeenCalledWith(
      'TX',
      5,
      [
        expect.objectContaining({
          origen: 'free',
          posicion: 0,
          cantidad: '0.5',
          idUnidad: 32,
          idPuesto: 2,
          sinStock: 1,
        }),
      ],
      expect.anything(),
    );
    const dup = await con(http().post(`${BASE}/5/lineas`), EDITOR)
      .send({ rol: 'toconsume', idProducto: 6834, cantidad: '1' })
      .expect(409);
    expect(error(dup)).toMatch(/^El producto CINTA ya está en la orden como línea a consumir/);
    await con(http().post(`${BASE}/5/lineas`), EDITOR)
      .send({ rol: 'toconsume', idProducto: 6845, cantidad: '1', idBodega: 6 })
      .expect(400);
    await con(http().put(`${BASE}/5/lineas/41`), EDITOR)
      .send({ cantidad: '7' })
      .expect(200);
    expect(repo.actualizarLinea).toHaveBeenCalledWith(
      'TX',
      41,
      expect.objectContaining({ cantidad: '7' }),
    );
    await con(http().put(`${BASE}/5/lineas/99`), EDITOR)
      .send({ cantidad: '7' })
      .expect(404);
    await con(http().delete(`${BASE}/5/lineas/42`), EDITOR).expect(200);
    expect(repo.eliminarLinea).toHaveBeenCalledWith('TX', 42);
    await con(http().post(`${BASE}/3/lineas`), EDITOR)
      .send({ rol: 'toconsume', idProducto: 6834, cantidad: '1' })
      .expect(409);
  });

  it('validar: ref MO2612-0010 bajo candado, evento y carpeta; transiciones inválidas 409', async () => {
    await con(http().post(`${BASE}/5/validar`), EDITOR).expect(200);
    expect(transacciones.ejecutarConBloqueo).toHaveBeenCalledWith(
      'ordenes-fabricacion',
      expect.any(Function),
    );
    expect(repo.validar).toHaveBeenCalledWith(
      'TX',
      5,
      expect.objectContaining({ ref: 'MO2612-0010', idUsuario: 6 }),
    );
    expect(repo.registrarEvento).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ codigo: 'AC_MRP_MO_VALIDATE', idOrden: 5 }),
    );
    expect(documentos.renombrarCarpeta).toHaveBeenCalledWith(
      expect.objectContaining({ modulo: 'mrp', subcarpeta: '(PROV5)' }),
      'MO2612-0010',
      1,
    );
    await con(http().post(`${BASE}/3/validar`), EDITOR).expect(409);
    await con(http().post(`${BASE}/5/cancelar`), EDITOR).expect(409);
    await con(http().post(`${BASE}/3/reabrir`), EDITOR).expect(409);
    await con(http().post(`${BASE}/99/validar`), EDITOR).expect(404);
  });

  it('borrador sin movimientos; con movimientos 409; cancelar; reabrir según movimientos', async () => {
    await con(http().post(`${BASE}/3/borrador`), EDITOR).expect(200);
    expect(repo.cambiarEstado).toHaveBeenCalledWith('TX', 3, 0, 6);
    repo.contarMovimientos.mockResolvedValueOnce(1);
    await con(http().post(`${BASE}/3/borrador`), EDITOR).expect(409);
    await con(http().post(`${BASE}/3/cancelar`), EDITOR).expect(200);
    expect(repo.cambiarEstado).toHaveBeenLastCalledWith('TX', 3, 9, 6);
    expect(repo.registrarEvento).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ codigo: 'AC_MRP_MO_CANCEL' }),
    );
    await con(http().post(`${BASE}/9/reabrir`), EDITOR).expect(200);
    expect(repo.cambiarEstado).toHaveBeenLastCalledWith('TX', 9, 1, 6);
    repo.contarMovimientos.mockResolvedValueOnce(3);
    await con(http().post(`${BASE}/9/reabrir`), EDITOR).expect(200);
    expect(repo.cambiarEstado).toHaveBeenLastCalledWith('TX', 9, 2, 6);
  });

  it('clonar devuelve la copia en borrador', async () => {
    const r = await con(http().post(`${BASE}/3/clonar`), EDITOR).expect(201);
    expect(r.body).toMatchObject({ id: 5, estado: 0 });
    expect(repo.clonar).toHaveBeenCalledWith(
      'TX',
      3,
      expect.objectContaining({ etiqueta: 'Copia de Canastas', idUsuario: 6 }),
    );
  });

  it('eliminar: borrador con mrp.write, validada solo con mrp.delete; con movimientos 409', async () => {
    await con(http().delete(`${BASE}/5`), EDITOR).expect(204);
    expect(repo.eliminar).toHaveBeenCalledWith('TX', 5, false);
    expect(documentos.eliminarCarpeta).toHaveBeenCalled();
    const r = await con(http().delete(`${BASE}/3`), EDITOR).expect(403);
    expect(error(r)).toMatch(/^Solo puede eliminar órdenes en borrador/);
    await con(http().delete(`${BASE}/5`), LECTOR).expect(403);
    await con(http().delete(`${BASE}/3`), BORRADOR).expect(204);
    repo.contarMovimientos.mockResolvedValueOnce(1);
    await con(http().delete(`${BASE}/3`), BORRADOR).expect(409);
    repo.contarHijas.mockResolvedValueOnce(1);
    await con(http().delete(`${BASE}/3`), BORRADOR).expect(409);
  });
});
