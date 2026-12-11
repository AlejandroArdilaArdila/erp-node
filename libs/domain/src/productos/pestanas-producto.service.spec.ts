import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PestanasProductoService } from './pestanas-producto.service.js';

const ana = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const nada = () => false;
const con =
  (...p: string[]) =>
  (x: string) =>
    p.includes(x);
const arg = (fn: { mock: { calls: unknown[][] } }, i: number): unknown => fn.mock.calls[0]?.[i];

function crear(producto: { ecommerce?: boolean; publicado?: boolean; tipo?: number } = {}) {
  const productos = {
    ejecutorLectura: () => 'DB',
    ficha: vi.fn(async (_e: unknown, id: number) =>
      id === 404
        ? null
        : {
            id,
            ref: '25200',
            nombre: 'Arroz <500 g>',
            ecommerce: false,
            publicado: true,
            ...producto,
          },
    ),
    bloquear: vi.fn(),
    notas: vi.fn(async () => ({ publica: 'Presentación', privada: null })),
    guardarNotas: vi.fn(),
    registrarEvento: vi.fn(async () => 9),
    registrarCambios: vi.fn(),
    eventos: vi.fn(async () => ({ eventos: [], total: 0 })),
    enEcommerce: vi.fn(async () => false),
    marcarEcommerce: vi.fn(),
  };
  const documentos = {
    listar: vi.fn(async () => ({ documentos: [], maximoBytes: 1024 })),
    subir: vi.fn(),
    abrir: vi.fn(),
    eliminar: vi.fn(),
  };
  const avisos = { avisar: vi.fn() };
  const servicio = new PestanasProductoService(
    productos as never,
    documentos as never,
    { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') } as never,
    {
      valores: async () =>
        new Map([
          ['MAIN_MODULE_AGENDA', '1'],
          ['MAIN_AGENDA_ACTIONAUTO_PRODUCT_MODIFY', '1'],
        ]),
    } as never,
    avisos as never,
    { ahora: () => new Date(2026, 11, 1, 12, 0, 0) },
  );
  return { servicio, productos, documentos, avisos };
}

const foto = { originalname: 'frente.JPG', buffer: Buffer.from('x'), size: 1 };

describe('PestanasProductoService', () => {
  it('servicio: ver exige service.lire y editar notas o documentos service.creer', async () => {
    const { servicio, productos, documentos } = crear({ tipo: 1 });
    await expect(servicio.notas(ana, 10, con('produit.lire'))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      servicio.abrirDocumento(ana, 10, 'frente.jpg', con('produit.lire')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const lector = con('produit.lire', 'produit.creer', 'service.lire');
    expect((await servicio.notas(ana, 10, lector)).editable).toBe(false);
    expect((await servicio.listarDocumentos(ana, 10, lector)).editable).toBe(false);
    await expect(servicio.guardarNotas(ana, 10, { publica: 'x' }, lector)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(servicio.subirDocumento(ana, 10, foto, lector)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(productos.guardarNotas).not.toHaveBeenCalled();
    expect(documentos.subir).not.toHaveBeenCalled();
    const editor = con('produit.lire', 'produit.creer', 'service.lire', 'service.creer');
    expect((await servicio.notas(ana, 10, editor)).editable).toBe(true);
  });

  it('notas: editables solo con produit.creer; producto inexistente 404', async () => {
    const { servicio } = crear();
    expect((await servicio.notas(ana, 10, nada)).editable).toBe(false);
    expect((await servicio.notas(ana, 10, con('produit.creer'))).editable).toBe(true);
    await expect(servicio.guardarNotas(ana, 10, {}, nada)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(servicio.notas(ana, 404, nada)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('guardar notas: evento AC_PRODUCT_MODIFY y auditoría de note.php, solo con cambios', async () => {
    const { servicio, productos } = crear();
    await servicio.guardarNotas(
      ana,
      10,
      { publica: 'Presentación', privada: 'Proveedor nuevo' },
      con('produit.creer'),
    );
    expect(arg(productos.registrarEvento, 1)).toMatchObject({ codigo: 'AC_PRODUCT_MODIFY' });
    expect(arg(productos.registrarCambios, 1)).toMatchObject({
      card: '/product/note.php',
      idEvento: 9,
      cambios: [{ campo: 'note_private', antes: '', despues: 'Proveedor nuevo' }],
    });
    const igual = crear();
    await igual.servicio.guardarNotas(ana, 10, { publica: 'Presentación' }, con('produit.creer'));
    expect(igual.productos.guardarNotas).not.toHaveBeenCalled();
  });

  it('documentos en documents/produit/<ref>; subir y eliminar exigen produit.creer', async () => {
    const { servicio, documentos } = crear();
    expect((await servicio.listarDocumentos(ana, 10, nada)).editable).toBe(false);
    expect(documentos.listar).toHaveBeenCalledWith(
      { modulo: 'produit', id: 10, subcarpeta: '25200', tipoObjeto: 'product' },
      1,
    );
    await expect(servicio.subirDocumento(ana, 10, foto, nada)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(servicio.eliminarDocumento(ana, 10, 'a.pdf', nada)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('subir una foto: marca la imagen en la tienda y avisa a los POS (HTML escapado)', async () => {
    const { servicio, productos, avisos } = crear({ ecommerce: true });
    await servicio.subirDocumento(ana, 10, foto, con('produit.creer'));
    expect(productos.marcarEcommerce).toHaveBeenCalledWith('TX', 10, '25200', { imagen: true });
    const aviso = arg(avisos.avisar, 0) as { tipo: string; datos: { mensaje: string } };
    expect(aviso.tipo).toBe('imagen');
    expect(aviso.datos.mensaje).toContain('Arroz &lt;500 g&gt;');
  });

  it('un PDF no toca la tienda ni avisa; un producto no publicado no avisa', async () => {
    const pdf = crear({ ecommerce: true });
    await pdf.servicio.subirDocumento(
      ana,
      10,
      { ...foto, originalname: 'ficha.pdf' },
      con('produit.creer'),
    );
    expect(pdf.productos.marcarEcommerce).not.toHaveBeenCalled();
    expect(pdf.avisos.avisar).not.toHaveBeenCalled();
    const oculto = crear({ publicado: false });
    await oculto.servicio.eliminarDocumento(ana, 10, 'frente.png', con('produit.creer'));
    expect(oculto.productos.marcarEcommerce).not.toHaveBeenCalled();
    expect(oculto.avisos.avisar).not.toHaveBeenCalled();
  });

  it('eventos: sin agenda 403; sin allactions solo los propios', async () => {
    const { servicio, productos } = crear();
    await expect(servicio.eventos(ana, 10, {}, nada)).rejects.toBeInstanceOf(ForbiddenException);
    await servicio.eventos(ana, 10, { cantidad: '500' }, con('agenda.myactions.read'));
    expect(productos.eventos).toHaveBeenCalledWith(10, 4, 0, 100);
  });
});
