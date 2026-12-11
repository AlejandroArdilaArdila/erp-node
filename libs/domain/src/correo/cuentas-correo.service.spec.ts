import { generateKeyPairSync } from 'node:crypto';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { descifrarDolibarr } from '@erp/dolibarr';
import type { CuentaCorreoFila } from './cuentas-correo.repositorio.js';
import { CuentasCorreoService } from './cuentas-correo.service.js';
import { ErrorCorreo } from './proveedores/proveedores.js';

const ADMIN: UsuarioAutenticado = { id: 1, login: 'admin', nombre: 'A', admin: true, entity: 1 };
const CAJERO: UsuarioAutenticado = { id: 7, login: 'cajero', nombre: 'C', admin: false, entity: 1 };
const CLAVE = 'clave-de-la-instancia';
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });

const SMTP = {
  proveedor: 'smtp',
  nombre: 'Facturación',
  remitente: 'Facturacion@Empresa.com',
  servidor: 'smtp.empresa.com',
  puerto: 587,
  seguridad: 'starttls',
  usuario: 'facturacion@empresa.com',
  clave: 'Secreta#1',
};

function crear(o: { instalado?: boolean; cuentas?: CuentaCorreoFila[]; clave?: string } = {}) {
  const cuentas = [...(o.cuentas ?? [])];
  const repo = {
    instalado: vi.fn().mockResolvedValue(o.instalado ?? true),
    cuentas: vi.fn().mockImplementation(() => Promise.resolve(cuentas)),
    cuenta: vi
      .fn()
      .mockImplementation((id: number) =>
        Promise.resolve(cuentas.find((c) => c.id === id) ?? null),
      ),
    nombreUsado: vi.fn().mockResolvedValue(false),
    contar: vi.fn().mockImplementation(() => Promise.resolve(cuentas.length)),
    crear: vi.fn().mockResolvedValue(9),
    editar: vi.fn(),
    eliminar: vi.fn(),
    fijarPorDefecto: vi.fn(),
    guardarPrueba: vi.fn(),
    usos: vi.fn().mockResolvedValue([{ tipo: 'egreso', idCuenta: 2 }]),
    fijarUso: vi.fn(),
    cuentaPara: vi.fn(),
  };
  const proveedores = { enviar: vi.fn().mockResolvedValue({ idMensaje: '<x@y>' }) };
  const transacciones = { ejecutar: (fn: (t: unknown) => unknown) => fn({}) };
  const config = { dolibarrInstanceKey: o.clave ?? CLAVE };
  const reloj = { ahora: () => new Date(2026, 11, 11, 9, 30, 0) };
  return {
    s: new CuentasCorreoService(
      repo as never,
      proveedores as never,
      transacciones as never,
      config as never,
      reloj,
    ),
    repo,
    proveedores,
  };
}

const fila = (p: Partial<CuentaCorreoFila>): CuentaCorreoFila => ({
  id: 2,
  nombre: 'Tesorería',
  proveedor: 'smtp',
  remitente: 'tesoreria@empresa.com',
  nombreRemitente: 'Empresa',
  responderA: '',
  config: '{}',
  porDefecto: false,
  activa: true,
  ultimaPrueba: null,
  pruebaOk: null,
  ultimoError: '',
  ...p,
});

describe('cuentas de correo: configuración', () => {
  it('solo el administrador', async () => {
    await expect(crear().s.estado(CAJERO)).rejects.toMatchObject(e('Solo el administrador'));
  });

  it('sin el script lo dice y lista los tipos de documento', async () => {
    const r = await crear({ instalado: false }).s.estado(ADMIN);
    expect(r).toMatchObject({ instalado: false, script: 'sql/2026-12-11_correo.sql', cuentas: [] });
    expect(r.tipos.map((t) => t.tipo)).toContain('recibo_caja');
  });

  it('crea la cuenta SMTP con la clave cifrada; la primera queda por defecto', async () => {
    const { s, repo } = crear();
    await s.crear(ADMIN, SMTP);
    const d = repo.crear.mock.calls[0]?.[2] as {
      config: string;
      porDefecto: boolean;
      remitente: string;
    };
    expect(d.porDefecto).toBe(true);
    expect(d.remitente).toBe('facturacion@empresa.com');
    const cfg = JSON.parse(d.config) as { clave: string; servidor: string };
    expect(cfg.clave).toMatch(/^dolcrypt:/);
    expect(descifrarDolibarr(cfg.clave, CLAVE)).toBe('Secreta#1');
  });

  it('sin la clave de la instancia no guarda secretos en claro', async () => {
    await expect(crear({ clave: '' }).s.crear(ADMIN, SMTP)).rejects.toMatchObject(
      e('clave de cifrado'),
    );
  });

  it('Microsoft exige el id de la aplicación como GUID y el secreto', async () => {
    const { s } = crear();
    const graph = {
      proveedor: 'graph',
      nombre: 'M365',
      remitente: 'facturacion@empresa.com',
      tenant: 'empresa.onmicrosoft.com',
      clienteId: 'no-es-guid',
      secreto: 'x',
    };
    await expect(s.crear(ADMIN, graph)).rejects.toMatchObject(e('GUID'));
    await expect(
      s.crear(ADMIN, { ...graph, clienteId: '6f1c2a3b-1111-2222-3333-444455556666', secreto: '' }),
    ).rejects.toMatchObject(e('secreto'));
  });

  it('Google lee la llave JSON de la cuenta de servicio y cifra la llave privada', async () => {
    const { s, repo } = crear();
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    await s.crear(ADMIN, {
      proveedor: 'google',
      nombre: 'Gmail',
      remitente: 'nomina@empresa.com',
      credencial: JSON.stringify({
        type: 'service_account',
        client_email: 'erp@proyecto.iam.gserviceaccount.com',
        private_key: pem,
      }),
    });
    const cfg = JSON.parse((repo.crear.mock.calls[0]?.[2] as { config: string }).config) as {
      cuentaServicio: string;
      llavePrivada: string;
    };
    expect(cfg.cuentaServicio).toBe('erp@proyecto.iam.gserviceaccount.com');
    expect(descifrarDolibarr(cfg.llavePrivada, CLAVE)).toBe(pem);
    await expect(
      s.crear(ADMIN, {
        proveedor: 'google',
        nombre: 'G',
        remitente: 'a@b.co',
        credencial: '{"type":"x"}',
      }),
    ).rejects.toMatchObject(e('service_account'));
  });

  it('al editar, la clave vacía conserva la guardada; nunca la devuelve', async () => {
    const guardada = JSON.stringify({
      servidor: 'smtp.empresa.com',
      puerto: 587,
      seguridad: 'starttls',
      usuario: 'u@empresa.com',
      clave: 'dolcrypt:AES-256-CTR:abcdef0123456789:xxxx',
    });
    const { s, repo } = crear({ cuentas: [fila({ config: guardada })] });
    await s.editar(ADMIN, 2, { ...SMTP, nombre: 'Tesorería', clave: '' });
    expect(
      (
        JSON.parse((repo.editar.mock.calls[0]?.[2] as { config: string }).config) as {
          clave: string;
        }
      ).clave,
    ).toBe('dolcrypt:AES-256-CTR:abcdef0123456789:xxxx');
    const r = await s.estado(ADMIN);
    expect(JSON.stringify(r)).not.toContain('dolcrypt');
    expect(r.cuentas[0]).toMatchObject({ conexion: { tieneClave: true }, tipos: ['egreso'] });
  });

  it('no deja eliminar ni desactivar la cuenta por defecto si hay otras', async () => {
    const { s } = crear({ cuentas: [fila({ porDefecto: true }), fila({ id: 3, nombre: 'Otra' })] });
    await expect(s.eliminar(ADMIN, 2)).rejects.toMatchObject(e('marque otra por defecto'));
    await expect(
      s.editar(ADMIN, 2, { ...SMTP, nombre: 'Tesorería', activa: false }),
    ).rejects.toMatchObject(e('No se puede desactivar'));
  });

  it('asigna o quita la cuenta de un tipo de documento', async () => {
    const { s, repo } = crear({ cuentas: [fila({})] });
    expect((await s.asignarUso(ADMIN, { tipo: 'egreso', idCuenta: 2 })).mensaje).toContain(
      'Tesorería',
    );
    expect(repo.fijarUso).toHaveBeenCalledWith(1, 'egreso', 2);
    await s.asignarUso(ADMIN, { tipo: 'egreso', idCuenta: null });
    expect(repo.fijarUso).toHaveBeenLastCalledWith(1, 'egreso', null);
    await expect(s.asignarUso(ADMIN, { tipo: 'otra', idCuenta: null })).rejects.toMatchObject(
      e('Tipo de documento'),
    );
  });
});

describe('cuentas de correo: prueba y envío', () => {
  const cifrada = (clave: string) =>
    JSON.stringify({ servidor: 's', puerto: 25, seguridad: 'ninguna', usuario: '', clave });

  it('la prueba sale con el remitente de la cuenta y queda registrada', async () => {
    const { s, repo, proveedores } = crear({
      cuentas: [fila({ config: cifrada(''), responderA: 'r@empresa.com' })],
    });
    const r = await s.probar(ADMIN, 2, { para: 'Yo@Empresa.com' });
    expect(r).toEqual({
      ok: true,
      mensaje: 'Correo de prueba enviado a yo@empresa.com desde tesoreria@empresa.com.',
    });
    const [, m] = proveedores.enviar.mock.calls[0] as [
      unknown,
      { de: unknown; responderA: string; para: string[] },
    ];
    expect(m).toMatchObject({
      de: { correo: 'tesoreria@empresa.com', nombre: 'Empresa' },
      responderA: 'r@empresa.com',
      para: ['yo@empresa.com'],
    });
    expect(repo.guardarPrueba).toHaveBeenCalledWith(2, {
      ahora: '2026-12-11 09:30:00',
      ok: true,
      error: '',
    });
  });

  it('si el proveedor falla, guarda el error y lo devuelve', async () => {
    const { s, repo, proveedores } = crear({ cuentas: [fila({ config: cifrada('') })] });
    proveedores.enviar.mockRejectedValue(
      new ErrorCorreo('El servidor SMTP rechazó el usuario o la clave.', false),
    );
    expect(await s.probar(ADMIN, 2, { para: 'yo@empresa.com' })).toEqual({
      ok: false,
      mensaje: 'El servidor SMTP rechazó el usuario o la clave.',
    });
    expect(repo.guardarPrueba).toHaveBeenCalledWith(2, expect.objectContaining({ ok: false }));
  });

  it('rechaza adjuntos más grandes que el límite del proveedor', async () => {
    const { s } = crear();
    await expect(
      s.enviarCon(fila({ proveedor: 'graph', config: '{}' }), {
        para: ['a@b.co'],
        asunto: 'x',
        html: 'x',
        adjuntos: [{ nombre: 'grande.pdf', contenido: Buffer.alloc(4 * 1024 * 1024) }],
      }),
    ).rejects.toThrow('máximo de Microsoft 365');
  });
});
