import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { z } from 'zod';
import {
  type ConsultaEnMenu,
  type GrupoMenu,
  MenusInformesRepositorio,
} from './menus-informes.repositorio.js';

/**
 * Carpetas fijas del menú Informes (informesMenusFijos de custom/informes): su cabecera en
 * llx_menu es del módulo, aquí nunca se crea, renombra ni borra; solo se les cuelgan consultas.
 */
export const CARPETAS_FIJAS: Readonly<Record<string, string>> = {
  informesPersonalizados: 'Informes personalizados',
  informesInventarios: 'Inventarios',
  informesVentas: 'Ventas',
  informesCompras: 'Compras',
  informesContables: 'Contabilidad',
  formatosExogena: 'Formatos Exógena',
  auditoria: 'Auditoría',
  informesNomina: 'Nómina',
};
/** Ancla del grupo predeterminado («Informes Dinámico»). */
const ANCLA_PREDETERMINADA = 'informes_dinamico_grupo';
const ICONO_CARPETA = 'fa-bolt';
const ICONO_CONSULTA = 'fa-file-alt';
const ENABLED =
  'isModEnabled("informes") && getDolGlobalString("INFORMES_MODO_CONSULTAS") != "visor"';

const error = (status: HttpStatus, mensaje: string) =>
  new HttpException({ error: mensaje }, status);

/** htmlspecialchars($s, ENT_QUOTES) de PHP. */
export const escaparHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

/** Ícono de Font Awesome válido (como en Dolibarr) o el de reemplazo. */
const icono = (valor: string | undefined, defecto: string): string =>
  valor && /^[a-z][a-z0-9-]{1,58}$/.test(valor) ? valor : defecto;

export const urlConsulta = (id: number) => `/custom/informes/informe_dinamico.php?consulta=${id}`;

const esquemaGrupo = z.object({
  nombre: z.string().trim().min(1).max(255),
  icono: z.string().trim().max(60).optional(),
});

const esquemaMover = z.object({
  /** -1 = fuera del menú; 0 = carpeta predeterminada; >0 = esa carpeta. */
  grupo: z.number().int().min(-1),
  menuNombre: z.string().trim().max(255).optional(),
  menuIcono: z.string().trim().max(60).optional(),
});

export interface CarpetaMenu extends GrupoMenu {
  /** Carpeta fija del módulo: no se renombra ni se elimina. */
  fija: boolean;
}

export interface ConsultaMenuListada {
  id: number;
  nombre: string;
  menuNombre: string;
  menuIcono: string;
  /** -1 fuera del menú; 0 carpeta predeterminada; >0 la carpeta. */
  grupo: number;
  propia: boolean;
}

/**
 * «Organizar menús» del Generador de informes: carpetas del menú Informes de Dolibarr y en cuál
 * aparece cada consulta guardada. Mantiene llx_menu como custom/informes (Menubase), en la misma
 * transacción.
 */
@Injectable()
export class MenusInformesService {
  constructor(
    private readonly repositorio: MenusInformesRepositorio,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  async listar(
    actor: UsuarioAutenticado,
  ): Promise<{ carpetas: CarpetaMenu[]; consultas: ConsultaMenuListada[] }> {
    const [grupos, consultas] = await Promise.all([
      this.repositorio.grupos(),
      this.repositorio.consultasEnMenu(),
    ]);
    const existentes = new Set(grupos.map((g) => g.id));
    const predeterminado = grupos.find((g) => g.predeterminado);
    return {
      carpetas: grupos.map((g) => ({ ...g, fija: g.ancla in CARPETAS_FIJAS })),
      consultas: consultas.map((c) => ({
        id: c.id,
        nombre: c.nombre,
        menuNombre: c.menuNombre,
        menuIcono: c.menuIcono,
        grupo:
          c.menuNombre === ''
            ? -1
            : c.idGrupo !== null && existentes.has(c.idGrupo) && c.idGrupo !== predeterminado?.id
              ? c.idGrupo
              : 0,
        propia: c.idAutor === actor.id,
      })),
    };
  }

  /**
   * Crea (sin id) o cambia una carpeta y rehace su cabecera y las entradas de sus consultas.
   * Corrige Dolibarr: allí cualquier usuario del generador cambia el menú de todos.
   */
  async guardarCarpeta(
    actor: UsuarioAutenticado,
    id: number | null,
    cuerpo: unknown,
    puedeTodas: boolean,
  ): Promise<{ id: number }> {
    this.exigirGestor(actor, puedeTodas);
    const r = esquemaGrupo.safeParse(cuerpo ?? {});
    if (!r.success) throw error(HttpStatus.BAD_REQUEST, 'El nombre es obligatorio.');
    const nombre = r.data.nombre;
    const ico = icono(r.data.icono, ICONO_CARPETA);
    return this.transacciones.ejecutar(async (tx) => {
      if (id === null) {
        const posicion = await this.repositorio.posicionLibre(tx, Object.keys(CARPETAS_FIJAS));
        const nueva = await this.repositorio.crearGrupo(tx, nombre, ico, posicion, actor.id);
        await this.asegurarCabecera(tx, actor.entity, {
          id: nueva.id,
          nombre,
          icono: ico,
          ancla: nueva.ancla,
          posicion,
        });
        return { id: nueva.id };
      }
      const g = await this.repositorio.grupo(tx, id);
      if (!g) throw error(HttpStatus.NOT_FOUND, 'Menú no encontrado.');
      if (g.ancla in CARPETAS_FIJAS) {
        throw error(
          HttpStatus.CONFLICT,
          'Es una carpeta fija del menú: no se puede renombrar desde acá.',
        );
      }
      await this.repositorio.actualizarGrupo(tx, id, nombre, ico, g.posicion);
      await this.asegurarCabecera(tx, actor.entity, { ...g, nombre, icono: ico });
      for (const c of await this.repositorio.consultasDeGrupo(tx, id)) {
        await this.sincronizarConsulta(tx, actor.entity, c, g.ancla);
      }
      return { id };
    });
  }

  async eliminarCarpeta(actor: UsuarioAutenticado, id: number, puedeTodas: boolean): Promise<void> {
    this.exigirGestor(actor, puedeTodas);
    await this.transacciones.ejecutar(async (tx) => {
      const g = await this.repositorio.grupo(tx, id);
      if (!g) throw error(HttpStatus.NOT_FOUND, 'Menú no encontrado.');
      if (g.predeterminado) {
        throw error(HttpStatus.CONFLICT, 'No se puede eliminar el menú predeterminado.');
      }
      if (g.ancla in CARPETAS_FIJAS) {
        throw error(HttpStatus.CONFLICT, 'Es una carpeta fija del menú: no se puede eliminar.');
      }
      const n = await this.repositorio.contarConsultasDeGrupo(tx, id);
      if (n > 0) {
        throw error(
          HttpStatus.CONFLICT,
          `Hay ${n} consulta(s) usando este menú. Reasígnelas a otro menú antes de borrarlo.`,
        );
      }
      await this.repositorio.borrarEntradaPorLeftmenu(tx, g.ancla);
      await this.repositorio.eliminarGrupo(tx, id);
    });
  }

  /** Pone la consulta en una carpeta, la predeterminada o fuera del menú (consulta_mover_menu). */
  async moverConsulta(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
    puedeTodas: boolean,
  ): Promise<ConsultaMenuListada> {
    const r = esquemaMover.safeParse(cuerpo ?? {});
    if (!r.success) throw error(HttpStatus.BAD_REQUEST, 'Datos inválidos.');
    const d = r.data;
    return this.transacciones.ejecutar(async (tx) => {
      const c = await this.repositorio.consulta(tx, id);
      if (!c) throw error(HttpStatus.NOT_FOUND, 'Consulta no encontrada.');
      if (c.idAutor !== actor.id && !actor.admin && !puedeTodas) {
        throw error(
          HttpStatus.FORBIDDEN,
          'Solo el autor (o un admin, o alguien con el permiso "Actualizar todas las consultas") puede mover esta consulta.',
        );
      }
      const menuIcono = d.menuIcono !== undefined ? icono(d.menuIcono, '') : c.menuIcono;
      if (d.grupo === -1) {
        await this.repositorio.ponerMenuConsulta(tx, id, '', menuIcono, c.idGrupo);
        await this.repositorio.borrarEntradaPorUrl(tx, urlConsulta(id));
        return { ...this.listada(actor, c), menuNombre: '', menuIcono, grupo: -1 };
      }
      let ancla = ANCLA_PREDETERMINADA;
      let idGrupo: number | null = null;
      if (d.grupo > 0) {
        const g = await this.repositorio.grupo(tx, d.grupo);
        if (!g || !g.ancla) throw error(HttpStatus.NOT_FOUND, 'La carpeta de destino no existe.');
        ancla = g.ancla;
        idGrupo = g.predeterminado ? null : g.id;
      }
      const menuNombre = d.menuNombre || c.menuNombre || c.nombre;
      await this.repositorio.ponerMenuConsulta(tx, id, menuNombre, menuIcono, idGrupo);
      await this.sincronizarConsulta(tx, actor.entity, { ...c, menuNombre, menuIcono }, ancla);
      return {
        ...this.listada(actor, c),
        menuNombre,
        menuIcono,
        grupo: idGrupo ?? 0,
      };
    });
  }

  private listada(actor: UsuarioAutenticado, c: ConsultaEnMenu): ConsultaMenuListada {
    return {
      id: c.id,
      nombre: c.nombre,
      menuNombre: c.menuNombre,
      menuIcono: c.menuIcono,
      grupo: -1,
      propia: c.idAutor === actor.id,
    };
  }

  private exigirGestor(actor: UsuarioAutenticado, puedeTodas: boolean): void {
    if (!actor.admin && !puedeTodas) {
      throw error(
        HttpStatus.FORBIDDEN,
        'Solo un administrador (o quien pueda actualizar todas las consultas) puede organizar los menús.',
      );
    }
  }

  /** informesSincronizarMenuNativo: borra la entrada de la consulta y, si va en el menú, la crea. */
  private async sincronizarConsulta(
    tx: LegacyEjecutor,
    entidad: number,
    c: ConsultaEnMenu,
    ancla: string,
  ): Promise<void> {
    const url = urlConsulta(c.id);
    await this.repositorio.borrarEntradaPorUrl(tx, url);
    const nombre = c.menuNombre.trim();
    if (nombre === '') return;
    await this.repositorio.crearEntrada(tx, {
      entidad,
      leftmenu: null,
      fkLeftmenu: ancla || ANCLA_PREDETERMINADA,
      posicion: 100_000 + c.id,
      url,
      titulo: `<i class="fa ${c.menuIcono || ICONO_CONSULTA}"></i> ${escaparHtml(nombre)}`,
      perms: `informesUsuarioTieneAccesoMenuNativo(${c.id})`,
      enabled: ENABLED,
    });
  }

  /**
   * informesAsegurarFilaMenuGrupo: rehace la cabecera de la carpeta en llx_menu y, si Menubase
   * la descartó por chocar con otra en la misma posición, le busca una posición libre.
   */
  private async asegurarCabecera(
    tx: LegacyEjecutor,
    entidad: number,
    g: Pick<GrupoMenu, 'id' | 'nombre' | 'icono' | 'ancla' | 'posicion'>,
  ): Promise<void> {
    if (!g.ancla || g.ancla in CARPETAS_FIJAS) return;
    const crear = (posicion: number) =>
      this.repositorio.crearEntrada(tx, {
        entidad,
        leftmenu: g.ancla,
        fkLeftmenu: null,
        posicion,
        url: '#',
        titulo: `<i class="fa ${g.icono || ICONO_CARPETA}"></i> ${escaparHtml(g.nombre)}`,
        perms: '1',
        enabled: `${ENABLED} && informesGrupoMenuVisible("${g.ancla.replace(/[^a-zA-Z0-9_]/g, '')}")`,
      });
    await this.repositorio.borrarEntradaPorLeftmenu(tx, g.ancla);
    if (await crear(g.posicion)) return;
    const posicion = await this.repositorio.posicionLibre(tx, Object.keys(CARPETAS_FIJAS));
    await this.repositorio.actualizarGrupo(tx, g.id, g.nombre, g.icono, posicion);
    await crear(posicion);
  }
}
