import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, type LegacyEjecutor, PREFIJO_LEGADO as P } from '@erp/database';
import { sql } from 'drizzle-orm';

/** Una carpeta del menú Informes de Dolibarr (llx_informes_menu_grupo). */
export interface GrupoMenu {
  id: number;
  nombre: string;
  icono: string;
  ancla: string;
  posicion: number;
  predeterminado: boolean;
  consultas: number;
}

/** Una consulta guardada con su lugar en el menú. */
export interface ConsultaEnMenu {
  id: number;
  nombre: string;
  menuNombre: string;
  menuIcono: string;
  idGrupo: number | null;
  idAutor: number;
}

/** Datos de una entrada de llx_menu (como Menubase de Dolibarr). */
export interface EntradaMenu {
  entidad: number;
  leftmenu: string | null;
  fkLeftmenu: string | null;
  posicion: number;
  url: string;
  titulo: string;
  perms: string;
  enabled: string;
}

const t = (nombre: string) => sql.raw(`${P}${nombre}`);
const cadena = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : '';

type Filas = [Array<Record<string, unknown>>];

/**
 * Carpetas del menú Informes de Dolibarr y las entradas de las consultas guardadas en llx_menu
 * (lo mismo que hace custom/informes con Menubase). Solo datos: nunca cambia el esquema.
 */
@Injectable()
export class MenusInformesRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  async grupos(): Promise<GrupoMenu[]> {
    const filas = await this.consultas.filas(
      `SELECT g.rowid, g.nombre, g.icono, g.leftmenu_anchor, g.posicion, g.es_default,
              (SELECT COUNT(*) FROM ${P}informes_cd_consulta c
                WHERE c.fk_menu_grupo = g.rowid AND c.menu_nombre <> '') AS consultas
         FROM ${P}informes_menu_grupo g
        ORDER BY g.es_default DESC, g.posicion, g.nombre`,
    );
    return filas.map((f) => ({
      id: Number(f.rowid),
      nombre: cadena(f.nombre),
      icono: cadena(f.icono),
      ancla: cadena(f.leftmenu_anchor),
      posicion: Number(f.posicion) || 0,
      predeterminado: Number(f.es_default) === 1,
      consultas: Number(f.consultas) || 0,
    }));
  }

  async grupo(ej: LegacyEjecutor, id: number): Promise<GrupoMenu | null> {
    const [filas] = (await ej.execute(sql`
      SELECT rowid, nombre, icono, leftmenu_anchor, posicion, es_default
        FROM ${t('informes_menu_grupo')} WHERE rowid = ${id} FOR UPDATE`)) as unknown as Filas;
    const f = filas[0];
    if (!f) return null;
    return {
      id: Number(f.rowid),
      nombre: cadena(f.nombre),
      icono: cadena(f.icono),
      ancla: cadena(f.leftmenu_anchor),
      posicion: Number(f.posicion) || 0,
      predeterminado: Number(f.es_default) === 1,
      consultas: 0,
    };
  }

  async grupoPredeterminado(ej: LegacyEjecutor): Promise<GrupoMenu | null> {
    const [filas] = (await ej.execute(sql`
      SELECT rowid FROM ${t('informes_menu_grupo')} WHERE es_default = 1 LIMIT 1`)) as unknown as Filas;
    return filas[0] ? this.grupo(ej, Number(filas[0].rowid)) : null;
  }

  async consultasEnMenu(): Promise<ConsultaEnMenu[]> {
    const filas = await this.consultas.filas(
      `SELECT rowid, nombre, menu_nombre, menu_icono, fk_menu_grupo, fk_user_creat
         FROM ${P}informes_cd_consulta ORDER BY nombre`,
    );
    return filas.map((f) => this.consultaDe(f));
  }

  async consulta(ej: LegacyEjecutor, id: number): Promise<ConsultaEnMenu | null> {
    const [filas] = (await ej.execute(sql`
      SELECT rowid, nombre, menu_nombre, menu_icono, fk_menu_grupo, fk_user_creat
        FROM ${t('informes_cd_consulta')} WHERE rowid = ${id} FOR UPDATE`)) as unknown as Filas;
    return filas[0] ? this.consultaDe(filas[0]) : null;
  }

  async consultasDeGrupo(ej: LegacyEjecutor, idGrupo: number): Promise<ConsultaEnMenu[]> {
    const [filas] = (await ej.execute(sql`
      SELECT rowid, nombre, menu_nombre, menu_icono, fk_menu_grupo, fk_user_creat
        FROM ${t('informes_cd_consulta')} WHERE fk_menu_grupo = ${idGrupo}
       ORDER BY rowid`)) as unknown as Filas;
    return filas.map((f) => this.consultaDe(f));
  }

  async contarConsultasDeGrupo(ej: LegacyEjecutor, idGrupo: number): Promise<number> {
    const [filas] = (await ej.execute(sql`
      SELECT COUNT(*) AS n FROM ${t('informes_cd_consulta')}
       WHERE fk_menu_grupo = ${idGrupo}`)) as unknown as Filas;
    return Number(filas[0]?.n) || 0;
  }

  async ponerMenuConsulta(
    ej: LegacyEjecutor,
    id: number,
    menuNombre: string,
    menuIcono: string,
    idGrupo: number | null,
  ): Promise<void> {
    await ej.execute(sql`
      UPDATE ${t('informes_cd_consulta')}
         SET menu_nombre = ${menuNombre}, menu_icono = ${menuIcono}, fk_menu_grupo = ${idGrupo}
       WHERE rowid = ${id}`);
  }

  async editarConsulta(
    ej: LegacyEjecutor,
    id: number,
    nombre: string,
    descripcion: string,
  ): Promise<void> {
    await ej.execute(sql`
      UPDATE ${t('informes_cd_consulta')} SET nombre = ${nombre}, descripcion = ${descripcion}
       WHERE rowid = ${id}`);
  }

  /** Crea la carpeta con un ancla temporal y la fija en informes_grupo_<rowid>. */
  async crearGrupo(
    ej: LegacyEjecutor,
    nombre: string,
    icono: string,
    posicion: number,
    idAutor: number,
  ): Promise<{ id: number; ancla: string }> {
    const temporal = `tmp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const [r] = await ej.execute(sql`
      INSERT INTO ${t('informes_menu_grupo')}
        (nombre, icono, leftmenu_anchor, posicion, es_default, fk_user_creat)
      VALUES (${nombre}, ${icono}, ${temporal}, ${posicion}, 0, ${idAutor})`);
    const id = (r as unknown as { insertId: number }).insertId;
    const ancla = `informes_grupo_${id}`;
    await ej.execute(sql`
      UPDATE ${t('informes_menu_grupo')} SET leftmenu_anchor = ${ancla} WHERE rowid = ${id}`);
    return { id, ancla };
  }

  async actualizarGrupo(
    ej: LegacyEjecutor,
    id: number,
    nombre: string,
    icono: string,
    posicion: number,
  ): Promise<void> {
    await ej.execute(sql`
      UPDATE ${t('informes_menu_grupo')} SET nombre = ${nombre}, icono = ${icono},
        posicion = ${posicion} WHERE rowid = ${id}`);
  }

  async eliminarGrupo(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`DELETE FROM ${t('informes_menu_grupo')} WHERE rowid = ${id}`);
  }

  /**
   * Posición libre para la cabecera de una carpeta nueva (informesPosicionMenuGrupoLibre):
   * MAX(posicion)+10 de las carpetas creadas en el generador, subiendo de 10 en 10 mientras
   * choque con otra cabecera de informes en llx_menu.
   */
  async posicionLibre(ej: LegacyEjecutor, anclasFijas: string[]): Promise<number> {
    const [max] = (await ej.execute(sql`
      SELECT COALESCE(MAX(posicion), 100) AS p FROM ${t('informes_menu_grupo')}
       WHERE leftmenu_anchor NOT IN (${sql.join(
         anclasFijas.map((a) => sql`${a}`),
         sql`, `,
       )})`)) as unknown as Filas;
    let candidata = (Number(max[0]?.p) || 100) + 10;
    const [ocupadas] = (await ej.execute(sql`
      SELECT position FROM ${t('menu')} WHERE module = 'informes' AND url = '#'`)) as unknown as Filas;
    const usadas = new Set(ocupadas.map((f) => Number(f.position)));
    while (usadas.has(candidata)) candidata += 10;
    return candidata;
  }

  async borrarEntradaPorUrl(ej: LegacyEjecutor, url: string): Promise<void> {
    await ej.execute(sql`
      DELETE FROM ${t('menu')} WHERE module = 'informes' AND type = 'left'
         AND mainmenu = 'informes' AND url = ${url}`);
  }

  async borrarEntradaPorLeftmenu(ej: LegacyEjecutor, leftmenu: string): Promise<void> {
    await ej.execute(sql`
      DELETE FROM ${t('menu')} WHERE module = 'informes' AND type = 'left'
         AND mainmenu = 'informes' AND leftmenu = ${leftmenu}`);
  }

  /**
   * Menubase::create con menu_handler 'all': no inserta si ya hay una entrada con el mismo
   * fk_menu (-1), posición y url en la entidad (devuelve false).
   */
  async crearEntrada(ej: LegacyEjecutor, e: EntradaMenu): Promise<boolean> {
    const [existe] = (await ej.execute(sql`
      SELECT COUNT(*) AS n FROM ${t('menu')}
       WHERE menu_handler = 'all' AND fk_menu = -1 AND position = ${e.posicion}
         AND url = ${e.url} AND entity IN (0, ${e.entidad})`)) as unknown as Filas;
    if (Number(existe[0]?.n) > 0) return false;
    await ej.execute(sql`
      INSERT INTO ${t('menu')} (menu_handler, entity, module, type, mainmenu, leftmenu, fk_menu,
        fk_mainmenu, fk_leftmenu, position, url, target, titre, prefix, langs, perms, enabled,
        usertype, showtopmenuinframe)
      VALUES ('all', ${e.entidad}, 'informes', 'left', 'informes', ${e.leftmenu}, -1,
        'informes', ${e.fkLeftmenu}, ${e.posicion}, ${e.url}, '', ${e.titulo}, '',
        'informes@informes', ${e.perms}, ${e.enabled}, 2, 0)`);
    return true;
  }

  private consultaDe(f: Record<string, unknown>): ConsultaEnMenu {
    return {
      id: Number(f.rowid),
      nombre: cadena(f.nombre),
      menuNombre: cadena(f.menu_nombre).trim(),
      menuIcono: cadena(f.menu_icono).trim(),
      idGrupo:
        f.fk_menu_grupo === null || f.fk_menu_grupo === undefined ? null : Number(f.fk_menu_grupo),
      idAutor: Number(f.fk_user_creat),
    };
  }
}
