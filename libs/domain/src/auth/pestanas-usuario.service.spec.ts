import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { DocumentosService, nombreArchivoSeguro } from '@erp/domain/documentos';
import { PestanasUsuarioService } from './pestanas-usuario.service.js';

const AHORA = new Date(2026, 11, 1, 10, 0, 0);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const comun = { id: 2, login: 'c', nombre: 'C', admin: false, entity: 1 };
const nada = () => false;
const con =
  (...p: string[]) =>
  (x: string) =>
    p.includes(x);

let raiz: string;

function crear(maxKb = '2048') {
  const repo = {
    notas: vi.fn(async () => ({ publica: '<p>Hola</p>', privada: null })),
    guardarNotas: vi.fn(),
    eventos: vi.fn(async () => ({ eventos: [], total: 0 })),
    tokens: vi.fn(async () => []),
    tieneClaveApi: vi.fn(async () => true),
    revocarToken: vi.fn(async () => 1),
    indexados: vi.fn(async () => []),
    indexar: vi.fn(),
    quitar: vi.fn(),
  };
  const usuarios = {
    ejecutorLectura: vi.fn(() => 'DB'),
    ficha: vi.fn(async (_e: unknown, id: number) => (id === 404 ? null : { id, login: `u${id}` })),
    bloquear: vi.fn(),
    registrarEvento: vi.fn(),
  };
  const transacciones = { ejecutar: async (fn: (tx: unknown) => unknown) => fn('TX') };
  const documentos = new DocumentosService(
    repo as never,
    transacciones as never,
    { valores: async () => new Map([['MAIN_UPLOAD_DOC', maxKb]]) } as never,
    { dolibarrDocumentsRoot: raiz } as never,
    { ahora: () => AHORA },
  );
  const servicio = new PestanasUsuarioService(
    repo as never,
    usuarios as never,
    transacciones as never,
    documentos,
    { ahora: () => AHORA },
  );
  return { servicio, repo, usuarios };
}

const archivo = (nombre: string, contenido = 'hola') => ({
  originalname: Buffer.from(nombre, 'utf8').toString('latin1'),
  buffer: Buffer.from(contenido),
  size: Buffer.byteLength(contenido),
});

beforeEach(async () => {
  raiz = await mkdtemp(join(tmpdir(), 'erp-docs-'));
});
afterEach(async () => {
  await rm(raiz, { recursive: true, force: true });
});

describe('nombreArchivoSeguro', () => {
  it.each([
    ['contrato.pdf', 'contrato.pdf'],
    ['../../etc/passwd', 'passwd'],
    ['C:\\fotos\\cédula ñ.jpg', 'cédula ñ.jpg'],
    ['.oculto', 'oculto'],
    ['a<b>:c?.txt', 'a_b__c_.txt'],
    ['..', null],
    ['   ', null],
  ])('%j → %j', (original, esperado) => {
    expect(nombreArchivoSeguro(original)).toBe(esperado);
  });
});

describe('PestanasUsuarioService: documentos', () => {
  it('sube a documents/users/<id>, indexa en ecm_files, lista, descarga y elimina', async () => {
    const { servicio, repo } = crear();
    const lista = await servicio.subirDocumento(admin, 5, archivo('cédula.pdf'), nada);
    expect(lista.documentos.map((d) => d.nombre)).toEqual(['cédula.pdf']);
    expect(await readFile(join(raiz, 'users', '5', 'cédula.pdf'), 'utf8')).toBe('hola');
    expect(repo.indexar.mock.calls[0][1]).toMatchObject({
      carpeta: 'users/5',
      nombre: 'cédula.pdf',
      tipoObjeto: 'user',
      idObjeto: 5,
      idAutor: 1,
    });
    const d = await servicio.abrirDocumento(admin, 5, 'cédula.pdf');
    expect(d.tamano).toBe(4);
    const partes: Buffer[] = [];
    for await (const parte of d.flujo) partes.push(parte as Buffer);
    expect(Buffer.concat(partes).toString()).toBe('hola');
    const despues = await servicio.eliminarDocumento(admin, 5, 'cédula.pdf', nada);
    expect(despues.documentos).toEqual([]);
    expect(repo.quitar).toHaveBeenCalledWith('users/5', 'cédula.pdf', 1);
  });

  it('rechaza tipos peligrosos, archivos grandes y nombres repetidos', async () => {
    const { servicio } = crear('1');
    await expect(servicio.subirDocumento(admin, 5, archivo('x.php'), nada)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(servicio.subirDocumento(admin, 5, archivo('x.svg'), nada)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      servicio.subirDocumento(admin, 5, archivo('grande.pdf', 'x'.repeat(2000)), nada),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
    await servicio.subirDocumento(admin, 5, archivo('a.txt'), nada);
    await expect(servicio.subirDocumento(admin, 5, archivo('a.txt'), nada)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('no sale de la carpeta del usuario al descargar o eliminar', async () => {
    const { servicio } = crear();
    await writeFile(join(raiz, 'secreto.txt'), 'x');
    await expect(servicio.abrirDocumento(admin, 5, '../secreto.txt')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      servicio.eliminarDocumento(admin, 5, '../../secreto.txt', nada),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(servicio.abrirDocumento(admin, 5, 'no-existe.pdf')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('subir y eliminar: user.user.creer, o el propio usuario con user.self.creer', async () => {
    const { servicio } = crear();
    await expect(servicio.subirDocumento(comun, 5, archivo('a.txt'), nada)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await servicio.subirDocumento(comun, 5, archivo('a.txt'), con('user.user.creer'));
    await servicio.subirDocumento(comun, 2, archivo('b.txt'), con('user.self.creer'));
  });
});

describe('PestanasUsuarioService: notas, eventos y tokens', () => {
  it('notas: editable según permisos; guardar deja el evento', async () => {
    const { servicio, repo, usuarios } = crear();
    expect((await servicio.notas(comun, 5, nada)).editable).toBe(false);
    await expect(servicio.guardarNotas(comun, 5, { publica: 'x' }, nada)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await servicio.guardarNotas(admin, 5, { publica: 'Turno mañana', privada: '' }, nada);
    expect(repo.guardarNotas).toHaveBeenCalledWith(
      'TX',
      5,
      { publica: 'Turno mañana', privada: null },
      1,
    );
    expect(usuarios.registrarEvento.mock.calls[0][1]).toMatchObject({ codigo: 'AC_USER_MODIFY' });
  });

  it('eventos: de otro exige agenda.allactions.read; los propios, agenda.myactions.read', async () => {
    const { servicio, repo } = crear();
    await expect(
      servicio.eventos(comun, 5, {}, con('agenda.myactions.read')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await servicio.eventos(
      comun,
      2,
      { filtro: 'sobre', cantidad: '500' },
      con('agenda.myactions.read'),
    );
    expect(repo.eventos).toHaveBeenCalledWith(2, 'sobre', 0, 100);
    await servicio.eventos(comun, 5, { filtro: 'raro' }, con('agenda.allactions.read'));
    expect(repo.eventos).toHaveBeenLastCalledWith(5, 'asignados', 0, 25);
  });

  it('tokens: solo el propio usuario o un administrador; revocar inexistente 404', async () => {
    const { servicio, repo } = crear();
    await expect(servicio.tokens(comun, 5, nada)).rejects.toBeInstanceOf(ForbiddenException);
    expect(await servicio.tokens(comun, 2, nada)).toMatchObject({
      tieneClaveApi: true,
      editable: false,
    });
    repo.revocarToken.mockResolvedValueOnce(0);
    await expect(servicio.revocarToken(admin, 5, 99, nada)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
