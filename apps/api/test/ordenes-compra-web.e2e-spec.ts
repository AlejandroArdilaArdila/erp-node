import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import {
  OrdenesCompraEdicionService,
  OrdenesCompraLineaService,
  OrdenesCompraPdfService,
  OrdenesCompraRecepcionService,
  OrdenesCompraService,
} from '@erp/domain/compras';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const SIN = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['fournisseur.commande.lire', 'fournisseur.commande.creer'],
  // Lee facturas de proveedor pero no órdenes de compra.
  6: ['fournisseur.facture.lire', 'fournisseur.lire'],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === LECTOR
      ? { usuario: usuario(5), idToken: 1 }
      : t === SIN
        ? { usuario: usuario(6), idToken: 2 }
        : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const facturas = {
  consultar: vi.fn(async () => ({ filas: [], total: 0 })),
  columnas: vi.fn(async () => ({ columnas: [{ campo: 'almacen' }], definicion: {} })),
  ficha: vi.fn(async () => ({ id: 52, ref: '(PROV1)' })),
  listarDocumentos: vi.fn(async () => ({ documentos: [], editable: false })),
  abrirDocumento: vi.fn(),
  eventos: vi.fn(async () => ({ total: 0, eventos: [] })),
};
const ACCIONES = { editar: true, validar: true };
const edicion = {
  acciones: vi.fn(async () => ACCIONES),
  opciones: vi.fn(async () => ({ condiciones: [], modos: [], almacenes: [] })),
  buscarProveedores: vi.fn(async () => []),
  buscarProductos: vi.fn(async () => []),
  crear: vi.fn(async () => ({ id: 53, ref: '(PROV53)', estado: 'borrador' })),
  editarCabecera: vi.fn(async () => ({ id: 52, ref: '(PROV1)', estado: 'borrador' })),
  agregarLinea: vi.fn(async () => ({ idLinea: 9 })),
  editarLinea: vi.fn(async () => ({ idLinea: 9 })),
  borrarLinea: vi.fn(async () => ({ ok: true })),
  validar: vi.fn(async () => ({ id: 52, ref: 'PO2612-0001', estado: 'validada' })),
  aprobar: vi.fn(async () => ({ id: 52, ref: 'PO2612-0001', estado: 'aprobada' })),
  rechazar: vi.fn(async () => ({ id: 52, ref: 'PO2612-0001', estado: 'rechazada' })),
  aBorrador: vi.fn(async () => ({ id: 52, ref: 'PO2612-0001', estado: 'borrador' })),
  borrar: vi.fn(async () => ({ ok: true, ref: 'PO2612-0001' })),
};
const porLinea = {
  buscarLineas: vi.fn(async () => [{ id: 234, nombre: 'Prueba compras', codigo: 'PRUEBA' }]),
  proveedores: vi.fn(async () => [{ id: 141, nombre: 'Compensar' }]),
  productos: vi.fn(async () => ({ idProveedor: 141, filas: [] })),
  producto: vi.fn(async () => ({ id: 5 })),
  guardar: vi.fn(async () => ({ agregadas: 1, cambiadas: 0, quitadas: 0, tarifasNuevas: 0 })),
};
const pdfs = {
  pdf: vi.fn(async () => ({ nombre: '(PROV1).pdf', contenido: Buffer.from('%PDF-1.3 prueba') })),
};
const RESULTADO = { id: 52, ref: 'PO2612-0001', estado: 'pedida' };
const recepcion = {
  acciones: vi.fn(async () => ({ pedir: true, recibir: false })),
  metodosPedido: vi.fn(async () => ({ obligatorio: true, metodos: [] })),
  porRecibir: vi.fn(async () => ({ lineas: [], almacenes: [], mueveStock: false })),
  pedir: vi.fn(async () => RESULTADO),
  cancelar: vi.fn(async () => RESULTADO),
  reabrir: vi.fn(async () => RESULTADO),
  recibir: vi.fn(async () => RESULTADO),
  deshacerRecepcion: vi.fn(async () => RESULTADO),
  clasificarRecibido: vi.fn(async () => RESULTADO),
  clasificarFacturada: vi.fn(async () => RESULTADO),
};

describe('Órdenes de compra web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [OrdenesCompraService, facturas],
        [OrdenesCompraEdicionService, edicion],
        [OrdenesCompraRecepcionService, recepcion],
        [OrdenesCompraLineaService, porLinea],
        [OrdenesCompraPdfService, pdfs],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('sin sesión → 401; sin fournisseur.commande.lire → 403', async () => {
    await http().post('/api/web/compras/ordenes/consulta').set('x-erp-web', '1').expect(401);
    await con(http().post('/api/web/compras/ordenes/consulta'), SIN).send({}).expect(403);
    await con(http().get('/api/web/compras/ordenes/52'), SIN).expect(403);
    expect(facturas.consultar).not.toHaveBeenCalled();
  });

  it('listado, columnas, ficha y pestañas con el verificador de permisos de la sesión', async () => {
    await con(http().post('/api/web/compras/ordenes/consulta'), LECTOR)
      .send({ cantidad: 5 })
      .expect(200, { filas: [], total: 0 });
    const [actor, cuerpo, tiene] = facturas.consultar.mock.calls[0] as unknown as [
      unknown,
      unknown,
      (p: string) => boolean,
    ];
    expect(actor).toMatchObject({ id: 5, entity: 1 });
    expect(cuerpo).toEqual({ cantidad: 5 });
    expect(tiene('fournisseur.commande.creer')).toBe(true);
    expect(tiene('societe.client.voir')).toBe(false);
    await con(http().get('/api/web/compras/ordenes/columnas'), LECTOR).expect(200, [
      { campo: 'almacen' },
    ]);
    await con(http().get('/api/web/compras/ordenes/52'), LECTOR).expect(200, {
      id: 52,
      ref: '(PROV1)',
      // La ficha de prueba no trae estado: no se ofrece crear la factura.
      acciones: { ...ACCIONES, pedir: true, recibir: false, crearFactura: false },
    });
    await con(http().get('/api/web/compras/ordenes/abc'), LECTOR).expect(400);
    await con(http().get('/api/web/compras/ordenes/52/documentos'), LECTOR).expect(200);
    await con(http().get('/api/web/compras/ordenes/52/eventos?desde=0'), LECTOR).expect(200);
    expect(facturas.eventos).toHaveBeenCalledWith(
      expect.anything(),
      52,
      { desde: '0' },
      expect.any(Function),
    );
  });

  it('edición: opciones y búsquedas no las toma la ruta :id; cada acción llega al servicio', async () => {
    await con(http().get('/api/web/compras/ordenes/opciones'), LECTOR).expect(200);
    await con(http().get('/api/web/compras/ordenes/proveedores?q=sa'), LECTOR).expect(200, []);
    await con(http().get('/api/web/compras/ordenes/productos?q=ab&proveedor=136'), LECTOR).expect(
      200,
      [],
    );
    expect(edicion.buscarProductos).toHaveBeenCalledWith(
      expect.anything(),
      'ab',
      '136',
      expect.any(Function),
    );
    await con(http().post('/api/web/compras/ordenes'), LECTOR)
      .send({ idProveedor: 136 })
      .expect(201, { id: 53, ref: '(PROV53)', estado: 'borrador' });
    await con(http().patch('/api/web/compras/ordenes/52'), LECTOR)
      .send({ entrega: null })
      .expect(200);
    await con(http().post('/api/web/compras/ordenes/52/lineas'), LECTOR)
      .send({ idProducto: 40, cantidad: '1' })
      .expect(200, { idLinea: 9 });
    await con(http().patch('/api/web/compras/ordenes/52/lineas/9'), LECTOR)
      .send({ cantidad: '2' })
      .expect(200);
    await con(http().delete('/api/web/compras/ordenes/52/lineas/9'), LECTOR).expect(200);
    await con(http().post('/api/web/compras/ordenes/52/validar'), LECTOR)
      .send({ aprobar: true })
      .expect(200);
    expect(edicion.validar).toHaveBeenCalledWith(
      expect.anything(),
      52,
      { aprobar: true },
      expect.any(Function),
    );
    await con(http().post('/api/web/compras/ordenes/52/aprobar'), LECTOR).send({}).expect(200);
    await con(http().post('/api/web/compras/ordenes/52/rechazar'), LECTOR)
      .send({ motivo: 'x' })
      .expect(200);
    await con(http().post('/api/web/compras/ordenes/52/borrador'), LECTOR).expect(200);
    await con(http().delete('/api/web/compras/ordenes/52'), LECTOR).expect(200);
    // Sin fournisseur.commande.lire no se llega al servicio.
    await con(http().post('/api/web/compras/ordenes'), SIN).send({ idProveedor: 1 }).expect(403);
    expect(edicion.crear).toHaveBeenCalledTimes(1);
  });

  it('PDF institucional: inline con el nombre de la orden; sin permiso de lectura, 403', async () => {
    const r = await con(http().get('/api/web/compras/ordenes/52/pdf'), LECTOR).expect(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.headers['content-disposition']).toContain('inline');
    expect(r.headers['content-disposition']).toContain(encodeURIComponent('(PROV1).pdf'));
    expect(pdfs.pdf).toHaveBeenCalledWith(expect.anything(), 52, expect.any(Function));
    await con(http().get('/api/web/compras/ordenes/52/pdf'), SIN).expect(403);
  });

  it('orden por línea: las rutas de líneas no las toma :id; la grilla y guardar llegan al servicio', async () => {
    await con(http().get('/api/web/compras/ordenes/lineas-proveedor?q=PRU'), LECTOR).expect(200, [
      { id: 234, nombre: 'Prueba compras', codigo: 'PRUEBA' },
    ]);
    expect(porLinea.buscarLineas).toHaveBeenCalledWith(
      expect.anything(),
      'PRU',
      expect.any(Function),
    );
    await con(
      http().get('/api/web/compras/ordenes/lineas-proveedor/234/proveedores'),
      LECTOR,
    ).expect(200, [{ id: 141, nombre: 'Compensar' }]);
    await con(http().get('/api/web/compras/ordenes/lineas-proveedor/x/proveedores'), LECTOR).expect(
      400,
    );
    await con(http().get('/api/web/compras/ordenes/52/pedido-linea'), LECTOR).expect(200);
    await con(http().get('/api/web/compras/ordenes/52/pedido-linea/producto/5'), LECTOR).expect(
      200,
    );
    expect(porLinea.producto).toHaveBeenCalledWith(expect.anything(), 52, 5, expect.any(Function));
    const lineas = [{ idProducto: 5, cantidad: '2', precioNegociado: '100' }];
    await con(http().put('/api/web/compras/ordenes/52/pedido-linea'), LECTOR)
      .send({ lineas })
      .expect(200);
    expect(porLinea.guardar).toHaveBeenCalledWith(
      expect.anything(),
      52,
      { lineas },
      expect.any(Function),
    );
    await con(http().get('/api/web/compras/ordenes/52/pedido-linea'), SIN).expect(403);
  });

  it('pedir, recibir y clasificar: metodos-pedido no la toma :id; cada acción llega al servicio', async () => {
    await con(http().get('/api/web/compras/ordenes/metodos-pedido'), LECTOR).expect(200, {
      obligatorio: true,
      metodos: [],
    });
    await con(http().post('/api/web/compras/ordenes/52/pedir'), LECTOR)
      .send({ idMetodo: 4 })
      .expect(200, RESULTADO);
    expect(recepcion.pedir).toHaveBeenCalledWith(
      expect.anything(),
      52,
      { idMetodo: 4 },
      expect.any(Function),
    );
    await con(http().post('/api/web/compras/ordenes/52/cancelar'), LECTOR).send({}).expect(200);
    await con(http().post('/api/web/compras/ordenes/52/reabrir'), LECTOR).expect(200);
    await con(http().get('/api/web/compras/ordenes/52/recepcion'), LECTOR).expect(200);
    const cuerpo = { lineas: [{ idLinea: 9, cantidad: '2', idAlmacen: 3 }] };
    await con(http().post('/api/web/compras/ordenes/52/recepcion'), LECTOR)
      .send(cuerpo)
      .expect(200);
    expect(recepcion.recibir).toHaveBeenCalledWith(
      expect.anything(),
      52,
      cuerpo,
      expect.any(Function),
    );
    await con(http().delete('/api/web/compras/ordenes/52/recepcion/77'), LECTOR).expect(200);
    expect(recepcion.deshacerRecepcion).toHaveBeenCalledWith(
      expect.anything(),
      52,
      77,
      expect.any(Function),
    );
    await con(http().post('/api/web/compras/ordenes/52/clasificar-recibido'), LECTOR)
      .send({ tipo: 'total' })
      .expect(200);
    await con(http().post('/api/web/compras/ordenes/52/facturada'), LECTOR).expect(200);
    await con(http().post('/api/web/compras/ordenes/52/recepcion'), SIN).send(cuerpo).expect(403);
    expect(recepcion.recibir).toHaveBeenCalledTimes(1);
  });
});
