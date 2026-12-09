import { BadRequestException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ADJUNTO } from './factura-xml-dian.ejemplo.js';
import { ImportacionXmlCompraService } from './importacion-xml-compra.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });
const archivo = (texto = ADJUNTO) => ({
  originalname: 'ad.xml',
  buffer: Buffer.from(texto),
  size: Buffer.byteLength(texto),
});
const tiene = () => true;
const PROVEEDOR = { id: 137, nombre: 'Distribuidora', esProveedor: true, activo: true };
const GASEOSA = { id: 50, ref: 'P50', nombre: 'Gaseosa', iva: '19', tipo: 0, fuente: 'proveedor' };

function crear(o: { proveedores?: unknown[]; duplicadas?: unknown[] } = {}) {
  const repo = {
    proveedoresPorNit: vi.fn().mockResolvedValue(o.proveedores ?? [PROVEEDOR]),
    duplicadas: vi.fn().mockResolvedValue(o.duplicadas ?? []),
    emparejar: vi.fn().mockResolvedValue(new Map([['G400', GASEOSA]])),
    guardarCufe: vi.fn(),
    guardarHomologacion: vi.fn().mockResolvedValue('insertada'),
  };
  const edicion = {
    puedeCrear: vi.fn().mockReturnValue(true),
    nueva: vi.fn().mockResolvedValue({ cabecera: { condicionPago: 2, modoPago: 4, cuenta: null } }),
    crear: vi.fn().mockResolvedValue({ id: 900, ref: '(PROV900)' }),
    agregarLinea: vi.fn().mockResolvedValue({ idLinea: 1 }),
    borrar: vi.fn().mockResolvedValue({ ok: true }),
  };
  const tx = { tx: true };
  const transacciones = {
    ejecutar: vi.fn(async (f: (t: unknown) => Promise<unknown>) => f(tx)),
  };
  const reloj = { ahora: () => new Date(2026, 11, 8, 9, 30, 0) };
  const documentos = { subir: vi.fn().mockResolvedValue(undefined) };
  return {
    s: new ImportacionXmlCompraService(
      repo as never,
      edicion as never,
      transacciones as never,
      reloj,
      documentos as never,
    ),
    repo,
    edicion,
    transacciones,
    tx,
    documentos,
  };
}

describe('ImportacionXmlCompraService', () => {
  it('leer: proveedor por NIT, productos emparejados y avisos de lo que no se carga solo', async () => {
    const { s, repo } = crear();
    const r = await s.leer(USUARIO, archivo(), tiene);
    expect(repo.proveedoresPorNit).toHaveBeenCalledWith('900123456', '7', 1);
    expect(repo.duplicadas).toHaveBeenCalledWith(137, 'FE1234', 'abc123cufe');
    expect(r.bloqueos).toEqual([]);
    expect(r.lineas.map((l) => l.producto?.id ?? null)).toEqual([50, null, null]);
    expect(r.avisos.join(' ')).toMatch(/distintos del IVA.*retenciones/s);
    expect(r.factura).not.toHaveProperty('xml');
  });

  it('sin proveedor, duplicada o sin permiso: no se crea', async () => {
    const sin = crear({ proveedores: [] });
    expect((await sin.s.leer(USUARIO, archivo(), tiene)).bloqueos[0]).toMatch(/NIT 900123456/);
    await expect(sin.s.crear(USUARIO, archivo(), { lineas: [] }, tiene)).rejects.toMatchObject(
      error(/créelo primero/),
    );
    const dup = crear({ duplicadas: [{ id: 3, ref: 'SI2612-0001' }] });
    await expect(dup.s.crear(USUARIO, archivo(), '{"lineas":[]}', tiene)).rejects.toMatchObject(
      error(/ya está registrada: SI2612-0001/),
    );
    expect(dup.edicion.crear).not.toHaveBeenCalled();
    const sinPermiso = crear();
    sinPermiso.edicion.puedeCrear.mockReturnValue(false);
    await expect(sinPermiso.s.leer(USUARIO, archivo(), tiene)).rejects.toMatchObject(
      error(/No tiene permiso/),
    );
  });

  it('crear: cabecera del XML, líneas con lo elegido (libre con su código) y CUFE', async () => {
    const { s, repo, edicion } = crear();
    const r = await s.crear(
      USUARIO,
      archivo(),
      JSON.stringify({
        lineas: [
          { indice: 1, idProducto: null, tipo: 0 },
          { indice: 2, idProducto: 60, incluir: false },
        ],
      }),
      tiene,
    );
    expect(r).toMatchObject({ id: 900, ref: '(PROV900)', lineas: 2 });
    expect(edicion.crear.mock.calls[0]?.[1]).toMatchObject({
      idProveedor: 137,
      refProveedor: 'FE1234',
      fecha: '2026-12-01',
      vencimiento: '2026-12-31',
      condicionPago: 2,
      modoPago: 4,
    });
    expect(edicion.agregarLinea.mock.calls.map((c) => c[2] as unknown)).toEqual([
      {
        idProducto: 50,
        tipo: 0,
        cantidad: '2',
        precio: '5000',
        descuento: '0',
        iva: '19',
        descripcion: '',
      },
      {
        idProducto: null,
        tipo: 0,
        cantidad: '3',
        precio: '3333.333333',
        descuento: '10',
        iva: '19',
        descripcion: '7701234567890 Jugo <caja>',
      },
    ]);
    expect(repo.guardarCufe).toHaveBeenCalledWith(900, 'abc123cufe', null);
  });

  it('una línea falla: se borra el borrador y se informa el error', async () => {
    const { s, edicion, repo } = crear();
    edicion.agregarLinea
      .mockResolvedValueOnce({ idLinea: 1 })
      .mockRejectedValueOnce(new BadRequestException({ error: 'Sin plantilla contable.' }));
    await expect(s.crear(USUARIO, archivo(), { lineas: [] }, tiene)).rejects.toMatchObject(
      error(/^Línea 2 \(7701234567890\): Sin plantilla contable\.$/),
    );
    expect(edicion.borrar).toHaveBeenCalledWith(USUARIO, 900, tiene);
    // Un error que no es HTTP pasa tal cual.
    edicion.agregarLinea.mockRejectedValueOnce(new Error('IVA'));
    await expect(s.crear(USUARIO, archivo(), { lineas: [] }, tiene)).rejects.toThrow('IVA');
    expect(edicion.borrar).toHaveBeenCalledWith(USUARIO, 900, tiene);
    expect(repo.guardarCufe).not.toHaveBeenCalled();
  });

  it('homologación: guarda el producto elegido para el código, con el NIT y la hora local', async () => {
    const { s, repo, tx } = crear();
    const r = await s.crear(
      USUARIO,
      archivo(),
      {
        lineas: [
          { indice: 0, idProducto: 50 }, // el mismo que se encontró: nada que guardar
          { indice: 1, idProducto: 70 }, // no se encontró: se guarda
          { indice: 2, idProducto: null }, // libre: nada
        ],
      },
      tiene,
    );
    expect(repo.guardarHomologacion.mock.calls).toEqual([
      [
        tx,
        {
          codigo: '7701234567890',
          descripcion: 'Jugo <caja>',
          idProducto: 70,
          idAnterior: null,
        },
        '900123456',
        '2026-12-08 09:30:00',
      ],
    ]);
    expect(r.avisos.join(' ')).not.toMatch(/homologación/);
  });

  it('homologación: cambiar la que traía el código borra la anterior; otra fuente no', async () => {
    const { s, repo } = crear();
    repo.emparejar.mockResolvedValue(new Map([['G400', { ...GASEOSA, fuente: 'homologacion' }]]));
    await s.crear(USUARIO, archivo(), { lineas: [{ indice: 0, idProducto: 51 }] }, tiene);
    expect(repo.guardarHomologacion.mock.calls[0]?.[1]).toMatchObject({
      codigo: 'G400',
      idProducto: 51,
      idAnterior: 50,
    });
    const otra = crear();
    await otra.s.crear(USUARIO, archivo(), { lineas: [{ indice: 0, idProducto: 51 }] }, tiene);
    expect(otra.repo.guardarHomologacion.mock.calls[0]?.[1]).toMatchObject({ idAnterior: null });
  });

  it('homologación que falla (p. ej. sin permiso): la factura queda y se avisa', async () => {
    const { s, repo, edicion } = crear();
    repo.guardarHomologacion.mockRejectedValue(new Error('INSERT command denied'));
    const r = await s.crear(USUARIO, archivo(), { lineas: [{ indice: 1, idProducto: 70 }] }, tiene);
    expect(r.id).toBe(900);
    expect(edicion.borrar).not.toHaveBeenCalled();
    expect(r.avisos.join(' ')).toMatch(/no se pudo guardar la homologación/);
  });

  it('una línea que falla no guarda homologaciones', async () => {
    const { s, repo, edicion } = crear();
    edicion.agregarLinea.mockRejectedValue(new BadRequestException({ error: 'x' }));
    await expect(
      s.crear(USUARIO, archivo(), { lineas: [{ indice: 1, idProducto: 70 }] }, tiene),
    ).rejects.toBeTruthy();
    expect(repo.guardarHomologacion).not.toHaveBeenCalled();
  });

  it('adjunta el archivo subido en los documentos del borrador', async () => {
    const { s, documentos } = crear();
    const a = archivo();
    const r = await s.crear(USUARIO, a, { lineas: [] }, tiene);
    expect(documentos.subir).toHaveBeenCalledWith(
      {
        modulo: 'fournisseur/facture/0/0',
        id: 900,
        subcarpeta: '(PROV900)',
        tipoObjeto: 'invoice_supplier',
      },
      a,
      7,
      1,
    );
    expect(r.avisos.join(' ')).not.toMatch(/adjuntar/);
  });

  it('no se puede adjuntar (p. ej. supera el máximo): la factura queda y se avisa', async () => {
    const { s, documentos, edicion } = crear();
    documentos.subir.mockRejectedValue(
      new BadRequestException({ error: 'El archivo supera el máximo permitido (2048 KB).' }),
    );
    const r = await s.crear(USUARIO, archivo(), { lineas: [] }, tiene);
    expect(r.id).toBe(900);
    expect(edicion.borrar).not.toHaveBeenCalled();
    expect(r.avisos.join(' ')).toMatch(/no se pudo adjuntar el archivo \(El archivo supera/);
  });

  it('una línea que falla no adjunta nada', async () => {
    const { s, documentos, edicion } = crear();
    edicion.agregarLinea.mockRejectedValue(new BadRequestException({ error: 'x' }));
    await expect(s.crear(USUARIO, archivo(), { lineas: [] }, tiene)).rejects.toBeTruthy();
    expect(documentos.subir).not.toHaveBeenCalled();
  });
});
