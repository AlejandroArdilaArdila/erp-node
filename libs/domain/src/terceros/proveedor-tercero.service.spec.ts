import { BadRequestException } from '@nestjs/common';
import type { ProveedorDatos } from './proveedor-tercero.repositorio.js';
import { ProveedorTerceroService } from './proveedor-tercero.service.js';

const actor = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const arg = (fn: { mock: { calls: unknown[][] } }, i: number): unknown => fn.mock.calls[0]?.[i];
const DATOS: ProveedorDatos = {
  idTercero: 10,
  nombre: 'Insumos SAS',
  proveedor: true,
  activo: true,
  codigoProveedor: 'SU2612-00001',
  idCondicionPago: 1,
  idModoPago: null,
  idCuentaBancaria: null,
  codigoContable: null,
  idTributarioExterior: null,
  descuentoRelativo: '0.00',
};

function crear(datos: ProveedorDatos = DATOS) {
  const repo = {
    ejecutorLectura: () => 'DB',
    datos: vi.fn(async () => ({ ...datos })),
    bloquear: vi.fn(),
    actualizar: vi.fn(),
    cambiarDescuento: vi.fn(),
    historialDescuento: vi.fn(async () => []),
  };
  const terceros = {
    registrarEvento: vi.fn(async () => 5),
    registrarCambios: vi.fn(),
    enEcommerce: vi.fn(async () => false),
    marcarEcommerce: vi.fn(),
  };
  const fichas = { avisarPos: vi.fn() };
  const servicio = new ProveedorTerceroService(
    repo as never,
    terceros as never,
    fichas as never,
    {
      catalogos: async () => ({
        condicionesPago: [
          { id: 1, texto: 'Contado (al recibir)' },
          { id: 2, texto: '30 días' },
        ],
        modosPago: [{ id: 2, texto: 'Transferencia' }],
        cuentasBancarias: [],
        nivelesProspecto: [],
        estadosProspeccion: [],
      }),
    } as never,
    { resumen: async () => ({ saldoPendiente: '0.00' }) } as never,
    { nombresPorIds: async () => new Map() } as never,
    { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') } as never,
    {
      valores: async () =>
        new Map([
          ['MAIN_MODULE_AGENDA', '1'],
          ['MAIN_AGENDA_ACTIONAUTO_COMPANY_MODIFY', '1'],
        ]),
    } as never,
    { ahora: () => new Date(2026, 11, 1, 12, 0, 0) },
  );
  return { servicio, repo, terceros, fichas };
}

describe('ProveedorTerceroService', () => {
  it('un tercero que no es proveedor: mensaje claro', async () => {
    await expect(
      crear({ ...DATOS, proveedor: false }).servicio.vista(actor, 10),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('corrige Dolibarr: cambiar condiciones deja evento, auditoría de la pestaña y aviso', async () => {
    const { servicio, repo, terceros, fichas } = crear();
    await servicio.actualizar(actor, 10, { idCondicionPago: 2, idModoPago: 2 });
    expect(repo.actualizar).toHaveBeenCalledOnce();
    expect(arg(terceros.registrarEvento, 1)).toMatchObject({ codigo: 'AC_COMPANY_MODIFY' });
    expect(arg(terceros.registrarCambios, 1)).toMatchObject({
      card: '/fourn/card.php',
      cambios: [
        { campo: 'idCondicionPago', antes: 'Contado (al recibir)', despues: '30 días' },
        { campo: 'idModoPago', antes: '', despues: 'Transferencia' },
      ],
    });
    expect(fichas.avisarPos).toHaveBeenCalledOnce();
  });

  it('sin cambios no escribe; opciones inexistentes son 400', async () => {
    const { servicio, repo } = crear();
    await servicio.actualizar(actor, 10, { idCondicionPago: 1 });
    expect(repo.actualizar).not.toHaveBeenCalled();
    await expect(servicio.actualizar(actor, 10, { idModoPago: 99 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('descuento de proveedor con motivo, de 0 a 100 %', async () => {
    const { servicio, repo } = crear();
    await servicio.cambiarDescuento(actor, 10, { porcentaje: '3', nota: 'Acuerdo anual' });
    expect(arg(repo.cambiarDescuento, 1)).toMatchObject({ porcentaje: '3', nota: 'Acuerdo anual' });
    await expect(
      servicio.cambiarDescuento(actor, 10, { porcentaje: '120', nota: 'x' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
