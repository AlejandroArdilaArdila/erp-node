import { BadRequestException } from '@nestjs/common';
import type { ClienteDatos } from './cliente-tercero.repositorio.js';
import { ClienteTerceroService } from './cliente-tercero.service.js';

const AHORA = new Date(2026, 11, 1, 11, 0, 0);
const actor = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const arg = (fn: { mock: { calls: unknown[][] } }, i: number): unknown => fn.mock.calls[0]?.[i];

const DATOS: ClienteDatos = {
  idTercero: 10,
  nombre: 'Andina',
  cliente: 1,
  activo: true,
  codigoCliente: 'CU2612-00001',
  idCondicionPago: 1,
  idModoPago: 4,
  idCuentaBancaria: null,
  codigoContable: null,
  limiteCredito: null,
  nivelProspecto: null,
  estadoProspeccion: 0,
  descuentoRelativo: '0.00',
};
const ENTRADA = { idCondicionPago: 1, idModoPago: 4, estadoProspeccion: 0 };

function crear(o: { datos?: ClienteDatos } = {}) {
  const datos = o.datos ?? DATOS;
  const repo = {
    ejecutorLectura: () => 'DB',
    datos: vi.fn(async () => ({ ...datos })),
    bloquear: vi.fn(),
    actualizar: vi.fn(),
    cambiarDescuento: vi.fn(),
    historialDescuento: vi.fn(async () => [
      { fecha: '2026-11-30 10:00:00', porcentaje: '5.00', nota: 'Mayorista', idAutor: 4 },
    ]),
    catalogos: vi.fn(async () => ({
      condicionesPago: [
        { id: 1, codigo: 'RECEP', texto: 'Due upon receipt' },
        { id: 2, codigo: '30D', texto: '30 days' },
      ],
      modosPago: [
        { id: 4, codigo: 'LIQ', texto: 'Cash' },
        { id: 24, codigo: 'CRE', texto: 'Crédito' },
      ],
      cuentasBancarias: [{ id: 3, texto: 'Efectivo (LIQ)' }],
      nivelesProspecto: [{ codigo: 'PL_HIGH', texto: 'High' }],
      estadosProspeccion: [
        { id: 0, codigo: 'ST_NEVER', texto: 'Never contacted' },
        { id: 1, codigo: 'ST_TODO', texto: 'To contact' },
      ],
    })),
  };
  const terceros = {
    registrarEvento: vi.fn(async () => 77),
    registrarCambios: vi.fn(),
    enEcommerce: vi.fn(async () => true),
    marcarEcommerce: vi.fn(),
  };
  const fichas = { avisarPos: vi.fn() };
  const servicio = new ClienteTerceroService(
    repo as never,
    terceros as never,
    fichas as never,
    { resumen: vi.fn(async () => ({ saldoPendiente: '0.00' })) } as never,
    {
      nombresPorIds: async () =>
        new Map([[4, { id: 4, login: 'ana', nombre: 'Ana', apellido: 'Ruiz' }]]),
    } as never,
    { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') } as never,
    {
      valores: async () =>
        new Map([
          ['MAIN_MODULE_AGENDA', '1'],
          ['MAIN_AGENDA_ACTIONAUTO_COMPANY_MODIFY', '1'],
        ]),
    } as never,
    { ahora: () => AHORA },
  );
  return { servicio, repo, terceros, fichas };
}

describe('ClienteTerceroService', () => {
  it('vista: datos, resumen e historial con el nombre de quien cambió el descuento', async () => {
    const v = await crear().servicio.vista(actor, 10);
    expect(v.datos.codigoCliente).toBe('CU2612-00001');
    expect(v.historialDescuento[0]).toMatchObject({ porcentaje: '5.00', autor: 'Ana Ruiz' });
  });

  it('corrige integros: un tercero que no es cliente recibe un mensaje, no "acceso prohibido"', async () => {
    await expect(
      crear({ datos: { ...DATOS, cliente: 0 } }).servicio.vista(actor, 10),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('actualizar: un solo aviso a los POS, evento, auditoría de la pestaña y tienda', async () => {
    const { servicio, repo, terceros, fichas } = crear();
    await servicio.actualizar(actor, 10, {
      ...ENTRADA,
      idCondicionPago: 2,
      limiteCredito: '1500000',
    });
    expect(repo.actualizar).toHaveBeenCalledOnce();
    expect(arg(terceros.registrarCambios, 1)).toMatchObject({
      card: '/comm/card.php',
      idEvento: 77,
      cambios: [
        {
          campo: 'idCondicionPago',
          antes: 'Contado (al recibir)',
          despues: '30 días',
        },
        { campo: 'limiteCredito', antes: '', despues: '1500000.00' },
      ],
    });
    expect(terceros.marcarEcommerce).toHaveBeenCalledOnce();
    expect(fichas.avisarPos).toHaveBeenCalledTimes(1);
  });

  it('sin cambios no escribe ni avisa', async () => {
    const { servicio, repo, fichas } = crear();
    await servicio.actualizar(actor, 10, ENTRADA);
    expect(repo.actualizar).not.toHaveBeenCalled();
    expect(fichas.avisarPos).not.toHaveBeenCalled();
  });

  it('la prospección solo cambia en clientes potenciales', async () => {
    const { servicio, repo } = crear();
    await servicio.actualizar(actor, 10, {
      ...ENTRADA,
      idModoPago: 24,
      nivelProspecto: 'PL_HIGH',
      estadoProspeccion: 1,
    });
    expect(arg(repo.actualizar, 2)).toMatchObject({ nivelProspecto: null, estadoProspeccion: 0 });
  });

  it('opciones que no existen: 400', async () => {
    const { servicio } = crear();
    for (const malo of [
      { idCondicionPago: 99 },
      { idModoPago: 99 },
      { idCuentaBancaria: 99 },
      { estadoProspeccion: 7 },
      { limiteCredito: '-5' },
    ]) {
      await expect(servicio.actualizar(actor, 10, { ...ENTRADA, ...malo })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });

  it('descuento relativo: 0 a 100 % con motivo; queda en historial y auditoría', async () => {
    const { servicio, repo, terceros, fichas } = crear();
    await servicio.cambiarDescuento(actor, 10, { porcentaje: '7,5', nota: 'Mayorista' });
    expect(arg(repo.cambiarDescuento, 1)).toMatchObject({ porcentaje: '7.5', nota: 'Mayorista' });
    expect(arg(terceros.registrarCambios, 1)).toMatchObject({
      cambios: [{ campo: 'remise_client', antes: '0', despues: '7.5 (Mayorista)' }],
    });
    expect(fichas.avisarPos).toHaveBeenCalledOnce();
    for (const malo of [
      { porcentaje: '101', nota: 'x' },
      { porcentaje: '-1', nota: 'x' },
      { porcentaje: '5', nota: ' ' },
    ]) {
      await expect(servicio.cambiarDescuento(actor, 10, malo)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });
});
