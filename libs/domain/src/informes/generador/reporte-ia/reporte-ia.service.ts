import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { z } from 'zod';
import { ConsultaIaService } from '../consulta-ia.service.js';
import { FormatoPdfInformesService } from '../formato-pdf/formato-pdf.service.js';
import { GeneradorInformesService } from '../generador-informes.service.js';
import { pdfReporteIa, type ReporteIa } from './reporte-ia-pdf.js';
import { ReporteIaRepositorio, type TipoReporteIa } from './reporte-ia.repositorio.js';

/** Filas que se ejecutan para el análisis y caracteres de datos que se le mandan al modelo. */
export const MAX_FILAS_REPORTE_IA = 1000;
export const MAX_CARACTERES_DATOS_IA = 60_000;

export interface TipoReporteListado extends Omit<TipoReporteIa, 'idAutor'> {
  propia: boolean;
}

export interface ReporteGenerado {
  titulo: string;
  tipoId: number | null;
  tipoNombre: string;
  columnas: string[];
  filasTotal: number;
  /** Las que cupieron en el pedido al modelo (las primeras). */
  filasAnalizadas: number;
  observacion: string;
  recomendaciones: string[];
  modelo: string;
  tokensEntrada: number;
  tokensSalida: number;
}

export interface ReporteListado {
  id: number;
  titulo: string;
  tipoNombre: string;
  fecha: string;
  autor: string;
  propia: boolean;
}

function error(status: HttpStatus, mensaje: string): HttpException {
  return new HttpException({ error: mensaje }, status);
}

const texto = (max: number) => z.string().max(max);
const esquemaTipo = z.object({
  nombre: texto(120),
  descripcion: texto(1000).default(''),
  reglas: texto(8000),
});
const esquemaReporte = z.object({
  idConsulta: z.number().int().positive().nullable().default(null),
  titulo: texto(200),
  tipoNombre: texto(120).default(''),
  modelo: texto(100).default(''),
  analisis: z
    .array(
      z.object({
        titulo: texto(300),
        observacion: texto(20_000),
        recomendaciones: z.array(texto(4000)).max(30),
      }),
    )
    .min(1)
    .max(10),
});
const esquemaPdf = esquemaReporte.extend({
  graficas: z
    .array(
      z.object({
        titulo: texto(200),
        imagen: z
          .string()
          .max(3_000_000)
          .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/),
      }),
    )
    .max(10)
    .default([]),
});

function validar<T>(esquema: z.ZodType<T>, cuerpo: unknown, que: string): T {
  const r = esquema.safeParse(cuerpo);
  if (!r.success) {
    const i = r.error.issues[0];
    throw error(
      HttpStatus.BAD_REQUEST,
      `${que} inválido (${i?.path.join('.') || 'cuerpo'}: ${i?.message ?? 'datos'}).`,
    );
  }
  return r.data;
}

/**
 * Datos para el modelo: columnas y filas como arreglos (menos tokens que objetos), las primeras
 * que quepan en `max` caracteres.
 */
export function datosParaIa(
  columnas: string[],
  filas: Array<Record<string, unknown>>,
  max = MAX_CARACTERES_DATOS_IA,
): { texto: string; filas: number } {
  const lineas: string[] = [];
  let largo = 0;
  for (const f of filas) {
    const l = JSON.stringify(
      columnas.map((c) => {
        const v = f[c];
        if (v === null || v === undefined) return null;
        if (typeof v === 'number') return v;
        if (typeof v === 'string') return v;
        if (v instanceof Date) return v.toISOString();
        return typeof v === 'bigint' || typeof v === 'boolean' ? `${v}` : JSON.stringify(v);
      }),
    );
    if (largo + l.length + 2 > max && lineas.length) break;
    lineas.push(l);
    largo += l.length + 2;
  }
  return { texto: `[\n${lineas.join(',\n')}\n]`, filas: lineas.length };
}

/** Lee el JSON de la respuesta (con o sin ```json) y toma el primer análisis. */
export function leerAnalisis(
  respuesta: string,
): { titulo: string; observacion: string; recomendaciones: string[] } | null {
  const limpio = respuesta
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '');
  const intentos = [limpio, /\{[\s\S]*"analisis"[\s\S]*\}/.exec(limpio)?.[0] ?? ''];
  for (const t of intentos) {
    try {
      const d = JSON.parse(t) as { analisis?: unknown };
      const a = Array.isArray(d.analisis) ? (d.analisis[0] as Record<string, unknown>) : null;
      if (!a || typeof a !== 'object') continue;
      const recs = Array.isArray(a['recomendaciones']) ? a['recomendaciones'] : [];
      return {
        titulo: typeof a['titulo'] === 'string' ? a['titulo'] : '',
        observacion: typeof a['observacion'] === 'string' ? a['observacion'] : '',
        recomendaciones: recs
          .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
          .slice(0, 10),
      };
    } catch {
      // Sigue con el siguiente intento.
    }
  }
  return null;
}

function fechaCorta(d: Date): string {
  const dos = (n: number) => String(n).padStart(2, '0');
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()} ${dos(d.getHours())}:${dos(d.getMinutes())}`;
}

/**
 * «Reporte IA» del generador (cd_reporte_* de consulta_dinamica_ajax.php): la IA lee el
 * resultado de la consulta y devuelve una observación crítica y recomendaciones según el tipo
 * de análisis elegido; el usuario las edita, las descarga en PDF y quedan en el historial.
 */
@Injectable()
export class ReporteIaService {
  constructor(
    private readonly repositorio: ReporteIaRepositorio,
    private readonly generador: GeneradorInformesService,
    private readonly ia: ConsultaIaService,
    private readonly formatoPdf: FormatoPdfInformesService,
    private readonly usuarios: DirectorioUsuariosService,
  ) {}

  async tipos(actor: UsuarioAutenticado): Promise<TipoReporteListado[]> {
    return (await this.repositorio.tipos()).map(({ idAutor, ...t }) => ({
      ...t,
      propia: idAutor === actor.id,
    }));
  }

  /**
   * Crea (id null) o cambia un tipo. Los «por defecto» solo los cambia un administrador; los
   * demás, su autor o quien puede actualizar todas las consultas.
   */
  async guardarTipo(
    actor: UsuarioAutenticado,
    id: number | null,
    cuerpo: unknown,
    puedeTodas: boolean,
  ): Promise<{ id: number }> {
    const d = validar(esquemaTipo, cuerpo, 'Tipo de análisis');
    const nombre = d.nombre.trim();
    const reglas = d.reglas.trim();
    if (nombre === '' || reglas === '') {
      throw error(HttpStatus.BAD_REQUEST, 'El nombre y las reglas son obligatorios.');
    }
    if (id) await this.exigirEditable(actor, id, puedeTodas);
    return {
      id: await this.repositorio.guardarTipo(
        id,
        { nombre, descripcion: d.descripcion.trim(), reglas },
        actor.id,
      ),
    };
  }

  async eliminarTipo(actor: UsuarioAutenticado, id: number, puedeTodas: boolean): Promise<void> {
    const t = await this.exigirEditable(actor, id, puedeTodas);
    if (t.porDefecto) {
      throw error(
        HttpStatus.BAD_REQUEST,
        'Los tipos por defecto no se pueden borrar; se pueden editar.',
      );
    }
    await this.repositorio.eliminarTipo(id);
  }

  /**
   * Ejecuta la consulta (la de la pantalla o la guardada, con los permisos y las revisiones de
   * siempre: aquí no llega SQL del navegador) y le pide el análisis al modelo.
   */
  async generar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ReporteGenerado> {
    const c = (cuerpo && typeof cuerpo === 'object' ? cuerpo : {}) as Record<string, unknown>;
    const tipoId = Number(c['tipoId']) > 0 ? Math.trunc(Number(c['tipoId'])) : null;
    const titulo =
      (typeof c['titulo'] === 'string' ? c['titulo'].trim().slice(0, 200) : '') || 'Consulta';
    const tipo = tipoId ? await this.repositorio.tipo(tipoId) : null;
    if (tipoId && !tipo) throw error(HttpStatus.NOT_FOUND, 'Tipo de análisis no encontrado.');

    const r = await this.generador.ejecutar(actor, {
      payload: c['payload'],
      id: c['id'],
      entradas: c['entradas'],
      limite: MAX_FILAS_REPORTE_IA,
    });
    if (!r.filas.length) {
      throw error(
        HttpStatus.BAD_REQUEST,
        'La consulta no devolvió filas: no hay datos para analizar.',
      );
    }
    const columnas = r.columnas.map((x) => x.nombre);
    const datos = datosParaIa(columnas, r.filas);

    const sistema =
      'Eres un analista de datos experto de una empresa en Colombia. Respondes en español, con ' +
      'cifras concretas tomadas de los datos y sin inventar valores.';
    const pedido = [
      `Te paso los datos de UNA consulta del ERP: "${titulo}".`,
      tipo ? `\n=== INSTRUCCIONES ESPECÍFICAS (aplícalas siempre) ===\n${tipo.reglas}\n` : '',
      'Analiza y genera:',
      '1. Una OBSERVACIÓN CRÍTICA sobre los datos (qué llama la atención, concentraciones, valores atípicos, tendencias).',
      '2. De 3 a 5 RECOMENDACIONES accionables.',
      '',
      'Responde SOLO con JSON estricto:',
      '{"analisis": [{"titulo": "...", "observacion": "...", "recomendaciones": ["..."]}]}',
      '',
      `Columnas: ${JSON.stringify(columnas)}`,
      `Filas (${datos.filas} de ${r.filas.length}${r.truncado ? '+' : ''}, cada una en el orden de las columnas):`,
      datos.texto,
    ].join('\n');

    const respuesta = await this.ia.completar(actor, sistema, pedido, 2000);
    const a = leerAnalisis(respuesta.texto);
    if (!a || (a.observacion === '' && !a.recomendaciones.length)) {
      throw error(
        HttpStatus.BAD_GATEWAY,
        'La IA no devolvió un análisis válido. Intente de nuevo.',
      );
    }
    return {
      titulo,
      tipoId: tipo?.id ?? null,
      tipoNombre: tipo?.nombre ?? '',
      columnas,
      filasTotal: r.filas.length,
      filasAnalizadas: datos.filas,
      observacion: a.observacion,
      recomendaciones: a.recomendaciones,
      modelo: respuesta.modelo,
      tokensEntrada: respuesta.tokensEntrada,
      tokensSalida: respuesta.tokensSalida,
    };
  }

  /** Guarda el reporte (ya editado) en el historial, sin PDF (cd_reporte_pdf_guardar_json). */
  async guardar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ id: number }> {
    const d = validar(esquemaReporte, cuerpo, 'Reporte');
    return { id: await this.registrar(actor, d, new Date()) };
  }

  /** PDF del reporte de la pantalla; queda en el historial (cd_reporte_ia_pdf). */
  async pdf(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ contenido: Buffer; nombre: string; id: number }> {
    const d = validar(esquemaPdf, cuerpo, 'Reporte');
    const ahora = new Date();
    const id = await this.registrar(actor, d, ahora);
    const graficas = d.graficas.map((g) => ({
      titulo: g.titulo,
      png: Buffer.from(g.imagen.slice(g.imagen.indexOf(',') + 1), 'base64'),
    }));
    return { ...(await this.imprimir(d, graficas, ahora)), id };
  }

  async historial(actor: UsuarioAutenticado, idConsulta: number | null): Promise<ReporteListado[]> {
    const filas = await this.repositorio.historial(idConsulta, actor.id);
    const autores = await this.usuarios.nombresPorIds(filas.map((f) => f.idAutor));
    return filas.map((f) => {
      const a = autores.get(f.idAutor);
      return {
        id: f.id,
        titulo: f.titulo || '—',
        tipoNombre: f.tipoNombre,
        fecha: f.fecha,
        autor: a ? [a.nombre, a.apellido].filter(Boolean).join(' ') || a.login : '',
        propia: f.idAutor === actor.id,
      };
    });
  }

  /** El PDF de un reporte del historial (sin las gráficas: no se guardan). */
  async pdfGuardado(id: number): Promise<{ contenido: Buffer; nombre: string }> {
    const g = await this.repositorio.reporte(id);
    if (!g) throw error(HttpStatus.NOT_FOUND, 'Reporte no encontrado.');
    let datos: unknown;
    try {
      datos = JSON.parse(g.analisis) as unknown;
    } catch {
      throw error(HttpStatus.BAD_REQUEST, 'El reporte guardado está dañado.');
    }
    const r = leerGuardado(datos, g.titulo);
    if (!r) throw error(HttpStatus.BAD_REQUEST, 'El reporte guardado está dañado.');
    return this.imprimir(r, [], new Date(g.fecha.replace(' ', 'T')));
  }

  async eliminar(actor: UsuarioAutenticado, id: number): Promise<void> {
    const g = await this.repositorio.reporte(id);
    if (!g) throw error(HttpStatus.NOT_FOUND, 'Reporte no encontrado.');
    if (g.idAutor !== actor.id && !actor.admin) {
      throw error(HttpStatus.FORBIDDEN, 'Solo su autor o un administrador puede borrarlo.');
    }
    await this.repositorio.eliminar(id);
  }

  private async exigirEditable(
    actor: UsuarioAutenticado,
    id: number,
    puedeTodas: boolean,
  ): Promise<TipoReporteIa> {
    const t = await this.repositorio.tipo(id);
    if (!t) throw error(HttpStatus.NOT_FOUND, 'Tipo de análisis no encontrado.');
    const puede = t.porDefecto ? actor.admin : actor.admin || puedeTodas || t.idAutor === actor.id;
    if (!puede) {
      throw error(
        HttpStatus.FORBIDDEN,
        t.porDefecto
          ? 'Solo un administrador cambia los tipos por defecto.'
          : 'Solo su autor o un administrador puede cambiar este tipo.',
      );
    }
    return t;
  }

  /** En el historial se guarda como Dolibarr (snake_case), para que ambos sistemas lo lean. */
  private registrar(
    actor: UsuarioAutenticado,
    d: z.infer<typeof esquemaReporte>,
    fecha: Date,
  ): Promise<number> {
    return this.repositorio.guardar({
      idConsulta: d.idConsulta,
      titulo: `${d.titulo || 'Consulta'} — ${fechaCorta(fecha)}`.slice(0, 255),
      tipoNombre: d.tipoNombre,
      analisis: JSON.stringify({
        titulo: d.titulo,
        tipo_nombre: d.tipoNombre,
        modelo: d.modelo,
        analisis: d.analisis,
      }),
      idAutor: actor.id,
    });
  }

  private async imprimir(
    r: ReporteIa,
    graficas: Array<{ titulo: string; png: Buffer }>,
    fecha: Date,
  ): Promise<{ contenido: Buffer; nombre: string }> {
    const e = await this.formatoPdf.empresa();
    const contenido = await pdfReporteIa(
      r,
      { nombre: e.nombre, nit: e.nit, logo: e.logo },
      graficas,
      fecha,
    );
    const base = (r.titulo || 'consulta').replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'consulta';
    return { contenido, nombre: `reporte_ia_${base}.pdf` };
  }
}

/** analisis_json de Dolibarr ({ titulo, tipo_nombre, modelo, analisis }) → ReporteIa. */
export function leerGuardado(datos: unknown, tituloFila: string): ReporteIa | null {
  if (!datos || typeof datos !== 'object') return null;
  const d = datos as Record<string, unknown>;
  const lista = Array.isArray(d['analisis']) ? d['analisis'] : [];
  const cad = (v: unknown) => (typeof v === 'string' ? v : '');
  const analisis = lista
    .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object')
    .map((a) => ({
      titulo: cad(a['titulo']),
      observacion: cad(a['observacion']),
      recomendaciones: Array.isArray(a['recomendaciones'])
        ? a['recomendaciones'].filter((x): x is string => typeof x === 'string')
        : [],
    }));
  if (!analisis.length) return null;
  return {
    titulo: cad(d['titulo']) || tituloFila,
    tipoNombre: cad(d['tipo_nombre']),
    modelo: cad(d['modelo']),
    analisis,
  };
}
