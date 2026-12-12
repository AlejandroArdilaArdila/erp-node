import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigGrillasService } from './config-grillas.service.js';

const admin = { id: 1, login: 'a', nombre: 'A', admin: true, entity: 1 };
const ana = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const CONFIG = {
  columnas: [
    { campo: 'documento', visible: true, ancho: 140, fijar: 'izquierda' },
    { campo: 'estado', visible: false, ancho: null, fijar: 'derecha' },
  ],
  tamanoPagina: 50,
};

function crear() {
  const guardado = new Map<string, string>();
  const repo = {
    leer: vi.fn(async (u: number, _e: number, p: string) => guardado.get(`${u}|${p}`) ?? null),
    guardar: vi.fn(async (u: number, _e: number, p: string, v: string) => {
      guardado.set(`${u}|${p}`, v);
    }),
    borrar: vi.fn(async (u: number, _e: number, p: string) => {
      guardado.delete(`${u}|${p}`);
    }),
  };
  return { servicio: new ConfigGrillasService(repo as never), repo, guardado };
}

describe('ConfigGrillasService', () => {
  it('cada usuario guarda y restablece la suya (clave ERP_WEB_GRILLA_<CLAVE>)', async () => {
    const { servicio, guardado } = crear();
    const v = await servicio.guardarUsuario(ana, 'terceros', CONFIG);
    expect(v.usuario).toEqual(CONFIG);
    expect(guardado.has('4|ERP_WEB_GRILLA_TERCEROS')).toBe(true);
    expect((await servicio.borrarUsuario(ana, 'terceros')).usuario).toBeNull();
  });

  it('solo un administrador define la predeterminada (fk_user 0)', async () => {
    const { servicio, guardado } = crear();
    await expect(servicio.guardarPredeterminada(ana, 'terceros', CONFIG)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await servicio.guardarPredeterminada(admin, 'grupos-usuarios', CONFIG);
    expect(guardado.has('0|ERP_WEB_GRILLA_DEF_GRUPOS_USUARIOS')).toBe(true);
    const v = await servicio.leer(ana, 'grupos-usuarios');
    expect(v).toMatchObject({ predeterminada: CONFIG, usuario: null, puedeAdministrar: false });
  });

  it('guarda si el usuario quiere ver los indicadores; las vistas viejas siguen valiendo', async () => {
    const { servicio, guardado } = crear();
    const sinKpi = { ...CONFIG, indicadores: false };
    expect((await servicio.guardarUsuario(ana, 'pedidos', sinKpi)).usuario).toEqual(sinKpi);
    guardado.set('4|ERP_WEB_GRILLA_PEDIDOS', JSON.stringify(CONFIG));
    expect((await servicio.leer(ana, 'pedidos')).usuario).toEqual(CONFIG);
    await expect(
      servicio.guardarUsuario(ana, 'pedidos', { ...CONFIG, indicadores: 'no' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza claves y configuraciones inválidas; ignora lo guardado dañado', async () => {
    const { servicio, guardado } = crear();
    await expect(servicio.leer(ana, '../x')).rejects.toBeInstanceOf(BadRequestException);
    for (const malo of [
      { columnas: [{ campo: 'a b', visible: true, ancho: null, fijar: null }], tamanoPagina: null },
      { ...CONFIG, columnas: [CONFIG.columnas[0], CONFIG.columnas[0]] },
      { ...CONFIG, extra: 1 },
    ]) {
      await expect(servicio.guardarUsuario(ana, 'terceros', malo)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    guardado.set('4|ERP_WEB_GRILLA_TERCEROS', '{dañado');
    expect((await servicio.leer(ana, 'terceros')).usuario).toBeNull();
  });
});
