import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { OpcionEntrada, PayloadConsulta, ValorEntrada } from './generador-modelo';

const API = '/api/web/informes/generador';

export interface TablaGenerador {
  nombre: string;
  /** Nombre del diccionario de datos (null = sin nombre propio). */
  alias: string | null;
  descripcion: string | null;
  filas: number;
}

export interface ColumnaTabla {
  nombre: string;
  alias: string;
  descripcion: string;
  tipo: string;
  pk: boolean;
  formato: string;
  ancho: number;
}

export interface RelacionTablas {
  tablaA: string;
  campoA: string;
  tablaB: string;
  campoB: string;
  origen: 'fk' | 'diccionario';
}

export type TipoConsulta = 'dinamica' | 'sql';

export interface ConsultaListada {
  id: number;
  nombre: string;
  descripcion: string | null;
  tipo: TipoConsulta;
  autor: string;
  propia: boolean;
  /** Tiene opción en el menú de Dolibarr (se saca en «Organizar menús»). */
  conMenu: boolean;
  modificada: string | null;
}

export interface ConsultaDetalle extends ConsultaListada {
  payload: PayloadConsulta;
}

export interface DatosEmpresa {
  nombre: string;
  nit: string;
  direccion: string;
  ciudad: string;
  telefono: string;
  correo: string;
}

export interface ResultadoConsulta {
  sql: string;
  /** `tipo`: el de MySQL (int, decimal, date, datetime, time, string). */
  columnas: Array<{ nombre: string; formato: string; ancho: number; tipo?: string }>;
  filas: Array<Record<string, unknown>>;
  truncado: boolean;
  limite: number;
  ocultas: string[];
}

export interface PlantillaGuardada {
  id: number;
  nombre: string;
  descripcion: string;
  /** Vacío si el usuario no es administrador. */
  sql: string;
  propia: boolean;
}

export interface TablaDiccionario {
  nombre: string;
  id: number | null;
  alias: string | null;
  descripcion: string | null;
  palabrasClaveIa: string | null;
  visible: boolean;
}

export interface CampoDiccionario {
  nombre: string;
  tipo: string;
  pk: boolean;
  nulo: boolean;
  id: number | null;
  alias: string;
  descripcion: string;
  visible: boolean;
  orden: number;
  formato: string;
  fija: string;
  ancho: number;
}

export interface DetalleDiccionario {
  tabla: TablaDiccionario;
  campos: CampoDiccionario[];
}

export interface SugerenciaDiccionario {
  tabla: { alias: string; descripcion: string; palabrasClaveIa: string };
  campos: Array<{ nombre: string; alias: string; descripcion: string }>;
}

export interface CarpetaMenu {
  id: number;
  nombre: string;
  icono: string;
  ancla: string;
  posicion: number;
  predeterminado: boolean;
  consultas: number;
  fija: boolean;
}

export interface ConsultaMenu {
  id: number;
  nombre: string;
  menuNombre: string;
  menuIcono: string;
  /** -1 fuera del menú; 0 carpeta predeterminada; >0 la carpeta. */
  grupo: number;
  propia: boolean;
}

export interface InfoIa {
  proveedor: 'openai' | 'claude';
  modelo: string;
  configurado: boolean;
  soloAdmins: boolean;
}

export interface ConsultaIa {
  sql: string;
  explicacion: string;
  proveedor: 'openai' | 'claude';
  modelo: string;
  tokensEntrada: number;
  tokensSalida: number;
  reintento: boolean;
  desdeCache: boolean;
  resultado: ResultadoConsulta | null;
  errorVistaPrevia: string | null;
}

export interface HistorialIa {
  id: number;
  pedido: string;
  sql: string;
  explicacion: string;
  modelo: string;
  error: string;
  fecha: string;
  tokensEntrada: number;
  tokensSalida: number;
  autor: string;
  propia: boolean;
}

export interface ReglaIa {
  id: number;
  texto: string;
  activo: boolean;
  fecha: string;
}

export interface EjemploIa {
  id: number;
  pedido: string;
  sql: string;
  descripcion: string;
  etiquetas: string;
  activo: boolean;
  orden: number;
}

export interface RelacionIa {
  id: number;
  tablaA: string;
  campoA: string;
  tablaB: string;
  campoB: string;
  descripcion: string;
  activo: boolean;
  orden: number;
}

/** `/api/web/informes/generador/*`: catálogo, ejecución y consultas guardadas. */
@Injectable({ providedIn: 'root' })
export class GeneradorApi {
  private readonly http = inject(HttpClient);
  private tablasCache: Promise<TablaGenerador[]> | null = null;
  private readonly columnasCache = new Map<string, Promise<ColumnaTabla[]>>();

  tablas(): Promise<TablaGenerador[]> {
    this.tablasCache ??= firstValueFrom(this.http.get<TablaGenerador[]>(`${API}/tablas`)).catch(
      (e: unknown) => {
        this.tablasCache = null;
        throw e;
      },
    );
    return this.tablasCache;
  }

  columnas(tabla: string): Promise<ColumnaTabla[]> {
    let p = this.columnasCache.get(tabla);
    if (!p) {
      p = firstValueFrom(
        this.http.get<{ columnas: ColumnaTabla[] }>(
          `${API}/tablas/${encodeURIComponent(tabla)}/columnas`,
        ),
      ).then((r) => r.columnas);
      p.catch(() => this.columnasCache.delete(tabla));
      this.columnasCache.set(tabla, p);
    }
    return p;
  }

  relaciones(tablas: string[]): Promise<RelacionTablas[]> {
    if (tablas.length < 2) return Promise.resolve([]);
    const params = new HttpParams().set('tablas', tablas.join(','));
    return firstValueFrom(this.http.get<RelacionTablas[]>(`${API}/relaciones`, { params }));
  }

  /** Relaciones de una tabla con cualquier otra (Relación Pole). */
  relacionesDe(tabla: string): Promise<RelacionTablas[]> {
    return firstValueFrom(
      this.http.get<RelacionTablas[]>(`${API}/tablas/${encodeURIComponent(tabla)}/relaciones`),
    );
  }

  /** El SQL de la consulta sin ejecutarla (Ver SQL). */
  sql(payload: PayloadConsulta, id: number | null): Promise<{ sql: string }> {
    return firstValueFrom(
      this.http.post<{ sql: string }>(`${API}/sql`, id ? { id, payload } : { payload }),
    );
  }

  /** `entradas`: valores de la barra Parámetros, por posición del filtro en `where`. */
  ejecutar(
    payload: PayloadConsulta,
    id: number | null,
    entradas: Record<number, ValorEntrada> = {},
  ): Promise<ResultadoConsulta> {
    return firstValueFrom(
      this.http.post<ResultadoConsulta>(
        `${API}/ejecutar`,
        id ? { id, payload, entradas } : { payload, entradas },
      ),
    );
  }

  /** Datos de la empresa para el encabezado del informe. */
  empresa(): Promise<DatosEmpresa> {
    return firstValueFrom(this.http.get<DatosEmpresa>(`${API}/empresa`));
  }

  /** Opciones de una lista de Entrada: las escritas a mano o las de su SQL. */
  opcionesEntrada(
    payload: PayloadConsulta,
    id: number | null,
    indice: number,
  ): Promise<OpcionEntrada[]> {
    return firstValueFrom(
      this.http.post<OpcionEntrada[]>(
        `${API}/opciones-entrada`,
        id ? { id, payload, indice } : { payload, indice },
      ),
    );
  }

  consultas(): Promise<ConsultaListada[]> {
    return firstValueFrom(this.http.get<ConsultaListada[]>(`${API}/consultas`));
  }

  consulta(id: number): Promise<ConsultaDetalle> {
    return firstValueFrom(this.http.get<ConsultaDetalle>(`${API}/consultas/${id}`));
  }

  guardar(datos: {
    id: number | null;
    nombre: string;
    descripcion: string;
    payload: PayloadConsulta;
  }): Promise<{ id: number; creada: boolean }> {
    return firstValueFrom(
      this.http.post<{ id: number; creada: boolean }>(`${API}/consultas`, {
        ...(datos.id ? { id: datos.id } : {}),
        nombre: datos.nombre,
        descripcion: datos.descripcion,
        payload: datos.payload,
      }),
    );
  }

  eliminar(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/consultas/${id}`));
  }

  // ── Consultas predeterminadas ──

  plantillas(): Promise<PlantillaGuardada[]> {
    return firstValueFrom(this.http.get<PlantillaGuardada[]>(`${API}/plantillas`));
  }

  // ── Diccionario ──

  tablasDiccionario(): Promise<TablaDiccionario[]> {
    return firstValueFrom(this.http.get<TablaDiccionario[]>(`${API}/diccionario`));
  }

  diccionario(tabla: string): Promise<DetalleDiccionario> {
    return firstValueFrom(
      this.http.get<DetalleDiccionario>(`${API}/diccionario/${encodeURIComponent(tabla)}`),
    );
  }

  async guardarDiccionario(
    tabla: string,
    datos: {
      alias: string;
      descripcion: string;
      palabrasClaveIa: string;
      visible: boolean;
      campos: Array<
        Pick<
          CampoDiccionario,
          'nombre' | 'alias' | 'descripcion' | 'visible' | 'orden' | 'formato' | 'fija' | 'ancho'
        >
      >;
    },
  ): Promise<DetalleDiccionario> {
    const r = await firstValueFrom(
      this.http.put<DetalleDiccionario>(`${API}/diccionario/${encodeURIComponent(tabla)}`, datos),
    );
    // Los nombres del diccionario cambian el catálogo del generador.
    this.tablasCache = null;
    this.columnasCache.delete(tabla);
    return r;
  }

  /** «Completar con IA»: propuesta de nombres y descripciones (no guarda nada). */
  sugerirDiccionario(tabla: string): Promise<SugerenciaDiccionario> {
    return firstValueFrom(
      this.http.post<SugerenciaDiccionario>(
        `${API}/diccionario/${encodeURIComponent(tabla)}/sugerir-ia`,
        {},
      ),
    );
  }

  // ── Organizar menús ──

  menus(): Promise<{ carpetas: CarpetaMenu[]; consultas: ConsultaMenu[] }> {
    return firstValueFrom(
      this.http.get<{ carpetas: CarpetaMenu[]; consultas: ConsultaMenu[] }>(`${API}/menus`),
    );
  }

  guardarCarpeta(id: number | null, datos: { nombre: string; icono: string }) {
    return firstValueFrom(
      id
        ? this.http.put<{ id: number }>(`${API}/menus/${id}`, datos)
        : this.http.post<{ id: number }>(`${API}/menus`, datos),
    );
  }

  eliminarCarpeta(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/menus/${id}`));
  }

  moverConsulta(
    id: number,
    datos: { grupo: number; menuNombre?: string; menuIcono?: string },
  ): Promise<ConsultaMenu> {
    return firstValueFrom(this.http.put<ConsultaMenu>(`${API}/consultas/${id}/menu`, datos));
  }

  // ── Consulta Inteligente (IA) ──

  infoIa(): Promise<InfoIa> {
    return firstValueFrom(this.http.get<InfoIa>(`${API}/ia`));
  }

  generarIa(pedido: string, sinCache = false): Promise<ConsultaIa> {
    return firstValueFrom(this.http.post<ConsultaIa>(`${API}/ia`, { pedido, sinCache }));
  }

  probarIa(sql: string): Promise<Pick<ConsultaIa, 'resultado' | 'errorVistaPrevia'>> {
    return firstValueFrom(
      this.http.post<Pick<ConsultaIa, 'resultado' | 'errorVistaPrevia'>>(`${API}/ia/probar`, {
        sql,
      }),
    );
  }

  historialIa(): Promise<HistorialIa[]> {
    return firstValueFrom(this.http.get<HistorialIa[]>(`${API}/ia/historial`));
  }

  guardarHistorialIa(d: {
    pedido: string;
    sql: string;
    explicacion: string;
    modelo: string;
    tokensEntrada: number;
    tokensSalida: number;
  }): Promise<{ id: number }> {
    return firstValueFrom(this.http.post<{ id: number }>(`${API}/ia/historial`, d));
  }

  eliminarHistorialIa(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/ia/historial/${id}`));
  }

  reglasIa(): Promise<ReglaIa[]> {
    return firstValueFrom(this.http.get<ReglaIa[]>(`${API}/ia/reglas`));
  }

  guardarReglaIa(id: number | null, d: { texto: string; activo: boolean }) {
    return firstValueFrom(
      id
        ? this.http.put<{ id: number }>(`${API}/ia/reglas/${id}`, d)
        : this.http.post<{ id: number }>(`${API}/ia/reglas`, d),
    );
  }

  eliminarReglaIa(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/ia/reglas/${id}`));
  }

  ejemplosIa(): Promise<EjemploIa[]> {
    return firstValueFrom(this.http.get<EjemploIa[]>(`${API}/ia/ejemplos`));
  }

  guardarEjemploIa(id: number | null, d: Omit<EjemploIa, 'id'>) {
    return firstValueFrom(
      id
        ? this.http.put<{ id: number }>(`${API}/ia/ejemplos/${id}`, d)
        : this.http.post<{ id: number }>(`${API}/ia/ejemplos`, d),
    );
  }

  eliminarEjemploIa(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/ia/ejemplos/${id}`));
  }

  relacionesIa(): Promise<RelacionIa[]> {
    return firstValueFrom(this.http.get<RelacionIa[]>(`${API}/ia/relaciones`));
  }

  guardarRelacionIa(id: number | null, d: Omit<RelacionIa, 'id'>) {
    return firstValueFrom(
      id
        ? this.http.put<{ id: number }>(`${API}/ia/relaciones/${id}`, d)
        : this.http.post<{ id: number }>(`${API}/ia/relaciones`, d),
    );
  }

  eliminarRelacionIa(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/ia/relaciones/${id}`));
  }

  limpiarCacheIa(): Promise<{ borradas: number }> {
    return firstValueFrom(this.http.delete<{ borradas: number }>(`${API}/ia/cache`));
  }

  /** Un nivel de «Subconsulta» para una fila (`padre`: { SLUG: valor } de sus columnas). */
  subconsulta(d: {
    payload: PayloadConsulta;
    id: number | null;
    nivel: number;
    padre: Record<string, string | null>;
    entradas: Record<number, ValorEntrada>;
  }): Promise<ResultadoConsulta> {
    const { id, ...resto } = d;
    return firstValueFrom(
      this.http.post<ResultadoConsulta>(`${API}/subconsulta`, id ? { id, ...resto } : resto),
    );
  }

  // ── Formato PDF ───────────────────────────────────────────────────────────────

  /** PDF de la consulta con su formato; con error, el mensaje del servidor. */
  async pdf(cuerpo: CuerpoPdf): Promise<Blob> {
    try {
      return await firstValueFrom(this.http.post(`${API}/pdf`, cuerpo, { responseType: 'blob' }));
    } catch (e) {
      throw await errorDeBlob(e);
    }
  }

  /** Envía el informe por correo; con `vistaPrevia`, el asunto y el cuerpo ya sustituidos. */
  correo(c: CuerpoCorreo & { vistaPrevia: true }): Promise<{ asunto: string; cuerpo: string }>;
  correo(c: CuerpoCorreo): Promise<{ ok: true; enviados: number; adjuntoPdf: boolean }>;
  correo(c: CuerpoCorreo): Promise<unknown> {
    return firstValueFrom(this.http.post(`${API}/correo`, c));
  }

  // ── Reporte IA ────────────────────────────────────────────────────────────────

  tiposReporte(): Promise<TipoReporte[]> {
    return firstValueFrom(this.http.get<TipoReporte[]>(`${API}/reporte-ia/tipos`));
  }

  guardarTipoReporte(
    id: number | null,
    d: { nombre: string; descripcion: string; reglas: string },
  ): Promise<{ id: number }> {
    return firstValueFrom(
      id
        ? this.http.put<{ id: number }>(`${API}/reporte-ia/tipos/${id}`, d)
        : this.http.post<{ id: number }>(`${API}/reporte-ia/tipos`, d),
    );
  }

  eliminarTipoReporte(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/reporte-ia/tipos/${id}`));
  }

  generarReporte(d: {
    payload: PayloadConsulta;
    id: number | null;
    entradas: Record<number, ValorEntrada>;
    tipoId: number | null;
    titulo: string;
  }): Promise<ReporteGenerado> {
    const { id, ...resto } = d;
    return firstValueFrom(
      this.http.post<ReporteGenerado>(`${API}/reporte-ia/generar`, id ? { id, ...resto } : resto),
    );
  }

  /** PDF del reporte (queda en el historial); con error, el mensaje del servidor. */
  async pdfReporte(cuerpo: CuerpoReporte): Promise<Blob> {
    try {
      return await firstValueFrom(
        this.http.post(`${API}/reporte-ia/pdf`, cuerpo, { responseType: 'blob' }),
      );
    } catch (e) {
      throw await errorDeBlob(e);
    }
  }

  guardarReporte(cuerpo: CuerpoReporte): Promise<{ id: number }> {
    return firstValueFrom(this.http.post<{ id: number }>(`${API}/reporte-ia/historial`, cuerpo));
  }

  historialReportes(idConsulta: number | null): Promise<ReporteListado[]> {
    let params = new HttpParams();
    if (idConsulta) params = params.set('consulta', idConsulta);
    return firstValueFrom(
      this.http.get<ReporteListado[]>(`${API}/reporte-ia/historial`, { params }),
    );
  }

  async pdfReporteGuardado(id: number): Promise<Blob> {
    try {
      return await firstValueFrom(
        this.http.get(`${API}/reporte-ia/historial/${id}/pdf`, { responseType: 'blob' }),
      );
    } catch (e) {
      throw await errorDeBlob(e);
    }
  }

  eliminarReporte(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/reporte-ia/historial/${id}`));
  }

  fondosFormato(): Promise<FondoFormato[]> {
    return firstValueFrom(this.http.get<FondoFormato[]>(`${API}/formato/fondos`));
  }

  /** Una imagen subida (img:… / custom:…) para mostrarla en el lienzo. */
  imagenFormato(valor: string): Promise<Blob> {
    return firstValueFrom(
      this.http.get(`${API}/formato/imagen`, {
        params: new HttpParams().set('valor', valor),
        responseType: 'blob',
      }),
    );
  }

  subirFormato(destino: 'imagen' | 'fondo', archivo: File): Promise<{ valor: string }> {
    const datos = new FormData();
    datos.append('archivo', archivo);
    return firstValueFrom(this.http.post<{ valor: string }>(`${API}/formato/${destino}`, datos));
  }
}

export interface FondoFormato {
  valor: string;
  nombre: string;
  imagen: string;
  propio: boolean;
}

export interface TipoReporte {
  id: number;
  nombre: string;
  descripcion: string;
  icono: string;
  color: string;
  reglas: string;
  porDefecto: boolean;
  propia: boolean;
}

export interface ReporteGenerado {
  titulo: string;
  tipoId: number | null;
  tipoNombre: string;
  columnas: string[];
  filasTotal: number;
  filasAnalizadas: number;
  observacion: string;
  recomendaciones: string[];
  modelo: string;
  tokensEntrada: number;
  tokensSalida: number;
}

export interface CuerpoReporte {
  idConsulta: number | null;
  titulo: string;
  tipoNombre: string;
  modelo: string;
  analisis: Array<{ titulo: string; observacion: string; recomendaciones: string[] }>;
  graficas?: Array<{ titulo: string; imagen: string }>;
}

export interface ReporteListado {
  id: number;
  titulo: string;
  tipoNombre: string;
  fecha: string;
  autor: string;
  propia: boolean;
}

export interface CuerpoCorreo {
  asunto: string;
  cuerpo: string;
  destinatarios?: string[];
  cc?: string;
  /** Variables $_xxx del informe (filtros, entradas, totales). */
  variables?: Record<string, string>;
  vistaPrevia?: boolean;
  /** Se genera y adjunta en el servidor; sus variables sirven también para el asunto y el cuerpo. */
  pdf?: CuerpoPdf;
}

export interface CuerpoPdf {
  titulo: string;
  columnas: Array<{ nombre: string; titulo: string; alinea: 'L' | 'C' | 'R'; ancho?: number }>;
  filas: string[][];
  totales: string[];
  estilos: Array<{ fila: number; columna: number; fondo?: string; texto?: string }>;
  variables: Record<string, string>;
  formato: unknown;
  graficas?: Array<{ titulo: string; imagen: string }>;
}

/** Los errores de una petición blob llegan como Blob: se lee el JSON del servidor. */
async function errorDeBlob(e: unknown): Promise<unknown> {
  if (e instanceof HttpErrorResponse && e.error instanceof Blob) {
    let cuerpo: unknown = null;
    try {
      cuerpo = JSON.parse(await e.error.text());
    } catch {
      // sin JSON: mensaje genérico
    }
    return new HttpErrorResponse({ error: cuerpo, status: e.status, statusText: e.statusText });
  }
  return e;
}
