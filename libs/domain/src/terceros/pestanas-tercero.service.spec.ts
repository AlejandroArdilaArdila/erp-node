import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PestanasTerceroService } from './pestanas-tercero.service.js';

const ana = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const nada = () => false;
const con =
  (...p: string[]) =>
  (x: string) =>
    p.includes(x);
const arg = (fn: { mock: { calls: unknown[][] } }, i: number): unknown => fn.mock.calls[0]?.[i];

function crear() {
  const terceros = {
    ejecutorLectura: () => 'DB',
    ficha: vi.fn(async (_e: unknown, id: number) => (id === 404 ? null : { id, nombre: 'Andina' })),
    bloquear: vi.fn(),
    notas: vi.fn(async () => ({ publica: '<p>Atiende <b>mañanas</b></p>', privada: null })),
    guardarNotas: vi.fn(),
    registrarEvento: vi.fn(async () => 9),
    registrarCambios: vi.fn(),
    eventos: vi.fn(async () => ({ eventos: [], total: 0 })),
  };
  const documentos = {
    listar: vi.fn(async () => ({ documentos: [], maximoBytes: 1024 })),
    subir: vi.fn(),
    abrir: vi.fn(),
    eliminar: vi.fn(),
  };
  const servicio = new PestanasTerceroService(
    terceros as never,
    documentos as never,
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
  return { servicio, terceros, documentos };
}

describe('PestanasTerceroService', () => {
  it('notas: editables solo con societe.creer', async () => {
    const { servicio } = crear();
    expect((await servicio.notas(ana, 10, nada)).editable).toBe(false);
    expect((await servicio.notas(ana, 10, con('societe.creer'))).editable).toBe(true);
    await expect(servicio.guardarNotas(ana, 10, {}, nada)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(servicio.notas(ana, 404, nada)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('guardar notas: evento y auditoría de la pestaña notas, solo con cambios', async () => {
    const { servicio, terceros } = crear();
    await servicio.guardarNotas(
      ana,
      10,
      { publica: '<p>Atiende <b>mañanas</b></p>', privada: 'Paga tarde' },
      con('societe.creer'),
    );
    expect(arg(terceros.registrarCambios, 1)).toMatchObject({
      card: '/societe/note.php',
      idEvento: 9,
      cambios: [{ campo: 'note_private', antes: '', despues: 'Paga tarde' }],
    });
    const igual = crear();
    await igual.servicio.guardarNotas(
      ana,
      10,
      { publica: '<p>Atiende <b>mañanas</b></p>' },
      con('societe.creer'),
    );
    expect(igual.terceros.guardarNotas).not.toHaveBeenCalled();
  });

  it('documentos en documents/societe/<id>; subir y eliminar exigen societe.creer', async () => {
    const { servicio, documentos } = crear();
    const r = await servicio.listarDocumentos(ana, 10, nada);
    expect(r.editable).toBe(false);
    expect(documentos.listar).toHaveBeenCalledWith(
      { modulo: 'societe', id: 10, tipoObjeto: 'societe' },
      1,
    );
    await expect(servicio.subirDocumento(ana, 10, undefined, nada)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(servicio.eliminarDocumento(ana, 10, 'a.pdf', nada)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await servicio.eliminarDocumento(ana, 10, 'a.pdf', con('societe.creer'));
    expect(documentos.eliminar).toHaveBeenCalledWith(
      { modulo: 'societe', id: 10, tipoObjeto: 'societe' },
      'a.pdf',
      1,
    );
  });

  it('eventos: sin agenda nada; con la propia, solo los suyos; con toda, todos', async () => {
    const { servicio, terceros } = crear();
    await expect(servicio.eventos(ana, 10, {}, nada)).rejects.toBeInstanceOf(ForbiddenException);
    await servicio.eventos(ana, 10, { desde: '25', cantidad: '500' }, con('agenda.myactions.read'));
    await servicio.eventos(ana, 10, {}, con('agenda.allactions.read'));
    expect(terceros.eventos.mock.calls).toEqual([
      [10, 4, 25, 100],
      [10, null, 0, 25],
    ]);
  });
});
