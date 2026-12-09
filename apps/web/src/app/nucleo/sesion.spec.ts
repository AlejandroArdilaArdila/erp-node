import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  type ActivatedRouteSnapshot,
  provideRouter,
  Router,
  type RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { apiInterceptor } from './api.interceptor';
import { MENU } from './menu';
import { sesionGuard, sinSesionGuard } from './sesion.guard';
import { SesionService } from './sesion.service';

const PERFIL = {
  usuario: { id: 5, login: 'cajero1', nombre: 'Ana Pérez', admin: false },
  permisos: ['facture.lire', 'integrospos.cierre.read', 'user.user.lire'],
};

function preparar() {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(withInterceptors([apiInterceptor])),
      provideHttpClientTesting(),
    ],
  });
  return {
    sesion: TestBed.inject(SesionService),
    http: TestBed.inject(HttpTestingController),
    cliente: TestBed.inject(HttpClient),
    router: TestBed.inject(Router),
  };
}

describe('SesionService', () => {
  it('carga la sesión desde la cookie y responde permisos exactos o por módulo', async () => {
    const { sesion, http } = preparar();
    const carga = sesion.cargar();
    http.expectOne('/api/web/sesion').flush(PERFIL);
    expect(await carga).toBe(true);
    expect(sesion.usuario()?.nombre).toBe('Ana Pérez');
    expect(sesion.tiene('facture.lire')).toBe(true);
    expect(sesion.tiene('integrospos')).toBe(true); // algún permiso del módulo
    expect(sesion.tiene('integros')).toBe(false); // "integros" no es prefijo de "integrospos."
    expect(sesion.tiene('societe.lire')).toBe(false);
    expect(sesion.tiene(undefined)).toBe(true);
    // Varios con "|": basta uno (Configuración: administrador o quien ve los bloqueos)
    expect(sesion.tiene('admin|facture.lire')).toBe(true);
    expect(sesion.tiene('admin|integros.bloqueoperiodos.leer')).toBe(false);
  });

  it('funciones encendidas por el cliente: sin la lista (API anterior), ninguna', async () => {
    const { sesion, http } = preparar();
    const carga = sesion.cargar();
    http.expectOne('/api/web/sesion').flush({ ...PERFIL, funciones: ['nomina'] });
    await carga;
    expect(sesion.encendida('nomina')).toBe(true);
    expect(sesion.encendida('otra')).toBe(false);

    const recarga = sesion.cargar(true);
    http.expectOne('/api/web/sesion').flush(PERFIL);
    await recarga;
    expect(sesion.encendida('nomina')).toBe(false);
  });

  it('sin sesión (401): no hay usuario ni permisos y no vuelve a preguntar', async () => {
    const { sesion, http } = preparar();
    const carga = sesion.cargar();
    http.expectOne('/api/web/sesion').flush({ error: 'x' }, { status: 401, statusText: 'No' });
    expect(await carga).toBe(false);
    expect(await sesion.cargar()).toBe(false);
    http.expectNone('/api/web/sesion');
  });

  it('el administrador de Dolibarr ve todos los módulos', async () => {
    const { sesion, http } = preparar();
    const carga = sesion.cargar();
    http
      .expectOne('/api/web/sesion')
      .flush({ ...PERFIL, usuario: { ...PERFIL.usuario, admin: true }, permisos: [] });
    await carga;
    for (const m of MENU.flatMap((g) => g.modulos)) expect(sesion.tiene(m.permiso)).toBe(true);
  });
});

describe('apiInterceptor', () => {
  it('agrega x-erp-web: 1 a la API propia y no a otros orígenes', async () => {
    const { cliente, http } = preparar();
    void firstValueFrom(cliente.get('/api/algo'));
    void firstValueFrom(cliente.get('https://otro.sitio/x'));
    expect(http.expectOne('/api/algo').request.headers.get('x-erp-web')).toBe('1');
    expect(http.expectOne('https://otro.sitio/x').request.headers.has('x-erp-web')).toBe(false);
  });

  it('un 401 de la API (fuera del login) olvida la sesión y lleva al login', async () => {
    const { cliente, http, sesion, router } = preparar();
    const navegar = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const olvidar = vi.spyOn(sesion, 'olvidar');
    const p = firstValueFrom(cliente.get('/api/facturas')).catch(() => 'error');
    http.expectOne('/api/facturas').flush({}, { status: 401, statusText: 'No' });
    expect(await p).toBe('error');
    expect(olvidar).toHaveBeenCalled();
    expect(navegar).toHaveBeenCalledWith(['/login'], expect.anything());
  });

  it('un 401 del login (clave incorrecta) no redirige: lo muestra el formulario', async () => {
    const { cliente, http, router } = preparar();
    const navegar = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const p = firstValueFrom(cliente.post('/api/web/sesion', {})).catch(() => 'error');
    http.expectOne('/api/web/sesion').flush({ error: 'x' }, { status: 401, statusText: 'No' });
    await p;
    expect(navegar).not.toHaveBeenCalled();
  });
});

describe('sesionGuard y sinSesionGuard', () => {
  // Regresión: el Router se pedía con inject() después del `await` (NG0203) y, sin sesión, la
  // raíz del sitio quedaba en blanco en lugar de ir al login.
  const ejecutar = (guard: typeof sesionGuard, url = '/m/terceros') =>
    TestBed.runInInjectionContext(
      () =>
        guard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot) as Promise<
          boolean | UrlTree
        >,
    );

  it('sin sesión: sesionGuard lleva al login con la ruta de vuelta; sinSesionGuard deja pasar', async () => {
    const { http, router } = preparar();
    const p = ejecutar(sesionGuard);
    http.expectOne('/api/web/sesion').flush({ error: 'x' }, { status: 401, statusText: 'No' });
    const destino = await p;
    expect(destino instanceof UrlTree && router.serializeUrl(destino)).toBe(
      '/login?volver=%2Fm%2Fterceros',
    );
    expect(await ejecutar(sinSesionGuard)).toBe(true);
  });

  it('con sesión: sesionGuard deja pasar; sinSesionGuard lleva al inicio', async () => {
    const { http, router } = preparar();
    const p = ejecutar(sesionGuard);
    http.expectOne('/api/web/sesion').flush(PERFIL);
    expect(await p).toBe(true);
    const destino = await ejecutar(sinSesionGuard);
    expect(destino instanceof UrlTree && router.serializeUrl(destino)).toBe('/');
  });
});
