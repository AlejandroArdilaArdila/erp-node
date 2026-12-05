import type { PreferenciasUsuarioRepositorio } from './preferencias-usuario.repositorio.js';
import { PreferenciasUsuarioService } from './preferencias-usuario.service.js';

const usuario = { id: 7, login: 'u7', nombre: 'U', admin: false, entity: 2 };

describe('PreferenciasUsuarioService', () => {
  const repo = { leer: vi.fn(async () => 'x'), guardar: vi.fn(), borrar: vi.fn() };
  const servicio = new PreferenciasUsuarioService(
    repo as unknown as PreferenciasUsuarioRepositorio,
  );

  it('usa el usuario y la entidad de la sesión', async () => {
    await servicio.guardar(usuario, 'ERP_WEB_TABLERO', '{}');
    expect(repo.guardar).toHaveBeenCalledWith(7, 2, 'ERP_WEB_TABLERO', '{}');
    expect(await servicio.leer(usuario, 'ERP_WEB_TABLERO')).toBe('x');
  });

  it('rechaza claves sin el prefijo ERP_WEB_ (no pisa las preferencias de Dolibarr)', async () => {
    await expect(servicio.guardar(usuario, 'MAIN_LANG_DEFAULT', 'es')).rejects.toThrow();
    await expect(servicio.borrar(usuario, 'GRIDLAYOUT:x')).rejects.toThrow();
    expect(() => servicio.leer(usuario, 'MAIN_THEME')).toThrow();
  });
});
