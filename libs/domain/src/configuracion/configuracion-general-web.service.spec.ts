import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConfiguracionGeneralWebService } from './configuracion-general-web.service.js';

const admin = {
  id: 7,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;

function crear(constantes: Record<string, string> = {}) {
  const valores = { ...constantes };
  const repo = {
    paises: vi.fn().mockResolvedValue([]),
    pais: vi.fn(async (id: number) => (id === 4 ? { id: 4, code: 'ES', label: 'Spain' } : null)),
    departamentos: vi.fn().mockResolvedValue([]),
    departamento: vi.fn(async (id: number) =>
      id === 246 ? { id: 246, code: '66', nombre: 'Boyacá' } : null,
    ),
    ciudades: vi.fn().mockResolvedValue([]),
    ciudad: vi.fn(async (id: number) => (id === 329 ? { ciudad: 'Tunja', zip: '150003' } : null)),
    ciiu: vi.fn().mockResolvedValue([]),
    clasificacionesTributarias: vi.fn().mockResolvedValue([]),
    autorretenciones: vi.fn().mockResolvedValue([]),
    autorretencionesIca: vi.fn().mockResolvedValue([]),
    legible: vi.fn(async (_k: string, v: string) => v),
    registrarAuditoria: vi.fn(),
  };
  const servicioConstantes = {
    valores: vi.fn(async () => new Map(Object.entries(valores))),
    deEntidad: vi.fn(async (nombres: string[]) =>
      nombres.filter((n) => n in valores).map((n) => ({ nombre: n, valor: valores[n] })),
    ),
    guardar: vi.fn(async (_tx: unknown, k: string, v: string) => {
      if (v === '') delete valores[k];
      else valores[k] = v;
    }),
  };
  const servicio = new ConfiguracionGeneralWebService(
    repo as never,
    servicioConstantes as never,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
    { ahora: () => new Date(2026, 11, 2, 10, 0, 0) },
  );
  return { servicio, repo, valores, servicioConstantes };
}

describe('ConfiguracionGeneralWebService', () => {
  it('Corrige integros: solo administradores', async () => {
    await expect(crear().servicio.pantalla({ ...admin, admin: false })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('empresa: ciudad DIAN con su código postal, CIIU principal, base UVT y país traducido', async () => {
    const { servicio, valores, repo } = crear({
      MAIN_INFO_APE: '1011',
      MAIN_INFO_SOCIETE_STATE: '1:X:Viejo',
    });
    await servicio.guardar(admin, 'empresa', {
      MAIN_INFO_SOCIETE_NOM: 'Mercaboy',
      MAIN_INFO_SOCIETE_TOWN: '329',
      INTEGROS_CIIU_EMPRESA: ['4721', '1011', '4721', '-1'],
      MAIN_INFO_AUTORETENCION_BASE_UVT: '12,5',
      country_id: '4',
      state_id: '',
    });
    expect(valores).toMatchObject({
      MAIN_INFO_SOCIETE_TOWN: 'Tunja',
      MAIN_INFO_SOCIETE_ZIP: '150003',
      MAIN_INFO_SOCIETE_TOWN_ID: '329',
      INTEGROS_CIIU_EMPRESA: '4721,1011',
      MAIN_INFO_APE: '1011',
      MAIN_INFO_AUTORETENCION_BASE_UVT: '12.5',
      MAIN_INFO_SOCIETE_COUNTRY: '4:ES:España',
    });
    // Sin departamento: se borra
    expect(valores.MAIN_INFO_SOCIETE_STATE).toBeUndefined();
    const cambios = repo.registrarAuditoria.mock.calls[0][1].cambios as Array<{
      campo: string;
      etiqueta: string;
    }>;
    expect(cambios.find((c) => c.campo === 'const_MAIN_INFO_SOCIETE_COUNTRY')?.etiqueta).toBe(
      'Compañía: país',
    );
    expect(repo.registrarAuditoria.mock.calls[0][1].card).toBe(
      '/custom/integros/src/configuracion/integros_global_conf.php#1',
    );
  });

  it('Corrige integros: correo, tipo de documento y base UVT inválidos', async () => {
    const { servicio } = crear();
    for (const [s, d] of [
      ['representante', { MAIN_INFO_TIPO_DOC_RP: 'PASAPORTE' }],
      ['contador', { MAIN_INFO_ACCOUNTANT_MAIL: 'sin-arroba' }],
      ['empresa', { MAIN_INFO_AUTORETENCION_BASE_UVT: 'diez' }],
    ] as const) {
      await expect(servicio.guardar(admin, s, d)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('Corrige integros: sin cambios no escribe ni audita', async () => {
    const { servicio, servicioConstantes, repo } = crear({
      MAIN_INFO_NOMBRE_RP: 'Ana',
      MAIN_INFO_TIPO_DOC_RP: 'CC',
    });
    await servicio.guardar(admin, 'representante', {
      MAIN_INFO_NOMBRE_RP: 'Ana',
      MAIN_INFO_TIPO_DOC_RP: 'CC',
    });
    expect(servicioConstantes.guardar).not.toHaveBeenCalled();
    expect(repo.registrarAuditoria).not.toHaveBeenCalled();
  });
});
