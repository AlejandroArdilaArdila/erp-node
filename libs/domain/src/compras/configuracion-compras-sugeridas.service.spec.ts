import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConfiguracionComprasSugeridasService } from './configuracion-compras-sugeridas.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const CREAR = (p: string) => p === 'fournisseur.commande.creer';
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });

function crear(inicial: Record<string, string> = {}) {
  const valores = new Map(Object.entries(inicial));
  const repositorio = {
    constantesEntidad: vi.fn(async () => new Map(valores)),
    auditoriaConfiguracion: vi.fn(),
  };
  const constantes = {
    guardar: vi.fn(async (_tx: unknown, nombre: string, valor: string) => {
      if (valor === '') valores.delete(nombre);
      else valores.set(nombre, valor);
    }),
  };
  const servicio = new ConfiguracionComprasSugeridasService(
    repositorio as never,
    constantes as never,
    { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') } as never,
    { ahora: () => new Date(2026, 11, 6, 10, 0, 0) },
  );
  return { servicio, repositorio, constantes };
}

describe('ConfiguracionComprasSugeridasService (savePrecioCompraConfig / savePrecioNegConfig)', () => {
  it('guarda la fuente y el IVA del negociado para la empresa, con la auditoría de integros', async () => {
    const { servicio, repositorio, constantes } = crear();
    await expect(
      servicio.guardar(USUARIO, { fuente: 'ultima_factura', negociadoConIva: true }, CREAR),
    ).resolves.toEqual({ fuente: 'ultima_factura', negociadoConIva: true });
    expect(constantes.guardar).toHaveBeenCalledWith(
      'TX',
      'INTEGROS_COMPRAS_SUGERIDAS_PRECIO',
      'ultima_factura',
      1,
    );
    expect(constantes.guardar).toHaveBeenCalledWith(
      'TX',
      'INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA',
      '1',
      1,
    );
    expect(repositorio.auditoriaConfiguracion).toHaveBeenCalledWith('TX', {
      entidad: 1,
      idUsuario: 7,
      ahora: '2026-12-06 10:00:00',
      cambios: [
        {
          campo: 'precio_compra',
          etiqueta: 'Precio de compra',
          antes: 'Costo promedio (PMP)',
          despues: 'Última factura de compra',
        },
        {
          campo: 'precio_neg_con_iva',
          etiqueta: 'Precio negociado con IVA incluido',
          antes: 'No',
          despues: 'Sí',
        },
      ],
    });
  });

  it('sin cambios no audita; el negociado sin IVA se guarda como 0', async () => {
    const { servicio, repositorio, constantes } = crear({
      INTEGROS_COMPRAS_SUGERIDAS_PRECIO: 'pmp',
    });
    await servicio.guardar(USUARIO, { negociadoConIva: false }, CREAR);
    expect(constantes.guardar).toHaveBeenCalledWith(
      'TX',
      'INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA',
      '0',
      1,
    );
    expect(repositorio.auditoriaConfiguracion).not.toHaveBeenCalled();
  });

  it('permiso de crear órdenes, opción válida y algo que guardar', async () => {
    const { servicio } = crear();
    await expect(servicio.guardar(USUARIO, { fuente: 'pmp' }, () => false)).rejects.toMatchObject(
      error(/No tienes permiso/),
    );
    await expect(servicio.guardar(USUARIO, { fuente: 'otra' }, CREAR)).rejects.toMatchObject(
      error(/Opción de precio no válida/),
    );
    await expect(servicio.guardar(USUARIO, {}, CREAR)).rejects.toMatchObject(
      error(/nada que guardar/),
    );
  });
});
