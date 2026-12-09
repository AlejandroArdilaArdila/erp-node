import { ForbiddenException } from '@nestjs/common';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AparienciaService } from './apariencia.service.js';

const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const ana = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };

async function crear(logo: string | null = 'logo.png', otras: Record<string, string> = {}) {
  const raiz = await mkdtemp(join(tmpdir(), 'apariencia-'));
  await mkdir(join(raiz, 'mycompany', 'logos'), { recursive: true });
  await writeFile(join(raiz, 'mycompany', 'logos', 'logo.png'), 'PNG');
  await mkdir(join(raiz, 'mycompany', 'logos', 'thumbs'), { recursive: true });
  await writeFile(join(raiz, 'mycompany', 'logos', 'icono.png'), 'GRANDE');
  await writeFile(join(raiz, 'mycompany', 'logos', 'thumbs', 'icono_mini.png'), 'MINI');
  await writeFile(join(raiz, 'secreto.png'), 'NO');
  const guardado = new Map<string, string>();
  const preferencias = {
    leer: vi.fn(async (u: number, _e: number, p: string) => guardado.get(`${u}|${p}`) ?? null),
    guardar: vi.fn(async (u: number, _e: number, p: string, v: string) => {
      guardado.set(`${u}|${p}`, v);
    }),
    borrar: vi.fn(async (u: number, _e: number, p: string) => {
      guardado.delete(`${u}|${p}`);
    }),
  };
  const servicio = new AparienciaService(
    preferencias as never,
    {
      valorDeEntidad: async (c: string) =>
        c === 'MAIN_INFO_SOCIETE_LOGO' ? (logo ?? undefined) : otras[c],
      valores: async (nombres: string[]) =>
        new Map(nombres.filter((n) => n in otras).map((n) => [n, otras[n]])),
    } as never,
    { dolibarrDocumentsRoot: raiz } as never,
  );
  return { servicio, guardado, raiz };
}

describe('AparienciaService', () => {
  it('separadores de búsqueda: los de Dolibarr, por defecto "/" y ";"; vacío = apagado', async () => {
    const { servicio, raiz } = await crear('logo.png', {
      SEPARADOR_BUSQUEDA: '+',
      SEPARADOR_BUSQUEDA_O: '',
    });
    expect((await servicio.leer(1)).separadoresBusqueda).toEqual({ y: '+', o: '' });
    await rm(raiz, { recursive: true, force: true });
  });

  it('un administrador guarda la paleta global (fk_user 0) y la restablece', async () => {
    const { servicio, guardado, raiz } = await crear();
    expect(await servicio.leer(1)).toEqual({
      paleta: null,
      hayLogo: true,
      hayLogoCuadrado: false,
      separadoresBusqueda: { y: '/', o: ';' },
    });
    const r = await servicio.guardar(admin, { primario: '#C8102E', secundario: '#1f3a93' });
    expect(r.paleta).toEqual({
      primario: '#c8102e',
      secundario: '#1f3a93',
      terciario: null,
      menu: null,
      barra: null,
      seleccion: null,
      insignia: null,
      accion: null,
      negativo: null,
      sube: null,
      baja: null,
      igual: null,
      margenAlto: null,
      margenMedio: null,
      margenBajo: null,
      enlace: null,
      umbralMargenAlto: null,
      umbralMargenBajo: null,
      docFacturaVenta: null,
      docFacturaCompra: null,
      docNotaCredito: null,
      docSoporte: null,
      docAnticipo: null,
      kpisApagados: [],
    });
    expect(guardado.has('0|ERP_WEB_APARIENCIA')).toBe(true);
    expect((await servicio.restablecer(admin)).paleta).toBeNull();
    await rm(raiz, { recursive: true, force: true });
  });

  it('zonas: menú, barra, selección, insignia, botón principal y negativos; inválidas se rechazan', async () => {
    const { servicio } = await crear();
    const r = await servicio.guardar(admin, {
      primario: '#059669',
      menu: '#064E3B',
      barra: '#FFFFFF',
      seleccion: '#d1fae5',
      insignia: '#eef2ff',
      accion: '#16a34a',
      negativo: '#dc2626',
    });
    expect(r.paleta).toMatchObject({
      menu: '#064e3b',
      barra: '#ffffff',
      seleccion: '#d1fae5',
      insignia: '#eef2ff',
      accion: '#16a34a',
      negativo: '#dc2626',
    });
    await expect(
      servicio.guardar(admin, { primario: '#059669', menu: 'oscuro' }),
    ).rejects.toMatchObject({ response: { error: 'Color inválido (formato #rrggbb).' } });
  });

  it('indicadores y tipos de documento; umbrales del margen ordenados', async () => {
    const { servicio } = await crear();
    const r = await servicio.guardar(admin, {
      primario: '#059669',
      sube: '#FEE2E2',
      baja: '#dcfce7',
      margenAlto: '#059669',
      enlace: '#2563eb',
      umbralMargenAlto: 12,
      umbralMargenBajo: 8,
      docNotaCredito: '#e11d48',
    });
    expect(r.paleta).toMatchObject({
      sube: '#fee2e2',
      baja: '#dcfce7',
      igual: null,
      umbralMargenAlto: 12,
      umbralMargenBajo: 8,
      docNotaCredito: '#e11d48',
      docFacturaVenta: null,
    });
    await expect(
      servicio.guardar(admin, { primario: '#059669', umbralMargenAlto: 5, umbralMargenBajo: 8 }),
    ).rejects.toMatchObject({
      response: { error: 'El margen bajo no puede ser mayor que el alto.' },
    });
    await expect(
      servicio.guardar(admin, { primario: '#059669', umbralMargenAlto: '12' }),
    ).rejects.toMatchObject({ response: { error: 'Umbral inválido.' } });
  });

  it('KPI apagados por listado: sin repetir y ordenados; un listado desconocido se rechaza', async () => {
    const { servicio } = await crear();
    const r = await servicio.guardar(admin, {
      primario: '#059669',
      kpisApagados: ['facturas-venta', 'facturas-proveedor', 'facturas-venta'],
    });
    expect(r.paleta?.kpisApagados).toEqual(['facturas-proveedor', 'facturas-venta']);
    await expect(
      servicio.guardar(admin, { primario: '#059669', kpisApagados: ['otro'] }),
    ).rejects.toMatchObject({ response: { error: 'Listado desconocido.' } });
  });

  it('solo administradores; colores inválidos se rechazan; lo guardado dañado se ignora', async () => {
    const { servicio, guardado, raiz } = await crear();
    await expect(servicio.guardar(ana, { primario: '#000000' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(servicio.restablecer(ana)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(servicio.guardar(admin, { primario: 'red' })).rejects.toThrow();
    await expect(
      servicio.guardar(admin, { primario: '#000000', otro: '#ffffff' }),
    ).rejects.toThrow();
    guardado.set('0|ERP_WEB_APARIENCIA', '{dañado');
    expect((await servicio.leer(1)).paleta).toBeNull();
    await rm(raiz, { recursive: true, force: true });
  });

  it('logo: el de mycompany/logos; un nombre con ruta o que no es imagen no se entrega', async () => {
    const ok = await crear('logo.png');
    const l = await ok.servicio.logo(1);
    expect(l?.tipo).toBe('image/png');
    l?.flujo.destroy();
    await rm(ok.raiz, { recursive: true, force: true });
    for (const nombre of ['../../secreto.png', 'logo.php', null]) {
      const { servicio, raiz } = await crear(nombre);
      expect(await servicio.logo(1)).toBeNull();
      expect((await servicio.leer(1)).hayLogo).toBe(false);
      await rm(raiz, { recursive: true, force: true });
    }
  });

  it('logo cuadrado: la miniatura de thumbs; sin ella, el original; sin constante, null', async () => {
    const leerTodo = async (f: NodeJS.ReadableStream) => {
      let t = '';
      for await (const c of f) t += String(c);
      return t;
    };
    const { servicio, raiz } = await crear('logo.png', {
      MAIN_INFO_SOCIETE_LOGO_SQUARRED: 'icono.png',
      MAIN_INFO_SOCIETE_LOGO_SQUARRED_MINI: 'icono_mini.png',
      MAIN_INFO_SOCIETE_LOGO_SQUARRED_SMALL: 'no_existe.png',
    });
    expect((await servicio.leer(1)).hayLogoCuadrado).toBe(true);
    const mini = await servicio.logoCuadrado(1, 'mini');
    expect(await leerTodo(mini!.flujo)).toBe('MINI');
    const pequeno = await servicio.logoCuadrado(1, 'pequeno');
    expect(await leerTodo(pequeno!.flujo)).toBe('GRANDE');
    await rm(raiz, { recursive: true, force: true });
    const sin = await crear('logo.png', { MAIN_INFO_SOCIETE_LOGO_SQUARRED_MINI: '../logo.png' });
    expect(await sin.servicio.logoCuadrado(1, 'mini')).toBeNull();
    expect((await sin.servicio.leer(1)).hayLogoCuadrado).toBe(false);
    await rm(sin.raiz, { recursive: true, force: true });
  });
});
