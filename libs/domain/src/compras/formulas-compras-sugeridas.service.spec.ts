import type { UsuarioAutenticado } from '@erp/domain/auth';
import { FormulasComprasSugeridasService } from './formulas-compras-sugeridas.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const CREAR = (p: string) => p === 'fournisseur.commande.creer';
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });

function crear(
  proveedores = [
    { id: 137, nombre: 'Prov A', proveedor: true, formula: '' },
    { id: 139, nombre: 'Prov B', proveedor: true, formula: 'x1.5' },
  ],
) {
  const repositorio = {
    proveedoresConFormula: vi.fn().mockResolvedValue([]),
    proveedoresParaFormula: vi.fn(async (_tx: unknown, ids: number[]) =>
      proveedores.filter((p) => ids.includes(p.id)),
    ),
    guardarFormula: vi.fn(),
    auditoriaConfiguracion: vi.fn(),
  };
  const servicio = new FormulasComprasSugeridasService(
    repositorio as never,
    { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') } as never,
    { ahora: () => new Date(2026, 11, 6, 10, 0, 0) },
  );
  return { servicio, repositorio };
}

describe('FormulasComprasSugeridasService (getFormulas / saveFormula)', () => {
  it('aplica la fórmula a los elegidos, una auditoría por proveedor con las etiquetas de integros', async () => {
    const { servicio, repositorio } = crear();
    await expect(
      servicio.guardar(USUARIO, { proveedores: [137, 139], formula: '/4x3' }, CREAR),
    ).resolves.toEqual({ guardados: 2 });
    expect(repositorio.guardarFormula).toHaveBeenCalledWith('TX', 137, '/4x3');
    expect(repositorio.auditoriaConfiguracion).toHaveBeenNthCalledWith(1, 'TX', {
      entidad: 1,
      idUsuario: 7,
      ahora: '2026-12-06 10:00:00',
      pestana: 'formulas',
      cambios: [
        {
          campo: 'formula_137',
          etiqueta: 'Fórmula de pedido: Prov A',
          antes: 'Sin configurar',
          despues: 'Semanal (×3 sem)',
        },
      ],
    });
    expect(repositorio.auditoriaConfiguracion.mock.calls[1]?.[1]).toMatchObject({
      cambios: [{ antes: 'Quincenal (×1.5)', despues: 'Semanal (×3 sem)' }],
    });
  });

  it('"Sin configurar" la quita; la que ya tiene esa fórmula no se toca', async () => {
    const { servicio, repositorio } = crear();
    await expect(
      servicio.guardar(USUARIO, { proveedores: [137, 139], formula: '' }, CREAR),
    ).resolves.toEqual({ guardados: 1 });
    expect(repositorio.guardarFormula).toHaveBeenCalledTimes(1);
    expect(repositorio.guardarFormula).toHaveBeenCalledWith('TX', 139, '');
  });

  it('corrige integros: permiso, proveedor de la empresa y fórmula válida', async () => {
    const { servicio, repositorio } = crear([
      { id: 137, nombre: 'Cliente', proveedor: false, formula: '' },
    ]);
    await expect(
      servicio.guardar(USUARIO, { proveedores: [137], formula: 'x30' }, () => false),
    ).rejects.toMatchObject(error(/No tienes permiso/));
    await expect(
      servicio.guardar(USUARIO, { proveedores: [137], formula: 'x30' }, CREAR),
    ).rejects.toMatchObject(error(/#137 no existe o no es un proveedor/));
    await expect(
      servicio.guardar(USUARIO, { proveedores: [999], formula: 'x30' }, CREAR),
    ).rejects.toMatchObject(error(/#999 no existe/));
    await expect(
      servicio.guardar(USUARIO, { proveedores: [137], formula: 'x2' }, CREAR),
    ).rejects.toMatchObject(error(/Fórmula no válida/));
    expect(repositorio.guardarFormula).not.toHaveBeenCalled();
  });
});
