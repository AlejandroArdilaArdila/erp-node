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
  };
  const edicion = {
    puedeCrear: vi.fn().mockReturnValue(true),
    nueva: vi.fn().mockResolvedValue({ cabecera: { condicionPago: 2, modoPago: 4, cuenta: null } }),
    crear: vi.fn().mockResolvedValue({ id: 900, ref: '(PROV900)' }),
    agregarLinea: vi.fn().mockResolvedValue({ idLinea: 1 }),
    borrar: vi.fn().mockResolvedValue({ ok: true }),
  };
  return { s: new ImportacionXmlCompraService(repo as never, edicion as never), repo, edicion };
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
});
