import { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type {
  ConsultaEnMenu,
  EntradaMenu,
  GrupoMenu,
  MenusInformesRepositorio,
} from './menus-informes.repositorio.js';
import { escaparHtml, MenusInformesService } from './menus-informes.service.js';

const ADMIN: UsuarioAutenticado = { id: 1, login: 'a', nombre: 'A', admin: true, entity: 1 };
const ANA: UsuarioAutenticado = { id: 5, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };

const grupo = (o: Partial<GrupoMenu>): GrupoMenu => ({
  id: 2,
  nombre: 'Cartera',
  icono: 'fa-credit-card',
  ancla: 'informes_grupo_2',
  posicion: 123,
  predeterminado: false,
  consultas: 0,
  ...o,
});

function crear({ libre = true }: { libre?: boolean } = {}) {
  const grupos: GrupoMenu[] = [
    grupo({
      id: 1,
      nombre: 'Informes Dinámico',
      ancla: 'informes_dinamico_grupo',
      predeterminado: true,
    }),
    grupo({ id: 2 }),
    grupo({ id: 3, nombre: 'Ventas', ancla: 'informesVentas', posicion: 2000 }),
  ];
  const consulta: ConsultaEnMenu = {
    id: 27,
    nombre: 'Egresos',
    menuNombre: '',
    menuIcono: '',
    idGrupo: null,
    idAutor: 5,
  };
  const entradas: EntradaMenu[] = [];
  const repo = {
    grupos: vi.fn(async () => grupos),
    grupo: vi.fn(async (_tx: unknown, id: number) => grupos.find((g) => g.id === id) ?? null),
    consultasEnMenu: vi.fn(async () => [
      consulta,
      { ...consulta, id: 28, menuNombre: 'R', idGrupo: 2, idAutor: 1 },
      { ...consulta, id: 29, menuNombre: 'S', idGrupo: 99 },
    ]),
    consulta: vi.fn(async () => consulta),
    consultasDeGrupo: vi.fn(async () => [{ ...consulta, menuNombre: 'Egresos', idGrupo: 2 }]),
    contarConsultasDeGrupo: vi.fn(async () => 0),
    ponerMenuConsulta: vi.fn(async () => undefined),
    crearGrupo: vi.fn(async () => ({ id: 11, ancla: 'informes_grupo_11' })),
    actualizarGrupo: vi.fn(async () => undefined),
    eliminarGrupo: vi.fn(async () => undefined),
    posicionLibre: vi.fn(async () => 133),
    borrarEntradaPorUrl: vi.fn(async () => undefined),
    borrarEntradaPorLeftmenu: vi.fn(async () => undefined),
    crearEntrada: vi.fn(async (_tx: unknown, e: EntradaMenu) => {
      entradas.push(e);
      return libre || entradas.length > 1;
    }),
  };
  const transacciones = {
    ejecutar: vi.fn(async (trabajo: (t: unknown) => Promise<unknown>) => trabajo({})),
  };
  const s = new MenusInformesService(
    repo as unknown as MenusInformesRepositorio,
    transacciones as unknown as TransaccionesLegado,
  );
  return { s, repo, entradas };
}

const estado = async (p: Promise<unknown>) => {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
};

describe('MenusInformesService', () => {
  it('lista la carpeta de cada consulta (-1 fuera, 0 predeterminada) y marca las fijas', async () => {
    const { s } = crear();
    const r = await s.listar(ANA);
    expect(r.carpetas.map((c) => c.fija)).toEqual([false, false, true]);
    expect(r.consultas.map((c) => [c.id, c.grupo, c.propia])).toEqual([
      [27, -1, true],
      [28, 2, false],
      [29, 0, true],
    ]);
  });

  it('mover a una carpeta crea la entrada de llx_menu como Dolibarr (título escapado)', async () => {
    const { s, repo, entradas } = crear();
    const r = await s.moverConsulta(ANA, 27, { grupo: 2, menuNombre: 'Pagos <A&B>' }, false);
    expect(r.grupo).toBe(2);
    expect(repo.ponerMenuConsulta).toHaveBeenCalledWith({}, 27, 'Pagos <A&B>', '', 2);
    expect(repo.borrarEntradaPorUrl).toHaveBeenCalledWith(
      {},
      '/custom/informes/informe_dinamico.php?consulta=27',
    );
    expect(entradas[0]).toMatchObject({
      entidad: 1,
      fkLeftmenu: 'informes_grupo_2',
      posicion: 100027,
      titulo: '<i class="fa fa-file-alt"></i> Pagos &lt;A&amp;B&gt;',
      perms: 'informesUsuarioTieneAccesoMenuNativo(27)',
    });
  });

  it('sacar del menú borra la entrada y no crea otra', async () => {
    const { s, repo, entradas } = crear();
    await s.moverConsulta(ANA, 27, { grupo: -1 }, false);
    expect(repo.borrarEntradaPorUrl).toHaveBeenCalled();
    expect(entradas).toHaveLength(0);
  });

  it('solo el autor, un admin o quien actualiza todas mueve una consulta ajena', async () => {
    const { s } = crear();
    const otro = { ...ANA, id: 9 };
    expect(await estado(s.moverConsulta(otro, 27, { grupo: 0 }, false))).toBe(403);
    expect(await estado(s.moverConsulta(otro, 27, { grupo: 0 }, true))).toBe(0);
  });

  it('carpetas: solo gestores; las fijas y la predeterminada no se tocan', async () => {
    const { s, repo } = crear();
    expect(await estado(s.guardarCarpeta(ANA, null, { nombre: 'X' }, false))).toBe(403);
    expect(await estado(s.guardarCarpeta(ADMIN, 3, { nombre: 'X' }, false))).toBe(409);
    expect(await estado(s.eliminarCarpeta(ADMIN, 1, false))).toBe(409);
    expect(await estado(s.eliminarCarpeta(ADMIN, 3, false))).toBe(409);
    repo.contarConsultasDeGrupo.mockResolvedValueOnce(2);
    expect(await estado(s.eliminarCarpeta(ADMIN, 2, false))).toBe(409);
    expect(await estado(s.eliminarCarpeta(ADMIN, 2, false))).toBe(0);
    expect(repo.borrarEntradaPorLeftmenu).toHaveBeenCalledWith({}, 'informes_grupo_2');
  });

  it('crear carpeta: cabecera en llx_menu; si choca la posición, busca otra libre', async () => {
    const { s, repo, entradas } = crear({ libre: false });
    expect(
      await s.guardarCarpeta(ADMIN, null, { nombre: 'Mis', icono: 'BAD ICON' }, false),
    ).toEqual({
      id: 11,
    });
    expect(repo.crearGrupo).toHaveBeenCalledWith({}, 'Mis', 'fa-bolt', 133, 1);
    expect(entradas).toHaveLength(2);
    expect(entradas[0]).toMatchObject({ leftmenu: 'informes_grupo_11', url: '#', perms: '1' });
    expect(repo.actualizarGrupo).toHaveBeenCalledWith({}, 11, 'Mis', 'fa-bolt', 133);
  });

  it('escaparHtml imita htmlspecialchars con ENT_QUOTES', () => {
    expect(escaparHtml(`a&b<c>"d'`)).toBe('a&amp;b&lt;c&gt;&quot;d&#039;');
  });
});
