import { BadRequestException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import {
  tarifasDeReferencia,
  TarifasPasarelasWebService,
} from './tarifas-pasarelas-web.service.js';

const admin = {
  id: 7,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;

function crear(guardado = '') {
  let valor = guardado;
  const constantes = {
    valores: vi.fn(async () => new Map([['INTEGROSPOS_TARIFAS_PASARELAS', valor]])),
    guardar: vi.fn(async (_tx: unknown, _n: string, v: string, _e?: number, _nota?: string) => {
      valor = v;
    }),
  };
  const auditoria = { registrarAuditoria: vi.fn() };
  const servicio = new TarifasPasarelasWebService(
    constantes as never,
    auditoria,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
    { ahora: () => new Date(2026, 11, 2, 10, 0, 0) },
  );
  return { servicio, constantes, auditoria };
}

const cuerpo = {
  wompi: [{ nombre: 'Débito', grupo: 'tarjeta', pct: '2,8', fijo: '700', nota: 'Visa / MC' }],
  bold: [{ nombre: 'QR', grupo: 'qr', pct: '0', fijo: '0', nota: '' }],
  iva_comision: '19',
  retefuente: '1.5',
  reteiva: '15',
  reteica: '9.66',
  iva_venta: '19',
  gmf: '0.4',
};

describe('TarifasPasarelasWebService', () => {
  it('sin constante: las de referencia', async () => {
    const r = await crear().servicio.obtener(admin);
    expect(r.personalizadas).toBe(false);
    expect(r.tarifas).toEqual(tarifasDeReferencia());
  });

  it('guarda el JSON como json_encode de PHP (barra escapada) con su nota y audita', async () => {
    const { servicio, constantes, auditoria } = crear();
    await servicio.guardar(admin, cuerpo);
    const [, nombre, valor, entidad, nota] = constantes.guardar.mock.calls[0];
    expect([nombre, entidad, nota]).toEqual([
      'INTEGROSPOS_TARIFAS_PASARELAS',
      1,
      'Tarifas Wompi / Bold (JSON)',
    ]);
    expect(valor).toContain('"pct":2.8,"fijo":700,"nota":"Visa \\/ MC"');
    expect(valor).toMatch(/"iva_comision":19,"retefuente":1\.5/);
    expect(auditoria.registrarAuditoria).toHaveBeenCalledTimes(1);
  });

  it('Corrige integrospos: un porcentaje que no es número es error (no 0)', async () => {
    await expect(
      crear().servicio.guardar(admin, { ...cuerpo, wompi: [{ ...cuerpo.wompi[0], pct: 'abc' }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('restaurar borra la constante; sin cambios no escribe ni audita', async () => {
    const { servicio, constantes, auditoria } = crear('{"wompi":[]}');
    await servicio.restaurar(admin);
    expect(constantes.guardar.mock.calls[0][2]).toBe('');
    await servicio.restaurar(admin);
    expect(constantes.guardar).toHaveBeenCalledTimes(1);
    expect(auditoria.registrarAuditoria).toHaveBeenCalledTimes(1);
  });
});
