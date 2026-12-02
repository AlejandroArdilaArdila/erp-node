import { BadRequestException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { cifrarDolibarr } from '@erp/dolibarr';
import type { FilaBold } from './bold-web.repositorio.js';
import { BoldWebService } from './bold-web.service.js';

const CLAVE = 'clave-de-prueba';
const admin = {
  id: 7,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;
const fila = (): FilaBold => ({
  rowid: 1,
  fk_sucursal: 0,
  ambiente: 'produccion',
  llave_identidad_datafono: cifrarDolibarr('id_dat', CLAVE),
  llave_secreta_datafono: cifrarDolibarr('sec_dat', CLAVE),
  llave_identidad_boton: 'id_boton',
  llave_secreta_boton: cifrarDolibarr('sec_boton', CLAVE),
  llave_identidad_pagos: null,
  llave_secreta_pagos: null,
  user_email: 'cajero@ejemplo.co',
  terminal_model: 'N86',
  terminal_serial: 'SN1',
  metodo_pago: '',
  impresion_modo: 'BOTON',
  impresion_tamano_qr: 3,
  impresion_lineas_arriba: 3,
  impresion_lineas_final: 3,
  impresion_mostrar_cliente: 1,
  impresion_mostrar_total: 1,
  impresion_texto_pie: '',
  activo: 1,
  sucursal_ref: null,
});

function crear(actual: FilaBold | null = fila()) {
  const repo = {
    todas: vi.fn(async () => (actual ? [actual] : [])),
    deSucursal: vi.fn(async () => actual),
    leer: vi.fn(async () => actual),
    guardar: vi.fn(),
  };
  const comun = {
    sucursales: vi.fn().mockResolvedValue([]),
    metodosRegistrados: vi.fn().mockResolvedValue([]),
  };
  const servicio = new BoldWebService(
    repo as never,
    comun as never,
    { registrarAuditoria: vi.fn() },
    { valores: vi.fn(async () => new Map()) } as never,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
    { dolibarrInstanceKey: CLAVE } as never,
    { ahora: () => new Date(2026, 11, 2, 10, 0, 0) },
  );
  return { servicio, repo };
}

const datos = {
  ambiente: 'produccion',
  activo: true,
  user_email: 'cajero@ejemplo.co',
  terminal_model: 'N86',
  terminal_serial: 'SN1',
  identidadBoton: 'id_boton',
};

describe('BoldWebService', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('la pantalla solo dice qué llaves están guardadas (la identidad del botón va en claro)', async () => {
    const p = await crear().servicio.pantalla(admin);
    expect(JSON.stringify(p)).not.toMatch(/sec_|id_dat|dolcrypt/);
    expect(p.configuracion.identidadBoton).toBe('id_boton');
    expect(p.configuracion.guardadas.llave_secreta_datafono).toBe(true);
  });

  it('Corrige integrospos: las llaves que no cambian conservan su texto cifrado; quitar las borra', async () => {
    const antes = fila();
    const { servicio, repo } = crear(antes);
    await servicio.guardar(admin, { ...datos, quitarDatafono: false });
    let d = repo.guardar.mock.calls[0][1].datos as FilaBold;
    expect(d.llave_secreta_datafono).toBe(antes.llave_secreta_datafono);
    await servicio.guardar(admin, { ...datos, quitarDatafono: true });
    d = repo.guardar.mock.calls[1][1].datos as FilaBold;
    expect([d.llave_identidad_datafono, d.llave_secreta_datafono]).toEqual([null, null]);
  });

  it('consultar datáfonos: sin llave, error; con la guardada, llama a Bold y devuelve terminales', async () => {
    await expect(crear(null).servicio.datafonos(admin, { llave: '' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const pedidos: Array<{ url: string; auth: string }> = [];
    vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string> }) => {
      pedidos.push({ url, auth: init.headers.Authorization });
      const cuerpo = url.endsWith('binded-terminals')
        ? { payload: [{ name: 'Caja 1', terminal_model: 'N86', terminal_serial: 'SN1' }] }
        : { payload: ['POS', 'NEQUI'] };
      return new Response(JSON.stringify(cuerpo), { status: 200 });
    });
    const r = await crear().servicio.datafonos(admin, { llave: '' });
    expect(pedidos[0]).toEqual({
      url: 'https://integrations.api.bold.co/payments/binded-terminals',
      auth: 'x-api-key id_dat',
    });
    expect(r).toEqual({
      terminales: [{ name: 'Caja 1', terminal_model: 'N86', terminal_serial: 'SN1' }],
      metodos: ['POS', 'NEQUI'],
    });
  });

  it('Bold responde 401: mensaje de llave no autorizada', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 401 }));
    await expect(crear().servicio.datafonos(admin, { llave: 'x' })).rejects.toMatchObject({
      response: { error: expect.stringContaining('llave no autorizada') as unknown },
    });
  });
});
