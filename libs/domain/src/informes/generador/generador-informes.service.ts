import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { ConsultasDinamicasService } from '../consultas-dinamicas.service.js';
import { columnaProtegida, datoProtegidoEn, tablaProtegida } from './datos-protegidos.js';
import {
  type ColumnaBase,
  type ConsultaGuardada,
  GeneradorInformesRepositorio,
  type RelacionBase,
  type TablaBase,
} from './generador-informes.repositorio.js';

type Json = Record<string, unknown>;

/** Filas como máximo por ejecución (el límite de la consulta no puede pasarlo). */
export const MAX_FILAS_GENERADOR = 5000;
/** Límite de filas cuando la consulta no trae uno. */
const LIMITE_DEFECTO = 1000;
/** Tamaño máximo del JSON de una consulta guardada. */
const MAX_BYTES_PAYLOAD = 2 * 1024 * 1024;
/** Tiempo máximo de cada SELECT. */
const LIMITE_MS = 15_000;

export type TipoConsulta = 'dinamica' | 'sql';

/** Formato de una columna del resultado (los del diccionario de datos de Dolibarr). */
export type FormatoColumna =
  '' | 'texto' | 'entero' | 'numero' | 'decimales' | 'moneda' | 'fecha' | 'fecha_hora' | 'hora';

export interface ColumnaGenerador {
  nombre: string;
  alias: string;
  descripcion: string;
  tipo: string;
  pk: boolean;
  /** Un FormatoColumna o el que tenga el diccionario de datos. */
  formato: string;
  ancho: number;
}

export interface DatosEmpresaInforme {
  nombre: string;
  nit: string;
  direccion: string;
  ciudad: string;
  telefono: string;
  correo: string;
}

export interface ResultadoGenerador {
  sql: string;
  /** `tipo`: el que informa MySQL (int, decimal, date, datetime, time, string). */
  columnas: Array<{ nombre: string; formato: string; ancho: number; tipo: string }>;
  filas: Array<Record<string, unknown>>;
  /** Hay más filas que el límite: se muestran las primeras `limite`. */
  truncado: boolean;
  limite: number;
  /** Columnas protegidas que traía el resultado y se quitaron (p. ej. con SELECT *). */
  ocultas: string[];
}

export interface ConsultaListada {
  id: number;
  nombre: string;
  descripcion: string | null;
  tipo: TipoConsulta;
  autor: string;
  propia: boolean;
  conMenu: boolean;
  modificada: string | null;
}

export interface PlantillaListada {
  id: number;
  nombre: string;
  descripcion: string;
  /** Vacío para quien no es administrador (no puede abrir SQL sin guardar). */
  sql: string;
  propia: boolean;
}

export interface ConsultaDetalle extends ConsultaListada {
  payload: Json;
}

const error = (status: HttpStatus, mensaje: string) =>
  new HttpException({ error: mensaje }, status);

/** Texto de un valor escalar del JSON ('' para null, objetos y listas). */
const cadena = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';

const obj = (v: unknown): Json =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};

/** Prefijo de las columnas ocultas que lleva el resultado para la subconsulta (`s.rowid`). */
export const PREFIJO_COLUMNA_OCULTA = '__cdp_';
const REF_TABLA_COLUMNA = /^`?[A-Za-z_][A-Za-z0-9_]*`?\.`?[A-Za-z_][A-Za-z0-9_]*`?$/;

/** Slug de las variables: sin tildes, a-z0-9 y "_" ("var" si queda vacío). */
export function slugVariable(texto: string): string {
  const r = texto
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return r === '' ? 'var' : r;
}

/**
 * _cdInyectarColsReferencia: en SQL, las columnas de referencia de la subconsulta que son un
 * campo del FROM (`s.rowid`) se agregan al SELECT como `__cdp_<slug>` para que viajen en cada fila.
 */
export function inyectarReferencias(sql: string, columnas: unknown): string {
  const refs = (Array.isArray(columnas) ? columnas : [])
    .map((c) => cadena(c).trim())
    .filter((c) => REF_TABLA_COLUMNA.test(c));
  if (refs.length === 0) return sql;
  const m =
    /^(\s*SELECT\s+(?:(?:DISTINCT|DISTINCTROW|ALL|HIGH_PRIORITY|STRAIGHT_JOIN|SQL_[A-Z_]+)\s+)*)/i.exec(
      sql,
    );
  if (!m) return sql;
  const extra = refs
    .map((c) => `${c} AS \`${PREFIJO_COLUMNA_OCULTA}${slugVariable(c)}\``)
    .join(', ');
  return `${m[1]}${extra}, ${sql.slice(m[1].length)}`;
}

function tipoDe(p: Json): TipoConsulta {
  if (p.rawSql !== undefined && p.rawSql !== null && p.rawSql !== '') return 'sql';
  // Los procedimientos no se usan aquí: una consulta vieja de ese tipo se trata como SQL.
  return p.tipoConsulta === 'sql' || p.tipoConsulta === 'procedimiento' ? 'sql' : 'dinamica';
}

function leerPayload(crudo: string): Json | null {
  try {
    const p: unknown = JSON.parse(crudo);
    return p !== null && typeof p === 'object' && !Array.isArray(p) ? (p as Json) : null;
  } catch {
    return null;
  }
}

/** Formato por el tipo de MySQL (como _dicInferirFormato de Dolibarr, sin las reglas por nombre). */
export function formatoPorTipo(nombre: string, tipoBase: string): FormatoColumna {
  const n = nombre.toLowerCase();
  if (/^(varchar|char|text|mediumtext|longtext|tinytext|enum|set|blob|json)/.test(tipoBase)) {
    return 'texto';
  }
  if (/^(datetime|timestamp)/.test(tipoBase)) return 'fecha_hora';
  if (/^date/.test(tipoBase)) return 'fecha';
  if (/^time/.test(tipoBase)) return 'hora';
  if (/^(tinyint|smallint|mediumint|int|bigint)/.test(tipoBase)) {
    return /^(active|visible|statut|status|bool|flag|is_|has_)/.test(n) ? '' : 'entero';
  }
  if (/^(decimal|float|double|numeric|real)/.test(tipoBase)) {
    return /(price|total|amount|montant|importe|valor|cost|buy|sell|venta|compra|tarifa|tva|tax|ht|ttc|pmp|precio|saldo|debit|credit|pago|paye)/.test(
      n,
    )
      ? 'moneda'
      : 'decimales';
  }
  return '';
}

/**
 * Generador de informes de la aplicación web (reemplaza custom/informes/consulta_dinamica.php):
 * el catálogo de tablas y columnas, la ejecución de una consulta armada en pantalla y las
 * consultas guardadas (las mismas de Dolibarr y de la App: llx_informes_cd_consulta).
 *
 * El SQL lo arma ConsultasDinamicasService (igual que para la App) y corre en una transacción
 * READ ONLY con límite de tiempo. Diferencias con Dolibarr:
 *  - datos protegidos (ver datos-protegidos.ts);
 *  - el SQL escrito a mano (consultas tipo sql/procedimiento) solo lo ejecuta o guarda un
 *    administrador; los demás usuarios ejecutan las ya guardadas;
 *  - guardar no cambia la opción de menú de Dolibarr ni borra una consulta que la tenga
 *    (eso sigue en Dolibarr, que sincroniza llx_menu);
 *  - máximo 5000 filas por ejecución.
 */
@Injectable()
export class GeneradorInformesService {
  private readonly logger = new Logger(GeneradorInformesService.name);

  constructor(
    private readonly repositorio: GeneradorInformesRepositorio,
    private readonly dinamicas: ConsultasDinamicasService,
    private readonly usuarios: DirectorioUsuariosService,
    private readonly constantes: ConstantesService,
  ) {}

  /** Datos de la empresa para el encabezado del informe (constantes MAIN_INFO_* de Dolibarr). */
  async empresa(): Promise<DatosEmpresaInforme> {
    const v = await this.constantes.valores([
      'MAIN_INFO_SOCIETE_NOM',
      'MAIN_INFO_SIREN',
      'MAIN_INFO_SOCIETE_ADDRESS',
      'MAIN_INFO_SOCIETE_ZIP',
      'MAIN_INFO_SOCIETE_TOWN',
      'MAIN_INFO_SOCIETE_TEL',
      'MAIN_INFO_SOCIETE_MAIL',
    ]);
    const dato = (k: string) => (v.get(k) ?? '').trim();
    return {
      nombre: dato('MAIN_INFO_SOCIETE_NOM'),
      nit: dato('MAIN_INFO_SIREN'),
      direccion: dato('MAIN_INFO_SOCIETE_ADDRESS').replace(/\s*\n\s*/g, ', '),
      ciudad: [dato('MAIN_INFO_SOCIETE_ZIP'), dato('MAIN_INFO_SOCIETE_TOWN')]
        .filter((x) => x !== '')
        .join(' '),
      telefono: dato('MAIN_INFO_SOCIETE_TEL'),
      correo: dato('MAIN_INFO_SOCIETE_MAIL'),
    };
  }

  async tablas(): Promise<TablaBase[]> {
    return (await this.repositorio.tablas()).filter((t) => !tablaProtegida(t.nombre));
  }

  async columnas(tabla: string): Promise<{ tabla: string; columnas: ColumnaGenerador[] }> {
    if (!/^[A-Za-z0-9_]+$/.test(tabla) || tablaProtegida(tabla)) {
      throw error(HttpStatus.NOT_FOUND, 'Tabla no encontrada.');
    }
    if (!(await this.repositorio.existeTabla(tabla))) {
      throw error(HttpStatus.NOT_FOUND, 'Tabla no encontrada.');
    }
    const columnas = (await this.repositorio.columnas(tabla))
      .filter((c) => !columnaProtegida(c.nombre))
      .map((c: ColumnaBase) => ({
        nombre: c.nombre,
        alias: c.alias ?? c.nombre,
        descripcion: c.descripcion ?? '',
        tipo: c.tipo,
        pk: c.pk,
        formato: c.formato ?? formatoPorTipo(c.nombre, c.tipoBase),
        ancho: c.ancho ?? 0,
      }));
    return { tabla, columnas };
  }

  async relaciones(tablas: string[]): Promise<RelacionBase[]> {
    const validas = [...new Set(tablas)].filter(
      (t) => /^[A-Za-z0-9_]+$/.test(t) && !tablaProtegida(t),
    );
    if (validas.length > 30) throw error(HttpStatus.BAD_REQUEST, 'Demasiadas tablas.');
    return (await this.repositorio.relaciones(validas)).filter(
      (r) => !columnaProtegida(r.campoA) && !columnaProtegida(r.campoB),
    );
  }

  /**
   * Las tablas relacionadas con una (opción «Relación Pole»): sus relaciones con las demás, sin
   * tablas ni campos protegidos, hasta 40.
   */
  async relacionesDe(tabla: string): Promise<RelacionBase[]> {
    if (!/^[A-Za-z0-9_]+$/.test(tabla) || tablaProtegida(tabla)) {
      throw error(HttpStatus.NOT_FOUND, 'Tabla no encontrada.');
    }
    const vistas = new Set<string>();
    return (await this.repositorio.relacionesDe(tabla))
      .filter(
        (r) =>
          !tablaProtegida(r.tablaA) &&
          !tablaProtegida(r.tablaB) &&
          !columnaProtegida(r.campoA) &&
          !columnaProtegida(r.campoB),
      )
      .filter((r) => {
        const clave = `${r.tablaA}.${r.campoA}=${r.tablaB}.${r.campoB}`;
        if (vistas.has(clave)) return false;
        vistas.add(clave);
        return true;
      })
      .slice(0, 40);
  }

  /**
   * El SQL de `{ payload }` o `{ id }` sin ejecutarlo (opción «Ver SQL»), con las mismas reglas
   * que ejecutar.
   */
  async sql(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ sql: string }> {
    const { sql } = await this.preparar(actor, obj(cuerpo));
    return { sql };
  }

  /**
   * Ejecuta `{ payload }` (la consulta como está en pantalla) o `{ id }` (una guardada).
   * Un usuario que no es administrador solo ejecuta SQL escrito a mano si ya está guardado.
   */
  async ejecutar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ResultadoGenerador> {
    const c = obj(cuerpo);
    const { p, sql } = await this.preparar(actor, c);

    const pedido = Number(c.limite ?? p.limit ?? LIMITE_DEFECTO);
    const limite = Math.min(
      MAX_FILAS_GENERADOR,
      Math.max(1, Number.isFinite(pedido) && pedido > 0 ? Math.trunc(pedido) : LIMITE_DEFECTO),
    );
    return this.correr(p, sql, limite);
  }

  /**
   * Vista previa de un SELECT que armó el servidor (Consulta Inteligente), no el usuario: pasa
   * por las mismas revisiones (SELECT puro, datos protegidos) y se ejecuta de solo lectura.
   */
  async vistaPrevia(sqlGenerado: string, limite = 100): Promise<ResultadoGenerador> {
    const p: Json = { tipoConsulta: 'sql', sqlAvanzado: sqlGenerado };
    this.revisar(p);
    const armado = await this.dinamicas.sqlDePayload(p);
    if ('error' in armado) throw error(HttpStatus.BAD_REQUEST, armado.error);
    const protegido = datoProtegidoEn(armado.sql);
    if (protegido) throw this.errorProtegido(protegido);
    return this.correr(p, armado.sql, Math.min(MAX_FILAS_GENERADOR, Math.max(1, limite)));
  }

  private async correr(p: Json, sql: string, limite: number): Promise<ResultadoGenerador> {
    try {
      const r = await this.repositorio.soloLectura(
        (con) => con.filasYColumnas(`SELECT * FROM (${sql}\n) AS _generador LIMIT ${limite + 1}`),
        LIMITE_MS,
      );
      const ocultas = r.columnas.filter((n) => columnaProtegida(n));
      const tipoDe = new Map(r.columnas.map((n, i) => [n, r.tipos?.[i] ?? 'string']));
      // Las columnas __cdp_ viajan en las filas (para la subconsulta) pero no se muestran.
      const visibles = r.columnas.filter(
        (n) => !columnaProtegida(n) && !n.startsWith(PREFIJO_COLUMNA_OCULTA),
      );
      const filas = r.filas.slice(0, limite);
      if (ocultas.length > 0) for (const f of filas) for (const n of ocultas) delete f[n];
      return {
        sql,
        columnas: visibles.map((nombre) => ({
          nombre,
          ...this.metaColumna(p, nombre),
          tipo: tipoDe.get(nombre) ?? 'string',
        })),
        filas,
        truncado: r.filas.length > limite,
        limite,
        ocultas,
      };
    } catch (e) {
      if (e instanceof HttpException) throw e;
      const codigo = (e as { code?: string }).code ?? (e as Error).name;
      this.logger.warn(`generador: falló una consulta (${codigo})`);
      if (codigo === 'ER_QUERY_TIMEOUT') {
        throw error(
          HttpStatus.BAD_REQUEST,
          'La consulta tardó más de 15 segundos. Agregue filtros o reduzca las tablas.',
        );
      }
      // El mensaje de MySQL habla del SQL del propio usuario (columna desconocida, sintaxis…):
      // sin él no puede corregir su consulta. Nunca trae valores de otras filas.
      const detalle = String((e as { sqlMessage?: string }).sqlMessage ?? '').slice(0, 300);
      throw error(
        HttpStatus.BAD_REQUEST,
        detalle
          ? `No se pudo ejecutar la consulta: ${detalle}`
          : 'No se pudo ejecutar la consulta.',
      );
    }
  }

  /** La consulta a usar (la de pantalla o la guardada) y su SQL, ya revisados. */
  private async preparar(actor: UsuarioAutenticado, c: Json): Promise<{ p: Json; sql: string }> {
    let p = obj(c.payload);
    const id = Number(c.id ?? 0);
    if (Number.isInteger(id) && id > 0 && (Object.keys(p).length === 0 || !actor.admin)) {
      // Sin payload, o un usuario sin permiso de SQL: lo guardado si el de pantalla es SQL.
      if (Object.keys(p).length === 0 || tipoDe(p) !== 'dinamica') {
        p = (await this.cargar(id)).payload;
      }
    } else if (Object.keys(p).length === 0) {
      throw error(HttpStatus.BAD_REQUEST, 'Falta la consulta.');
    } else if (!actor.admin && tipoDe(p) !== 'dinamica') {
      throw error(
        HttpStatus.FORBIDDEN,
        'Solo un administrador puede ejecutar SQL escrito a mano sin guardarlo.',
      );
    }
    this.revisar(p);
    const conRefs =
      tipoDe(p) === 'sql' && cadena(p.sqlAvanzado) !== ''
        ? {
            ...p,
            sqlAvanzado: inyectarReferencias(cadena(p.sqlAvanzado), obj(p.subconsulta).columnas),
          }
        : p;
    // Valores de los filtros de Entrada (barra «Parámetros»), por posición en `where`.
    const armado = await this.dinamicas.sqlDePayload(conRefs, obj(c.entradas));
    if ('error' in armado) throw error(HttpStatus.BAD_REQUEST, armado.error);
    const protegido = datoProtegidoEn(armado.sql);
    if (protegido) throw this.errorProtegido(protegido);
    return { p, sql: armado.sql };
  }

  /**
   * Un nivel de «Subconsulta» para una fila del resultado (`{ payload } | { id }`, `nivel` 0 =
   * la del resultado principal, `padre` = { SLUG: valor } de las columnas de referencia y
   * `entradas` de la barra Parámetros). Es SQL escrito a mano: un usuario que no es
   * administrador ejecuta la de la consulta guardada.
   */
  async subconsulta(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ResultadoGenerador> {
    const c = obj(cuerpo);
    let p = obj(c.payload);
    const id = Number(c.id ?? 0);
    if (Number.isInteger(id) && id > 0 && (Object.keys(p).length === 0 || !actor.admin)) {
      p = (await this.cargar(id)).payload;
    } else if (!actor.admin) {
      throw error(
        HttpStatus.FORBIDDEN,
        'Solo un administrador puede probar subconsultas sin guardar.',
      );
    }
    const nivel = Math.max(0, Math.min(9, Math.trunc(Number(c.nivel ?? 0)) || 0));
    let n = obj(p.subconsulta);
    for (let i = 0; i < nivel; i++) n = obj(n.subconsulta);
    if (cadena(n.sql).trim() === '') {
      throw error(HttpStatus.BAD_REQUEST, 'Esta subconsulta todavía no está configurada.');
    }
    const padre: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(obj(c.padre))) {
      padre[k] = v === null || v === undefined ? null : cadena(v).slice(0, 2000);
    }
    const armado = this.dinamicas.sqlSubconsulta(p, cadena(n.sql), obj(c.entradas), padre);
    if ('error' in armado) throw error(HttpStatus.BAD_REQUEST, armado.error);
    const protegido = datoProtegidoEn(armado.sql);
    if (protegido) throw this.errorProtegido(protegido);
    return this.correr({}, armado.sql, 2000);
  }

  /**
   * Opciones de una lista de Entrada (`{ payload } | { id }` y `indice` del filtro en `where`):
   * las escritas a mano o las que devuelve su SQL (valor y etiqueta: 1.ª y 2.ª columna).
   * Un usuario sin permiso de SQL usa las de la consulta guardada.
   */
  async opcionesEntrada(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<Array<{ valor: string; etiqueta: string }>> {
    const c = obj(cuerpo);
    let p = obj(c.payload);
    const id = Number(c.id ?? 0);
    if (Number.isInteger(id) && id > 0 && (Object.keys(p).length === 0 || !actor.admin)) {
      p = (await this.cargar(id)).payload;
    } else if (!actor.admin) {
      throw error(
        HttpStatus.FORBIDDEN,
        'Solo un administrador puede probar consultas sin guardar.',
      );
    }
    const w = obj((Array.isArray(p.where) ? p.where : [])[Number(c.indice)]);
    const opciones = obj(w.entradaOpciones);
    if (opciones.tipo === 'manual') {
      return (Array.isArray(opciones.manual) ? opciones.manual : []).map((o) => {
        const x = obj(o);
        const valor = cadena(x.valor);
        return { valor, etiqueta: cadena(x.etiqueta) || valor };
      });
    }
    const sql = cadena(opciones.consulta).trim();
    if (opciones.tipo !== 'consulta' || sql === '') return [];
    const protegido = datoProtegidoEn(sql);
    if (protegido) throw this.errorProtegido(protegido);
    return this.dinamicas.opcionesDeSql(sql);
  }

  /**
   * Plantillas personalizadas de «Consultas predeterminadas» (las fijas están en la pantalla).
   * Son SQL: sin protegidas, y solo un administrador las puede abrir en el editor SQL.
   */
  async plantillas(actor: UsuarioAutenticado): Promise<PlantillaListada[]> {
    return (await this.repositorio.plantillas())
      .filter((p) => !datoProtegidoEn(p.sql))
      .map((p) => ({
        id: p.id,
        nombre: p.nombre,
        descripcion: p.descripcion,
        sql: actor.admin ? p.sql : '',
        propia: p.idAutor === actor.id,
      }));
  }

  async listar(actor: UsuarioAutenticado): Promise<ConsultaListada[]> {
    const filas = await this.repositorio.listarConsultas();
    const autores = await this.usuarios.nombresPorIds(filas.map((f) => f.idAutor));
    return filas.map((f) => this.listada(f, actor, autores));
  }

  async obtener(actor: UsuarioAutenticado, id: number): Promise<ConsultaDetalle> {
    const { fila, payload } = await this.cargar(id);
    const autores = await this.usuarios.nombresPorIds([fila.idAutor]);
    return { ...this.listada(fila, actor, autores), payload };
  }

  /**
   * Crea (sin `id`) o actualiza una consulta. Actualiza el autor, un administrador o quien tenga
   * «Actualizar todas las consultas» (`puedeActualizarTodas`), como en Dolibarr.
   */
  async guardar(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
    puedeActualizarTodas: boolean,
  ): Promise<{ id: number; creada: boolean }> {
    const c = obj(cuerpo);
    const nombre = cadena(c.nombre).trim();
    const descripcion = cadena(c.descripcion).trim();
    if (nombre === '') throw error(HttpStatus.BAD_REQUEST, 'El nombre es obligatorio.');
    if (nombre.length > 255) throw error(HttpStatus.BAD_REQUEST, 'El nombre es demasiado largo.');
    if (descripcion.length > 5000) {
      throw error(HttpStatus.BAD_REQUEST, 'La descripción es demasiado larga.');
    }
    const p = obj(c.payload);
    if (Object.keys(p).length === 0) throw error(HttpStatus.BAD_REQUEST, 'Payload inválido.');
    if (!actor.admin && tipoDe(p) !== 'dinamica') {
      throw error(
        HttpStatus.FORBIDDEN,
        'Solo un administrador puede guardar consultas con SQL escrito a mano.',
      );
    }
    this.revisar(p);
    const payload = JSON.stringify(p);
    if (Buffer.byteLength(payload) > MAX_BYTES_PAYLOAD) {
      throw error(HttpStatus.BAD_REQUEST, 'La consulta es demasiado grande.');
    }
    const datos = { nombre, descripcion: descripcion === '' ? null : descripcion, payload };

    const id = Number(c.id ?? 0);
    if (Number.isInteger(id) && id > 0) {
      const actual = await this.repositorio.consulta(id);
      if (!actual) throw error(HttpStatus.NOT_FOUND, 'Consulta no encontrada.');
      if (actual.idAutor !== actor.id && !actor.admin && !puedeActualizarTodas) {
        throw error(
          HttpStatus.FORBIDDEN,
          'Solo el autor (o un administrador, o alguien con el permiso «Actualizar todas las consultas») puede actualizar esta consulta.',
        );
      }
      await this.repositorio.actualizarConsulta(id, datos);
      return { id, creada: false };
    }
    return { id: await this.repositorio.crearConsulta(datos, actor.id), creada: true };
  }

  async eliminar(actor: UsuarioAutenticado, id: number): Promise<void> {
    const actual = await this.repositorio.consulta(id);
    if (!actual) throw error(HttpStatus.NOT_FOUND, 'Consulta no encontrada.');
    if (actual.idAutor !== actor.id && !actor.admin) {
      throw error(
        HttpStatus.FORBIDDEN,
        'Solo el autor (o un administrador) puede eliminar esta consulta.',
      );
    }
    if ((actual.menuNombre ?? '').trim() !== '') {
      throw error(
        HttpStatus.CONFLICT,
        'Esta consulta tiene una opción en el menú: sáquela en «Organizar menús» y vuelva a intentarlo.',
      );
    }
    await this.repositorio.eliminarConsulta(id);
  }

  private async cargar(id: number): Promise<{ fila: ConsultaGuardada; payload: Json }> {
    const fila = await this.repositorio.consulta(id);
    if (!fila) throw error(HttpStatus.NOT_FOUND, 'Consulta no encontrada.');
    const payload = leerPayload(fila.payload);
    if (!payload) throw error(HttpStatus.BAD_REQUEST, 'La consulta guardada está dañada.');
    return { fila, payload };
  }

  private listada(
    f: ConsultaGuardada,
    actor: UsuarioAutenticado,
    autores: Map<number, { login: string; nombre: string | null; apellido: string | null }>,
  ): ConsultaListada {
    const a = autores.get(f.idAutor);
    const autor = a ? [a.nombre, a.apellido].filter((x) => x).join(' ') || a.login : '';
    return {
      id: f.id,
      nombre: f.nombre,
      descripcion: f.descripcion,
      tipo: tipoDe(leerPayload(f.payload) ?? {}),
      autor,
      propia: f.idAutor === actor.id,
      conMenu: (f.menuNombre ?? '').trim() !== '',
      modificada: f.tms ?? f.fechaCreacion,
    };
  }

  /** Rechaza una consulta que nombra un dato protegido. */
  private revisar(p: Json): void {
    const partes = [
      'tablasVisibles',
      'tablas',
      'campos',
      'joins',
      'where',
      'groupBy',
      'orderBy',
      'sqlAvanzado',
      'procCuerpo',
      'rawSql',
    ];
    const texto = JSON.stringify(partes.map((k) => p[k] ?? null));
    const protegido = datoProtegidoEn(texto);
    if (protegido) throw this.errorProtegido(protegido);
  }

  private errorProtegido(nombre: string): HttpException {
    return error(
      HttpStatus.BAD_REQUEST,
      `La consulta usa un dato protegido (${nombre}): credenciales y claves no se pueden consultar. Si es solo el nombre de una columna, cámbielo.`,
    );
  }

  /** Formato y ancho de una columna del resultado según el campo de la consulta (si lo tiene). */
  private metaColumna(p: Json, nombre: string): { formato: string; ancho: number } {
    // SQL escrito a mano: la configuración está en «Columnas del resultado» (sqlColumnas), con
    // el ancho en % del total.
    if (p.tipoConsulta === 'sql') {
      const cfg = obj(obj(p.sqlColumnas)[nombre]);
      return {
        formato: typeof cfg.formato === 'string' ? cfg.formato : '',
        ancho: Number(cfg.ancho ?? 0) || 0,
      };
    }
    const campos = Array.isArray(p.campos) ? p.campos.map(obj) : [];
    for (const c of campos) {
      const clave = c.manual ? cadena(c.alias) : cadena(c.alias ?? c.campo);
      if (clave === nombre) {
        return {
          formato: typeof c.formato === 'string' ? c.formato : '',
          ancho: Number(c.ancho ?? 0) || 0,
        };
      }
    }
    return { formato: '', ancho: 0 };
  }
}
