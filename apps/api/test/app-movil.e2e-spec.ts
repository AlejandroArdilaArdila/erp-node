import { BadRequestException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { CorreoDolibarrService } from '@erp/domain/configuracion';
import { CorreoService } from '@erp/domain/correo';
import { Reloj } from '@erp/shared';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { ConfiguracionUsuarioRepositorio } from '../../../libs/domain/src/auth/configuracion-usuario.repositorio.js';
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { ConfiguracionApkRepositorio } from '../../../libs/domain/src/configuracion/configuracion-apk.repositorio.js';
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { FacturasPosRepositorio } from '../../../libs/domain/src/facturacion/facturas-pos.repositorio.js';
import { AccesosProveedorRepositorio } from '../../../libs/domain/src/terceros/accesos-proveedor.repositorio.js';
import { ClientesCompletosRepositorio } from '../../../libs/domain/src/terceros/clientes-completos.repositorio.js';
import { TercerosRepositorio } from '../../../libs/domain/src/terceros/terceros.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const VENDEDOR: UsuarioAutenticado = { id: 3, login: 'v', nombre: 'V', admin: false, entity: 1 };
const ADMIN: UsuarioAutenticado = { id: 4, login: 'a', nombre: 'A', admin: true, entity: 1 };
const cifrada = (k: string) => cifrarApiKeyDolibarr(k, 'clave-de-prueba');

const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) =>
    apiKeys.includes(cifrada('KEY-VEND'))
      ? VENDEDOR
      : apiKeys.includes(cifrada('KEY-ADMIN'))
        ? ADMIN
        : null,
  ),
};
const accesosFalso = {
  habilitados: vi.fn(async () => [{ id: 1, idProveedor: 900, apiKey: 'KEY-PROV' }]),
};
const constantes = new Map<string, string>([
  ['APK_CATEGORIA_METODOS_PAGO', '224'],
  ['APK_EXTRA', 'uno'],
  ['PEDIDO_MOSTRAR_CARTERA', ''],
  ['MAIN_INFO_SOCIETE_NOM', 'MI EMPRESA'],
]);
const constantesFalso = {
  porNombres: vi.fn(async (nombres: string[]) =>
    nombres.flatMap((n) =>
      constantes.has(n) ? [{ nombre: n, entidad: 1, valor: constantes.get(n)! }] : [],
    ),
  ),
};
const completosFalso = {
  clientesDeAsesor: vi.fn(async () => [10]),
  clientes: vi.fn(async () => [
    {
      rowid: 10,
      nom: 'Tienda',
      name_alias: null,
      zip: '91263',
      ape: '1011',
      client: 1,
      fournisseur: 0,
      remise_client: '5.5',
      price_level: null,
      status: 1,
    },
  ]),
  ciudades: vi.fn(async () => [
    { rowid: 1, code: '91263', ciudad: 'Vieja' },
    { rowid: 2, code: '91263', ciudad: 'El Encanto' },
  ]),
  ciius: vi.fn(async () => [{ codigo: '1011', agrupacion: '101' }]),
  extrafields: vi.fn(async () => [
    {
      fk_object: 10,
      clasificacion_tributaria: 1,
      retefuente: 1,
      reteica: 0,
      reteiva: null,
      cupo_base: '100.50',
      aplica_puntos: 1,
    },
  ]),
  clasificacionesTributarias: vi.fn(async () => [{ rowid: 1, label: 'Gran contribuyente' }]),
  diasCondicionesPago: vi.fn(async () => [{ rowid: 2, nbjour: 30 }]),
  facturasVencidas: vi.fn(async () => [
    {
      rowid: 7,
      ref: 'FA7',
      fk_soc: 10,
      datef: '2026-10-01',
      date_lim_reglement: null,
      fk_cond_reglement: 2,
      total_ttc: '1000.00000000',
    },
    {
      rowid: 8,
      ref: 'FA8',
      fk_soc: 10,
      datef: '2026-10-01',
      date_lim_reglement: '2026-11-01',
      fk_cond_reglement: 0,
      total_ttc: '50.00000000',
    },
  ]),
  pagos: vi.fn(async () => [
    { fk_facture: 7, amount: '200.10000000' },
    { fk_facture: 8, amount: '49.99500000' },
  ]),
  contactos: vi.fn(async () => [
    {
      rowid: 960,
      fk_soc: 10,
      firstname: null,
      lastname: 'Gómez',
      poste: null,
      email: 'm@prueba.test',
    },
  ]),
  dniDeContactos: vi.fn(async () => [{ fk_object: 960, dni: '1020' }]),
  propuestas: vi.fn(async () => [
    {
      rowid: 1,
      ref: 'PR1',
      fk_soc: 10,
      fecha: '2026-11-20',
      fk_statut: 1,
      total_ht: '300',
      total_ttc: '357',
      fk_user_author: 3,
      estado_label: 'Ouverte',
    },
  ]),
  ordenes: vi.fn(async () => [
    {
      rowid: 2,
      ref: 'CO2',
      fk_soc: 10,
      fecha: null,
      fk_statut: 7,
      total_ht: '0',
      total_ttc: '0',
      fk_user_author: null,
    },
  ]),
  facturas: vi.fn(async () => [
    {
      rowid: 7,
      ref: 'FA7',
      fk_soc: 10,
      fecha: '2026-11-20',
      fk_statut: 1,
      total_ht: '840',
      total_ttc: '1000',
      fk_user_author: 3,
    },
  ]),
  vendedores: vi.fn(async () => [{ rowid: 3, firstname: 'Ana', lastname: 'Ruiz' }]),
};
const configUsuarioFalso = {
  usuario: vi.fn(async (id: number) => ({
    rowid: id,
    login: 'v',
    pass_crypted: '$2y$10$hash',
    api_key: 'dolcrypt:x',
    admin: id === 4 ? 1 : 0,
    firstname: 'Ana',
    lastname: null,
    pin_admin: id === 4 ? null : '0457',
  })),
  catalogo: vi.fn(async () => [
    { perms: 'lire', subperms: null },
    { perms: 'creer', subperms: null },
  ]),
  otorgados: vi.fn(async () => [{ perms: 'lire', subperms: null }]),
};
const apkFalso = {
  nombresConstantes: vi.fn(async () => ['APK_EXTRA']),
  hijasDe: vi.fn(async (ids: number[]) => (ids.includes(224) ? [225] : [])),
  cuentasDeCategorias: vi.fn(async () => [
    { rowid: 3, ref: 'LIQ', label: 'Efectivo', medio_pago_dian: null },
  ]),
  almacenesActivos: vi.fn(async () => [{ rowid: 1, ref: 'PRINCIPAL' }]),
};
const correoFalso = {
  remitente: vi.fn(async () => 'ventas@prueba.test'),
  enviar: vi.fn(async (_m: Record<string, unknown>) => undefined),
  archivoDeDocumentos: vi.fn(async (ruta: string) =>
    ruta === 'facture/FA7/FA7.pdf' ? Buffer.from('%PDF-1.4') : null,
  ),
};
/** Módulo de correo: sin cuenta, el mensaje sale por el correo del ERP clásico (como antes). */
const colaFalsa = {
  alEncolar: vi.fn(),
  listos: vi.fn(async () => []),
  hayCuenta: vi.fn(async () => false),
  encolar: vi.fn(async (_m: Record<string, unknown>) => ({
    id: 1,
    remitente: 'avisos@prueba.test',
    mensaje: 'En cola',
  })),
};
const tercerosFalso = {
  paraMensaje: vi.fn(async (id: number) =>
    id === 10 ? { nombre: 'Tienda', email: 'tienda@prueba.test' } : null,
  ),
  correosDeCliente: vi.fn(async () => ['tienda@prueba.test', 'Compras@Prueba.test']),
};
const facturasFalso = {
  refYCliente: vi.fn(async (id: number) =>
    id === 7 ? { ref: 'FA7', idCliente: 10 } : { ref: 'FA9', idCliente: 99 },
  ),
};

describe('contrato apipos: clientesCompletos, configuracionUsuario y enviarMensajePedido', () => {
  let app: NestExpressApplication;
  const fetchFalso = vi.fn(async () => new Response('{}'));
  const get = (ruta: string, clave?: string) => {
    const r = request(app.getHttpServer()).get(`/api/api.php/integrosone/${ruta}`);
    return clave ? r.set('DOLAPIKEY', clave) : r;
  };
  const mensaje = (cuerpo: object, clave = 'KEY-VEND') =>
    request(app.getHttpServer())
      .post('/api/api.php/integrosapk/app/enviarMensajePedido')
      .set('DOLAPIKEY', clave)
      .send(cuerpo);

  beforeAll(async () => {
    vi.stubGlobal('fetch', fetchFalso);
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [AccesosProveedorRepositorio, accesosFalso],
        [ConstantesRepositorio, constantesFalso],
        [ClientesCompletosRepositorio, completosFalso],
        [ConfiguracionUsuarioRepositorio, configUsuarioFalso],
        [ConfiguracionApkRepositorio, apkFalso],
        [CorreoDolibarrService, correoFalso],
        [CorreoService, colaFalsa],
        [TercerosRepositorio, tercerosFalso],
        [FacturasPosRepositorio, facturasFalso],
        [Reloj, { ahora: () => new Date(2026, 10, 29, 20, 30, 0) }],
      ],
    });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await app.close();
  });

  beforeEach(() => vi.clearAllMocks());

  it('sin DOLAPIKEY o con una desconocida → 401 Unauthenticated.', async () => {
    for (const r of [
      await get('app/clientesCompletos'),
      await get('configuracionUsuario', 'MALA'),
    ]) {
      expect(r.status).toBe(401);
      expect(r.body.message).toBe('Unauthenticated.');
    }
  });

  it('clientesCompletos: ciudad (la última con ese código), cartera en hora local y movimientos', async () => {
    const res = await get('app/clientesCompletos', 'KEY-ADMIN').expect(200);
    expect(completosFalso.clientes).toHaveBeenCalledWith(null);
    // "hoy" en hora local: 2026-11-29 (en UTC ya sería el 30).
    expect(completosFalso.facturasVencidas).toHaveBeenCalledWith([10], '2026-11-29');
    const [c] = res.body.clientes;
    expect(c).toMatchObject({
      rowid: 10,
      name_alias: '',
      town: '2',
      ciudad: 'El Encanto',
      agrupacion: 101,
      clasificacion: 'Gran contribuyente',
      descuento: 5.5,
      nivel_precio: 0,
      aplicaRetefuente: true,
      aplicaReteica: false,
      aplicaReteiva: false,
      cupo_base: 100.5,
      fk_depto: '',
      contactos: [
        {
          rowid: 960,
          nombre: 'Gómez',
          cargo: '',
          telefono: '',
          celular: '',
          email: 'm@prueba.test',
          dni: '1020',
        },
      ],
      // FA8 queda con saldo 0,005: no aparece.
      cartera_vencida: [
        {
          rowid: 7,
          ref: 'FA7',
          fecha: '2026-10-01',
          fecha_vencimiento: '2026-10-31',
          total_ttc: 1000,
          total_pagado: 200.1,
          saldo: 799.9,
          dias_vencido: 29,
        },
      ],
    });
    // Sin fecha ('T12:00:00') queda primero, como en PHP.
    expect((c.movimientos as { ref: string }[]).map((m) => m.ref)).toEqual(['CO2', 'PR1', 'FA7']);
    expect(c.movimientos[1]).toEqual({
      rowid: 1,
      tipo: 'propuesta',
      ref: 'PR1',
      fecha: '2026-11-20T12:00:00',
      total_ht: 300,
      total_ttc: 357,
      estado: 1,
      estado_label: 'Ouverte',
      vendedor: 'Ana Ruiz',
    });
    expect(c.movimientos[0]).toMatchObject({ fecha: 'T12:00:00', estado_label: '7', vendedor: '' });
  });

  it('clientesCompletos con DOLAPIKEY de proveedor: sin contactos, notas, movimientos ni cartera (S18)', async () => {
    completosFalso.clientes.mockResolvedValueOnce([
      {
        rowid: 10,
        nom: 'Tienda',
        note_private: 'secreta',
        zip: null,
        ape: null,
        client: 1,
        status: 1,
      },
    ] as never);
    const res = await get('app/clientesCompletos', 'KEY-PROV').expect(200);
    expect(res.body.clientes[0]).toMatchObject({
      rowid: 10,
      note_private: '',
      contactos: [],
      movimientos: [],
      cartera_vencida: [],
    });
    expect(completosFalso.facturasVencidas).not.toHaveBeenCalled();
    expect(completosFalso.contactos).not.toHaveBeenCalled();
    expect(completosFalso.propuestas).not.toHaveBeenCalled();
  });

  it('clientesCompletos: con APK_CLIENTES_POR_ASESOR = 1 el vendedor ve solo los suyos', async () => {
    constantes.set('APK_CLIENTES_POR_ASESOR', '1');
    try {
      await get('app/clientesCompletos', 'KEY-VEND').expect(200);
      expect(completosFalso.clientesDeAsesor).toHaveBeenCalledWith(3);
      expect(completosFalso.clientes).toHaveBeenCalledWith([10]);
      completosFalso.clientesDeAsesor.mockResolvedValueOnce([]);
      await get('app/clientesCompletos', 'KEY-VEND')
        .expect(200)
        .expect({ ok: true, total: 0, clientes: [] });
    } finally {
      constantes.delete('APK_CLIENTES_POR_ASESOR');
    }
  });

  it('configuracionUsuario: usuario, permisos iapk, setup, métodos y almacenes; sin aviso WSS si no es admin', async () => {
    const res = await get('configuracionUsuario', 'KEY-VEND').expect(200);
    expect(res.body.usuarios).toEqual([
      {
        rowid: 3,
        login: 'v',
        pass_crypted: '$2y$10$hash',
        api_key: 'dolcrypt:x',
        admin: false,
        fullname: 'Ana',
        pin_admin: '0457',
        permisos: { lire: true, creer: false },
      },
    ]);
    expect(res.body.setup).toMatchObject({
      PEDIDO_MOSTRAR_CARTERA: '1',
      APK_EXTRA: 'uno',
      empresa: 'MI EMPRESA',
    });
    expect(JSON.parse(res.body.setup.PEDIDO_COLUMNAS as string)[0]).toMatchObject({
      key: 'descripcion',
      label: 'Descripción',
    });
    expect(apkFalso.cuentasDeCategorias).toHaveBeenCalledWith([224, 225]);
    expect(res.body.metodos).toEqual([{ id: 3, code: 'LIQ', metodo: 'Efectivo', dian: null }]);
    expect(res.body.almacenes).toEqual([{ idAlmacen: 1, descripcion: 'PRINCIPAL' }]);
    expect(fetchFalso).not.toHaveBeenCalled();
  });

  it('configuracionUsuario: el aviso WSS del admin va sin clave, api_key ni PIN (corrige S16)', async () => {
    const res = await get('configuracionUsuario', 'KEY-ADMIN').expect(200);
    expect(res.body.usuarios[0]).toMatchObject({
      admin: true,
      pin_admin: 0,
      permisos: { lire: true, creer: true },
    });
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFalso.mock.calls[0] as unknown as [string, { body: string }];
    expect(url).toMatch(/\/wss\/emitir-evento$/);
    const cuerpo = JSON.parse(init.body);
    expect(cuerpo).toMatchObject({ usuarios: 'all', evento: 'update' });
    expect(cuerpo.datos.result.usuarios[0]).not.toHaveProperty('pass_crypted');
    expect(cuerpo.datos.result.usuarios[0]).not.toHaveProperty('api_key');
    expect(cuerpo.datos.result.usuarios[0]).not.toHaveProperty('pin_admin');
  });

  it('configuracionUsuario con DOLAPIKEY de proveedor: solo el setup', async () => {
    const res = await get('configuracionUsuario', 'KEY-PROV').expect(200);
    expect(res.body).toMatchObject({
      ok: true,
      total: 0,
      usuarios: [],
      metodos: [],
      almacenes: [],
    });
    expect(configUsuarioFalso.usuario).not.toHaveBeenCalled();
  });

  it('enviarMensajePedido: validación de Laravel y errores 401', async () => {
    await mensaje({ id_cliente: 'x', asunto: 5 })
      .expect(422)
      .expect({
        message: 'Parámetros inválidos.',
        errors: {
          id_cliente: ['The id cliente field must be an integer.'],
          asunto: ['The asunto field must be a string.'],
          cuerpo: ['The cuerpo field is required.'],
        },
      });
    await mensaje({ id_cliente: 99, asunto: 'A', cuerpo: 'C' })
      .expect(401)
      .expect({ ok: false, error: 'Cliente no encontrado' });
    correoFalso.enviar.mockRejectedValueOnce(
      new Error('connect ECONNREFUSED smtp.interno:25 usuario@x'),
    );
    const fallo = await mensaje({ id_cliente: 10, asunto: 'A', cuerpo: 'C' }).expect(401);
    expect(fallo.body.error).toBe(
      'Error enviando correo. Revisa la configuración de correo de la empresa.',
    );
  });

  it('enviarMensajePedido: adjunta el PDF solo si la factura es del cliente (B29) y lo busca en facture/ (B30)', async () => {
    await mensaje(
      {
        id_cliente: 10,
        asunto: ' Pedido ',
        cuerpo: '<p>Hola</p>',
        enviar_pdf: true,
        id_factura: 7,
      },
      'KEY-PROV',
    )
      .expect(200)
      .expect({ ok: true, to: 'tienda@prueba.test', cliente: 'Tienda', adjunto_pdf: true });
    expect(correoFalso.archivoDeDocumentos).toHaveBeenCalledWith('facture/FA7/FA7.pdf');
    expect(correoFalso.enviar.mock.calls[0][0]).toMatchObject({
      from: 'ventas@prueba.test',
      to: ['tienda@prueba.test'],
      subject: 'Pedido',
      html: '<p>Hola</p>',
    });
    await mensaje({
      id_cliente: 10,
      email: 'a@prueba.test; 0 ;b@prueba.test',
      asunto: 'A',
      cuerpo: 'C',
      enviar_pdf: '1',
      id_factura: 9,
    })
      .expect(200)
      .expect({
        ok: true,
        to: 'a@prueba.test, b@prueba.test',
        cliente: 'Tienda',
        adjunto_pdf: false,
      });
    expect(correoFalso.archivoDeDocumentos).toHaveBeenCalledTimes(1);
  });

  it('enviarMensajePedido con cuenta de correo: va a la cola con la misma respuesta', async () => {
    colaFalsa.hayCuenta.mockResolvedValue(true);
    try {
      await mensaje({
        id_cliente: 10,
        asunto: 'Pedido',
        cuerpo: 'Hola\nGracias',
        enviar_pdf: true,
        id_factura: 7,
      })
        .expect(200)
        .expect({ ok: true, to: 'tienda@prueba.test', cliente: 'Tienda', adjunto_pdf: true });
      expect(correoFalso.enviar).not.toHaveBeenCalled();
      expect(colaFalsa.hayCuenta).toHaveBeenCalledWith(1, 'general');
      expect(colaFalsa.encolar.mock.calls[0]?.[0]).toMatchObject({
        entidad: 1,
        tipo: 'general',
        para: ['tienda@prueba.test'],
        asunto: 'Pedido',
        html: '<p>Hola<br>Gracias</p>',
        adjuntos: [{ nombre: 'FA7.pdf', tipo: 'application/pdf' }],
      });
      colaFalsa.encolar.mockRejectedValueOnce(
        new BadRequestException({ error: '«x@» no es un correo válido.' }),
      );
      await mensaje({ id_cliente: 10, email: 'x@', asunto: 'A', cuerpo: 'C' })
        .expect(401)
        .expect({ ok: false, error: '«x@» no es un correo válido.' });
    } finally {
      colaFalsa.hayCuenta.mockResolvedValue(false);
    }
  });

  it('enviarMensajePedido con DOLAPIKEY de proveedor: solo a correos del cliente (S17)', async () => {
    await mensaje(
      { id_cliente: 10, email: 'otro@fuera.test', asunto: 'A', cuerpo: 'C' },
      'KEY-PROV',
    )
      .expect(401)
      .expect({ ok: false, error: 'El correo de destino no está registrado para este cliente' });
    expect(correoFalso.enviar).not.toHaveBeenCalled();
    await mensaje(
      { id_cliente: 10, email: 'compras@prueba.test', asunto: 'A', cuerpo: 'C' },
      'KEY-PROV',
    ).expect(200);
    // Un vendedor puede escribir a cualquier correo, como en apipos.
    await mensaje({ id_cliente: 10, email: 'otro@fuera.test', asunto: 'A', cuerpo: 'C' }).expect(
      200,
    );
  });
});
