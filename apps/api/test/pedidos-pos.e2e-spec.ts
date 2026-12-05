import type { NestExpressApplication } from '@nestjs/platform-express';
import { TransaccionesLegado } from '@erp/database';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Reloj } from '@erp/shared';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { PermisosRepositorio } from '../../../libs/domain/src/auth/permisos.repositorio.js';
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { CotizacionesRepositorio } from '../../../libs/domain/src/facturacion/cotizaciones.repositorio.js';
import { DomiciliosRepositorio } from '../../../libs/domain/src/facturacion/domicilios.repositorio.js';
import { TransaccionesDatafonoRepositorio } from '../../../libs/domain/src/facturacion/transacciones-datafono.repositorio.js';
import { BoletosRepositorio } from '../../../libs/domain/src/sorteos/boletos.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const BASE = '/api/api.php/integrospos';
const API_KEY = 'ApiKeySupervisor';
const API_KEY_SIN_BACKEND = 'ApiKeyCajero';
const usuario = (id: number): UsuarioAutenticado => ({
  id,
  login: `u${id}`,
  nombre: 'U',
  admin: false,
  entity: 1,
});

const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) => {
    if (apiKeys.includes(cifrarApiKeyDolibarr(API_KEY, 'clave-de-prueba'))) return usuario(1);
    if (apiKeys.includes(cifrarApiKeyDolibarr(API_KEY_SIN_BACKEND, 'clave-de-prueba'))) {
      return usuario(2);
    }
    return null;
  }),
  activoPorPin: vi.fn(async (pin: string) =>
    pin === '1234' ? { id: 7, login: 'sup', nombre: 'Ana', apellido: 'Gómez ' } : null,
  ),
  nombresPorIds: vi.fn(async (ids: number[]) =>
    ids.map((id) => ({ id, login: `u${id}`, nombre: `N${id}`, apellido: `A${id}` })),
  ),
};
// S10: 4 intentos fallidos de PIN por cajero, 10 minutos de bloqueo.
const constantesFalso = {
  porNombres: vi.fn(async () => [
    { nombre: 'INTEGROSPOS_PIN_MAX_INTENTOS', entidad: 1, valor: '4' },
    { nombre: 'INTEGROSPOS_PIN_MINUTOS_BLOQUEO', entidad: 1, valor: '10' },
  ]),
};
const permisosFalso = {
  directos: vi.fn(async (id: number) => (id === 1 ? [{ perms: 'backend', subperms: 'read' }] : [])),
  porGrupos: vi.fn(async () => []),
};
const transaccionesFalso = {
  ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')),
  ejecutarConBloqueo: vi.fn(async (_n: string, fn: (tx: unknown) => unknown) => fn('TX')),
  conBloqueo: vi.fn(async (_n: string, fn: (db: unknown) => unknown) => fn('DB')),
};
const domiciliosFalso = {
  contar: vi.fn(async () => 1),
  listar: vi.fn(async () => [
    {
      rowid: 3,
      fkFacture: 10,
      direccionEntrega: 'Calle 1',
      telefonoEntrega: '300',
      detalleEntrega: '',
      numeroBolsas: 2,
      fkTipoDomicilio: 0,
      estado: 1,
      fkDomiciliario: 9,
      fechaAsignacion: '2026-11-29 10:00:00',
      fechaEntrega: null,
      comentario: null,
      auditoria: '{"a": 1}',
      ref: 'POS100',
      datec: '2026-11-29 09:00:00',
      totalTtc: 50000,
      idVendedor: 5,
    },
  ]),
  facturaExiste: vi.fn(async (id: number) => id === 10),
  deFacturaParaActualizar: vi.fn(
    async (): Promise<{ rowid: number; estado: number } | null> => null,
  ),
  crear: vi.fn(async () => undefined),
  actualizar: vi.fn(async () => undefined),
};
const datafonoFalso = {
  existente: vi.fn(async (): Promise<{ rowid: number; fkFacture: number | null } | null> => null),
  idFacturaPorRef: vi.fn(async (ref: string) => (ref === 'POS8588' ? 8588 : null)),
  idFacturaPorRefLocal: vi.fn(async () => null),
  crear: vi.fn(async () => 44),
};
const cotizacionesFalso = {
  ref: vi.fn(async (id: number) => (id === 1 ? '(PROV1)' : id === 2 ? 'FA001' : null)),
  guardarEnPedido: vi.fn(async () => undefined),
};
const boletosFalso = {
  codigosExistentes: vi.fn(async (): Promise<string[]> => []),
  crear: vi.fn(async () => 100),
};
const reloj = { ahora: () => new Date(2026, 10, 29, 15, 30, 0) };

describe('contrato apipos: domicilios, datáfono, pedidos, autorización y boletos', () => {
  let app: NestExpressApplication;
  const post = (ruta: string, cuerpo: object = {}, apiKey = API_KEY) =>
    request(app.getHttpServer()).post(`${BASE}/${ruta}`).set('DOLAPIKEY', apiKey).send(cuerpo);

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [PermisosRepositorio, permisosFalso],
        [TransaccionesLegado, transaccionesFalso],
        [DomiciliosRepositorio, domiciliosFalso],
        [TransaccionesDatafonoRepositorio, datafonoFalso],
        [CotizacionesRepositorio, cotizacionesFalso],
        [BoletosRepositorio, boletosFalso],
        [ConstantesRepositorio, constantesFalso],
        [Reloj, reloj],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => vi.clearAllMocks());

  describe('pos/autorizacion', () => {
    it('sin permiso backend → 409', async () => {
      const res = await post('pos/autorizacion', { pin: '1234' }, API_KEY_SIN_BACKEND).expect(409);
      expect(res.body.message).toBe('Este usuario no tiene permisos para esta acción.');
    });

    it('PIN de otro usuario → status 0 con su nombre', async () => {
      await post('pos/autorizacion', { pin: '1234', user: 3 })
        .expect(200)
        .expect({ message: 'Pin valido', nombre: 'Ana Gómez', status: 0 });
    });

    it('PIN del mismo usuario (también como texto) → status 1', async () => {
      await post('pos/autorizacion', { pin: '1234', user: '7' })
        .expect(200)
        .expect({ message: 'Pin valido para este usuario', status: 1 });
    });

    it('PIN inexistente → 409; con bandera → status 1', async () => {
      const res = await post('pos/autorizacion', { pin: '9999' }).expect(409);
      expect(res.body.message).toBe('Pin no autorizado');
      await post('pos/autorizacion', { pin: '9999', bandera: 1 })
        .expect(200)
        .expect({ message: 'Pin no encontrado', status: 1 });
    });

    it('corrige apipos: un PIN vacío no se busca (no autoriza con un pin_admin en blanco)', async () => {
      await post('pos/autorizacion', { pin: '' }).expect(409);
      expect(usuariosFalso.activoPorPin).not.toHaveBeenCalled();
    });

    it('corrige S10: agotados los intentos configurados → 429 sin buscar el PIN', async () => {
      // Van 3 fallos en los casos anteriores; el 4.º bloquea.
      await post('pos/autorizacion', { pin: '9999' }).expect(409);
      usuariosFalso.activoPorPin.mockClear();
      const res = await post('pos/autorizacion', { pin: '1234', user: 3 }).expect(429);
      expect(res.body.message).toBe(
        'Demasiados intentos de PIN fallidos. Intente de nuevo en 10 minutos.',
      );
      expect(usuariosFalso.activoPorPin).not.toHaveBeenCalled();
    });
  });

  describe('pos/ticket/domicilio', () => {
    const datos = {
      fk_facture: 10,
      domiDireccion: 'Calle 1',
      domiTelefono: '300',
      domiBolsas: '2',
    };

    it('valida los campos con los textos de apipos (401)', async () => {
      const casos: [object, string][] = [
        [{ ...datos, domiDireccion: '' }, 'La dirección del pedido es obligatoria.'],
        [{ ...datos, domiTelefono: null }, 'El teléfono de contacto es obligatorio.'],
        [{ ...datos, domiBolsas: '' }, 'La cantidad de bolsas es obligatoria.'],
        [{ ...datos, domiBolsas: 'dos' }, 'La cantidad de bolsas debe ser un valor numérico.'],
      ];
      for (const [cuerpo, mensaje] of casos) {
        const res = await post('pos/ticket/domicilio', cuerpo).expect(401);
        expect(res.body.message).toBe(mensaje);
      }
    });

    it('corrige apipos: la factura debe existir', async () => {
      const res = await post('pos/ticket/domicilio', { ...datos, fk_facture: 99 }).expect(401);
      expect(res.body.message).toBe('No existe una factura con ese ID.');
      expect(domiciliosFalso.crear).not.toHaveBeenCalled();
    });

    it('crea el domicilio con candado por factura', async () => {
      await post('pos/ticket/domicilio', { ...datos, domiTipo: '3' })
        .expect(200)
        .expect({ message: 'Domicilio confirmado', status: 0 });
      expect(transaccionesFalso.ejecutarConBloqueo).toHaveBeenCalledWith(
        'domicilio:10',
        expect.any(Function),
      );
      expect(domiciliosFalso.crear).toHaveBeenCalledWith('TX', 10, {
        direccionEntrega: 'Calle 1',
        telefonoEntrega: '300',
        detalleEntrega: '',
        numeroBolsas: 2,
        fkTipoDomicilio: 3,
      });
    });

    it('un domicilio ya asignado no se edita', async () => {
      domiciliosFalso.deFacturaParaActualizar.mockResolvedValueOnce({ rowid: 3, estado: 1 });
      const res = await post('pos/ticket/domicilio', datos).expect(401);
      expect(res.body.message).toBe('No se puede editar un domicilio asignado o entregado.');
    });

    it('uno sin asignar se actualiza', async () => {
      domiciliosFalso.deFacturaParaActualizar.mockResolvedValueOnce({ rowid: 3, estado: 0 });
      await post('pos/ticket/domicilio', datos).expect(200);
      expect(domiciliosFalso.actualizar).toHaveBeenCalledWith('TX', 3, expect.any(Object));
    });
  });

  describe('domicilios/getDomiciliosPos', () => {
    it('responde rowData con total_ttc como float de PHP (json_encode) y los nombres', async () => {
      const res = await post('domicilios/getDomiciliosPos', { skip: 0, take: 10 }).expect(200);
      expect(res.text).toContain('"total_ttc":50000');
      expect(res.body).toEqual({
        rowData: [
          {
            rowid: 3,
            fk_facture: 10,
            direccion_entrega: 'Calle 1',
            telefono_entrega: '300',
            detalle_entrega: '',
            numero_bolsas: 2,
            fk_tipo_domicilio: null,
            estado: 1,
            fk_domiciliario: 9,
            fecha_asignacion: '2026-11-29 10:00:00',
            fecha_entrega: null,
            comentario: null,
            auditoria: '{"a": 1}',
            ref: 'POS100',
            datec: '2026-11-29 09:00:00',
            total_ttc: 50000,
            idVendedor: 5,
            nomVendedor: 'N5 A5',
            nomDomiciliario: 'N9 A9',
          },
        ],
        rowCount: 1,
      });
    });

    it('traduce filtros Syncfusion (lista blanca), fechas, domiciliario y orden', async () => {
      await post('domicilios/getDomiciliosPos', {
        where: [
          { field: 'estado', operator: 'equal', value: 1 },
          { field: 'direccion_entrega; DROP', operator: 'equal', value: 1 },
          {
            predicates: [
              { field: 'fecha_asignacion', operator: 'greaterthan', value: '2026-11-01T05:00:00Z' },
            ],
          },
        ],
        sorted: [{ name: 'numero_bolsas', direction: 'descending' }],
        date_valid_ini: '2026-11-01',
        date_valid: '2026-11-30',
        domiciliario: 'T',
        skip: 20,
        take: 10,
      }).expect(200);
      expect(domiciliosFalso.listar).toHaveBeenCalledWith(
        {
          predicados: [
            { campo: 'estado', operador: 'equal', valor: 1 },
            {
              grupo: [{ campo: 'fecha_asignacion', operador: 'greaterthan', valor: '2026-11-01' }],
            },
          ],
          rangoFactura: { desde: '2026-11-01 00:00:00', hasta: '2026-12-01 00:00:00' },
          domiciliario: 'T',
        },
        { campo: 'numero_bolsas', descendente: true },
        { saltar: 20, tomar: 10 },
      );
    });

    it('corrige apipos: una fecha inválida no compara texto, no da resultados', async () => {
      await post('domicilios/getDomiciliosPos', {
        date_valid_ini: 'ayer',
        date_valid: '2026-11-30',
      });
      expect(domiciliosFalso.contar).toHaveBeenCalledWith(
        expect.objectContaining({ rangoFactura: null }),
      );
    });
  });

  describe('pos/registrarTransaccion', () => {
    it('sin numero_local → 401', async () => {
      const res = await post('pos/registrarTransaccion', {}).expect(401);
      expect(res.body.message).toBe("El campo 'numero_local' es obligatorio.");
    });

    it('fecha inválida → 401', async () => {
      const res = await post('pos/registrarTransaccion', {
        numero_local: 'L-1',
        fecha_registro: 'no es fecha',
      }).expect(401);
      expect(res.body.message).toBe("El campo 'fecha_registro' no es una fecha valida.");
    });

    it('registra (201) con la factura por ref y la fecha UTC en hora local', async () => {
      await post('pos/registrarTransaccion', {
        id_local: '12',
        numero_local: ' 3-250926-0015 ',
        ref_factura: 'POS8588',
        fk_caja_local: 3,
        fk_soc: '1234',
        monto: 150000,
        aprobado: 'true',
        mensaje: 'Pago aprobado',
        respuesta_json: { codigo: '00', texto: 'Aprobada' },
        fecha_registro: '2026-09-25T16:20:48Z',
      })
        .expect(201)
        .expect({ ok: true, id: 12, rowid: 44, fk_facture: 8588 });
      expect(transaccionesFalso.conBloqueo).toHaveBeenCalledWith(
        'datafono:3-250926-0015:12',
        expect.any(Function),
      );
      expect(datafonoFalso.crear).toHaveBeenCalledWith('DB', {
        idLocal: 12,
        fkFacture: 8588,
        refLocal: '3-250926-0015',
        refFactura: 'POS8588',
        fkSoc: 1234,
        fkCajaLocal: '3',
        monto: '150000',
        mensaje: 'Pago aprobado',
        responseDatafono: '{"codigo":"00","texto":"Aprobada"}',
        fechaRegistro: '2026-09-25 11:20:48',
        aprobado: 1,
      });
    });

    it('reenvío del mismo (numero_local, id_local) → la transacción existente', async () => {
      datafonoFalso.existente.mockResolvedValueOnce({ rowid: 9, fkFacture: null });
      await post('pos/registrarTransaccion', { id_local: 12, numero_local: 'L-1' })
        .expect(201)
        .expect({ ok: true, id: 12, rowid: 9, fk_facture: null });
      expect(datafonoFalso.crear).not.toHaveBeenCalled();
    });

    it('sin id_local no hay idempotencia: crea con la hora actual', async () => {
      await post('pos/registrarTransaccion', { numero_local: 'L-2' })
        .expect(201)
        .expect({ ok: true, id: null, rowid: 44, fk_facture: null });
      expect(datafonoFalso.crear).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({ fechaRegistro: '2026-11-29 15:30:00', mensaje: '', aprobado: 0 }),
      );
    });

    it('corrige apipos: un monto no numérico → 401 (antes 500 de MySQL)', async () => {
      const res = await post('pos/registrarTransaccion', {
        numero_local: 'L-3',
        monto: 'abc',
      }).expect(401);
      expect(res.body.message).toBe("El campo 'monto' debe ser numérico.");
    });
  });

  describe('facturepos/actualizarEnPedido', () => {
    it('valida idFactura, existencia y que sea borrador', async () => {
      const casos: [object, string][] = [
        [{}, "El campo 'idFactura' es obligatorio."],
        [{ idFactura: 50 }, 'No existe una factura con ese ID.'],
        [
          { idFactura: 2 },
          'Solo se puede marcar en_pedido sobre cotizaciones/borradores (ref "(PROVxxx)").',
        ],
      ];
      for (const [cuerpo, mensaje] of casos) {
        const res = await post('facturepos/actualizarEnPedido', cuerpo).expect(401);
        expect(res.body.message).toBe(mensaje);
      }
    });

    it('en_pedido ausente marca (1); false desmarca (null)', async () => {
      await post('facturepos/actualizarEnPedido', { idFactura: '1' })
        .expect(200)
        .expect({ ok: true, idFactura: 1, en_pedido: 1 });
      await post('facturepos/actualizarEnPedido', { idFactura: 1, en_pedido: false })
        .expect(200)
        .expect({ ok: true, idFactura: 1, en_pedido: null });
      expect(cotizacionesFalso.guardarEnPedido).toHaveBeenLastCalledWith('TX', 1, null);
    });
  });

  describe('sorteos/insertarBoletosDirecto', () => {
    const ruta = 'sorteos/insertarBoletosDirecto';
    const boleto = { fk_sorteo: 1, codigo: 'POS1-123-001', numero_boleto: 1, valor_compra: 50000 };

    it('validaciones → 200 con status 1', async () => {
      await post(ruta, {}).expect(200).expect({
        status: 1,
        message: 'El array boletos es obligatorio y no puede estar vacío',
      });
      await post(ruta, { boletos: [boleto, { codigo: 'X' }] })
        .expect(200)
        .expect({ status: 1, message: 'Boleto #2: fk_sorteo es obligatorio' });
      await post(ruta, { boletos: [{ fk_sorteo: 1 }] })
        .expect(200)
        .expect({ status: 1, message: 'Boleto #1: codigo es obligatorio' });
    });

    it('duplicados en el payload o en la base → 409 { error }', async () => {
      await post(ruta, { boletos: [boleto, boleto] })
        .expect(409)
        .expect({ error: 'Códigos duplicados dentro del payload: POS1-123-001' });
      boletosFalso.codigosExistentes.mockResolvedValueOnce(['POS1-123-001']);
      await post(ruta, { boletos: [boleto] })
        .expect(409)
        .expect({
          error: 'Los siguientes códigos ya existen en la base de datos: POS1-123-001',
        });
    });

    it('inserta todos en una transacción', async () => {
      await post(ruta, { boletos: [{ ...boleto, estado: 7 }] })
        .expect(200)
        .expect({
          status: 0,
          message: 'Se insertaron 1 boleto(s) correctamente',
          boletos: [
            { rowid: 100, fk_sorteo: 1, numero_boleto: 1, codigo: 'POS1-123-001', estado: 0 },
          ],
        });
      expect(boletosFalso.crear).toHaveBeenCalledWith('TX', {
        fkSorteo: 1,
        fkCliente: null,
        fkFactura: null,
        refFactura: '',
        fkVendedor: null,
        valorCompra: 50000,
        numeroBoleto: 1,
        codigo: 'POS1-123-001',
        codigoSeguridad: null,
        estado: 0,
        fechaRegistro: '2026-11-29',
      });
    });

    it('carrera con el índice único → 409; otro error → status 1 sin el texto de MySQL', async () => {
      boletosFalso.crear.mockRejectedValueOnce(
        Object.assign(new Error('Failed query: insert ... params: secreto'), {
          cause: { errno: 1062, code: 'ER_DUP_ENTRY' },
        }),
      );
      await post(ruta, { boletos: [boleto] })
        .expect(409)
        .expect({ error: 'Código duplicado detectado en la inserción: "POS1-123-001"' });
      boletosFalso.crear.mockRejectedValueOnce(
        Object.assign(new Error('Failed query: insert ... params: secreto'), {
          cause: { code: 'ER_DATA_TOO_LONG' },
        }),
      );
      const res = await post(ruta, { boletos: [boleto] }).expect(200);
      expect(res.body).toEqual({
        status: 1,
        message: 'Error al insertar boleto con código "POS1-123-001".',
      });
    });
  });
});
