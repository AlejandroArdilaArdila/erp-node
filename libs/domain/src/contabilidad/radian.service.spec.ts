import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { crearXlsx, crearZip } from '@erp/shared';
import { RadianService } from './radian.service.js';

const actor = { id: 7, login: 'conta', admin: false, entity: 1 } as UsuarioAutenticado;
const ENCABEZADO = [
  'Tipo de documento',
  'CUFE/CUDE',
  'Folio',
  'Prefijo',
  'Fecha Emisión',
  'NIT Emisor',
  'Nombre Emisor',
  'NIT Receptor',
  'Total',
  'Estado',
  'Grupo',
];
const libro = (filas: Array<Array<string | number>>) =>
  crearXlsx([
    {
      nombre: 'Hoja',
      filas: [ENCABEZADO, ...filas].map((f) => ({ celdas: f.map((v) => ({ v })) })),
    },
  ]);
const doc = (
  cufe: string,
  fecha: string,
  receptor: string | number = '900123456-7',
  grupo = 'Recibido',
) => [
  'Factura electrónica',
  cufe,
  10,
  'FE',
  fecha,
  '800123456',
  'Proveedor',
  receptor,
  100,
  'Aprobado',
  grupo,
];
const archivo = (originalname: string, buffer: Buffer) => ({
  originalname,
  buffer,
  size: buffer.length,
});

function crear(existentes: string[] = []) {
  const repo = {
    existentes: vi.fn().mockResolvedValue(new Set(existentes)),
    guardar: vi.fn(),
    documento: vi.fn(async (id: number) =>
      id === 3 ? { prefijo: 'FE', folio: '10', emisor: 'Proveedor' } : null,
    ),
    marcar: vi.fn(),
  };
  const revision = {
    documentosRadian: vi.fn().mockResolvedValue([
      { id: 1, estado: 'causada' },
      { id: 2, estado: 'faltante' },
      { id: 3, estado: 'faltante' },
    ]),
  };
  const bloqueos = { registrar: vi.fn() };
  const servicio = new RadianService(
    repo as never,
    revision as never,
    bloqueos as never,
    {
      valores: vi.fn().mockResolvedValue(new Map([['MAIN_INFO_SIREN', '900.123.456-7']])),
    } as never,
    { ejecutar: (f: (tx: unknown) => unknown) => f({}) } as never,
  );
  return { servicio, repo, bloqueos, revision };
}

const error = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { response?: { error?: string } }) => e.response?.error,
  );

describe('RadianService.cargar', () => {
  it('lee el Excel dentro del .zip, inserta los nuevos, actualiza los existentes y anota', async () => {
    const { servicio, repo, bloqueos } = crear(['b']);
    const zip = crearZip([
      { nombre: 'leeme.txt', datos: Buffer.from('x') },
      {
        nombre: 'Listado.xlsx',
        datos: libro([
          doc('A', '2026-11-03'),
          doc('B', '2026-11-20'),
          doc('C', '2026-11-05', '800-1'),
          doc('D', '2026-11-05', '900123456', 'Emitido'),
        ]),
      },
    ]);
    const r = await servicio.cargar(actor, archivo('C:\\Descargas\\listado.zip', zip));
    expect(r).toEqual({
      mensaje:
        'Listado cargado: 1 nuevos y 1 actualizados; 2 omitidos (emitidos, de otra empresa o sin fecha válida).',
      nuevos: 1,
      actualizados: 1,
      omitidos: 2,
      desde: '2026-11-03',
      hasta: '2026-11-20',
    });
    expect(
      repo.guardar.mock.calls.map((c: unknown[]) => [
        (c[2] as { cufe: string }).cufe,
        c[3],
        c[4],
        c[5],
      ]),
    ).toEqual([
      ['a', false, 'listado.zip', 7],
      ['b', true, 'listado.zip', 7],
    ]);
    expect(bloqueos.registrar).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        accion: 'radian_carga',
        detalle: 'listado.zip: 1 nuevos, 1 actualizados, 2 omitidos',
      }),
    );
  });

  it('acepta el Excel suelto', async () => {
    const { servicio } = crear();
    const r = await servicio.cargar(actor, archivo('l.XLSX', libro([doc('A', '2026-11-03')])));
    expect(r.mensaje).toBe('Listado cargado: 1 nuevos y 0 actualizados.');
  });

  it('mensajes de archivo inválido', async () => {
    const { servicio } = crear();
    expect(await error(servicio.cargar(actor, undefined))).toBe(
      'No llegó el archivo. Inténtalo de nuevo.',
    );
    expect(
      await error(
        servicio.cargar(actor, { ...archivo('a.zip', Buffer.from('x')), size: 15_728_641 }),
      ),
    ).toBe('El archivo es muy grande: descarga un solo mes.');
    expect(await error(servicio.cargar(actor, archivo('a.csv', Buffer.from('x'))))).toBe(
      'Sube el listado en formato .zip o .xlsx, tal como lo entrega la DIAN.',
    );
    expect(
      await error(
        servicio.cargar(
          actor,
          archivo('a.zip', crearZip([{ nombre: 'a.txt', datos: Buffer.from('x') }])),
        ),
      ),
    ).toBe('El .zip no trae un archivo de Excel (.xlsx). Súbelo tal como lo entrega la DIAN.');
    expect(await error(servicio.cargar(actor, archivo('a.zip', Buffer.from('basura'))))).toBe(
      'El .zip no trae un archivo de Excel (.xlsx). Súbelo tal como lo entrega la DIAN.',
    );
    expect(await error(servicio.cargar(actor, archivo('a.xlsx', Buffer.from('basura'))))).toBe(
      'No se pudo leer el archivo: revisa que sea el Excel que entrega la DIAN.',
    );
    expect(
      await error(
        servicio.cargar(actor, archivo('a.xlsx', libro([doc('A', '2026-11-03', '800-1')]))),
      ),
    ).toBe('Este archivo es de otra empresa (NIT 800). El de esta empresa es 900123456.');
    expect(
      await error(
        servicio.cargar(actor, archivo('a.xlsx', libro([doc('A', '2026-11-03', 1, 'Emitido')]))),
      ),
    ).toBe('El archivo no trae documentos recibidos: en la DIAN elige el grupo Recibidos o Todos.');
    expect(await error(servicio.cargar(actor, archivo('a.xlsx', libro([]))))).toBe(
      'El archivo no trae documentos.',
    );
  });
});

describe('RadianService', () => {
  it('resumen del mes por estado', async () => {
    const { servicio, revision } = crear();
    const r = await servicio.resumenMes('2026-02');
    expect(revision.documentosRadian).toHaveBeenCalledWith('2026-02-01', '2026-02-28');
    expect(r.total).toBe(3);
    expect(r.resumen).toEqual({
      causada: 1,
      faltante: 2,
      borrador: 0,
      anulada: 0,
      revisada: 0,
      rechazada: 0,
    });
    await expect(servicio.resumenMes('2026')).rejects.toThrow(BadRequestException);
  });

  it('marcar exige motivo, anota con el documento y quitar la marca no lo pide', async () => {
    const { servicio, repo, bloqueos } = crear();
    expect(await error(servicio.marcar(actor, 3, { revisado: true, motivo: '  ' }))).toBe(
      'Escribe por qué este documento no se causa.',
    );
    await expect(servicio.marcar(actor, 4, { revisado: false })).rejects.toThrow(NotFoundException);
    expect(
      await servicio.marcar(actor, 3, { revisado: true, motivo: ' Es de otra sede ' }),
    ).toEqual({
      mensaje: 'Documento marcado como revisado.',
    });
    expect(repo.marcar).toHaveBeenCalledWith({}, 3, { motivo: 'Es de otra sede', idUsuario: 7 });
    expect(bloqueos.registrar).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        accion: 'radian_revision',
        docRef: 'FE10',
        detalle: 'No se causa: Es de otra sede (Proveedor)',
      }),
    );
    expect(await servicio.marcar(actor, 3, { revisado: false })).toEqual({
      mensaje: 'Se quitó la marca.',
    });
    expect(repo.marcar).toHaveBeenLastCalledWith({}, 3, null);
  });
});
