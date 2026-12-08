import { createHash } from 'node:crypto';
import type { TransaccionesLegado } from '@erp/database';
import type { DirectorioUsuariosService, UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { NominaAjustesRepositorio } from './nomina-ajustes.repositorio.js';
import { NominaAjustesService } from './nomina-ajustes.service.js';

const admin = { id: 1, login: 'admin', admin: true, entity: 1 } as unknown as UsuarioAutenticado;
const ana = { id: 7, login: 'ana', admin: false, entity: 1 } as unknown as UsuarioAutenticado;

function crear(actuales: Record<string, string>) {
  const repo = {
    ciudades: vi.fn(async () => [{ valor: '15001', label: 'Tunja (Boyacá) - 15001' }]),
    tiposNota: vi.fn(async () => [{ valor: '2', label: 'Causación' }]),
    seguridadSocial: vi.fn(async (code: string) =>
      code === 'RIESGO_ARL'
        ? [{ valor: '0.522', label: 'Riesgo I' }]
        : [{ valor: '7', label: 'X' }],
    ),
    registrarAuditoria: vi.fn(async () => undefined),
  };
  const constantes = {
    valores: vi.fn(async () => new Map(Object.entries(actuales))),
    deEntidad: vi.fn(async (nombres: string[]) =>
      nombres.filter((n) => n in actuales).map((n) => ({ nombre: n, valor: actuales[n] })),
    ),
    guardar: vi.fn(async (_tx: unknown, _n: string, _v: string, _e: number) => undefined),
  };
  const usuarios = {
    activos: vi.fn(async () => [{ id: 1, login: 'admin', nombre: 'Ad', apellido: 'Min' }]),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const reloj = { ahora: () => new Date(2026, 11, 8, 9, 30, 0) };
  const servicio = new NominaAjustesService(
    repo as unknown as NominaAjustesRepositorio,
    constantes as unknown as ConstantesService,
    usuarios as unknown as DirectorioUsuariosService,
    transacciones,
    reloj,
  );
  return { repo, constantes, servicio };
}

const status = async (p: Promise<unknown>) =>
  p.then(
    () => 0,
    (e: { getStatus(): number }) => e.getStatus(),
  );

describe('NominaAjustesService (admin/setup.php)', () => {
  it('solo administradores (setup.php exigía admin)', async () => {
    const { servicio } = crear({});
    expect(await status(servicio.pantalla(ana))).toBe(403);
    expect(await status(servicio.guardar(ana, 'general', { UVT: '1' }))).toBe(403);
  });

  // Corrige Dolibarr: la página imprimía la clave del certificado en el HTML.
  it('la pantalla nunca devuelve la clave del certificado', async () => {
    const { servicio } = crear({ dian_cert_pass: 'secreta', dian_softwareId: 'abc' });
    const p = await servicio.pantalla(admin);
    expect(JSON.stringify(p)).not.toContain('secreta');
    expect(p.claveCertificadoGuardada).toBe(true);
    expect(p.secciones['nomina-electronica']).toMatchObject({ dian_softwareId: 'abc' });
  });

  it('guarda solo lo que llega y cambió, saneado; la ciudad fija departamento y municipio', async () => {
    const { constantes, repo, servicio } = crear({ SALARIO_MINIMO: '1300000', HORAS_MES: '230' });
    await servicio.guardar(admin, 'general', {
      SALARIO_MINIMO: '1300000',
      HORAS_MES: ' <b>240</b> ',
      NOMINA_CIUDAD_EMPRESA: '15001',
    });
    expect(constantes.guardar.mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([
      ['DEPARTAMENTO', '15', 1],
      ['MUNICIPIO', '001', 1],
      ['HORAS_MES', '240', 1],
    ]);
    // Primero las que existían, después las nuevas (cada grupo sin distinguir mayúsculas).
    expect(repo.registrarAuditoria).toHaveBeenCalledWith('tx', {
      entidad: 1,
      idUsuario: 1,
      ahora: '2026-12-08 09:30:00',
      cambios: [
        { campo: 'const_HORAS_MES', etiqueta: expect.any(String), antes: '230', despues: '240' },
        { campo: 'const_DEPARTAMENTO', etiqueta: 'DEPARTAMENTO', antes: '', despues: '15' },
        { campo: 'const_MUNICIPIO', etiqueta: 'MUNICIPIO', antes: '', despues: '001' },
      ],
    });
  });

  it('sin cambios no escribe ni audita', async () => {
    const { constantes, repo, servicio } = crear({ PRIMA: '8.33' });
    await servicio.guardar(admin, 'provisiones', { PRIMA: '8.33' });
    expect(constantes.guardar).not.toHaveBeenCalled();
    expect(repo.registrarAuditoria).not.toHaveBeenCalled();
  });

  it('vacío y 0 son lo mismo para la auditoría (pero sí se guarda)', async () => {
    const { constantes, repo, servicio } = crear({ INTERES: '0' });
    await servicio.guardar(admin, 'provisiones', { INTERES: '' });
    expect(constantes.guardar).toHaveBeenCalledWith('tx', 'INTERES', '', 1);
    expect(repo.registrarAuditoria).not.toHaveBeenCalled();
  });

  it('la clave del certificado se audita como huella, nunca en claro', async () => {
    const { repo, servicio } = crear({});
    await servicio.guardar(admin, 'nomina-electronica', { dian_cert_pass: 'Secreta"1<b>x</b>' });
    const huella = createHash('md5').update('Secreta"1x').digest('hex').slice(0, 6);
    const cambios = (repo.registrarAuditoria.mock.calls[0] as unknown[])[1] as {
      cambios: Array<{ despues: string }>;
    };
    expect(cambios.cambios[0]?.despues).toBe(`(oculto, huella ${huella})`);
    expect(JSON.stringify(cambios)).not.toContain('Secreta');
  });

  // Corrige Dolibarr: las listas no se validaban (se guardaba cualquier texto).
  it('rechaza opciones fuera de las listas y secciones desconocidas', async () => {
    const { servicio } = crear({});
    expect(await status(servicio.guardar(admin, 'general', { TIPO_NOMINA: '9' }))).toBe(400);
    expect(await status(servicio.guardar(admin, 'general', { CEO: '55' }))).toBe(400);
    expect(await status(servicio.guardar(admin, 'parafiscales', { SENA: ['x'] }))).toBe(400);
    expect(await status(servicio.guardar(admin, 'otra', {}))).toBe(400);
    expect(await status(servicio.guardar(admin, 'general', { CEO: '-1' }))).toBe(0);
  });

  it('el certificado se sanea como restricthtml', async () => {
    const { constantes, servicio } = crear({});
    await servicio.guardar(admin, 'certificado', {
      NOMINA_CERT_TEMPLATE: '<p onclick="x()">Hola</p><script>y()</script>',
    });
    expect(constantes.guardar).toHaveBeenCalledWith(
      'tx',
      'NOMINA_CERT_TEMPLATE',
      '<p>Hola</p>y()',
      1,
    );
  });
});
