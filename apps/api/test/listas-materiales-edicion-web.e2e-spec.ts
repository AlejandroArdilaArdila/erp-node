import type { NestExpressApplication } from '@nestjs/platform-express';
import { TransaccionesLegado } from '@erp/database';
import { SesionWebService } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { DocumentosService } from '@erp/domain/documentos';
import request from 'supertest';
import { ListasMaterialesEdicionRepositorio } from '../../../libs/domain/src/fabricacion/listas-materiales-edicion.repositorio.js';
import { ListasMaterialesRepositorio } from '../../../libs/domain/src/fabricacion/listas-materiales.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const EDITOR = 'e'.repeat(64);
const BORRADOR = 'b'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const TOKENS: Record<string, number> = { [LECTOR]: 5, [EDITOR]: 6, [BORRADOR]: 7 };
const PERMISOS: Record<number, string[]> = {
  5: ['bom.read'],
  6: ['bom.read', 'bom.write'],
  7: ['bom.read', 'bom.delete'],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: TOKENS[t] } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};

/** Estado de la lista 3 (borrador) y la 8 (validada), como en mercavil031126. */
const estados: Record<number, number> = { 3: 0, 8: 1 };
const lectura = {
  consultar: vi.fn(async () => ({ filas: [], total: 0 })),
  cabecera: vi.fn(async (id: number) =>
    id in estados
      ? {
          id,
          ref: id === 3 ? '(PROV3)' : 'BOM2612-0006',
          etiqueta: 'Canasta de regalo navideña',
          tipo: 0,
          estado: estados[id],
          idProducto: 6845,
          refProducto: 'FAB-CANASTA-REG',
          nombreProducto: 'Canasta de regalo navideña',
          cantidad: '1.00000000',
          eficiencia: '1.00000000',
          descripcion: null,
          duracion: '900.00000000',
          idBodega: 6,
          bodega: 'SEDE 1 - Almacén Principal',
          creado: '2026-12-10 14:04:50',
          validado: null,
          creadoPor: 'admin',
          validadoPor: null,
        }
      : null,
  ),
  cantidades: vi.fn(async () => new Map()),
  lineas: vi.fn(async () => []),
  preciosProveedor: vi.fn(async () => []),
};
const linea = {
  id: 7,
  posicion: 1,
  idProducto: 6834,
  tipoProducto: 0,
  idSublista: null,
  idPuesto: null,
  idUnidad: 28,
  cantidad: '1.00000000',
  eficiencia: '1.00000000',
  congelada: 0,
  sinStock: 0,
};
const edicion = {
  ejecutorLectura: () => 'DB',
  bloquear: vi.fn(async (_tx: unknown, id: number) =>
    id in estados
      ? {
          id,
          ref: id === 3 ? '(PROV3)' : 'BOM2612-0006',
          etiqueta: 'Canasta',
          estado: estados[id],
          idProducto: 6845,
          creado: '2026-12-10 14:04:50',
          eficiencia: '1.00000000',
        }
      : null,
  ),
  lineas: vi.fn(async () => [linea]),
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
        }
      : id === 6856
        ? {
            id,
            ref: 'FAB-SRV-ENSAMBLE',
            nombre: 'Ensamble',
            tipo: 1,
            fabricado: null,
            idUnidad: 32,
            idPuesto: 2,
          }
        : null,
  ),
  buscarProductos: vi.fn(async () => [
    {
      id: 6856,
      ref: 'FAB-SRV-ENSAMBLE',
      nombre: 'Ensamble',
      tipo: 1,
      fabricado: null,
      idUnidad: 32,
      idPuesto: 2,
    },
  ]),
  listasDeProductos: vi.fn(async () => []),
  sublista: vi.fn(async () => null),
  padres: vi.fn(async () => []),
  unidadExiste: vi.fn(async () => true),
  puesto: vi.fn(async (_e: unknown, id: number) => (id === 2 ? { id: 2, activo: true } : null)),
  bodegaExiste: vi.fn(async () => true),
  bodegas: vi.fn(async () => [{ id: 6, nombre: 'SEDE 1 - Almacén Principal', abierta: true }]),
  unidades: vi.fn(async () => [{ id: 32, corta: 'h', etiqueta: 'hour', tipo: 'time' }]),
  puestosActivos: vi.fn(async () => [{ id: 2, nombre: 'EST-ENSAMBLE - Ensamble' }]),
  maxNumeroRef: vi.fn(async () => 6),
  refEnUso: vi.fn(async () => false),
  usos: vi.fn(async () => ({ lineasPadre: 0, ordenes: 0 })),
  crear: vi.fn(async () => 3),
  actualizar: vi.fn(async () => undefined),
  validar: vi.fn(async () => undefined),
  cambiarEstado: vi.fn(async () => undefined),
  insertarLinea: vi.fn(async () => 40),
  actualizarLinea: vi.fn(async () => undefined),
  moverLineas: vi.fn(async () => undefined),
  eliminarLinea: vi.fn(async () => undefined),
  clonar: vi.fn(async () => 8),
  eliminar: vi.fn(async () => undefined),
  registrarEvento: vi.fn(async () => 900),
  registrarAuditoria: vi.fn(async () => undefined),
  datosFoto: vi.fn(async () => null),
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
        ['BOM_ADDON', 'mod_bom_standard'],
        ['MAIN_AGENDA_ACTIONAUTO_BOM_VALIDATE', '1'],
      ]),
  ),
};
const documentos = {
  renombrarCarpeta: vi.fn(async () => undefined),
  eliminarCarpeta: vi.fn(async () => undefined),
};

describe('Listas de materiales web, edición (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [ListasMaterialesRepositorio, lectura],
        [ListasMaterialesEdicionRepositorio, edicion],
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
  const BASE = '/api/web/fabricacion/listas-materiales';

  it('escrituras exigen bom.write (403 con solo bom.read)', async () => {
    for (const r of [
      http().get(`${BASE}/opciones`),
      http().post(`${BASE}/productos`),
      http().post(BASE),
      http().put(`${BASE}/3`),
      http().post(`${BASE}/3/lineas`),
      http().put(`${BASE}/3/lineas/7`),
      http().delete(`${BASE}/3/lineas/7`),
      http().post(`${BASE}/3/validar`),
      http().post(`${BASE}/3/borrador`),
      http().post(`${BASE}/3/desactivar`),
      http().post(`${BASE}/3/reabrir`),
      http().post(`${BASE}/3/clonar`),
    ]) {
      const res = await con(r, LECTOR).send({});
      expect(res.status).toBe(403);
    }
    expect(edicion.crear).not.toHaveBeenCalled();
  });

  it('opciones y búsqueda de productos', async () => {
    const o = await con(http().get(`${BASE}/opciones`), EDITOR).expect(200);
    expect(o.body).toEqual({
      bodegas: [{ id: 6, nombre: 'SEDE 1 - Almacén Principal', abierta: true }],
      unidades: [{ id: 32, nombre: 'h', tipo: 'time' }],
      puestos: [{ id: 2, nombre: 'EST-ENSAMBLE - Ensamble' }],
      puestosActivos: true,
      numeracionDisponible: true,
    });
    const p = await con(http().post(`${BASE}/productos`), EDITOR)
      .send({ texto: 'ensamble', tipo: 1 })
      .expect(200);
    expect(p.body).toEqual([expect.objectContaining({ id: 6856, idPuesto: 2, listas: [] })]);
    expect(edicion.buscarProductos).toHaveBeenCalledWith(1, 'ensamble', {
      tipo: 1,
      fabricables: false,
      excepto: null,
    });
    await con(http().post(`${BASE}/productos`), EDITOR)
      .send({ texto: '' })
      .expect(400);
  });

  it('crear (201 con la ficha) y validaciones (400)', async () => {
    const r = await con(http().post(BASE), EDITOR)
      .send({ etiqueta: 'Canasta', idProducto: 6845, cantidad: '1', duracion: 900 })
      .expect(201);
    expect(r.body).toMatchObject({ id: 3, ref: '(PROV3)', estado: 0, duracion: 900 });
    expect(edicion.crear).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ etiqueta: 'Canasta', cantidad: '1', entity: 1, idUsuario: 6 }),
    );
    const malo = await con(http().post(BASE), EDITOR)
      .send({ etiqueta: 'Canasta', idProducto: 6845, cantidad: '-2' })
      .expect(400);
    expect((malo.body as { error: string }).error).toBe(
      'Cantidad: número mayor que 0, hasta 8 decimales.',
    );
  });

  it('líneas: agregar servicio con su puesto por defecto, editar y eliminar; 409 si está validada', async () => {
    await con(http().post(`${BASE}/3/lineas`), EDITOR)
      .send({ idProducto: 6856, cantidad: '0.25' })
      .expect(201);
    expect(edicion.insertarLinea).toHaveBeenCalledWith(
      'TX',
      3,
      expect.objectContaining({ idPuesto: 2, idUnidad: 32, posicion: 2 }),
    );
    await con(http().put(`${BASE}/3/lineas/7`), EDITOR)
      .send({ cantidad: '3' })
      .expect(200);
    expect(edicion.actualizarLinea).toHaveBeenCalledWith(
      'TX',
      7,
      expect.objectContaining({ cantidad: '3', posicion: 1 }),
    );
    await con(http().delete(`${BASE}/3/lineas/7`), EDITOR).expect(200);
    expect(edicion.eliminarLinea).toHaveBeenCalledWith('TX', 7);
    const r = await con(http().post(`${BASE}/8/lineas`), EDITOR)
      .send({ idProducto: 6856, cantidad: '1' })
      .expect(409);
    expect((r.body as { error: string }).error).toBe(
      'Solo se pueden agregar líneas a listas en borrador: vuelva la lista a borrador primero.',
    );
  });

  it('validar: ref BOM2612-0007 y evento de la agenda; estados inválidos → 409', async () => {
    await con(http().post(`${BASE}/3/validar`), EDITOR).expect(200);
    expect(edicion.validar).toHaveBeenCalledWith(
      'TX',
      3,
      expect.objectContaining({ ref: 'BOM2612-0007', idUsuario: 6 }),
    );
    expect(edicion.registrarEvento).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ codigo: 'AC_BOM_VALIDATE', idLista: 3 }),
    );
    expect(documentos.renombrarCarpeta).toHaveBeenCalled();
    const r = await con(http().post(`${BASE}/8/validar`), EDITOR).expect(409);
    expect((r.body as { error: string }).error).toBe(
      'Solo se puede validar una lista en borrador.',
    );
    await con(http().post(`${BASE}/8/desactivar`), EDITOR).expect(200);
    expect(edicion.cambiarEstado).toHaveBeenCalledWith('TX', 8, 9);
    await con(http().post(`${BASE}/3/reabrir`), EDITOR).expect(409);
    await con(http().post(`${BASE}/99/borrador`), EDITOR).expect(404);
  });

  it('clonar devuelve la copia', async () => {
    const r = await con(http().post(`${BASE}/8/clonar`), EDITOR).expect(201);
    expect(r.body).toMatchObject({ id: 8 });
    expect(edicion.clonar).toHaveBeenCalledWith(
      'TX',
      8,
      expect.objectContaining({ etiqueta: 'Copia de Canasta' }),
    );
  });

  it('eliminar: borrador con bom.write, validada solo con bom.delete; lector 403', async () => {
    await con(http().delete(`${BASE}/3`), EDITOR).expect(204);
    expect(edicion.eliminar).toHaveBeenCalledWith('TX', 3);
    const r = await con(http().delete(`${BASE}/8`), EDITOR).expect(403);
    expect((r.body as { error: string }).error).toMatch(/^Solo puede eliminar listas en borrador/);
    await con(http().delete(`${BASE}/8`), BORRADOR).expect(204);
    await con(http().delete(`${BASE}/3`), LECTOR).expect(403);
    edicion.usos.mockResolvedValueOnce({ lineasPadre: 0, ordenes: 1 });
    const usada = await con(http().delete(`${BASE}/8`), BORRADOR).expect(409);
    expect(usada.body).toMatchObject({ usos: { lineasPadre: 0, ordenes: 1 } });
  });
});
