import { ForbiddenException } from '@nestjs/common';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AparienciaService } from './apariencia.service.js';

const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const ana = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };

async function crear(logo: string | null = 'logo.png') {
  const raiz = await mkdtemp(join(tmpdir(), 'apariencia-'));
  await mkdir(join(raiz, 'mycompany', 'logos'), { recursive: true });
  await writeFile(join(raiz, 'mycompany', 'logos', 'logo.png'), 'PNG');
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
    { valorDeEntidad: async () => logo ?? undefined } as never,
    { dolibarrDocumentsRoot: raiz } as never,
  );
  return { servicio, guardado, raiz };
}

describe('AparienciaService', () => {
  it('un administrador guarda la paleta global (fk_user 0) y la restablece', async () => {
    const { servicio, guardado, raiz } = await crear();
    expect(await servicio.leer(1)).toEqual({ paleta: null, hayLogo: true });
    const r = await servicio.guardar(admin, { primario: '#C8102E', secundario: '#1f3a93' });
    expect(r.paleta).toEqual({ primario: '#c8102e', secundario: '#1f3a93', terciario: null });
    expect(guardado.has('0|ERP_WEB_APARIENCIA')).toBe(true);
    expect((await servicio.restablecer(admin)).paleta).toBeNull();
    await rm(raiz, { recursive: true, force: true });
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
});
