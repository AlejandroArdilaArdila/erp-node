import { createHash } from 'node:crypto';
import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { esSelectSeguro } from '../consultas-dinamicas.service.js';
import { columnaProtegida, datoProtegidoEn, tablaProtegida } from './datos-protegidos.js';
import {
  ConsultaIaRepositorio,
  type EjemploIa,
  type EntradaHistorialIa,
  type ReglaIa,
  type RelacionIa,
  type RelacionIaEditable,
  type TablaEsquemaIa,
} from './consulta-ia.repositorio.js';
import { DiccionarioDatosService } from './diccionario-datos.service.js';
import { GeneradorInformesService, type ResultadoGenerador } from './generador-informes.service.js';
import {
  leerSugerencia,
  pedidoDiccionario,
  type SugerenciaDiccionario,
} from './sugerir-diccionario.js';

export type ProveedorIa = 'openai' | 'claude';

export interface ConfigIa {
  proveedor: ProveedorIa;
  modelo: string;
  apiKey: string;
}

export interface RespuestaModelo {
  texto: string;
  modelo: string;
  tokensEntrada: number;
  tokensSalida: number;
}

export interface InfoIa {
  proveedor: ProveedorIa;
  modelo: string;
  configurado: boolean;
  soloAdmins: boolean;
}

export interface ConsultaGeneradaIa {
  sql: string;
  explicacion: string;
  proveedor: ProveedorIa;
  modelo: string;
  tokensEntrada: number;
  tokensSalida: number;
  /** Se corrigió sola en un segundo intento (usó tablas que no existen). */
  reintento: boolean;
  /** Vino de la caché (sin llamar al modelo). */
  desdeCache: boolean;
  /** Primeras filas del resultado, o null si no se pudo ejecutar. */
  resultado: ResultadoGenerador | null;
  errorVistaPrevia: string | null;
}

const CONSTANTES = [
  'CONSULTA_IA_PROVEEDOR',
  'CONSULTA_IA_OPENAI_API_KEY',
  'CONSULTA_IA_OPENAI_MODELO',
  'CONSULTA_IA_CLAUDE_API_KEY',
  'CONSULTA_IA_CLAUDE_MODELO',
  'CONSULTA_IA_MODELO',
  'CONSULTA_IA_SOLO_ADMINS',
];
const MAX_PEDIDO = 2000;
const FILAS_VISTA_PREVIA = 100;
const TIEMPO_MAXIMO_MS = 60_000;
const MAX_SQL = 20_000;
const MAX_REGLA = 10_000;
const MAX_EJEMPLOS = 8;
const LIMITE_HISTORIAL = 200;

export type HistorialIaListado = Omit<EntradaHistorialIa, 'idAutor'> & {
  autor: string;
  propia: boolean;
};

/** Texto recortado de un valor del cuerpo ('' si no es texto); falla si pasa de `max`. */
function textoDe(v: unknown, max: number): string {
  const t = typeof v === 'string' ? v.trim() : '';
  if (t.length > max) throw error(HttpStatus.BAD_REQUEST, 'Texto demasiado largo.');
  return t;
}

/** iaCacheNormalizar: minúsculas, espacios simples y sin signos de puntuación. */
export function normalizarPedido(t: string): string {
  return t
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .replace(/[¿?¡!.,;:]+/gu, '');
}

/**
 * iaObtenerEjemplos: los ejemplos cuyas etiquetas (o palabras de 5+ letras del pedido guardado)
 * aparecen en el pedido; si ninguno coincide, los primeros por orden.
 */
export function ejemplosRelevantes(ejemplos: EjemploIa[], pedido: string, limite: number) {
  if (ejemplos.length === 0 || pedido === '') return ejemplos.slice(0, limite);
  const p = pedido.toLowerCase();
  const puntaje = (e: EjemploIa) => {
    let n = 0;
    for (const t of e.etiquetas.toLowerCase().split(/[\s,]+/))
      if (t.length > 2 && p.includes(t)) n++;
    for (const w of e.pedido.toLowerCase().split(/[\s,.:;!¿?()]+/))
      if (w.length >= 5 && p.includes(w)) n++;
    return n;
  };
  const con = ejemplos.map((e) => ({ e, n: puntaje(e) })).sort((a, b) => b.n - a.n);
  if ((con[0]?.n ?? 0) === 0) return ejemplos.slice(0, limite);
  const out: EjemploIa[] = [];
  for (const { e, n } of con) {
    if (out.length >= limite || (n === 0 && out.length >= 3)) break;
    out.push(e);
  }
  return out;
}

const error = (status: HttpStatus, mensaje: string) =>
  new HttpException({ error: mensaje }, status);

/**
 * Llamada HTTP al proveedor (OpenAI o Claude), aparte para reemplazarla en los tests. Nunca se
 * llama dentro de una transacción.
 */
@Injectable()
export class ClienteModeloIa {
  async completar(
    cfg: ConfigIa,
    sistema: string,
    pedido: string,
    maxTokens = 2000,
  ): Promise<RespuestaModelo> {
    const claude = cfg.proveedor === 'claude';
    const r = await fetch(
      claude
        ? 'https://api.anthropic.com/v1/messages'
        : 'https://api.openai.com/v1/chat/completions',
      {
        method: 'POST',
        headers: claude
          ? {
              'x-api-key': cfg.apiKey,
              'anthropic-version': '2023-06-01',
              'content-type': 'application/json',
            }
          : { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(
          claude
            ? {
                model: cfg.modelo,
                max_tokens: maxTokens,
                system: sistema,
                messages: [{ role: 'user', content: pedido }],
              }
            : {
                model: cfg.modelo,
                temperature: 0,
                max_completion_tokens: maxTokens,
                messages: [
                  { role: 'system', content: sistema },
                  { role: 'user', content: pedido },
                ],
              },
        ),
        signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS),
      },
    );
    const cuerpo = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    const nombre = claude ? 'Claude' : 'OpenAI';
    if (!r.ok) {
      const e = cuerpo?.error as { message?: unknown } | undefined;
      const mensaje = typeof e?.message === 'string' ? e.message.slice(0, 300) : `HTTP ${r.status}`;
      throw error(HttpStatus.BAD_GATEWAY, `${nombre}: ${mensaje}`);
    }
    const uso = (cuerpo?.usage ?? {}) as Record<string, unknown>;
    let texto = '';
    if (claude) {
      for (const b of (cuerpo?.content ?? []) as Array<{ type?: string; text?: string }>) {
        if (b.type === 'text' && typeof b.text === 'string') texto += b.text;
      }
    } else {
      const c = (cuerpo?.choices ?? []) as Array<{ message?: { content?: unknown } }>;
      texto = typeof c[0]?.message?.content === 'string' ? c[0].message.content : '';
    }
    return {
      texto,
      modelo: typeof cuerpo?.model === 'string' ? cuerpo.model : cfg.modelo,
      tokensEntrada: Number(claude ? uso.input_tokens : uso.prompt_tokens) || 0,
      tokensSalida: Number(claude ? uso.output_tokens : uso.completion_tokens) || 0,
    };
  }
}

/** iaExtraerSqlYExplicacion: separa la línea «-- EXPLICACION:» del SELECT. */
export function extraerSqlYExplicacion(texto: string): { sql: string; explicacion: string } {
  const limpio = texto
    .trim()
    .replace(/^```(?:sql)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .replace(/[;\s]+$/, '')
    .trim();
  let explicacion = '';
  const sql: string[] = [];
  limpio.split(/\r?\n/).forEach((linea, i) => {
    const primera = /^\s*--\s*EXPLICACION:\s*(.+)$/i.exec(linea);
    if (i === 0 && primera) {
      explicacion = (primera[1] ?? '').trim();
      return;
    }
    const sigue = /^\s*--\s*(.+)$/.exec(linea);
    if (explicacion !== '' && sql.length === 0 && sigue) {
      explicacion += ` ${(sigue[1] ?? '').trim()}`;
      return;
    }
    sql.push(linea);
  });
  return { sql: sql.join('\n').trim(), explicacion };
}

/** Tablas que nombra el SELECT después de FROM / JOIN / coma. */
export function tablasDelSql(sql: string): string[] {
  const r = new Set<string>();
  const re = /(?:\bFROM\b|\bJOIN\b|,)\s*`?([A-Za-z_][A-Za-z0-9_]*)`?(?=[\s`,)]|$)/gi;
  for (const m of sql.matchAll(re)) {
    const nombre = m[1] ?? '';
    if (/^llx_/i.test(nombre)) r.add(nombre);
  }
  return [...r];
}

/**
 * Consulta Inteligente (IA) del Generador de informes (reemplaza ia_info / ia_generar de
 * consulta_dinamica.php): el pedido en español → un SELECT con su explicación, armado con el
 * diccionario de datos, las reglas y las relaciones que registró el equipo.
 *
 * Diferencias con Dolibarr: nunca envía al modelo tablas, columnas ni ejemplos con datos
 * protegidos; la vista previa se ejecuta aquí (de solo lectura y con las mismas revisiones que el
 * generador); y reglas, ejemplos y relaciones los cambia un administrador o quien pueda
 * actualizar todas las consultas.
 */
@Injectable()
export class ConsultaIaService {
  private readonly logger = new Logger(ConsultaIaService.name);

  constructor(
    private readonly repositorio: ConsultaIaRepositorio,
    private readonly constantes: ConstantesService,
    private readonly cliente: ClienteModeloIa,
    private readonly generador: GeneradorInformesService,
    private readonly usuarios: DirectorioUsuariosService,
    private readonly diccionario: DiccionarioDatosService,
  ) {}

  async info(): Promise<InfoIa> {
    const { cfg, soloAdmins } = await this.config();
    return {
      proveedor: cfg.proveedor,
      modelo: cfg.modelo,
      configurado: cfg.apiKey !== '',
      soloAdmins,
    };
  }

  async generar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ConsultaGeneradaIa> {
    const { cfg, soloAdmins } = await this.config();
    if (soloAdmins && !actor.admin) {
      throw error(HttpStatus.FORBIDDEN, 'Consulta Inteligente está restringida a administradores.');
    }
    const c = (cuerpo ?? {}) as { pedido?: unknown; sinCache?: unknown };
    const pedido = typeof c.pedido === 'string' ? c.pedido.trim() : '';
    if (pedido === '') throw error(HttpStatus.BAD_REQUEST, 'Escriba qué consulta necesita.');
    if (pedido.length > MAX_PEDIDO) {
      throw error(HttpStatus.BAD_REQUEST, 'El pedido es muy largo (máximo 2000 caracteres).');
    }
    if (cfg.apiKey === '') {
      throw error(
        HttpStatus.CONFLICT,
        `Falta la API key de ${cfg.proveedor === 'claude' ? 'Claude' : 'OpenAI'}. Pídale a un administrador que la configure en la Consulta Inteligente (IA) del módulo Informes.`,
      );
    }

    // Caché (iaCacheLookup): el mismo pedido devuelve el SQL ya validado sin llamar al modelo.
    const normalizado = normalizarPedido(pedido);
    const hash = createHash('sha1').update(normalizado).digest('hex');
    const conCache = await this.repositorio.hayCache();
    if (conCache && c.sinCache !== true) {
      const guardado = await this.repositorio.buscarCache(hash);
      if (guardado && esSelectSeguro(guardado.sql) && !datoProtegidoEn(guardado.sql)) {
        return {
          sql: guardado.sql,
          explicacion: guardado.explicacion,
          proveedor: cfg.proveedor,
          modelo: guardado.modelo || cfg.modelo,
          tokensEntrada: 0,
          tokensSalida: 0,
          reintento: false,
          desdeCache: true,
          ...(await this.previa(guardado.sql)),
        };
      }
    }

    const [esquema, reglas, relaciones, ejemplos, fisicas] = await Promise.all([
      this.repositorio.esquema(),
      this.repositorio.reglas(),
      this.repositorio.relaciones(),
      this.repositorio.ejemplos(true),
      this.repositorio.tablasFisicas(),
    ]);
    const esquemaTxt = textoEsquema(esquema);
    if (esquemaTxt === '') {
      throw error(
        HttpStatus.CONFLICT,
        'No hay tablas visibles en el diccionario de datos. Agréguelas desde «Diccionario» (F4).',
      );
    }
    const sistema = promptSistema(
      esquemaTxt,
      reglas,
      relaciones.filter(relacionVisible),
      ejemplosRelevantes(
        ejemplos.filter((e) => !datoProtegidoEn(`${e.pedido} ${e.sql}`)),
        pedido,
        MAX_EJEMPLOS,
      ),
    );

    let r = await this.llamar(cfg, sistema, pedido);
    let { sql, explicacion } = extraerSqlYExplicacion(r.texto);
    let tokensEntrada = r.tokensEntrada;
    let tokensSalida = r.tokensSalida;
    let reintento = false;

    const faltantes = (s: string) => tablasDelSql(s).filter((t) => !fisicas.has(t));
    let faltan = esSelectSeguro(sql) ? faltantes(sql) : [];
    if (faltan.length > 0) {
      // Un reintento con la lista de lo que no existe (como Dolibarr).
      const similares = faltan.map((t) => {
        const raiz = t.replace(/^llx_/i, '').split('_')[0] ?? '';
        const parecidas = [...fisicas]
          .filter((f) => raiz.length >= 3 && f.includes(raiz) && !tablaProtegida(f))
          .slice(0, 10);
        return parecidas.length ? `En lugar de \`${t}\` (no existe): ${parecidas.join(', ')}` : '';
      });
      const segundo = await this.llamar(
        cfg,
        sistema,
        `${pedido}\n\n---\nIMPORTANTE: El SQL anterior usó tablas que NO EXISTEN en la base: ${faltan.join(', ')}.` +
          `${similares.filter(Boolean).length ? `\nSugerencias:\n- ${similares.filter(Boolean).join('\n- ')}` : ''}` +
          `\n\nSQL anterior que falló:\n${sql}\n\nRegenerá el SELECT usando SOLO tablas y columnas que existan.`,
      );
      tokensEntrada += segundo.tokensEntrada;
      tokensSalida += segundo.tokensSalida;
      const otro = extraerSqlYExplicacion(segundo.texto);
      if (esSelectSeguro(otro.sql) && faltantes(otro.sql).length === 0) {
        ({ sql, explicacion } = otro);
        r = segundo;
        faltan = [];
        reintento = true;
      }
    }

    if (!esSelectSeguro(sql)) {
      throw error(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'La IA no devolvió un SELECT válido (solo se permiten consultas de lectura). Reformule el pedido.',
      );
    }
    if (faltan.length > 0) {
      throw error(
        HttpStatus.UNPROCESSABLE_ENTITY,
        `El SQL generado usa tablas que no existen en esta base: ${faltan.join(', ')}. Reformule el pedido.`,
      );
    }
    const protegido = datoProtegidoEn(sql);
    if (protegido) {
      throw error(
        HttpStatus.UNPROCESSABLE_ENTITY,
        `El SQL generado usa un dato protegido (${protegido}). Reformule el pedido.`,
      );
    }

    const previa = await this.previa(sql);
    // iaCacheGuardar: solo lo que pasó las revisiones y se pudo ejecutar.
    if (conCache && previa.resultado) {
      await this.repositorio
        .guardarCache(hash, normalizado, sql, explicacion, r.modelo, actor.id)
        .catch(() => this.logger.warn('consulta IA: no se pudo guardar en la caché'));
    }
    return {
      sql,
      explicacion,
      proveedor: cfg.proveedor,
      modelo: r.modelo,
      tokensEntrada,
      tokensSalida,
      reintento,
      desdeCache: false,
      ...previa,
    };
  }

  /**
   * «Probar SQL» del SQL editado a mano (ia_probar_sql): solo un administrador, porque es SQL
   * libre. Mismas revisiones y solo lectura.
   */
  async probar(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<Pick<ConsultaGeneradaIa, 'resultado' | 'errorVistaPrevia'>> {
    if (!actor.admin) {
      throw error(HttpStatus.FORBIDDEN, 'Solo un administrador puede probar SQL escrito a mano.');
    }
    const sql = textoDe((cuerpo as { sql?: unknown } | null)?.sql, MAX_SQL);
    if (!esSelectSeguro(sql)) {
      throw error(HttpStatus.BAD_REQUEST, 'Solo se permiten SELECT puros.');
    }
    return this.previa(sql);
  }

  // ── Historial ──

  async historial(actor: UsuarioAutenticado): Promise<HistorialIaListado[]> {
    const filas = (await this.repositorio.historial(LIMITE_HISTORIAL)).filter(
      (h) => !datoProtegidoEn(h.sql),
    );
    const autores = await this.usuarios.nombresPorIds(filas.map((h) => h.idAutor));
    return filas.map(({ idAutor, ...h }) => {
      const a = autores.get(idAutor);
      return {
        ...h,
        autor: a ? [a.nombre, a.apellido].filter(Boolean).join(' ') || a.login : '',
        propia: idAutor === actor.id,
      };
    });
  }

  /** ia_historial_guardar_manual: al usar el SQL (no al generarlo, para no guardar descartes). */
  async guardarHistorial(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ id: number }> {
    const c = (cuerpo ?? {}) as Record<string, unknown>;
    const pedido = textoDe(c.pedido, MAX_PEDIDO);
    const sql = textoDe(c.sql, MAX_SQL);
    if (!pedido || !sql) throw error(HttpStatus.BAD_REQUEST, 'Pedido y SQL son obligatorios.');
    if (!esSelectSeguro(sql)) throw error(HttpStatus.BAD_REQUEST, 'Solo se guardan SELECT puros.');
    const id = await this.repositorio.crearHistorial({
      idAutor: actor.id,
      pedido,
      sql,
      explicacion: textoDe(c.explicacion, 65_000),
      modelo: textoDe(c.modelo, 100),
      tokensEntrada: Math.max(0, Math.trunc(Number(c.tokensEntrada) || 0)),
      tokensSalida: Math.max(0, Math.trunc(Number(c.tokensSalida) || 0)),
    });
    return { id };
  }

  async eliminarHistorial(actor: UsuarioAutenticado, id: number): Promise<void> {
    const autor = await this.repositorio.autorHistorial(id);
    if (autor === null) throw error(HttpStatus.NOT_FOUND, 'No encontrado.');
    if (autor !== actor.id && !actor.admin) {
      throw error(HttpStatus.FORBIDDEN, 'Solo el autor (o un admin) puede eliminar.');
    }
    await this.repositorio.eliminarHistorial(id);
  }

  // ── Reglas, ejemplos y relaciones (globales) ──

  reglasTodas(): Promise<ReglaIa[]> {
    return this.repositorio.todasLasReglas();
  }

  async guardarRegla(
    actor: UsuarioAutenticado,
    id: number | null,
    cuerpo: unknown,
    puedeTodas: boolean,
  ): Promise<{ id: number }> {
    this.exigirGestor(actor, puedeTodas);
    const c = (cuerpo ?? {}) as Record<string, unknown>;
    const texto = textoDe(c.texto, 100_000);
    if (!texto) throw error(HttpStatus.BAD_REQUEST, 'El texto de la regla no puede estar vacío.');
    // Dolibarr limita a 1000 al escribir, pero sus reglas de fábrica llegan a ~3600: con ese
    // límite no se podrían ni apagar.
    if (texto.length > MAX_REGLA) {
      throw error(HttpStatus.BAD_REQUEST, 'Máximo 10000 caracteres por regla.');
    }
    const nuevo = await this.repositorio.guardarRegla(id, texto, c.activo !== false, actor.id);
    if (!nuevo) throw error(HttpStatus.NOT_FOUND, 'Regla no encontrada.');
    return { id: nuevo };
  }

  async eliminarRegla(actor: UsuarioAutenticado, id: number, puedeTodas: boolean): Promise<void> {
    this.exigirGestor(actor, puedeTodas);
    await this.repositorio.eliminarRegla(id);
  }

  async ejemplosTodos(): Promise<EjemploIa[]> {
    return (await this.repositorio.ejemplos(false)).filter(
      (e) => !datoProtegidoEn(`${e.pedido} ${e.sql}`),
    );
  }

  async guardarEjemplo(
    actor: UsuarioAutenticado,
    id: number | null,
    cuerpo: unknown,
    puedeTodas: boolean,
  ): Promise<{ id: number }> {
    this.exigirGestor(actor, puedeTodas);
    const c = (cuerpo ?? {}) as Record<string, unknown>;
    const pedido = textoDe(c.pedido, 100_000);
    const sql = textoDe(c.sql, 100_000);
    const descripcion = textoDe(c.descripcion, 100_000);
    if (!pedido || !sql) throw error(HttpStatus.BAD_REQUEST, 'Pedido y SQL son obligatorios.');
    if (pedido.length > MAX_PEDIDO) {
      throw error(HttpStatus.BAD_REQUEST, 'Pedido demasiado largo (máximo 2000).');
    }
    if (sql.length > MAX_SQL) throw error(HttpStatus.BAD_REQUEST, 'SQL demasiado largo.');
    if (descripcion.length > 500) {
      throw error(HttpStatus.BAD_REQUEST, 'Descripción de máximo 500 caracteres.');
    }
    if (!esSelectSeguro(sql)) {
      throw error(HttpStatus.BAD_REQUEST, 'El SQL del ejemplo debe ser un SELECT puro.');
    }
    const protegido = datoProtegidoEn(sql);
    if (protegido) {
      throw error(HttpStatus.BAD_REQUEST, `El SQL usa un dato protegido (${protegido}).`);
    }
    const nuevo = await this.repositorio.guardarEjemplo(id, {
      pedido,
      sql,
      descripcion,
      etiquetas: textoDe(c.etiquetas, 500).replace(/[<>]/g, ''),
      activo: c.activo !== false,
      orden: Math.trunc(Number(c.orden) || 0),
      idAutor: actor.id,
    });
    if (!nuevo) throw error(HttpStatus.NOT_FOUND, 'Ejemplo no encontrado.');
    return { id: nuevo };
  }

  async eliminarEjemplo(actor: UsuarioAutenticado, id: number, puedeTodas: boolean): Promise<void> {
    this.exigirGestor(actor, puedeTodas);
    await this.repositorio.eliminarEjemplo(id);
  }

  relacionesTodas(): Promise<RelacionIaEditable[]> {
    return this.repositorio.todasLasRelaciones();
  }

  async guardarRelacion(
    actor: UsuarioAutenticado,
    id: number | null,
    cuerpo: unknown,
    puedeTodas: boolean,
  ): Promise<{ id: number }> {
    this.exigirGestor(actor, puedeTodas);
    const c = (cuerpo ?? {}) as Record<string, unknown>;
    const [tablaA, campoA, tablaB, campoB] = [c.tablaA, c.campoA, c.tablaB, c.campoB].map((v) =>
      textoDe(v, 128),
    ) as [string, string, string, string];
    if (![tablaA, campoA, tablaB, campoB].every((v) => /^[A-Za-z0-9_]+$/.test(v))) {
      throw error(HttpStatus.BAD_REQUEST, 'Tabla o campo inválido.');
    }
    if (
      !(await this.repositorio.existeColumna(tablaA, campoA)) ||
      !(await this.repositorio.existeColumna(tablaB, campoB))
    ) {
      throw error(HttpStatus.BAD_REQUEST, 'Alguna tabla o columna no existe en la base.');
    }
    const nuevo = await this.repositorio.guardarRelacion(
      id,
      {
        tablaA,
        campoA,
        tablaB,
        campoB,
        descripcion: textoDe(c.descripcion, 500),
        activo: c.activo !== false,
        orden: Math.trunc(Number(c.orden) || 0),
      },
      actor.id,
    );
    if (!nuevo && id) throw error(HttpStatus.NOT_FOUND, 'Relación no encontrada.');
    return { id: nuevo };
  }

  async eliminarRelacion(
    actor: UsuarioAutenticado,
    id: number,
    puedeTodas: boolean,
  ): Promise<void> {
    this.exigirGestor(actor, puedeTodas);
    await this.repositorio.eliminarRelacion(id);
  }

  /** ia_cache_limpiar: tras cambiar reglas o el diccionario, para no reusar respuestas viejas. */
  async limpiarCache(
    actor: UsuarioAutenticado,
    puedeTodas: boolean,
  ): Promise<{ borradas: number }> {
    this.exigirGestor(actor, puedeTodas);
    if (!(await this.repositorio.hayCache())) return { borradas: 0 };
    return { borradas: await this.repositorio.limpiarCache() };
  }

  /**
   * Corrige Dolibarr: allí cualquier usuario cambiaba las reglas, ejemplos y relaciones que usa
   * la IA de todos.
   */
  private exigirGestor(actor: UsuarioAutenticado, puedeTodas: boolean): void {
    if (!actor.admin && !puedeTodas) {
      throw error(
        HttpStatus.FORBIDDEN,
        'Solo un administrador (o quien pueda actualizar todas las consultas) puede cambiar la configuración de la IA.',
      );
    }
  }

  /** Vista previa de solo lectura (100 filas); el error se devuelve como texto. */
  private async previa(
    sql: string,
  ): Promise<Pick<ConsultaGeneradaIa, 'resultado' | 'errorVistaPrevia'>> {
    try {
      return {
        resultado: await this.generador.vistaPrevia(sql, FILAS_VISTA_PREVIA),
        errorVistaPrevia: null,
      };
    } catch (e) {
      const cuerpoError =
        e instanceof HttpException ? (e.getResponse() as { error?: unknown }) : null;
      return {
        resultado: null,
        errorVistaPrevia:
          typeof cuerpoError?.error === 'string' ? cuerpoError.error : 'No se pudo ejecutar.',
      };
    }
  }

  /**
   * «Completar con IA» del diccionario: nombre, descripción y palabras clave de la tabla y de sus
   * columnas (iaDicGenerar de generar_diccionario.php, que allí era un lote solo para
   * administradores). No guarda nada: el usuario revisa la propuesta y guarda. Solo quien puede
   * cambiar el diccionario; las columnas protegidas no se envían al modelo.
   */
  async sugerirDiccionario(
    actor: UsuarioAutenticado,
    tabla: string,
    puedeTodas: boolean,
  ): Promise<SugerenciaDiccionario> {
    if (!actor.admin && !puedeTodas) {
      throw error(
        HttpStatus.FORBIDDEN,
        'Solo un administrador (o quien pueda actualizar todas las consultas) puede cambiar el diccionario.',
      );
    }
    const detalle = await this.diccionario.detalle(tabla);
    const { cfg } = await this.config();
    if (!cfg.apiKey) {
      throw error(
        HttpStatus.SERVICE_UNAVAILABLE,
        'La Consulta Inteligente no está configurada (falta la API key del proveedor).',
      );
    }
    const r = await this.llamar(
      cfg,
      'Sos un experto en el ERP Dolibarr que documenta su base de datos para usuarios de negocio.',
      pedidoDiccionario(detalle),
      8000,
    );
    const sugerencia = leerSugerencia(r.texto, detalle);
    if (!sugerencia) {
      throw error(
        HttpStatus.BAD_GATEWAY,
        'La IA no devolvió una propuesta válida. Intente de nuevo.',
      );
    }
    return sugerencia;
  }

  /**
   * Una respuesta libre del modelo configurado (Reporte IA), con las mismas reglas que la
   * Consulta Inteligente: «solo administradores» si así está configurada y API key obligatoria.
   */
  async completar(
    actor: UsuarioAutenticado,
    sistema: string,
    pedido: string,
    maxTokens?: number,
  ): Promise<RespuestaModelo> {
    const { cfg, soloAdmins } = await this.config();
    if (soloAdmins && !actor.admin) {
      throw error(HttpStatus.FORBIDDEN, 'La IA está restringida a administradores.');
    }
    if (cfg.apiKey === '') {
      throw error(
        HttpStatus.CONFLICT,
        `Falta la API key de ${cfg.proveedor === 'claude' ? 'Claude' : 'OpenAI'}. Pídale a un administrador que la configure en la Consulta Inteligente (IA) del módulo Informes.`,
      );
    }
    return this.llamar(cfg, sistema, pedido, maxTokens);
  }

  private async llamar(
    cfg: ConfigIa,
    sistema: string,
    pedido: string,
    maxTokens?: number,
  ): Promise<RespuestaModelo> {
    try {
      return await this.cliente.completar(cfg, sistema, pedido, maxTokens);
    } catch (e) {
      if (e instanceof HttpException) throw e;
      // Sin el pedido ni la API key en el registro.
      this.logger.warn(`consulta IA: falló la llamada a ${cfg.proveedor} (${(e as Error).name})`);
      throw error(
        HttpStatus.BAD_GATEWAY,
        (e as Error).name === 'TimeoutError'
          ? 'El proveedor de IA tardó demasiado en responder. Intente de nuevo.'
          : 'No se pudo conectar con el proveedor de IA.',
      );
    }
  }

  /** iaObtenerConfigActivo: proveedor, modelo y API key (descifrada) de llx_const. */
  private async config(): Promise<{ cfg: ConfigIa; soloAdmins: boolean }> {
    const v = await this.constantes.valores(CONSTANTES);
    const valor = (n: string) => this.constantes.descifrar(v.get(n) ?? '').trim();
    const soloAdmins = !['', '0'].includes(valor('CONSULTA_IA_SOLO_ADMINS'));
    if ((valor('CONSULTA_IA_PROVEEDOR') || 'openai') === 'openai') {
      return {
        cfg: {
          proveedor: 'openai',
          apiKey: valor('CONSULTA_IA_OPENAI_API_KEY'),
          modelo: valor('CONSULTA_IA_OPENAI_MODELO') || 'gpt-4o-mini',
        },
        soloAdmins,
      };
    }
    return {
      cfg: {
        proveedor: 'claude',
        apiKey: valor('CONSULTA_IA_CLAUDE_API_KEY'),
        modelo:
          valor('CONSULTA_IA_CLAUDE_MODELO') || valor('CONSULTA_IA_MODELO') || 'claude-sonnet-4-6',
      },
      soloAdmins,
    };
  }
}

const relacionVisible = (r: RelacionIa) =>
  !tablaProtegida(r.tablaA) &&
  !tablaProtegida(r.tablaB) &&
  !columnaProtegida(r.campoA) &&
  !columnaProtegida(r.campoB);

/** iaConstruirSchema, sin tablas ni columnas protegidas. */
export function textoEsquema(tablas: TablaEsquemaIa[]): string {
  const out: string[] = [];
  for (const t of tablas) {
    if (tablaProtegida(t.nombre)) continue;
    let cabecera = `TABLA \`${t.nombre}\``;
    if (t.alias && t.alias !== t.nombre) cabecera += ` (${t.alias})`;
    if (t.descripcion) cabecera += ` — ${t.descripcion}`;
    if (t.palabrasClave) cabecera += ` [keywords: ${t.palabrasClave}]`;
    out.push(cabecera);
    for (const c of t.campos) {
      if (columnaProtegida(c.nombre)) continue;
      let linea = `  - \`${c.nombre}\``;
      if (c.alias && c.alias !== c.nombre) linea += ` (${c.alias})`;
      if (c.tipo) linea += ` [${c.tipo}]`;
      if (c.descripcion) linea += ` — ${c.descripcion}`;
      out.push(linea);
    }
    out.push('');
  }
  return out.join('\n').trim();
}

/** iaSystemPrompt de custom/informes (sin la biblioteca de ejemplos). */
export function promptSistema(
  esquema: string,
  reglas: string[],
  relaciones: RelacionIa[],
  ejemplos: EjemploIa[] = [],
): string {
  const barra = '════════════════════════════════════════════════════════════';
  const bloqueReglas = reglas.length
    ? `${barra}\nREGLAS DEL USUARIO — MÁXIMA PRIORIDAD, APLICARLAS SIEMPRE\nEstas reglas ANULAN cualquier comportamiento por defecto.\n${barra}\n${reglas
        .map((r, i) => `${i + 1}. ${r}`)
        .join('\n')}\n${barra}\n\n`
    : '';
  const bloqueRelaciones = relaciones.length
    ? `${barra}\nRELACIONES CONOCIDAS (JOINs correctos — NO inventes otros)\n${barra}\n${relaciones
        .map(
          (r) =>
            `  \`${r.tablaA}\`.\`${r.campoA}\` = \`${r.tablaB}\`.\`${r.campoB}\`${r.descripcion ? `   -- ${r.descripcion}` : ''}`,
        )
        .join('\n')}\n${barra}\n\n`
    : '';
  const bloqueEjemplos = ejemplos.length
    ? `${barra}\nEJEMPLOS DE CONSULTAS CORRECTAS EN ESTA BASE (seguí el mismo estilo cuando aplique)\n${barra}\n${ejemplos
        .map(
          (e, i) =>
            `\n[Ejemplo ${i + 1}]${e.descripcion ? ` — ${e.descripcion.trim()}` : ''}${e.etiquetas ? `  (tags: ${e.etiquetas.trim()})` : ''}\nPedido: ${e.pedido.trim()}\nSQL:\n${e.sql.trim()}`,
        )
        .join('\n')}\n${barra}\n\n`
    : '';
  const recordatorio = reglas.length
    ? `\n\nRECORDATORIO — REGLAS DEL USUARIO:\n${reglas.map((r) => `  • ${r}`).join('\n')}\n`
    : '';
  return `${bloqueReglas}${bloqueRelaciones}${bloqueEjemplos}Eres un asistente SQL experto en MySQL/MariaDB y en el ERP Dolibarr.
Genera una consulta SELECT a partir del pedido del usuario.

FORMATO DE RESPUESTA OBLIGATORIO:
En la PRIMERA línea un comentario SQL con la explicación: -- EXPLICACION: <en español: qué tablas elegiste y por qué, cómo se relacionan y qué filtros o agrupaciones aplicaste>.
Luego, en las líneas siguientes, la consulta SELECT (sin markdown, sin punto y coma final).

REGLAS ESTRICTAS:
- PROHIBIDO INVENTAR COLUMNAS. Usá ÚNICAMENTE las columnas listadas en el ESQUEMA de abajo.
- Si el pedido requiere un dato que no figura en el esquema, devolvé el SELECT con lo que sí existe y explicá en -- EXPLICACION qué faltó.
- Usa backticks para tablas y columnas: \`tabla\`.\`columna\`.
- SOLO SELECT. Prohibido INSERT/UPDATE/DELETE/DROP/ALTER/TRUNCATE/UNION/INFORMATION_SCHEMA.
- Termina siempre con LIMIT (100 por defecto; máximo 5000).
- Prefiere LEFT JOIN para no perder filas.
- NO uses aliases de tabla: usá siempre el nombre completo de la tabla.
- Fechas relativas (enero, último mes, este año): funciones de fecha de MySQL (YEAR, MONTH, DATE_FORMAT, NOW, CURDATE).
- Para contar/agrupar/sumar: COUNT/SUM/AVG con GROUP BY.
- NO uses FORMAT() en números: devolvé los valores crudos.

CONVENCIONES DE DOLIBARR:
- Categorías: \`llx_categorie\` (type: 0 producto, 1 proveedor, 2 cliente), pivotes \`llx_categorie_product\` (fk_categorie, fk_product) y \`llx_categorie_societe\` (fk_categorie, fk_soc).
- Estados: llx_facture.fk_statut 0=Borrador, 1=Validada, 2=Pagada, 3=Abandonada; llx_propal.fk_statut 0..4; llx_commande.fk_statut 0=Borrador, 1=Validada, 2=En proceso, 3=Entregada.
- Líneas: llx_facture + llx_facturedet (fk_facture, fk_product, subprice, qty, total_ht); llx_facture_fourn + llx_facture_fourn_det; llx_propal + llx_propaldet; llx_commande + llx_commandedet.
- Clientes y proveedores: \`llx_societe\` (client > 0 cliente, fournisseur > 0 proveedor).
- Usuarios: \`llx_user\`, nombre = CONCAT_WS(' ', firstname, lastname).

ESQUEMA DE TABLAS Y COLUMNAS DISPONIBLES (entre paréntesis el nombre amigable; entre corchetes el tipo SQL real):
${esquema}${recordatorio}`;
}
