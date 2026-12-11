import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { Foto } from './auditoria-nomina.js';
import type { NominaConfiguracionAuditoriaRepositorio } from './nomina-configuracion-auditoria.repositorio.js';
import type { NominaValoresAnualesRepositorio } from './nomina-valores-anuales.repositorio.js';
import { NominaValoresAnualesService } from './nomina-valores-anuales.service.js';

const admin = { id: 1, login: 'admin', admin: true, entity: 1 } as unknown as UsuarioAutenticado;
const ana = { id: 7, login: 'ana', admin: false, entity: 1 } as unknown as UsuarioAutenticado;
const datos = {
  anio: 2027,
  salarioMinimo: '1500000',
  auxilioTransporte: 210000,
  uvt: '52000',
  uvtRetencion: '95',
};

function crear(sobre: Record<string, unknown> = {}) {
  let n = 0;
  const repo = {
    listar: vi.fn(async () => []),
    paraActualizar: vi.fn(async () => ({ id: 4 })),
    anioOcupado: vi.fn(async () => false),
    crear: vi.fn(async () => undefined),
    modificar: vi.fn(async () => undefined),
    cambiarActivo: vi.fn(async () => undefined),
    eliminar: vi.fn(async () => undefined),
    ...sobre,
  };
  const configuracion = {
    fotoAnios: vi.fn(
      async (): Promise<Foto> =>
        new Map([['anio_2027', { etiqueta: 'Año 2027', valor: `${n++}` }]]),
    ),
    registrarAuditoria: vi.fn(async () => undefined),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const reloj = { ahora: () => new Date(2026, 11, 8, 9, 30, 0) };
  const servicio = new NominaValoresAnualesService(
    repo as unknown as NominaValoresAnualesRepositorio,
    configuracion as unknown as NominaConfiguracionAuditoriaRepositorio,
    transacciones,
    reloj,
  );
  return { repo, configuracion, servicio };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): { error: string } }) => ({
      status: e.getStatus(),
      error: e.getResponse().error,
    }),
  );

describe('NominaValoresAnualesService (diccionario Nomina Año Fiscal)', () => {
  it('solo administradores (dict.php)', async () => {
    const { servicio } = crear();
    expect((await error(servicio.listar(ana)))?.status).toBe(403);
    expect((await error(servicio.crear(ana, datos)))?.status).toBe(403);
  });

  it('crea con pesos enteros como texto y audita como "Valores del año"', async () => {
    const { repo, configuracion, servicio } = crear();
    await servicio.crear(admin, datos);
    expect(repo.crear).toHaveBeenCalledWith('tx', {
      anio: 2027,
      salarioMinimo: '1500000',
      auxilioTransporte: '210000',
      uvt: '52000',
      uvtRetencion: '95',
    });
    expect(configuracion.registrarAuditoria).toHaveBeenCalledWith('tx', {
      modulo: 'nomina_configuracion',
      card: '/custom/nomina/liquidador_list.php#anio',
      elementtype: 'nomina_configuracion',
      idElemento: 1,
      idUsuario: 1,
      ahora: '2026-12-08 09:30:00',
      cambios: [{ campo: 'anio_2027', etiqueta: 'Año 2027', antes: '0', despues: '1' }],
    });
  });

  // Corrige Dolibarr: dict.php aceptaba años repetidos, decimales y años fuera de rango.
  it('rechaza año repetido (409), decimales, faltantes y años fuera de 2000-2100', async () => {
    const ocupado = crear({ anioOcupado: vi.fn(async () => true) });
    expect(await error(ocupado.servicio.crear(admin, datos))).toEqual({
      status: 409,
      error: 'Ya existen los valores del año 2027.',
    });
    const { servicio } = crear();
    expect((await error(servicio.crear(admin, { ...datos, uvt: '52000.5' })))?.status).toBe(400);
    expect((await error(servicio.crear(admin, { ...datos, uvt: undefined })))?.status).toBe(400);
    expect((await error(servicio.crear(admin, { ...datos, anio: 1999 })))?.status).toBe(400);
    expect(
      (await error(servicio.crear(admin, { ...datos, salarioMinimo: '9999999999' })))?.status,
    ).toBe(400);
  });

  it('modificar / activar / eliminar: 404 si no existe; el año se compara sin la propia fila', async () => {
    const vacio = crear({ paraActualizar: vi.fn(async () => undefined) });
    expect((await error(vacio.servicio.eliminar(admin, 9)))?.status).toBe(404);
    const { repo, servicio } = crear();
    await servicio.modificar(admin, 4, datos);
    expect(repo.anioOcupado).toHaveBeenCalledWith('tx', 2027, 4);
    expect((await error(servicio.cambiarActivo(admin, 4, 'si')))?.status).toBe(400);
    await servicio.cambiarActivo(admin, 4, false);
    expect(repo.cambiarActivo).toHaveBeenCalledWith('tx', 4, false);
  });
});
