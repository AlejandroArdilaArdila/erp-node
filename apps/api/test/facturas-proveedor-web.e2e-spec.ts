import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import {
  AbandonoFacturaProveedorService,
  AnulacionNotaCreditoService,
  DocumentoSoportePdfService,
  EgresosProveedorService,
  FacturasProveedorEdicionService,
  FacturasProveedorLineaService,
  FacturasProveedorService,
  FacturasProveedorValidacionService,
} from '@erp/domain/compras';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const SIN = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['fournisseur.facture.lire', 'fournisseur.facture.creer'],
  // Lee facturas de venta pero no de proveedor.
  6: ['facture.lire', 'fournisseur.lire'],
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
const pdfSoporte = {
  pdf: vi.fn(async () => ({ nombre: 'DS 12.pdf', contenido: Buffer.from('%PDF-1.3 prueba') })),
  prepararCorreo: vi.fn(async () => ({ para: ['p@x.co'], asunto: 'Documento soporte DS12' })),
  enviarCorreo: vi.fn(async () => ({ id: 9, remitente: 'compras@x.co', mensaje: 'En cola' })),
};
const facturas = {
  consultar: vi.fn(async () => ({ filas: [], total: 0 })),
  resumen: vi.fn(async () => ({ documentos: 2, total: '100.00' })),
  columnas: vi.fn(async () => ({ columnas: [{ campo: 'almacen' }], definicion: {} })),
  ficha: vi.fn(async () => ({ id: 52, ref: 'SI2610-0036' })),
  movimientos: vi.fn(async () => []),
  listarDocumentos: vi.fn(async () => ({ documentos: [], editable: false })),
  abrirDocumento: vi.fn(),
  eventos: vi.fn(async () => ({ total: 0, eventos: [] })),
};
const edicion = {
  acciones: vi.fn(() => ({ editar: false, eliminar: false })),
  propuesta: vi.fn(async () => ({ idOrden: 7, lineas: [] })),
  crearDesdeOrden: vi.fn(async () => ({ id: 82, ref: '(PROV82)' })),
  datosEdicion: vi.fn(async () => ({ valores: {}, condiciones: [], modos: [], cuentas: [] })),
  editarCabecera: vi.fn(async () => ({ id: 82, ref: '(PROV82)' })),
  borrar: vi.fn(async () => ({ ok: true, ref: '(PROV82)' })),
  propuestaNotaCredito: vi.fn(async () => ({ idOrigen: 52, lineas: [] })),
  crearNotaCredito: vi.fn(async () => ({ id: 90, ref: '(PROV90)' })),
  anularConNotaCredito: vi.fn(async () => ({ id: 91, ref: '(PROV91)', parcial: false })),
};
const abandono = {
  puede: vi.fn(() => true),
  abandonar: vi.fn(async () => ({ ok: true, ref: 'SI2610-0036' })),
};
const anulacionNota = {
  puedeAnular: vi.fn(() => true),
  anular: vi.fn(async () => ({ ok: true, ref: 'SA2612-0001' })),
};
const porLinea = {
  buscarLineas: vi.fn(async () => [{ id: 234, nombre: 'Lácteos' }]),
  proveedores: vi.fn(async () => [{ id: 136, nombre: 'Prov' }]),
  productos: vi.fn(async () => ({ idProveedor: 136, filas: [] })),
  producto: vi.fn(async () => ({ id: 15 })),
  guardar: vi.fn(async () => ({ agregadas: 1, cambiadas: 0, quitadas: 0, tarifasNuevas: 0 })),
};
const validacion = {
  puedeValidar: vi.fn(async () => true),
  validar: vi.fn(async () => ({ ok: true, ref: 'SI2612-0001', avisos: [] })),
  reabrir: vi.fn(async () => ({ ok: true, ref: 'SI2610-0036', avisos: [] })),
};

const egresos = {
  puedePagar: vi.fn(() => false),
  opciones: vi.fn(async () => ({ facturas: [], cuentas: [], motivo: null, hoy: '2026-12-05' })),
  registrar: vi.fn(async () => ({ idEgreso: 200, ref: 'CE1226-0000100', pagadas: [52] })),
  puedeAnular: vi.fn(() => false),
  calcularDescuento: vi.fn(async () => ({ ajuste: '116.5', valor: '1048.5', lineas: [] })),
  anular: vi.fn(async () => ({
    idEgreso: 200,
    ref: 'CE1226-0000100',
    reabiertas: [52],
    mensaje: 'Registro anulado correctamente.',
  })),
};

describe('Facturas de proveedor web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [FacturasProveedorService, facturas],
        [FacturasProveedorEdicionService, edicion],
        [FacturasProveedorValidacionService, validacion],
        [FacturasProveedorLineaService, porLinea],
        [EgresosProveedorService, egresos],
        [AnulacionNotaCreditoService, anulacionNota],
        [AbandonoFacturaProveedorService, abandono],
        [DocumentoSoportePdfService, pdfSoporte],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('sin sesión → 401; sin fournisseur.facture.lire → 403', async () => {
    await http().post('/api/web/compras/facturas/consulta').set('x-erp-web', '1').expect(401);
    await con(http().post('/api/web/compras/facturas/consulta'), SIN).send({}).expect(403);
    await con(http().get('/api/web/compras/facturas/52'), SIN).expect(403);
    expect(facturas.consultar).not.toHaveBeenCalled();
  });

  it('resumen (KPI) del listado: misma sesión y permiso que la consulta', async () => {
    await http()
      .post('/api/web/compras/facturas/consulta/resumen')
      .set('x-erp-web', '1')
      .expect(401);
    await con(http().post('/api/web/compras/facturas/consulta/resumen'), SIN).send({}).expect(403);
    await con(http().post('/api/web/compras/facturas/consulta/resumen'), LECTOR)
      .send({ cantidad: 5 })
      .expect(200, { documentos: 2, total: '100.00' });
    expect(facturas.resumen).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      { cantidad: 5 },
      expect.any(Function),
    );
  });

  it('listado, columnas, ficha y pestañas con el verificador de permisos de la sesión', async () => {
    await con(http().post('/api/web/compras/facturas/consulta'), LECTOR)
      .send({ cantidad: 5 })
      .expect(200, { filas: [], total: 0 });
    const [actor, cuerpo, tiene] = facturas.consultar.mock.calls[0] as unknown as [
      unknown,
      unknown,
      (p: string) => boolean,
    ];
    expect(actor).toMatchObject({ id: 5, entity: 1 });
    expect(cuerpo).toEqual({ cantidad: 5 });
    expect(tiene('fournisseur.facture.creer')).toBe(true);
    expect(tiene('societe.client.voir')).toBe(false);
    await con(http().get('/api/web/compras/facturas/columnas'), LECTOR).expect(200, [
      { campo: 'almacen' },
    ]);
    await con(http().get('/api/web/compras/facturas/52'), LECTOR).expect(200, {
      id: 52,
      ref: 'SI2610-0036',
      acciones: {
        editar: false,
        eliminar: false,
        validar: false,
        pagar: false,
        anularEgreso: false,
        anularNota: false,
        abandonar: false,
        reabrir: false,
        enviarDian: false,
      },
    });
    await con(http().get('/api/web/compras/facturas/abc'), LECTOR).expect(400);
    await con(http().get('/api/web/compras/facturas/52/movimientos-contables'), LECTOR).expect(200);
    await con(http().get('/api/web/compras/facturas/52/documentos'), LECTOR).expect(200);
    await con(http().get('/api/web/compras/facturas/52/eventos?desde=0'), LECTOR).expect(200);
    expect(facturas.eventos).toHaveBeenCalledWith(
      expect.anything(),
      52,
      { desde: '0' },
      expect.any(Function),
    );
  });

  it('borrador: propuesta y creación desde la orden, cabecera y eliminar', async () => {
    await con(http().get('/api/web/compras/facturas/desde-orden/7'), LECTOR).expect(200, {
      idOrden: 7,
      lineas: [],
    });
    const cuerpo = {
      refProveedor: 'FV-1',
      fecha: '2026-12-01',
      lineas: [{ idLinea: 4, cantidad: '40' }],
    };
    await con(http().post('/api/web/compras/facturas/desde-orden/7'), LECTOR)
      .send(cuerpo)
      .expect(201, { id: 82, ref: '(PROV82)' });
    expect(edicion.crearDesdeOrden).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      7,
      cuerpo,
      expect.any(Function),
    );
    await con(http().get('/api/web/compras/facturas/82/edicion'), LECTOR).expect(200);
    await con(http().patch('/api/web/compras/facturas/82'), LECTOR)
      .send({ etiqueta: 'Compra' })
      .expect(200, { id: 82, ref: '(PROV82)' });
    expect(edicion.editarCabecera).toHaveBeenCalledWith(
      expect.anything(),
      82,
      { etiqueta: 'Compra' },
      expect.any(Function),
    );
    await con(http().delete('/api/web/compras/facturas/82'), LECTOR).expect(200, {
      ok: true,
      ref: '(PROV82)',
    });
    // Sin fournisseur.facture.lire no llega al servicio.
    await con(http().delete('/api/web/compras/facturas/82'), SIN).expect(403);
    expect(edicion.borrar).toHaveBeenCalledTimes(1);
  });

  it('nota crédito: propuesta de la factura y crear (la ruta no la captura :id)', async () => {
    await con(http().get('/api/web/compras/facturas/52/nota-credito'), LECTOR).expect(200, {
      idOrigen: 52,
      lineas: [],
    });
    expect(edicion.propuestaNotaCredito).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      52,
      expect.any(Function),
    );
    const cuerpo = { idOrigen: 52, refProveedor: 'NC-1', fecha: '2026-12-06', lineas: [] };
    await con(http().post('/api/web/compras/facturas/nota-credito'), LECTOR)
      .send(cuerpo)
      .expect(201, { id: 90, ref: '(PROV90)' });
    expect(edicion.crearNotaCredito).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      cuerpo,
      expect.any(Function),
    );
    await con(http().post('/api/web/compras/facturas/nota-credito'), SIN).send(cuerpo).expect(403);
    await con(http().post('/api/web/compras/facturas/52/abandonar'), LECTOR)
      .send({ motivo: 'abandon' })
      .expect(201, { ok: true, ref: 'SI2610-0036' });
    expect(abandono.abandonar).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      52,
      { motivo: 'abandon' },
      expect.any(Function),
    );
    await con(http().post('/api/web/compras/facturas/52/reabrir'), LECTOR).expect(201, {
      ok: true,
      ref: 'SI2610-0036',
      avisos: [],
    });
    await con(http().post('/api/web/compras/facturas/90/anular-nota'), LECTOR)
      .send({ motivo: 'abandon' })
      .expect(201, { ok: true, ref: 'SA2612-0001' });
    expect(anulacionNota.anular).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      90,
      { motivo: 'abandon' },
      expect.any(Function),
    );
    await con(http().post('/api/web/compras/facturas/52/anular-con-nota'), LECTOR).expect(201, {
      id: 91,
      ref: '(PROV91)',
      parcial: false,
    });
    expect(edicion.anularConNotaCredito).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      52,
      expect.any(Function),
    );
    expect(edicion.crearNotaCredito).toHaveBeenCalledTimes(1);
  });

  it('validar: la ruta pasa actor, id, verificador y el cuerpo (resolución del documento soporte)', async () => {
    await con(
      http().post('/api/web/compras/facturas/82/validar').send({ resolucion: 3 }),
      LECTOR,
    ).expect(200, {
      ok: true,
      ref: 'SI2612-0001',
      avisos: [],
    });
    expect(validacion.validar).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      82,
      expect.any(Function),
      { resolucion: 3 },
    );
    await con(http().post('/api/web/compras/facturas/82/validar'), SIN).expect(403);
    expect(validacion.validar).toHaveBeenCalledTimes(1);
  });

  it('por línea: líneas, proveedores y la grilla de la factura (la de la orden)', async () => {
    await con(http().get('/api/web/compras/facturas/lineas-proveedor?q=lac'), LECTOR).expect(200, [
      { id: 234, nombre: 'Lácteos' },
    ]);
    expect(porLinea.buscarLineas).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      'lac',
      expect.any(Function),
    );
    await con(
      http().get('/api/web/compras/facturas/lineas-proveedor/234/proveedores'),
      LECTOR,
    ).expect(200);
    expect(porLinea.proveedores).toHaveBeenCalledWith(expect.anything(), 234, expect.any(Function));
    await con(http().get('/api/web/compras/facturas/82/pedido-linea'), LECTOR).expect(200, {
      idProveedor: 136,
      filas: [],
    });
    await con(http().get('/api/web/compras/facturas/82/pedido-linea/producto/15'), LECTOR).expect(
      200,
    );
    expect(porLinea.producto).toHaveBeenCalledWith(expect.anything(), 82, 15, expect.any(Function));
    const cuerpo = { lineas: [{ idProducto: 15, cantidad: '4', precioNegociado: '5000' }] };
    await con(http().put('/api/web/compras/facturas/82/pedido-linea'), LECTOR)
      .send(cuerpo)
      .expect(200, { agregadas: 1, cambiadas: 0, quitadas: 0, tarifasNuevas: 0 });
    expect(porLinea.guardar).toHaveBeenCalledWith(
      expect.anything(),
      82,
      cuerpo,
      expect.any(Function),
    );
    // La ruta de la línea no la captura :id.
    expect(facturas.ficha).not.toHaveBeenCalledWith(expect.anything(), 'lineas-proveedor');
    await con(http().put('/api/web/compras/facturas/82/pedido-linea'), SIN)
      .send(cuerpo)
      .expect(403);
    expect(porLinea.guardar).toHaveBeenCalledTimes(1);
  });

  it('pagar con egreso: opciones del proveedor y registrar (la ruta no la captura :id)', async () => {
    await con(http().get('/api/web/compras/facturas/pago/opciones?proveedor=139'), LECTOR).expect(
      200,
      { facturas: [], cuentas: [], motivo: null, hoy: '2026-12-05' },
    );
    expect(egresos.opciones).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      139,
      expect.any(Function),
    );
    await con(http().get('/api/web/compras/facturas/pago/opciones?proveedor=x'), LECTOR).expect(
      400,
    );
    const cuerpo = {
      idProveedor: 139,
      facturas: [{ id: 52, valor: '100' }],
      medios: [{ idCuenta: 5, valor: '100' }],
      fecha: '2026-12-05',
    };
    await con(http().post('/api/web/compras/facturas/pago'), LECTOR)
      .send(cuerpo)
      .expect(200, { idEgreso: 200, ref: 'CE1226-0000100', pagadas: [52] });
    expect(egresos.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      cuerpo,
      expect.any(Function),
    );
    await con(http().post('/api/web/compras/facturas/pago'), SIN).send(cuerpo).expect(403);
    expect(egresos.registrar).toHaveBeenCalledTimes(1);
  });

  it('anular egreso: POST con el id del egreso y permiso', async () => {
    await con(http().post('/api/web/compras/facturas/egresos/200/anular'), LECTOR).expect(200, {
      idEgreso: 200,
      ref: 'CE1226-0000100',
      reabiertas: [52],
      mensaje: 'Registro anulado correctamente.',
    });
    expect(egresos.anular).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      200,
      expect.any(Function),
    );
    await con(http().post('/api/web/compras/facturas/egresos/x/anular'), LECTOR).expect(400);
    await con(http().post('/api/web/compras/facturas/egresos/200/anular'), SIN).expect(403);
    expect(egresos.anular).toHaveBeenCalledTimes(1);
  });

  it('descuento por pronto pago: GET con factura y descuento (la ruta no la captura :id)', async () => {
    await con(
      http().get('/api/web/compras/facturas/pago/descuento?factura=52&descuento=100'),
      LECTOR,
    ).expect(200, { ajuste: '116.5', valor: '1048.5', lineas: [] });
    expect(egresos.calcularDescuento).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      52,
      '100',
      expect.any(Function),
    );
    await con(http().get('/api/web/compras/facturas/pago/descuento?factura=x'), LECTOR).expect(400);
  });
  it('documento soporte: PDF en línea, correo preparado y encolado con el permiso de la sesión', async () => {
    const pdf = await con(http().get('/api/web/compras/facturas/12/pdf-soporte'), LECTOR).expect(
      200,
    );
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toBe("inline; filename*=UTF-8''DS%2012.pdf");
    await con(http().get('/api/web/compras/facturas/12/correo?plantilla=3'), LECTOR)
      .expect(200)
      .expect({ para: ['p@x.co'], asunto: 'Documento soporte DS12' });
    expect(pdfSoporte.prepararCorreo).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      12,
      expect.any(Function),
      3,
    );
    await con(http().post('/api/web/compras/facturas/12/correo'), LECTOR)
      .send({ para: ['p@x.co'] })
      .expect(200)
      .expect({ id: 9, remitente: 'compras@x.co', mensaje: 'En cola' });
    expect(pdfSoporte.enviarCorreo).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      12,
      { para: ['p@x.co'] },
      expect.any(Function),
    );
    await con(http().get('/api/web/compras/facturas/12/pdf-soporte'), SIN).expect(403);
  });
});
