import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import { LectorConfigService } from './lector-config.service.js';
import type { LectorRepositorio } from './lector.repositorio.js';

const actor = { id: 1, login: 'admin', admin: true, entity: 1 } as unknown as UsuarioAutenticado;
const noAdmin = { ...actor, admin: false } as UsuarioAutenticado;

function crear(constantes: Record<string, string> = {}) {
  const guardadas = new Map<string, string>();
  const comandos: Array<{ tipo: string; numero: string | null; parametros: unknown }> = [];
  const repo = {
    mapeosNoAdmin: vi.fn(async () => [{ idUsuario: 3 }, { idUsuario: 4 }]),
    crearComando: vi.fn(async (_tx: unknown, c: (typeof comandos)[number]) => {
      comandos.push(c);
      return 70 + comandos.length;
    }),
  };
  const servicioConstantes = {
    valores: vi.fn(async () => new Map(Object.entries(constantes))),
    guardar: vi.fn(async (_tx: unknown, nombre: string, valor: string) => {
      guardadas.set(nombre, valor);
    }),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const servicio = new LectorConfigService(
    repo as unknown as LectorRepositorio,
    servicioConstantes as unknown as ConstantesService,
    transacciones,
    { ahora: () => new Date(2026, 11, 10, 9, 0, 0) },
  );
  return { servicio, guardadas, comandos, servicioConstantes };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getResponse(): { error: string } }) => e.getResponse().error,
  );

describe('LectorConfigService (admin/dispositivo_ajax.php)', () => {
  it('solo administradores', async () => {
    const { servicio } = crear();
    expect(await error(servicio.configuracion(noAdmin))).toBe('No autorizado');
    expect(await error(servicio.guardarReglas(noAdmin, {}))).toBe('No autorizado');
    expect(await error(servicio.probar(noAdmin, { tipo: 'test_ping' }))).toBe('No autorizado');
  });

  it('lee la configuración con los valores por defecto del ERP actual y sin la clave', async () => {
    const { servicio } = crear({ INTEGROSTIME_HIKVISION_PASSWORD: 'dolcrypt:AES-256-CTR:x' });
    const c = await servicio.configuracion(actor);
    expect(c.conexion).toEqual({
      host: '',
      puerto: 80,
      https: false,
      usuario: 'admin',
      tieneClave: true,
      fdidRostro: 1,
      modoVerificacion: 'faceOrFpOrCardOrPw',
    });
    expect(JSON.stringify(c)).not.toContain('dolcrypt');
    expect(c.reglas.guardarImagen).toBe(true);
    expect(c.soportaHuella).toBe(true);
    expect(c.modos).toHaveLength(12);
    expect(c.empleadosNoAdmin).toBe(2);
  });

  it('sin sensor de huella oculta y rechaza los modos de solo huella', async () => {
    const { servicio } = crear({
      INTEGROSTIME_HIKVISION_SOPORTA_HUELLA: '0',
      INTEGROSTIME_HIKVISION_VERIFY_MODE: 'fp',
    });
    const c = await servicio.configuracion(actor);
    expect(c.modos.map((m) => m.valor)).not.toContain('fp');
    expect(c.conexion.modoVerificacion).toBe('faceOrFpOrCardOrPw');
    expect(await error(servicio.guardarConexion(actor, { modoVerificacion: 'fpOrCard' }))).toBe(
      'Este equipo no tiene sensor de huella: ese modo dejaría a los empleados sin forma de autenticarse.',
    );
  });

  it('guarda la conexión; la clave vacía se conserva y el host se valida', async () => {
    const { servicio, guardadas } = crear();
    await servicio.guardarConexion(actor, { host: '192.168.1.50', puerto: 8080, clave: '' });
    expect(guardadas.get('INTEGROSTIME_HIKVISION_HOST')).toBe('192.168.1.50');
    expect(guardadas.get('INTEGROSTIME_HIKVISION_PORT')).toBe('8080');
    expect(guardadas.get('INTEGROSTIME_HIKVISION_USUARIO')).toBe('admin');
    expect(guardadas.has('INTEGROSTIME_HIKVISION_PASSWORD')).toBe(false);
    await servicio.guardarConexion(actor, { host: 'lector.local', clave: 'S3creta' });
    expect(guardadas.get('INTEGROSTIME_HIKVISION_PASSWORD')).toBe('S3creta');
    expect(await error(servicio.guardarConexion(actor, { host: 'http://192.168.1.5/x' }))).toMatch(
      /no es válida/,
    );
    expect(await error(servicio.guardarConexion(actor, { puerto: 70000 }))).toBe(
      'Puerto inválido.',
    );
    expect(await error(servicio.guardarConexion(actor, { modoVerificacion: 'otro' }))).toBe(
      'Método de verificación inválido.',
    );
  });

  it('guarda las reglas como 0/1 y rechaza minutos negativos', async () => {
    const { servicio, guardadas } = crear();
    await servicio.guardarReglas(actor, { guardarImagen: true, minutosIntervalo: 5 });
    expect(guardadas.get('INTEGROSTIME_HIKVISION_GUARDAR_IMAGEN')).toBe('1');
    expect(guardadas.get('INTEGROSTIME_HIKVISION_MINUTOS_INTERVALO')).toBe('5');
    expect(guardadas.get('INTEGROSTIME_HIKVISION_ENVIAR_EMAIL_FALLO')).toBe('0');
    expect(await error(servicio.guardarReglas(actor, { minutosIntervalo: -1 }))).toBe(
      'Los minutos no pueden ser negativos.',
    );
  });

  it('mensajes: máximo 16 caracteres, encola configurar_prompt y los guarda', async () => {
    const { servicio, guardadas, comandos } = crear();
    expect(await error(servicio.guardarMensajes(actor, { exito: 'Bienvenido a la tienda' }))).toBe(
      'El mensaje "Autenticación exitosa" no puede tener más de 16 caracteres.',
    );
    const r = await servicio.guardarMensajes(actor, {
      activos: true,
      exito: 'Autenticación OK',
      fallo: 'Rechazado',
    });
    expect(r.idComando).toBe(71);
    expect(comandos[0]).toEqual(
      expect.objectContaining({
        tipo: 'configurar_prompt',
        numero: null,
        parametros: {
          enabled: 1,
          stranger: '',
          authenticationSuccess: 'Autenticación OK',
          authenticationFailed: 'Rechazado',
        },
      }),
    );
    expect(guardadas.get('INTEGROSTIME_HIKVISION_PROMPT_SUCCESS')).toBe('Autenticación OK');
    expect(guardadas.get('INTEGROSTIME_HIKVISION_PROMPT_ENABLED')).toBe('1');
  });

  it('pruebas: solo ping o conexión', async () => {
    const { servicio, comandos } = crear();
    await servicio.probar(actor, { tipo: 'test_conexion' });
    expect(comandos[0]).toEqual(
      expect.objectContaining({ tipo: 'test_conexion', numero: null, parametros: {} }),
    );
    expect(await error(servicio.probar(actor, { tipo: 'sync_usuario' }))).toBe(
      'Tipo de prueba inválido',
    );
  });
});
