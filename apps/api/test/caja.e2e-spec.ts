import type { NestExpressApplication } from '@nestjs/platform-express';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { TransaccionesLegado } from '@erp/database';
import { Reloj } from '@erp/shared';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { AlmacenesRepositorio } from '../../../libs/domain/src/inventario/almacenes.repositorio.js';
import { AperturasRepositorio } from '../../../libs/domain/src/pos/aperturas.repositorio.js';
import { MovimientosCajaRepositorio } from '../../../libs/domain/src/pos/movimientos-caja.repositorio.js';
import { ProductosRepositorio } from '../../../libs/domain/src/productos/productos.repositorio.js';
import { TercerosRepositorio } from '../../../libs/domain/src/terceros/terceros.repositorio.js';
import { FacturasPosRepositorio } from '../../../libs/domain/src/facturacion/facturas-pos.repositorio.js';
import { TerminalesRepositorio } from '../../../libs/domain/src/pos/terminales.repositorio.js';
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { DocumentosCajaRepositorio } from '../../../libs/domain/src/pos/documentos-caja.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const RUTA = '/api/api.php/integrospos/cashcontrol/cajasHoy';
const API_KEY = 'ApiKeyCajero';
const USUARIO: UsuarioAutenticado = {
  id: 5,
  login: 'cajero',
  nombre: 'C',
  admin: false,
  entity: 1,
};

const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) =>
    apiKeys.includes(cifrarApiKeyDolibarr(API_KEY, 'clave-de-prueba')) ? USUARIO : null,
  ),
  nombresPorIds: vi.fn(async () => [{ id: 5, nombre: 'Cajero', apellido: 'Uno' }]),
};
const constantesFalso = {
  porNombres: vi.fn(async () => [
    { nombre: 'MAIN_INFO_SOCIETE_NOM', entidad: 1, valor: 'Mercaboy SAS' },
  ]),
};
const aperturasFalso = {
  deUsuarioEntre: vi.fn(async () => [
    {
      id: 10,
      refLocal: 'CAJA-LOCAL-001',
      fechaApertura: '2026-11-29 08:00:00',
      fechaCierre: null,
      estado: 1,
      idAlmacen: 7,
      turno: 'Mañana',
      dispositivoApertura: 'DEVICE-01',
    },
  ]),
  sucursalesDeAlmacen: vi.fn(async () => [3]),
  abiertaDeUsuario: vi.fn(async (idUsuario: number) =>
    idUsuario === 5
      ? {
          id: 10,
          refLocal: 'CAJA-LOCAL-001',
          fechaApertura: '2026-11-29 08:00:00',
          base: 100000,
          idAlmacen: 7,
          turno: 'Mañana',
          dispositivoApertura: 'DEVICE-01',
          observacion: null,
        }
      : null,
  ),
  completaPorRefLocal: vi.fn(async (_tx: unknown, ref: string) =>
    ref === 'CAJA-LOCAL-001'
      ? {
          id: 10,
          idUsuario: 5,
          fechaApertura: '2026-11-29 08:00:00',
          base: 100000,
          estado: 1,
          refLocal: 'CAJA-LOCAL-001',
          idAlmacen: 7,
          idTurno: null,
          observacion: null,
        }
      : null,
  ),
  fechaDeAbierta: vi.fn(async () => null),
  insertar: vi.fn(async () => 88),
  guardarObservacion: vi.fn(async () => undefined),
  cerrar: vi.fn(async () => undefined),
  paraInforme: vi.fn(async () => ({
    id: 10,
    idUsuario: 5,
    estado: 2,
    fechaApertura: '2026-11-29 08:00:00',
    fechaCierre: '2026-11-29 20:00:00',
    base: 100000,
    totalVentas: 0,
    ventasMedios: '[]',
    montoContadoCajero: '0.30',
    datos: null,
    dispositivoApertura: 'DEVICE-01',
    dispositivoCierre: 'DEVICE-01',
    observacion: null,
    idAlmacen: 7,
    idTurno: null,
    turno: 'Mañana',
  })),
  porRefLocal: vi.fn(async (ref: string) =>
    ref === 'CAJA-LOCAL-001' ? { id: 10, idUsuario: 5 } : null,
  ),
};
const movimientosFalso = {
  totalesPorTipo: vi.fn(async () => []),
  deApertura: vi.fn(async () => []),
  buscar: vi.fn(async () => [
    {
      id: 1,
      ref: 'ES1126-0000001',
      monto: 50000,
      tipo: 2,
      fecha: '2026-11-29 10:00:00',
      descripcion: 'Retiro de caja',
      refLocal: 'ES-LOCAL-0001',
      idCliente: 20,
      idProducto: null,
      metodosPago: '{"2":{"metodo":"EFECTIVO","valor":50000}}',
      refLocalApertura: 'CAJA-LOCAL-001',
    },
  ]),
};
const tercerosFalso = { nombresPorIds: vi.fn(async () => [{ id: 20, nombre: 'Cliente Uno' }]) };
const terminalesFalso = {
  ultimaTerminalDeUsuario: vi.fn(async () => 3),
  terminalDeUsuario: vi.fn(async () => null),
  aperturaRelevante: vi.fn(async () => null),
};
const facturasFalso = {
  deApertura: vi.fn(async () => [
    {
      id: 1,
      ref: 'POS-1',
      tipo: 0,
      total: '0.1',
      fechaValidacion: '2026-11-29',
      metodoPago: '[{"idMetodo":1,"valor":0.1}]',
      regreso: 0,
      tipoFac: '2',
    },
    {
      id: 2,
      ref: 'POS-2',
      tipo: 0,
      total: '0.2',
      fechaValidacion: '2026-11-29',
      metodoPago: '[{"idMetodo":1,"valor":0.2}]',
      regreso: 0,
      tipoFac: '2',
    },
  ]),
  cuentasAbiertas: vi.fn(async () => [{ id: 1, nombre: 'Efectivo' }]),
  todasLasCuentas: vi.fn(async () => [{ id: 1, nombre: 'Efectivo' }]),
};
const transaccionesFalso = {
  conBloqueo: vi.fn(async (_n: string, fn: (db: unknown) => unknown) => fn('DB')),
  ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')),
  ejecutarConBloqueo: vi.fn(async (_n: string, fn: (tx: unknown) => unknown) => fn('TX')),
};
const documentosFalso = {
  crearEntradaSalida: vi.fn(async () => ({
    id: 9,
    ref: 'ES1126-0000009',
    status: 0,
    message: 'Registro creado correctamente',
  })),
  crearReciboCaja: vi.fn(async () => ({ status: 0, message: 'Factura ya pagada' })),
  reciboPorRefLocal: vi.fn(async () => null),
  respaldarEntradaSalida: vi.fn(async () => undefined),
};
const productosFalso = { etiquetasPorIds: vi.fn(async () => []) };
const almacenesFalso = {
  refsPorIds: vi.fn(async (ids: number[]) =>
    ids.map((id) => ({ id, ref: id === 7 ? 'BODEGA-NORTE' : 'SUCURSAL-NORTE' })),
  ),
};

describe('contrato apipos: cashcontrol (apertura y cierre de caja)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [AperturasRepositorio, aperturasFalso],
        [AlmacenesRepositorio, almacenesFalso],
        [MovimientosCajaRepositorio, movimientosFalso],
        [TercerosRepositorio, tercerosFalso],
        [ProductosRepositorio, productosFalso],
        [TerminalesRepositorio, terminalesFalso],
        [FacturasPosRepositorio, facturasFalso],
        [TransaccionesLegado, transaccionesFalso],
        [ConstantesRepositorio, constantesFalso],
        [DocumentosCajaRepositorio, documentosFalso],
        [Reloj, { ahora: () => new Date('2026-11-29T15:00:00Z') }],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('sin DOLAPIKEY → 401 { message: "Unauthenticated." }', async () => {
    const res = await request(app.getHttpServer()).post(RUTA).send({ fk_user: 5 }).expect(401);
    expect(res.body).toEqual({ message: 'Unauthenticated.', requestId: expect.any(String) });
  });

  it.each([[{}], [{ fk_user: '' }], [{ fk_user: 0 }]])(
    'sin fk_user (%j) → 400 { error }',
    async (cuerpo) => {
      const res = await request(app.getHttpServer())
        .post(RUTA)
        .set('DOLAPIKEY', API_KEY)
        .send(cuerpo)
        .expect(400);
      expect(res.body).toEqual({
        error: 'El campo fk_user es requerido',
        requestId: expect.any(String),
      });
    },
  );

  it('200 con las aperturas de hoy (fk_user en el cuerpo o en el query)', async () => {
    const esperado = [
      {
        ref_local: 'CAJA-LOCAL-001',
        fk_apertura: 10,
        fecha_apertura: '2026-11-29 08:00:00',
        fecha_cierre: null,
        estado: 1,
        deviceid: 'DEVICE-01',
        almacen: 'BODEGA-NORTE',
        turno: 'Mañana',
        sucursal: 'SUCURSAL-NORTE',
      },
    ];
    await request(app.getHttpServer())
      .post(RUTA)
      .set('DOLAPIKEY', API_KEY)
      .send({ fk_user: 5 })
      .expect(200)
      .expect(esperado);
    await request(app.getHttpServer())
      .post(`${RUTA}?fk_user=5`)
      .set('DOLAPIKEY', API_KEY)
      .expect(200)
      .expect(esperado);
    expect(aperturasFalso.deUsuarioEntre).toHaveBeenCalledWith(
      5,
      '2026-11-29 00:00:00',
      '2026-11-30 00:00:00',
    );
  });

  it('fk_user de otro usuario → 403 (corrige S7, ADR 0008)', async () => {
    const res = await request(app.getHttpServer())
      .post(RUTA)
      .set('DOLAPIKEY', API_KEY)
      .send({ fk_user: 6 })
      .expect(403);
    expect(res.body).toEqual({
      message: 'No tiene permiso para consultar los datos de otro usuario.',
      requestId: expect.any(String),
    });
  });

  describe('POST cashcontrol/movimientos', () => {
    const MOV = '/api/api.php/integrospos/cashcontrol/movimientos';

    it('sin DOLAPIKEY → 401', async () => {
      await request(app.getHttpServer()).post(MOV).send({ byUser: 5 }).expect(401);
    });

    it('sin filtros → 400 { error }', async () => {
      const res = await request(app.getHttpServer())
        .post(MOV)
        .set('DOLAPIKEY', API_KEY)
        .send({ fk_caja_local: '   ' })
        .expect(400);
      expect(res.body).toEqual({
        error: 'Se requiere fk_caja_local o byUser',
        requestId: expect.any(String),
      });
    });

    it('caja inexistente → 404 { error }', async () => {
      const res = await request(app.getHttpServer())
        .post(MOV)
        .set('DOLAPIKEY', API_KEY)
        .send({ fk_caja_local: 'NO-EXISTE' })
        .expect(404);
      expect(res.body).toEqual({
        error: 'No se encontró la caja con ref_local: NO-EXISTE',
        requestId: expect.any(String),
      });
    });

    it('200: cuerpo escrito como json_encode de PHP', async () => {
      const res = await request(app.getHttpServer())
        .post(MOV)
        .set('DOLAPIKEY', API_KEY)
        .send({ fk_caja_local: 'CAJA-LOCAL-001', cerrado: true })
        .expect(200)
        .expect('Content-Type', /application\/json/);
      expect(res.text).toBe(
        '{"fk_caja_local":"CAJA-LOCAL-001","total":1,"movimientos":[{"id":1,' +
          '"ref":"ES1126-0000001","monto":50000,"tipo":2,"fecha":"2026-11-29 10:00:00",' +
          '"descripcion":"Retiro de caja","ref_local":"ES-LOCAL-0001","fk_client":20,' +
          '"nombre_cliente":"Cliente Uno","fk_product":null,"label_product":"",' +
          '"fk_caja_local":"CAJA-LOCAL-001","metodos_pago":{"2":{"metodo":"EFECTIVO","valor":50000}}}]}',
      );
      expect(movimientosFalso.buscar).toHaveBeenCalledWith({
        idApertura: 10,
        soloAperturasAbiertas: true,
      });
    });
  });

  describe('POST cashcontrol/getCierreCaja', () => {
    const CIERRE = '/api/api.php/integrospos/cashcontrol/getCierreCaja';

    it('sin apertura → 403 { error }', async () => {
      terminalesFalso.ultimaTerminalDeUsuario.mockClear();
      const res = await request(app.getHttpServer())
        .post(CIERRE)
        .set('DOLAPIKEY', API_KEY)
        .send({})
        .expect(403);
      expect(res.body).toEqual({
        error: 'NO SE ENCONTRÓ APERTURA DE CAJA ACTIVA',
        requestId: expect.any(String),
      });
    });

    it('200: 0.1 + 0.2 suma 0.3 exacto (corrige R4)', async () => {
      const res = await request(app.getHttpServer())
        .post(CIERRE)
        .set('DOLAPIKEY', API_KEY)
        .send({ idTerminal: 5 })
        .expect(200);
      expect(res.text).toBe(
        '{"totalVentas":0.3,"totalAperturaCaja":100000,"fechaApertura":"2026-11-29 08:00:00",' +
          '"ref_local":"CAJA-LOCAL-001","fk_apertura":10,"almacen":"BODEGA-NORTE","turno":"Mañana",' +
          '"sucursal":"SUCURSAL-NORTE","device_ape":"DEVICE-01","observacion":null,"mEfectivo":0.3,' +
          '"mTransferencia":0,"totalEntradas":0,"totalSalidas":0,' +
          '"ventasTotales":[{"idMetodo":1,"tipo":"Efectivo","valor":0.3}],' +
          '"cantidadFacturas":{"POS":{"cantidad":2,"valor":0.3},"ELECTRONICAS":{"cantidad":0,"valor":0},' +
          '"BORRADOR":{"cantidad":0,"valor":0},"NOTAS_CREDITO":{"cantidad":0,"valor":0}}}',
      );
    });
  });

  describe('POST cashcontrol/aperturaCaja y cajaObservacion', () => {
    const APERTURA = '/api/api.php/integrospos/cashcontrol/aperturaCaja';
    const OBS = '/api/api.php/integrospos/cashcontrol/cajaObservacion';

    it('apertura nueva → 200 con fk_apertura', async () => {
      const res = await request(app.getHttpServer())
        .post(APERTURA)
        .set('DOLAPIKEY', API_KEY)
        .send({ fk_user: 5, base: 100000, fecha: '2026-11-29 09:00:00', fk_caja_local: 'NUEVA' })
        .expect(200);
      expect(res.body).toEqual({
        status: 0,
        message: 'Apertura de caja registrada correctamente',
        fk_user: 5,
        fecha_apertura: '2026-11-29 09:00:00',
        base: 100000,
        estado: 1,
        ref_local: 'NUEVA',
        id_almacen: 0,
        id_turno: 0,
        fk_apertura: 88,
      });
      expect(transaccionesFalso.ejecutarConBloqueo).toHaveBeenCalledWith(
        'apertura-caja:5',
        expect.any(Function),
      );
    });

    it('reintento con el mismo fk_caja_local → 200 con la existente', async () => {
      const res = await request(app.getHttpServer())
        .post(APERTURA)
        .set('DOLAPIKEY', API_KEY)
        .send({ fk_user: 5, base: 100000, fk_caja_local: 'CAJA-LOCAL-001' })
        .expect(200);
      expect(res.body).toMatchObject({ message: 'Apertura de caja ya existe', rowid: 10 });
    });

    it('observación → 200 con el historial', async () => {
      const res = await request(app.getHttpServer())
        .post(OBS)
        .set('DOLAPIKEY', API_KEY)
        .send({ fk_caja_local: 'CAJA-LOCAL-001', observacion: 'Sobrante', device: 'PC-1' })
        .expect(200);
      expect(res.body).toEqual({
        status: 0,
        message: 'Observación registrada correctamente',
        observacion: [{ obs: 'Sobrante', fecha: expect.any(String), deviceid: 'PC-1' }],
      });
    });

    it('observación sin datos → 400 { error }', async () => {
      const res = await request(app.getHttpServer())
        .post(OBS)
        .set('DOLAPIKEY', API_KEY)
        .send({ fk_caja_local: 'CAJA-LOCAL-001' })
        .expect(400);
      expect(res.body).toEqual({
        error: 'Se requieren fk_caja_local y observacion',
        requestId: expect.any(String),
      });
    });
  });

  describe('POST cashcontrol/cierreCaja', () => {
    const CIERRE = '/api/api.php/integrospos/cashcontrol/cierreCaja';

    it('sin caja → 401 { error }', async () => {
      const res = await request(app.getHttpServer())
        .post(CIERRE)
        .set('DOLAPIKEY', API_KEY)
        .send({ fk_caja_local: 'NO-EXISTE' })
        .expect(401);
      expect(res.body).toEqual({
        error: 'No se encontró ninguna caja abierta para este usuario',
        requestId: expect.any(String),
      });
    });

    it('200 con el informe de cierre (sumas exactas)', async () => {
      const res = await request(app.getHttpServer())
        .post(CIERRE)
        .set('DOLAPIKEY', API_KEY)
        .send({ fk_caja_local: 'CAJA-LOCAL-001', cajero: 0.3, cierreCaja: { totalVentas: 0.3 } })
        .expect(200);
      expect(res.body).toMatchObject({
        status: 0,
        message: 'Cierre de caja realizado correctamente',
        error: 'Cierre de caja realizado correctamente',
        rowid: 10,
        nombreEmpresa: 'Mercaboy SAS',
        monto_contado_cajero: 0.3,
        id_almacen: 7,
        id_turno: 0,
        cierre: {
          usuario: 'Cajero Uno',
          totalVentasCalculado: 0.3,
          totalPos: 0.3,
          mEfectivo: 0.3,
          metodosPago: { Efectivo: 0.3 },
          facturasPos: [
            { ref: 'POS-1', fecha_fmt: '29/11/2026', total_ttc: 0.1, metodo: 'Efectivo' },
            { ref: 'POS-2', fecha_fmt: '29/11/2026', total_ttc: 0.2, metodo: 'Efectivo' },
          ],
        },
      });
      expect(aperturasFalso.cerrar).toHaveBeenCalledWith(
        'TX',
        10,
        expect.objectContaining({ montoContadoCajero: '0.3', totalVentas: 0 }),
      );
    });
  });

  describe('entradas/salidas y recibos de caja', () => {
    it('entradasalidas/create → 200 con la fila del procedimiento', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/api.php/integrospos/entradasalidas/create')
        .set('DOLAPIKEY', API_KEY)
        .send({ monto: 50000, tipo: 2, fk_usuario: 5, refLocal: 'ES-1' })
        .expect(200);
      expect(res.body).toEqual({
        id: 9,
        ref: 'ES1126-0000009',
        status: 0,
        message: 'Registro creado correctamente',
      });
    });

    it('entradasalidas/create con tipo inválido → 401 { message }', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/api.php/integrospos/entradasalidas/create')
        .set('DOLAPIKEY', API_KEY)
        .send({ monto: 1, tipo: 9 })
        .expect(401);
      expect(res.body.message).toBe("El campo 'tipo' debe ser 1 (entrada) o 2 (salida).");
    });

    it('crearReciboCajaPOS rechazado por el procedimiento → 400 con su fila', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/api.php/integros/contabilidad/crearReciboCajaPOS')
        .set('DOLAPIKEY', API_KEY)
        .send({
          fk_soc: 20,
          tipo: 2,
          amount: 1000,
          metodos_pago: [{ idMetodo: 1, valor: 1000 }],
          fk_user: 5,
        })
        .expect(400);
      expect(res.body).toMatchObject({ status: 0, message: 'Factura ya pagada' });
    });

    it('pos/backup/entradaSalida → 200 { ok: true }', async () => {
      await request(app.getHttpServer())
        .post('/api/api.php/integrospos/pos/backup/entradaSalida')
        .set('DOLAPIKEY', API_KEY)
        .send({ refLocal: 'ES-1', monto: 1000 })
        .expect(200)
        .expect({ ok: true });
    });
  });
});
