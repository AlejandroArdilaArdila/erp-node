import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { ClienteTienda, RespuestaTienda } from './cliente-tienda.js';
import { baseApiTienda } from './cliente-tienda.js';
import type { TiendaConfigRepositorio } from './tienda-config.repositorio.js';
import { TiendaConfigService, urlTienda } from './tienda-config.service.js';

const actor = { id: 1, login: 'admin', admin: true, entity: 1 } as unknown as UsuarioAutenticado;
const noAdmin = { ...actor, admin: false } as UsuarioAutenticado;

function crear(
  constantes: Record<string, string> = {},
  enTienda = 0,
  respuesta: RespuestaTienda = { status: 200, ok: true, datos: {}, error: '' },
) {
  const guardadas = new Map<string, string>();
  const cliente = { obtener: vi.fn(async () => respuesta) };
  const servicio = new TiendaConfigService(
    { productosEnTienda: vi.fn(async () => enTienda) } as unknown as TiendaConfigRepositorio,
    {
      valores: vi.fn(async () => new Map(Object.entries(constantes))),
      guardar: vi.fn(async (_tx: unknown, nombre: string, valor: string) => {
        guardadas.set(nombre, valor);
      }),
      descifrar: vi.fn((v: string) => v.replace('dolcrypt:', '')),
    } as unknown as ConstantesService,
    {
      ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
    } as unknown as TransaccionesLegado,
    cliente as unknown as ClienteTienda,
  );
  return { servicio, guardadas, cliente };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getResponse(): { error: string } }) => e.getResponse().error,
  );

describe('TiendaConfigService (integrosecommerce/admin/setup.php)', () => {
  it('normaliza la dirección como el ERP actual', () => {
    expect(urlTienda('https://t.co/api/integracion/v1/')).toBe('https://t.co');
    expect(urlTienda(' https://t.co/ ')).toBe('https://t.co');
    expect(baseApiTienda('https://t.co')).toBe('https://t.co/api/integracion/v1');
    expect(baseApiTienda('https://t.co/api/integracion/v1')).toBe(
      'https://t.co/api/integracion/v1',
    );
  });

  it('solo administradores', async () => {
    const { servicio } = crear();
    expect(await error(servicio.configuracion(noAdmin))).toBe('No autorizado');
    expect(await error(servicio.guardar(noAdmin, {}))).toBe('No autorizado');
    expect(await error(servicio.probarConexion(noAdmin))).toBe('No autorizado');
  });

  it('lee los valores por defecto sin devolver la clave', async () => {
    const { servicio } = crear({ INTEGROSECOMMERCE_API_KEY: 'dolcrypt:AES:x' });
    const c = await servicio.configuracion(actor);
    expect(c).toMatchObject({
      tieneClave: true,
      campos: ['nombre', 'descripcion', 'precio', 'iva', 'categoria', 'codigo_barras', 'imagenes'],
      ivaCero: 'exento',
      maxImagenes: 5,
      prefijo: 'ERP',
      bodegas: [],
      categoriaRaiz: null,
    });
    expect(JSON.stringify(c)).not.toContain('dolcrypt');
  });

  it('guarda todo, conserva la clave vacía y ordena los campos', async () => {
    const { servicio, guardadas } = crear();
    const r = await servicio.guardar(actor, {
      url: 'https://tienda.co/api/integracion/v1',
      habilitado: true,
      campos: ['stock', 'nombre'],
      bodegas: [3, 1, 3],
      categoriaRaiz: 12,
      maxImagenes: 7,
    });
    expect(r.avisos).toEqual([]);
    expect(guardadas.get('INTEGROSECOMMERCE_URL')).toBe('https://tienda.co');
    expect(guardadas.has('INTEGROSECOMMERCE_API_KEY')).toBe(false);
    expect(guardadas.get('INTEGROSECOMMERCE_HABILITADO')).toBe('1');
    expect(guardadas.get('INTEGROSECOMMERCE_CAMPOS')).toBe('nombre,stock');
    expect(guardadas.get('INTEGROSECOMMERCE_BODEGAS')).toBe('3,1');
    expect(guardadas.get('INTEGROSECOMMERCE_CATEGORIA_RAIZ')).toBe('12');
    expect(guardadas.get('INTEGROSECOMMERCE_CATEGORIA_EXCLUIR')).toBe('');
    expect(guardadas.get('INTEGROSECOMMERCE_MAX_IMAGENES')).toBe('7');
  });

  it('avisa si la clave no parece de la tienda, pero la guarda', async () => {
    const { servicio, guardadas } = crear();
    const r = await servicio.guardar(actor, { clave: 'abc' });
    expect(r.avisos).toEqual(['La clave no parece válida: empieza por "i365_".']);
    expect(guardadas.get('INTEGROSECOMMERCE_API_KEY')).toBe('abc');
  });

  it('rechaza dirección, prefijo e imágenes inválidos', async () => {
    const { servicio } = crear();
    expect(await error(servicio.guardar(actor, { url: 'tienda.co' }))).toBe(
      'La dirección de la tienda debe empezar por https:// (o http://).',
    );
    expect(await error(servicio.guardar(actor, { prefijo: 'ERP 1' }))).toBe(
      'El prefijo solo puede tener letras, números y _ . : - (hasta 20).',
    );
    expect(await error(servicio.guardar(actor, { maxImagenes: 11 }))).toBe(
      'El máximo de imágenes va de 1 a 10.',
    );
    expect(await error(servicio.guardar(actor, { campos: ['precio', 'oferta'] }))).toBe(
      'Campo desconocido: oferta.',
    );
  });

  it('no deja cambiar el prefijo si ya hay productos en la tienda', async () => {
    const { servicio } = crear({ INTEGROSECOMMERCE_PREFIJO: 'ERP' }, 40);
    expect(await error(servicio.guardar(actor, { prefijo: 'MB' }))).toMatch(/duplicaría/);
    expect(await error(servicio.guardar(actor, { prefijo: 'ERP' }))).toBeNull();
  });

  it('probar conexión: informa la clave y los alcances que faltan', async () => {
    const { servicio, cliente } = crear(
      { INTEGROSECOMMERCE_URL: 'https://t.co', INTEGROSECOMMERCE_API_KEY: 'dolcrypt:i365_k' },
      0,
      { status: 200, ok: true, datos: { clave: 'ERP', alcances: ['productos'] }, error: '' },
    );
    const r = await servicio.probarConexion(actor);
    expect(cliente.obtener).toHaveBeenCalledWith('https://t.co', 'i365_k', '/');
    expect(r.ok).toBe(true);
    expect(r.mensaje).toBe('Conexión correcta con la clave "ERP". Alcances: productos.');
    expect(r.avisos).toHaveLength(2);
    const sinConfig = crear();
    expect(await error(sinConfig.servicio.probarConexion(actor))).toBe(
      'La tienda no está configurada (URL o clave de API).',
    );
  });
});
