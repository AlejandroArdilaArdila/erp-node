import { createHash } from 'node:crypto';
import type { TransaccionesLegado } from '@erp/database';
import type { PermisosRepositorio } from './permisos.repositorio.js';
import { leerCookie } from './sesion-web.guard.js';
import { SesionWebService } from './sesion-web.service.js';
import type { NuevoToken, TokenAcceso, TokensRepositorio } from './tokens.repositorio.js';
import type { UsuarioParaLogin, UsuariosRepositorio } from './usuarios.repositorio.js';

/** bcrypt de 'Secreta#2026' generado con PHP password_hash(). */
const BCRYPT = '$2y$10$UeT1cuPSfn23EyQYdUZYweCFhiLtskz02j4m7DaLtmCh89erDWizK';
const USUARIO: UsuarioParaLogin = {
  id: 5,
  login: 'cajero1',
  nombre: 'Ana Pérez',
  admin: false,
  entity: 1,
  statut: 1,
  credenciales: { passCrypted: BCRYPT, passPlano: null },
  apiKeyGuardada: 'k',
};
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

function crear(opciones: { usuario?: UsuarioParaLogin | null } = {}) {
  let ahora = new Date('2026-11-30T15:00:00Z');
  const tokens: Array<TokenAcceso & { creado: NuevoToken }> = [];
  const usuarios = {
    buscarParaLogin: vi.fn(async () =>
      opciones.usuario === undefined ? USUARIO : opciones.usuario,
    ),
    buscarPorId: vi.fn(async () => (opciones.usuario === undefined ? USUARIO : opciones.usuario)),
  };
  const repoTokens = {
    crear: vi.fn(async (_tx: unknown, t: NuevoToken) => {
      tokens.push({
        id: tokens.length + 1,
        idUsuario: t.idUsuario,
        nombre: t.nombre,
        hash: t.hashAcceso,
        expiresAt: t.expiresAt,
        refreshExpiresAt: t.refreshExpiresAt,
        creado: t,
      });
    }),
    buscarPorHashAcceso: vi.fn(async (h: string) => tokens.find((t) => t.hash === h) ?? null),
    marcarUso: vi.fn(),
    eliminar: vi.fn(async (_tx: unknown, id: number) => {
      const i = tokens.findIndex((t) => t.id === id);
      if (i >= 0) tokens.splice(i, 1);
      return i >= 0 ? 1 : 0;
    }),
  };
  const permisos = {
    todos: vi.fn(async () => [
      { modulo: 'facture', perms: 'lire', subperms: null },
      { modulo: 'integros', perms: 'contabilidad', subperms: 'ver' },
      { modulo: null, perms: 'x', subperms: null },
    ]),
  };
  const transacciones = { ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')) };
  const servicio = new SesionWebService(
    usuarios as unknown as UsuariosRepositorio,
    repoTokens as unknown as TokensRepositorio,
    permisos as unknown as PermisosRepositorio,
    transacciones as unknown as TransaccionesLegado,
    { ahora: () => ahora },
  );
  return {
    servicio,
    tokens,
    repoTokens,
    avanzar: (ms: number) => (ahora = new Date(ahora.getTime() + ms)),
  };
}

describe('SesionWebService.iniciar', () => {
  it('con la clave de Dolibarr: guarda solo el sha256 del token, nombre erp-web-…, vence en 12 h', async () => {
    const { servicio, tokens } = crear();
    const r = await servicio.iniciar(' cajero1 ', 'Secreta#2026', '10.0.0.1');
    expect(r).toMatchObject({
      ok: true,
      usuario: { id: 5, login: 'cajero1', nombre: 'Ana Pérez', admin: false },
    });
    if (!r.ok) return;
    expect(r.token).toMatch(/^[0-9a-f]{64}$/);
    expect(tokens[0]?.hash).toBe(sha(r.token));
    expect(tokens[0]?.nombre).toMatch(/^erp-web-[0-9a-f]{12}$/);
    expect(r.vence.getTime() - new Date('2026-11-30T15:00:00Z').getTime()).toBe(12 * 3_600_000);
    // Nunca se responden credenciales.
    expect(JSON.stringify(r.usuario)).not.toMatch(/pass|api|BCRYPT|\$2y/i);
  });

  it.each([
    [undefined, 'x'],
    ['', 'x'],
    ['cajero1', ''],
    [['cajero1'], 'x'],
  ])('datos incompletos (%j) → 400', async (usuario, clave) => {
    const { servicio } = crear();
    expect(await servicio.iniciar(usuario, clave, null)).toMatchObject({ ok: false, status: 400 });
  });

  it('clave incorrecta o usuario inexistente → 401 con el mismo mensaje', async () => {
    const a = await crear().servicio.iniciar('cajero1', 'otra', null);
    const b = await crear({ usuario: null }).servicio.iniciar('nadie', 'Secreta#2026', null);
    expect(a).toEqual({ ok: false, status: 401, error: 'Usuario o clave incorrectos.' });
    expect(b).toEqual(a);
  });

  it('usuario inactivo → 403', async () => {
    const { servicio } = crear({ usuario: { ...USUARIO, statut: 0 } });
    expect(await servicio.iniciar('cajero1', 'Secreta#2026', null)).toMatchObject({ status: 403 });
  });

  it('5 fallos del mismo usuario e IP → 429 (aun con la clave buena) hasta que pasan 15 min', async () => {
    const { servicio, avanzar } = crear();
    for (let i = 0; i < 5; i++) await servicio.iniciar('cajero1', 'mala', '10.0.0.1');
    expect(await servicio.iniciar('cajero1', 'Secreta#2026', '10.0.0.1')).toMatchObject({
      ok: false,
      status: 429,
    });
    // Otra IP no queda bloqueada.
    expect(await servicio.iniciar('cajero1', 'Secreta#2026', '10.0.0.2')).toMatchObject({
      ok: true,
    });
    avanzar(15 * 60_000 + 1);
    expect(await servicio.iniciar('cajero1', 'Secreta#2026', '10.0.0.1')).toMatchObject({
      ok: true,
    });
  });
});

describe('SesionWebService.usuarioDeToken, cerrar y perfil', () => {
  it('token vigente → usuario; vencido, con otro formato o de otro sistema → null', async () => {
    const { servicio, tokens, avanzar } = crear();
    const r = await servicio.iniciar('cajero1', 'Secreta#2026', null);
    if (!r.ok) throw new Error('debía iniciar');
    expect((await servicio.usuarioDeToken(r.token))?.usuario.id).toBe(5);
    expect(await servicio.usuarioDeToken('no-es-un-token')).toBeNull();
    // Un token del POS (otro nombre) no sirve como sesión web.
    tokens[0].nombre = 'pos-caja-1';
    expect(await servicio.usuarioDeToken(r.token)).toBeNull();
    tokens[0].nombre = 'erp-web-abc';
    avanzar(12 * 3_600_000 + 1000);
    expect(await servicio.usuarioDeToken(r.token)).toBeNull();
  });

  it('cerrar borra el token: ya no sirve', async () => {
    const { servicio, tokens } = crear();
    const r = await servicio.iniciar('cajero1', 'Secreta#2026', null);
    if (!r.ok) throw new Error('debía iniciar');
    await servicio.cerrar(r.token);
    expect(tokens).toHaveLength(0);
    expect(await servicio.usuarioDeToken(r.token)).toBeNull();
  });

  it('perfil: permisos "modulo.permiso[.subpermiso]" ordenados, sin los incompletos', async () => {
    const { servicio } = crear();
    expect(await servicio.perfil(USUARIO)).toEqual({
      usuario: { id: 5, login: 'cajero1', nombre: 'Ana Pérez', admin: false, superadmin: false },
      permisos: ['facture.lire', 'integros.contabilidad.ver'],
    });
  });

  it('tienePermiso: exacto o por prefijo de segmento completo; el administrador puede todo', async () => {
    const { servicio } = crear();
    expect(await servicio.tienePermiso(USUARIO, 'facture.lire')).toBe(true);
    expect(await servicio.tienePermiso(USUARIO, 'integros')).toBe(true);
    expect(await servicio.tienePermiso(USUARIO, 'integros.contabilidad')).toBe(true);
    expect(await servicio.tienePermiso(USUARIO, 'societe.lire')).toBe(false);
    expect(await servicio.tienePermiso(USUARIO, 'factur')).toBe(false);
    expect(await servicio.tienePermiso({ ...USUARIO, admin: true }, 'societe.lire')).toBe(true);
  });
});

describe('leerCookie', () => {
  it('lee la cookie pedida entre varias', () => {
    expect(leerCookie('a=1; erp_sesion=abc%20d; b=2', 'erp_sesion')).toBe('abc d');
    expect(leerCookie('a=1', 'erp_sesion')).toBeNull();
    expect(leerCookie(undefined, 'erp_sesion')).toBeNull();
    expect(leerCookie('erp_sesion=%E0%A4%A', 'erp_sesion')).toBeNull();
  });

  it('la revisión de acceso puede rechazar después de la clave, sin crear la sesión', async () => {
    const { servicio } = crear();
    const revisar = vi.fn().mockResolvedValue({ ok: false, error: 'IP no autorizada.' });
    expect(await servicio.iniciar('cajero1', 'Secreta#2026', '8.8.8.8', revisar)).toEqual({
      ok: false,
      status: 403,
      error: 'IP no autorizada.',
    });
    expect(revisar).toHaveBeenCalledWith(expect.objectContaining({ login: 'cajero1' }));
    const malaClave = vi.fn();
    await servicio.iniciar('cajero1', 'otra', '8.8.8.8', malaClave);
    expect(malaClave).not.toHaveBeenCalled();
  });

  it('con horario de acceso la sesión vence al terminar la franja si es antes', async () => {
    const { servicio, tokens } = crear();
    const fin = new Date('2026-11-30T17:00:00Z');
    const r = await servicio.iniciar('cajero1', 'Secreta#2026', null, () =>
      Promise.resolve({ ok: true, venceAntes: fin }),
    );
    expect(r).toMatchObject({ ok: true, vence: fin });
    expect(tokens[0]?.expiresAt).toBe(tokens[0]?.refreshExpiresAt);
    const tarde = await servicio.iniciar('cajero1', 'Secreta#2026', null, () =>
      Promise.resolve({ ok: true, venceAntes: new Date('2026-12-05T00:00:00Z') }),
    );
    // Nunca más allá de las horas normales de la sesión.
    expect(tarde.ok && tarde.vence.getTime()).toBe(
      new Date('2026-11-30T15:00:00Z').getTime() + 12 * 3_600_000,
    );
  });
});
