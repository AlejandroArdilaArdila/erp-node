import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  DirectorioUsuariosService,
  type NombreUsuario,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  exigirAccesoAUsuario,
  PhpDecimal,
  phpEntero,
  phpEsFalso,
  phpEsNumerico,
  type PhpJson,
  phpJsonDecode,
  phpTrim,
  phpVacio,
  puedeVerUsuario,
  Reloj,
} from '@erp/shared';
import { esSelectSeguro } from './consultas-dinamicas.service.js';
import { ConstantesService } from '@erp/domain/configuracion';
import { type Dashboard, DashboardsRepositorio } from './dashboards.repositorio.js';

const COLOR_POR_DEFECTO = '#6d28d9';
const ICONO_POR_DEFECTO = 'fa-chart-line';

/** Elemento de GET /api.php/informes/dashboarddinamico/dashboards (contrato apipos). */
export interface DashboardListadoLegado {
  rowid: number;
  nombre: string;
  descripcion: string;
  color_tema: string;
  icono: string;
  es_publico: number;
  n_widgets: number;
  date_creation: string;
  tms: string | null;
  propia: boolean;
  autor: string;
}

/** Respuesta de GET /api.php/informes/dashboarddinamico/dashboards/{id} (contrato apipos). */
export interface DashboardDetalleLegado {
  rowid: number;
  nombre: string;
  descripcion: string;
  color_tema: string;
  icono: string;
  es_publico: number;
  fk_user_creat: number;
  date_creation: string;
  tms: string | null;
  tabs: Array<{ orden: number; nombre: string; total_widgets: number }>;
}

/** `$t['clave'] ?? null` sobre un elemento de tabs_json (que puede no ser un array). */
function campo(valor: PhpJson, clave: string): PhpJson {
  return valor instanceof Map ? (valor.get(clave) ?? null) : null;
}

/** `(string)` de PHP para un valor de JSON. Un array da "Array" con un warning: Laravel responde 500. */
function textoPhp(valor: PhpJson): string {
  if (valor === null || valor === false) return '';
  if (valor === true) return '1';
  if (typeof valor === 'string') return valor;
  if (typeof valor === 'number' || typeof valor === 'bigint') return String(valor);
  if (valor instanceof PhpDecimal) return String(Number(valor.valor.toPrecision(14)));
  throw new Error('(string) de un array: "Array to string conversion" (500 en apipos)');
}

/** `(int)` de PHP para un valor de JSON. */
function enteroPhp(valor: PhpJson): number {
  if (valor instanceof PhpDecimal) return Math.trunc(valor.valor);
  if (valor instanceof Map) return valor.size > 0 ? 1 : 0;
  if (typeof valor === 'bigint') return Number(valor);
  return phpEntero(valor);
}

/**
 * Conversión de `{id}` a int que hace Laravel al llamar `detalle(int $id)`: un
 * texto numérico de PHP (con espacios, signo, decimales o exponente) se trunca;
 * cualquier otro produce un TypeError (500).
 */
export function idDeRuta(id: string): number {
  if (!/^\s*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?\s*$/.test(id)) {
    throw new Error(`detalle(): Argument #1 ($id) must be of type int, string given`);
  }
  return Math.trunc(Number(id));
}

/** normalizarFecha: 'YYYY-MM-DD' o null. */
function fechaValida(valor: unknown): string | null {
  const t = phpTrim(
    typeof valor === 'string' ? valor : typeof valor === 'number' ? String(valor) : '',
  );
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
}

/** Valores para interpolar el SQL de un widget. */
interface ContextoWidget {
  hoy: Date;
  idUsuario: number;
  constantes: Map<string, string>;
}

/** Nombres de constantes que el SQL del widget necesita ({{const:…}}, {{constfecha:…}}, {{si_modulo:…}}). */
function constantesDeWidget(sql: string): string[] {
  const nombres = new Set<string>();
  for (const m of sql.matchAll(/\{\{(?:const|constfecha):([A-Z0-9_]+)/g)) nombres.add(m[1]);
  for (const m of sql.matchAll(/\{\{si_modulo:([a-z0-9_]+)\}\}/gi)) {
    nombres.add(`MAIN_MODULE_${m[1].toUpperCase()}`);
  }
  return [...nombres];
}

/**
 * dashboardInterpolarVariables del ERP (custom/informes/lib/dashboard_ajax.php):
 * {{si_modulo:x}}…{{fin_modulo}}, las variables de fecha (en hora local),
 * {{user_id}}, {{entity}}, {{const:NOMBRE|defecto}} y {{constfecha:NOMBRE|aaaa-mm-dd}}.
 * apipos solo tenía las de fecha (B31).
 */
function interpolar(sql: string, extra: Record<string, string>, ctx: ContextoWidget): string {
  const { hoy } = ctx;
  const dos = (n: number) => String(n).padStart(2, '0');
  const ymd = (f: Date) => `${f.getFullYear()}-${dos(f.getMonth() + 1)}-${dos(f.getDate())}`;
  const menos = (dias: number) => new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - dias);
  // modify('-1 month') de PHP: mismo día del mes anterior (31 de marzo → 3 de marzo).
  const mesAnterior = new Date(hoy.getFullYear(), hoy.getMonth() - 1, hoy.getDate());
  const anio = hoy.getFullYear();
  const variables: Record<string, string> = {
    mes_actual: dos(hoy.getMonth() + 1),
    anio_actual: String(anio),
    anio_anterior: String(anio - 1),
    anio_hace_2: String(anio - 2),
    mes_anterior: dos(mesAnterior.getMonth() + 1),
    anio_mes_anterior: String(mesAnterior.getFullYear()),
    fecha_hoy: ymd(hoy),
    fecha_inicio_mes: `${anio}-${dos(hoy.getMonth() + 1)}-01`,
    fecha_fin_mes: ymd(new Date(anio, hoy.getMonth() + 1, 0)),
    fecha_inicio_anio: `${anio}-01-01`,
    fecha_fin_anio: `${anio}-12-31`,
    fecha_hoy_menos_7d: ymd(menos(7)),
    fecha_hoy_menos_30d: ymd(menos(30)),
    fecha_hoy_menos_90d: ymd(menos(90)),
    user_id: String(ctx.idUsuario),
    entity: '1',
    ...extra,
  };
  const constante = (nombre: string, defecto: string) => ctx.constantes.get(nombre) ?? defecto;
  sql = sql.replace(
    /\{\{si_modulo:([a-z0-9_]+)\}\}([\s\S]*?)\{\{fin_modulo\}\}/gi,
    (_t, modulo: string, trozo: string) =>
      phpEsFalso(constante(`MAIN_MODULE_${modulo.toUpperCase()}`, '')) ? '' : trozo,
  );
  for (const [k, v] of Object.entries(variables)) sql = sql.split(`{{${k}}}`).join(v);
  sql = sql.replace(
    /\{\{const:([A-Z0-9_]+)(?:\|(-?[0-9.]+))?\}\}/g,
    (_t, nombre: string, def?: string) => {
      const defecto = def !== undefined && def !== '' ? def : '0';
      const valor = constante(nombre, defecto);
      return phpEsNumerico(valor) ? String(Number(valor.trim())) : String(Number(defecto));
    },
  );
  return sql.replace(
    /\{\{constfecha:([A-Z0-9_]+)(?:\|(\d{4}-\d{2}-\d{2}))?\}\}/g,
    (_t, nombre: string, def?: string) => {
      const defecto = def ?? '1970-01-01';
      const valor = phpTrim(constante(nombre, defecto));
      return /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor : defecto;
    },
  );
}

@Injectable()
export class DashboardsService {
  private readonly logger = new Logger(DashboardsService.name);

  constructor(
    private readonly dashboards: DashboardsRepositorio,
    private readonly directorio: DirectorioUsuariosService,
    private readonly reloj: Reloj,
    private readonly constantes: ConstantesService,
  ) {}

  /**
   * Réplica de DashboardService::listarDashboards (apipos): dashboards propios
   * de `idUsuario` y los públicos.
   *
   * Corrige apipos (S3, ADR 0008): `user_id` (si no es 0) debe ser el dueño de
   * la DOLAPIKEY o la DOLAPIKEY debe ser de un administrador; si no, 403. Con 0
   * se listan solo los públicos, como antes.
   */
  async listar(
    idUsuario: number,
    actual: UsuarioAutenticado,
  ): Promise<{ total: number; dashboards: DashboardListadoLegado[] }> {
    if (idUsuario !== 0) exigirAccesoAUsuario(actual, idUsuario);
    const filas = await this.dashboards.visiblesPara(idUsuario);
    // apipos hace LEFT JOIN con llx_user; aquí los nombres los da el dominio auth.
    const autores =
      filas.length > 0
        ? await this.directorio.nombresPorIds(filas.map((d) => d.idAutor))
        : new Map<number, NombreUsuario>();

    const lista = filas.map((d) => {
      const autor = autores.get(d.idAutor);
      const nombreAutor = phpTrim(`${autor?.nombre ?? ''} ${autor?.apellido ?? ''}`);
      return {
        rowid: d.id,
        nombre: d.nombre,
        descripcion: d.descripcion ?? '',
        color_tema: phpVacio(d.colorTema) ? COLOR_POR_DEFECTO : (d.colorTema as string),
        icono: phpVacio(d.icono) ? ICONO_POR_DEFECTO : (d.icono as string),
        es_publico: d.esPublico,
        n_widgets: d.totalWidgets,
        date_creation: d.fechaCreacion,
        tms: d.tms,
        propia: d.idAutor === idUsuario,
        autor: nombreAutor !== '' ? nombreAutor : '—',
      };
    });
    return { total: lista.length, dashboards: lista };
  }

  /**
   * Réplica de DashboardService::obtenerDashboard (apipos): metadatos y tabs
   * (de tabs_json, con la cantidad de widgets de cada una, ordenadas por
   * `orden`). No existe → 404 { "error": "Dashboard no encontrado" }.
   *
   * Corrige apipos (S3): un dashboard privado de otro usuario responde lo mismo
   * que uno inexistente (404), salvo para administradores. apipos lo entregaba
   * a cualquiera que conociera el id.
   */
  async detalle(id: number, actual: UsuarioAutenticado): Promise<DashboardDetalleLegado> {
    const d = await this.dashboards.porId(id);
    // Mismo criterio de "público" que el listado (es_publico = 1).
    if (!d || (d.esPublico !== 1 && !puedeVerUsuario(actual, d.idAutor))) {
      throw new HttpException({ error: 'Dashboard no encontrado' }, HttpStatus.NOT_FOUND);
    }
    return {
      rowid: d.id,
      nombre: d.nombre,
      descripcion: d.descripcion ?? '',
      color_tema: phpVacio(d.colorTema) ? COLOR_POR_DEFECTO : (d.colorTema as string),
      icono: phpVacio(d.icono) ? ICONO_POR_DEFECTO : (d.icono as string),
      es_publico: d.esPublico,
      fk_user_creat: d.idAutor,
      date_creation: d.fechaCreacion,
      tms: d.tms,
      tabs: await this.tabs(d),
    };
  }

  /**
   * POST dashboards/datos (DashboardService::datosDashboard de apipos): los
   * datos de cada widget (su SQL guardado con {{variables}} de fecha), y los
   * del periodo de comparación si se piden.
   *
   * Corrige apipos:
   * - S7: `user_id` debe ser el dueño de la DOLAPIKEY o un administrador
   *   (apipos dejaba ver un dashboard privado diciendo ser su autor);
   * - el SQL corre en una transacción READ ONLY con límite de tiempo, y un
   *   error ya no devuelve el mensaje de MySQL (sí el SQL del widget, como
   *   en la respuesta normal);
   * - fechas por defecto y {{variables}} en hora local (apipos: UTC);
   * - B31: las variables del ERP que apipos no conocía ({{const:…}},
   *   {{constfecha:…}}, {{si_modulo:…}}, {{user_id}}, {{entity}},
   *   {{anio_anterior}}): en mercaboy 54 de los 57 widgets fallaban por eso.
   */
  async datos(entrada: Record<string, unknown>, actual: UsuarioAutenticado) {
    const id = phpEntero(entrada.id ?? 0);
    if (id <= 0) {
      throw new HttpException({ error: "El campo 'id' es obligatorio." }, HttpStatus.BAD_REQUEST);
    }
    const d = await this.dashboards.porId(id);
    if (!d) throw new HttpException({ error: 'Dashboard no encontrado' }, HttpStatus.NOT_FOUND);
    const idUsuario = phpEntero(entrada.user_id ?? 0);
    if (idUsuario !== 0) exigirAccesoAUsuario(actual, idUsuario);
    const esPropio = idUsuario > 0 && d.idAutor === idUsuario;
    if (!esPropio && d.esPublico === 0) {
      throw new HttpException({ error: 'Sin acceso a este dashboard' }, HttpStatus.FORBIDDEN);
    }
    const hoy = this.reloj.ahora();
    const ymd = (f: Date) =>
      `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
    const desde =
      fechaValida(entrada.fecha_desde) ?? ymd(new Date(hoy.getFullYear(), hoy.getMonth(), 1));
    const hasta =
      fechaValida(entrada.fecha_hasta) ?? ymd(new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0));
    const desdeComp = fechaValida(entrada.fecha_desde_comp);
    const hastaComp = fechaValida(entrada.fecha_hasta_comp);
    const limite =
      entrada.limit === undefined || entrada.limit === null || entrada.limit === ''
        ? null
        : phpEntero(entrada.limit);
    const crudos = entrada.widget_ids ?? [];
    const ids = (
      Array.isArray(crudos) ? crudos : typeof crudos === 'object' ? Object.values(crudos) : [crudos]
    )
      .map((x) => phpEntero(x))
      .filter((x) => x !== 0);

    const widgets = await this.dashboards.widgets(id, ids);
    const nombres = [
      ...new Set(
        widgets.flatMap((w) =>
          constantesDeWidget(typeof w.sql_generado === 'string' ? w.sql_generado : ''),
        ),
      ),
    ];
    const ctx: ContextoWidget = {
      hoy,
      idUsuario: actual.id,
      constantes:
        nombres.length > 0 ? await this.constantes.valores(nombres) : new Map<string, string>(),
    };
    const items = await this.dashboards.soloLectura(async (c) => {
      const lista = [];
      for (const w of widgets) {
        const sql = typeof w.sql_generado === 'string' ? w.sql_generado : '';
        const datos = await this.ejecutarWidget(
          c,
          sql,
          { fecha_desde: desde, fecha_hasta: hasta },
          limite,
          ctx,
        );
        const comparacion =
          desdeComp !== null && hastaComp !== null
            ? await this.ejecutarWidget(
                c,
                sql,
                { fecha_desde: desdeComp, fecha_hasta: hastaComp },
                limite,
                ctx,
              )
            : null;
        const config = phpJsonDecode(
          typeof w.config_json === 'string' && w.config_json !== '' ? w.config_json : '{}',
        );
        lista.push({
          rowid: phpEntero(w.rowid),
          tab_nombre: w.tab_nombre,
          tab_orden: phpEntero(w.tab_orden ?? 0),
          posicion: phpEntero(w.posicion ?? 0),
          ancho: phpEntero(w.ancho ?? 0),
          alto: phpEntero(w.alto ?? 0),
          tipo_grafica: w.tipo_grafica,
          titulo: w.titulo,
          // json_decode(...) ?: [] (un objeto vacío o inválido es []).
          config: config instanceof Map && config.size > 0 ? config : [],
          datos,
          comparacion,
        });
      }
      return lista;
    });
    return {
      dashboard: {
        rowid: d.id,
        nombre: d.nombre,
        descripcion: d.descripcion ?? '',
        color_tema: phpVacio(d.colorTema) ? COLOR_POR_DEFECTO : (d.colorTema as string),
        icono: phpVacio(d.icono) ? ICONO_POR_DEFECTO : (d.icono as string),
      },
      tabs: await this.tabs(d),
      fecha_desde: desde,
      fecha_hasta: hasta,
      fecha_desde_comp: desdeComp,
      fecha_hasta_comp: hastaComp,
      widgets: items,
    };
  }

  /** ejecutarWidgetSql de apipos. */
  private async ejecutarWidget(
    c: {
      filasYColumnas: (
        sql: string,
      ) => Promise<{ filas: Array<Record<string, unknown>>; columnas: string[] }>;
    },
    sqlGenerado: string,
    extra: Record<string, string>,
    limite: number | null,
    ctx: ContextoWidget,
  ) {
    if (phpTrim(sqlGenerado) === '') return { error: 'El widget no tiene SQL configurado.' };
    let sql = interpolar(sqlGenerado, extra, ctx);
    if (!esSelectSeguro(sql)) return { error: 'SQL rechazado (solo SELECT).', sql };
    sql = sql.replace(/getEntity\s*\(\s*['"][^'"]*['"][^)]*\)/gi, '1');
    const finLimite = /\bLIMIT\s+(\d+)(\s*,\s*\d+)?\s*$/i;
    if (limite === 0) sql = sql.replace(finLimite, '');
    else if (limite !== null && limite > 0) {
      const tope = Math.min(100000, limite);
      const m = finLimite.exec(sql);
      sql = m
        ? sql.replace(finLimite, `LIMIT ${Math.min(Number(m[1]), tope)}`)
        : `${sql} LIMIT ${tope}`;
    } else if (!/\bLIMIT\s+\d+/i.test(sql)) sql += ' LIMIT 5000';
    try {
      const r = await c.filasYColumnas(sql);
      return {
        columnas: r.columnas.filter((n) => n !== ''),
        filas: r.filas,
        total: r.filas.length,
        sql_final: sql,
      };
    } catch (e) {
      this.logger.warn(
        `dashboards/datos: falló el SQL de un widget (${(e as { code?: string }).code ?? (e as Error).name})`,
      );
      return { error: 'Error SQL: no se pudo ejecutar la consulta del widget.', sql };
    }
  }

  private async tabs(d: Dashboard): Promise<DashboardDetalleLegado['tabs']> {
    const definicion = phpJsonDecode(d.tabsJson ?? '');
    // is_array(): solo un array (lista u objeto) tiene tabs.
    if (!(definicion instanceof Map)) {
      return [];
    }
    const conteos = await this.dashboards.widgetsPorTab(d.id);
    const tabs = [...definicion.values()].map((t) => {
      const nombre = textoPhp(campo(t, 'nombre'));
      return {
        orden: enteroPhp(campo(t, 'orden')),
        nombre,
        total_widgets: conteos.get(nombre) ?? 0,
      };
    });
    // usort de PHP 8 es estable, igual que Array.prototype.sort.
    return tabs.sort((a, b) => a.orden - b.orden);
  }
}
