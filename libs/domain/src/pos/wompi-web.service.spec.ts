import { BadRequestException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { cifrarDolibarr } from '@erp/dolibarr';
import type { FilaWompi } from './wompi-web.repositorio.js';
import { WompiWebService } from './wompi-web.service.js';

const CLAVE = 'clave-de-prueba';
const admin = {
  id: 7,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

const guardada = (): FilaWompi => ({
  rowid: 1,
  fk_sucursal: 0,
  ambiente: 'sandbox',
  llave_publica: 'pub_test_A',
  llave_privada: cifrarDolibarr('prv_test_B', CLAVE),
  secreto_eventos: cifrarDolibarr('test_events_C', CLAVE),
  secreto_integridad: cifrarDolibarr('test_integrity_D', CLAVE),
  activo: 1,
  modo_qr: 'DINAMICO',
  qr_fijo: null,
  tolerancia_qr_fijo: 2,
  impresion_modo: 'BOTON',
  impresion_tamano_qr: 3,
  impresion_lineas_arriba: 3,
  impresion_lineas_final: 3,
  impresion_mostrar_cliente: 1,
  impresion_mostrar_total: 1,
  impresion_texto_pie: '',
  sucursal_ref: null,
});

function crear(fila: FilaWompi | null = guardada()) {
  let actual = fila;
  const repo = {
    todas: vi.fn(async () => (actual ? [actual] : [])),
    deSucursal: vi.fn(async () => actual),
    guardar: vi.fn(async (_tx: unknown, a: { datos: Partial<FilaWompi> }) => {
      actual = { ...guardada(), ...a.datos };
    }),
    sucursales: vi.fn().mockResolvedValue([]),
    metodosRegistrados: vi.fn().mockResolvedValue([]),
  };
  const auditoria = { registrarAuditoria: vi.fn() };
  const constantes = { valores: vi.fn(async () => new Map()) };
  const servicio = new WompiWebService(
    repo as never,
    auditoria,
    constantes as never,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
    { dolibarrInstanceKey: CLAVE } as never,
    { ahora: () => new Date(2026, 11, 2, 10, 0, 0) },
  );
  return { servicio, repo, auditoria };
}

const datos = {
  ambiente: 'sandbox',
  activo: true,
  llavePublica: 'pub_test_A',
  llavePrivada: '',
  secretoEventos: '',
  secretoIntegridad: '',
  modo_qr: 'DINAMICO',
  impresion_mostrar_cliente: true,
  impresion_mostrar_total: true,
};

describe('WompiWebService', () => {
  it('la pantalla nunca devuelve los secretos', async () => {
    const p = await crear().servicio.pantalla(admin);
    expect(JSON.stringify(p)).not.toMatch(/prv_test|test_events|test_integrity|dolcrypt/);
    expect(p.configuracion.guardadas).toEqual({
      llave_privada: true,
      secreto_eventos: true,
      secreto_integridad: true,
    });
  });

  it('Corrige integrospos: un secreto que no cambia conserva su texto cifrado', async () => {
    const antes = guardada();
    const { servicio, repo } = crear(antes);
    await servicio.guardar(admin, { ...datos, impresion_texto_pie: 'Gracias' });
    const d = repo.guardar.mock.calls[0][1].datos as FilaWompi;
    expect(d.llave_privada).toBe(antes.llave_privada);
    expect(d.impresion_texto_pie).toBe('Gracias');
  });

  it('activo exige todas las llaves y del ambiente correcto', async () => {
    const { servicio } = crear(null);
    await expect(servicio.guardar(admin, datos)).rejects.toMatchObject({
      response: { error: expect.stringContaining('Llave privada es obligatoria') as unknown },
    });
    await expect(
      servicio.guardar(admin, {
        ...datos,
        llavePrivada: 'prv_prod_X',
        secretoEventos: 'test_events_C',
        secretoIntegridad: 'test_integrity_D',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('QR fijo: imagen verificada por su contenido y guardada como data URI', async () => {
    const { servicio, repo, auditoria } = crear();
    await expect(
      servicio.guardar(
        admin,
        { ...datos, modo_qr: 'FIJO' },
        { buffer: Buffer.from('<?php'), size: 5 },
      ),
    ).rejects.toMatchObject({
      response: { error: expect.stringContaining('PNG, JPG') as unknown },
    });
    await servicio.guardar(admin, { ...datos, modo_qr: 'FIJO' }, { buffer: PNG, size: PNG.length });
    const d = repo.guardar.mock.calls[0][1].datos as FilaWompi;
    expect(d.qr_fijo).toBe(`data:image/png;base64,${PNG.toString('base64')}`);
    const cambios = auditoria.registrarAuditoria.mock.calls[0][1].cambios as Array<{
      campo: string;
      despues: string;
    }>;
    expect(cambios.find((c) => c.campo === 'wompi_0_qr_fijo')?.despues).toMatch(
      /^imagen ·[0-9a-f]{8}$/,
    );
  });
});
