import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  SecurityContext,
  type OnInit,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import {
  AggregateService,
  type AggregateRowModel,
  type ColumnModel,
  ExcelExportService,
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type QueryCellInfoEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
  DetailRowService,
} from '@syncfusion/ej2-angular-grids';
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../../../nucleo/confirmacion';
import { BarraGrilla } from '../../../../nucleo/grilla/barra-grilla';
import {
  FiltroColumnaComponente,
  type OpcionFiltro,
} from '../../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla, type TipoFiltro } from '../../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../../nucleo/grilla/vista-grilla';
import { mensajeDeError, SesionService } from '../../../../nucleo/sesion.service';
import { Syncfusion } from '../../../../nucleo/syncfusion';
import { aLaDerecha, fechaCorta, formatear } from '../../formato-informe';
import type { TipoColumna } from '../../informes-def';
import { AbrirConsulta } from '../abrir-consulta/abrir-consulta';
import { CorreoInforme } from '../correo/correo-informe';
import { ReporteIa } from '../reporte-ia/reporte-ia';
import { type CorreoConsulta, normalizarCorreo } from '../correo/correo-modelo';
import { ConsultaIa, type SqlDeIa } from '../consulta-ia/consulta-ia';
import {
  ConsultasPredeterminadas,
  type PlantillaElegida,
} from '../consultas-predeterminadas/consultas-predeterminadas';
import { DiagramaConsulta } from '../diagrama-consulta/diagrama-consulta';
import { Diccionario } from '../diccionario/diccionario';
import { type DatosElegirTipo, ElegirTipo } from '../elegir-tipo/elegir-tipo';
import {
  AyudaIaSql,
  type DatosAyudaIaSql,
  type RespuestaAyudaIaSql,
} from '../ayuda-ia-sql/ayuda-ia-sql';
import { FUNCIONES_SQL } from '../funciones-sql';
import { detectarTipo, type TipoDetectado } from '../importar-sql';
import { OrganizarMenus } from '../organizar-menus/organizar-menus';
import { type ColumnaDetectada, ColumnasSql } from '../columnas-sql/columnas-sql';
import { OpcionesLista, type OpcionesListaEntrada } from '../opciones-lista/opciones-lista';
import {
  DisenadorFormato,
  type DisenadorFormatoEntrada,
  type DisenadorFormatoSalida,
} from '../disenador-formato/disenador-formato';
import { slugVariable } from '../disenador-formato/formato-modelo';
import { GraficaComponente } from '../graficas/grafica';
import { DetalleSubconsulta } from '../subconsulta/detalle-subconsulta';
import { EditorSubconsulta } from '../subconsulta/editor-subconsulta';
import { type NivelSubconsulta, normalizarNivel } from '../subconsulta/subconsulta-modelo';
import {
  columnasNumericas,
  type Grafica,
  graficaNueva,
  normalizarGraficas,
  TIPOS_GRAFICA,
} from '../graficas/grafica-modelo';
import { type DatosDialogoSql, DialogoSql } from '../dialogo-sql/dialogo-sql';
import { ExportarConsultas, leerArchivoConsultas } from '../exportar-consultas/exportar-consultas';
import { type DatosRelacionPole, RelacionPole } from '../relacion-pole/relacion-pole';
import {
  type ColumnaTabla,
  type CuerpoPdf,
  type DatosEmpresa,
  GeneradorApi,
  type RelacionTablas,
  type ResultadoConsulta,
  type TablaGenerador,
} from '../generador-api';
import {
  aliasUnico,
  calcularAnchos,
  type CampoConsulta,
  completarConfigSql,
  completarJoins,
  type ConfigColumnaSql,
  cumpleRegla,
  entradaVacia,
  type OpcionEntrada,
  type OpcionesEntrada,
  TIPOS_ENTRADA,
  tituloEntrada,
  type ValorEntrada,
  VARIABLES_WHERE,
  etiquetaCampo,
  type FiltroConsulta,
  formatoNombrado,
  FUNCIONES,
  type JoinConsulta,
  LIMITE_INICIAL,
  LIMITE_MAXIMO,
  limpiarAlias,
  mover,
  nombreTabla,
  nuevoPayload,
  OPERADORES,
  type OrdenConsulta,
  type PayloadConsulta,
  quitarTabla,
  tablasConectadas,
  tipoColumna,
  tipoDe,
  titulosDesdeNombre,
} from '../generador-modelo';
import {
  type DatosGuardarConsulta,
  GuardarConsulta,
  type RespuestaGuardarConsulta,
} from '../guardar-consulta/guardar-consulta';

/** Una opción del menú «Más opciones» (las del generador de Dolibarr, con sus atajos). */
interface OpcionMenu {
  clave: Accion;
  texto: string;
  icono: string;
  atajo?: string;
  /** Todavía no migrada: se muestra deshabilitada. */
  pendiente?: boolean;
  soloAdmin?: boolean;
  /** Solo con el constructor (no en modo SQL). */
  soloConstructor?: boolean;
  /** Línea divisoria antes de esta opción. */
  separar?: boolean;
}

type Accion =
  | 'ejecutar'
  | 'guardar'
  | 'guardarDirecto'
  | 'misConsultas'
  | 'importarSql'
  | 'exportarJson'
  | 'importarJson'
  | 'organizarMenus'
  | 'ia'
  | 'predeterminadas'
  | 'pole'
  | 'diccionario'
  | 'verSql'
  | 'limpiar';

const OPCIONES: OpcionMenu[] = [
  { clave: 'ejecutar', texto: 'Ejecutar', icono: 'play_arrow', atajo: 'F10' },
  { clave: 'guardar', texto: 'Guardar consulta', icono: 'save', atajo: 'F9' },
  {
    clave: 'guardarDirecto',
    texto: 'Guardar directo',
    icono: 'bolt',
    atajo: 'Mayús+F9',
  },
  {
    clave: 'misConsultas',
    texto: 'Mis consultas',
    icono: 'folder_open',
    atajo: 'F8',
  },
  {
    clave: 'importarSql',
    texto: 'Importar consulta (SQL)',
    icono: 'upload_file',
    atajo: 'F6',
    soloAdmin: true,
  },
  {
    clave: 'exportarJson',
    texto: 'Exportar consultas (JSON)',
    icono: 'file_download',
  },
  {
    clave: 'importarJson',
    texto: 'Importar consultas (JSON)',
    icono: 'data_object',
  },
  {
    clave: 'organizarMenus',
    texto: 'Organizar menús',
    icono: 'account_tree',
  },
  {
    clave: 'ia',
    texto: 'Consulta Inteligente (IA)',
    icono: 'smart_toy',
    atajo: 'F7',
  },
  {
    clave: 'predeterminadas',
    texto: 'Consultas Predeterminadas',
    icono: 'auto_fix_high',
    atajo: 'F3',
  },
  {
    clave: 'pole',
    texto: 'Relación Pole',
    icono: 'hub',
    atajo: 'F11',
    soloConstructor: true,
  },
  {
    clave: 'diccionario',
    texto: 'Diccionario',
    icono: 'menu_book',
    atajo: 'F4',
    separar: true,
  },
  { clave: 'verSql', texto: 'Ver SQL', icono: 'code', atajo: 'F2' },
  { clave: 'limpiar', texto: 'Limpiar', icono: 'cleaning_services', atajo: 'F1' },
];

/** Tecla de función → acción (como en Dolibarr). */
const TECLAS: Record<string, Accion> = {
  F10: 'ejecutar',
  F9: 'guardar',
  F8: 'misConsultas',
  F7: 'ia',
  F6: 'importarSql',
  F4: 'diccionario',
  F3: 'predeterminadas',
  F11: 'pole',
  F2: 'verSql',
  F1: 'limpiar',
};

/** Tablas que se listan como máximo en la búsqueda (hay cientos en la base). */
const MAX_TABLAS_LISTA = 60;

type Vista =
  'consulta' | 'resultados' | 'subconsulta' | 'graficas' | 'informe' | 'correo' | 'reporteIa';

/** Las secciones de la barra del generador de Dolibarr después de «Resultados». */
const VISTAS_EXTRA: Array<{
  clave: Vista;
  texto: string;
  icono: string;
  descripcion: string;
  etapa: number;
  separar?: boolean;
  /** Ya migrada: tiene su propia sección (no el aviso «En construcción»). */
  lista?: boolean;
}> = [
  {
    clave: 'subconsulta',
    texto: 'Subconsulta',
    icono: 'account_tree',
    descripcion: 'Detalle que se abre desde una fila del resultado.',
    etapa: 4,
    lista: true,
  },
  {
    clave: 'graficas',
    texto: 'Gráficas',
    icono: 'bar_chart',
    descripcion: 'Gráficas del resultado, para el informe, el dashboard y la App.',
    etapa: 3,
    lista: true,
  },
  {
    // «Informe» y «Formato PDF» de Dolibarr en una sola sección: la hoja y su formato.
    clave: 'informe',
    texto: 'Informe y PDF',
    icono: 'picture_as_pdf',
    descripcion: 'La hoja imprimible del resultado y su formato de PDF.',
    etapa: 2,
    separar: true,
    lista: true,
  },
  {
    clave: 'correo',
    texto: 'Envío de correo',
    icono: 'mail',
    descripcion: 'Enviar el resultado por correo.',
    etapa: 5,
    lista: true,
  },
  {
    clave: 'reporteIa',
    texto: 'Reporte IA',
    icono: 'psychology',
    descripcion: 'Informe escrito por la IA a partir del resultado.',
    etapa: 5,
    lista: true,
  },
];

type Lista = 'campos' | 'where' | 'groupBy' | 'orderBy' | 'joins' | 'having';

interface CondicionHaving {
  manual?: boolean;
  expresion: string;
  conj?: 'AND' | 'OR';
  activo?: boolean;
}

interface ColumnaResultado {
  clave: string;
  nombre: string;
  tipo: TipoColumna;
  ancho: number;
  /** Lo configurado para la columna: «Columnas del resultado» (SQL) o el campo (constructor). */
  cfg: Partial<ConfigColumnaSql>;
}

const ALINEACION = { I: 'Left', C: 'Center', D: 'Right' } as const;
const AGREGADO = { suma: 'Sum', conteo: 'Count', promedio: 'Average' } as const;

/**
 * Informes · Generador de informes (/m/generador-informes; reemplaza
 * custom/informes/consulta_dinamica.php): arma una consulta eligiendo tablas y columnas, con sus
 * relaciones, filtros, agrupación y orden (o con SQL, solo administradores), la ejecuta en modo de
 * solo lectura y la guarda. Las consultas son las mismas de Dolibarr y de la App.
 *
 * Alrededor de la consulta trae lo mismo que el de Dolibarr: subconsulta, gráficas, informe con
 * su «Formato PDF», envío por correo y Reporte IA (cada uno en «Más opciones»). Los procedimientos
 * no se migraron.
 *
 * Atajos (los de Dolibarr): F10 o Ctrl+Enter ejecuta, F9 guarda, Mayús+F9 guarda directo,
 * F8 mis consultas, F6 importar SQL, F11 relación pole, F2 ver SQL, F1 limpiar; Ctrl+S guarda.
 */
@Component({
  selector: 'erp-generador-informes',
  imports: [
    NgTemplateOutlet,
    BarraGrilla,
    ColumnasSql,
    GraficaComponente,
    DetalleSubconsulta,
    EditorSubconsulta,
    CorreoInforme,
    ReporteIa,
    MatCheckboxModule,
    FiltroColumnaComponente,
    VistaGrilla,
    DiagramaConsulta,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTabsModule,
    MatTooltipModule,
  ],
  providers: [
    AggregateService,
    PageService,
    SortService,
    FilterService,
    ResizeService,
    ExcelExportService,
    ToolbarService,
    DetailRowService,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(keydown.control.enter)': 'atajo($event, "ejecutar")',
    '(keydown.control.s)': 'atajo($event, "guardar")',
    '(document:keydown)': 'teclaFuncion($event)',
  },
  templateUrl: './generador-informes.html',
  styleUrls: [
    './generador-informes.scss',
    './generador-informes-paneles.scss',
    './generador-informes-vistas.scss',
  ],
})
export class GeneradorInformes implements OnInit {
  private readonly api = inject(GeneradorApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly sanear = inject(DomSanitizer);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly opciones = OPCIONES;
  private readonly archivo = viewChild<ElementRef<HTMLInputElement>>('archivo');
  private readonly editorSql = viewChild<ElementRef<HTMLTextAreaElement>>('editorSql');
  protected readonly funcionesSql = FUNCIONES_SQL;
  protected readonly variablesWhere = VARIABLES_WHERE;
  protected readonly tiposEntrada = TIPOS_ENTRADA;

  /** Tablas que nombra el SQL (FROM/JOIN) y existen: van al panel de la izquierda. */
  private readonly tablasDelSql = computed(() => {
    if (this.modo() !== 'sql') return [];
    const existentes = new Set(this.tablas().map((t) => t.nombre));
    const sql = this.p().sqlAvanzado ?? this.p().rawSql ?? '';
    const vistas = new Set<string>();
    for (const m of sql.matchAll(/\b(?:FROM|JOIN)\s+`?([A-Za-z0-9_]+)`?/gi)) {
      if (m[1] && existentes.has(m[1])) vistas.add(m[1]);
    }
    return [...vistas];
  });
  protected readonly funciones = FUNCIONES;
  protected readonly operadores = OPERADORES;
  protected readonly limiteInicial = LIMITE_INICIAL;
  protected readonly limiteMaximo = LIMITE_MAXIMO;
  protected readonly nombreTabla = nombreTabla;
  protected readonly etiqueta = etiquetaCampo;

  protected readonly admin = computed(() => !!this.sesion.usuario()?.admin);

  /** La consulta en pantalla, en el formato de Dolibarr. */
  protected readonly p = signal<PayloadConsulta>(nuevoPayload());
  protected readonly id = signal<number | null>(null);
  protected readonly nombre = signal('');
  protected readonly descripcion = signal('');
  protected readonly modificado = signal(false);

  protected readonly tablas = signal<TablaGenerador[]>([]);
  protected readonly busqueda = signal('');
  protected readonly abierta = signal<string | null>(null);
  protected readonly columnas = signal<Record<string, ColumnaTabla[]>>({});
  private readonly relacionesConocidas = signal<RelacionTablas[]>([]);

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly resultado = signal<ResultadoConsulta | null>(null);
  /** Filtros de Entrada activos: se piden en la barra Parámetros antes de ejecutar. */
  protected readonly entradas = computed(() =>
    (this.p().where ?? [])
      .map((w, indice) => ({ w, indice, titulo: tituloEntrada(w) }))
      .filter(({ w }) => w.esEntrada && w.activo !== false),
  );
  /** Los parámetros con que se ejecutó el resultado en pantalla (para el informe). */
  private readonly parametrosEjecutados = signal<Array<{ titulo: string; texto: string }>>([]);
  protected readonly empresa = signal<DatosEmpresa | null>(null);
  /** Vista previa del PDF (URL del blob) y su estado. */
  protected readonly pdfUrl = signal<string | null>(null);
  /** La URL del blob para el iframe (es nuestra: se marca como segura). */
  protected readonly pdfSeguro = computed(() => {
    const u = this.pdfUrl();
    return u ? this.sanear.bypassSecurityTrustResourceUrl(u) : null;
  });
  private pdfBlob: Blob | null = null;
  protected readonly generandoPdf = signal(false);
  protected readonly errorPdf = signal<string | null>(null);
  private temporizadorPdf: ReturnType<typeof setTimeout> | null = null;
  /** Valores de la barra Parámetros, por posición del filtro en `where`. */
  protected readonly valoresEntrada = signal<Record<number, ValorEntrada>>({});
  protected readonly opcionesDeEntrada = signal<Record<number, OpcionEntrada[] | 'cargando'>>({});
  /** Columnas del SQL leídas de la base (al ejecutar u «Obtener columnas»), con su tipo. */
  private readonly columnasSqlLeidas = signal<ColumnaDetectada[] | null>(null);
  protected readonly obteniendoColumnas = signal(false);
  /** Las de la última lectura o, sin ella, las ya configuradas en la consulta guardada. */
  protected readonly columnasSql = computed<ColumnaDetectada[]>(
    () =>
      this.columnasSqlLeidas() ??
      Object.keys(this.p().sqlColumnas ?? {}).map((nombre) => ({ nombre })),
  );
  protected readonly verSql = signal(false);
  /** El editor se esconde para ver la grilla en todo el alto. */
  /** Sección visible: la consulta (constructor o SQL), los resultados o una de las demás. */
  protected readonly vista = signal<Vista>('consulta');
  protected readonly vistasExtra = VISTAS_EXTRA;
  /** Cambia con cada resultado: la grilla se vuelve a crear con sus columnas. */
  protected readonly grillaId = signal(0);

  protected nuevaRelacionA: string | null = null;
  protected nuevaRelacionB: string | null = null;

  protected readonly modo = computed(() => tipoDe(this.p()));
  protected readonly tablasConsulta = computed(() => this.p().tablasVisibles ?? []);
  protected readonly conectadas = computed(() =>
    tablasConectadas(this.tablasConsulta(), this.p().joins ?? []),
  );
  protected readonly sueltas = computed(() =>
    this.tablasConsulta().filter((t) => !this.conectadas().has(t)),
  );

  private readonly aliasTablas = computed(
    () => new Map(this.tablas().map((t) => [t.nombre, t.alias])),
  );

  protected readonly tablasFiltradas = computed(() => {
    const t = this.busqueda().trim().toLowerCase();
    const enConsulta = new Set(this.tablasConsulta());
    return this.tablas()
      .filter((x) => !enConsulta.has(x.nombre))
      .filter(
        (x) =>
          !t || x.nombre.toLowerCase().includes(t) || (x.alias ?? '').toLowerCase().includes(t),
      )
      .slice(0, MAX_TABLAS_LISTA);
  });

  /** Todas las columnas de las tablas de la consulta, para los selectores (`tabla|campo`). */
  protected readonly opcionesCampo = computed(() => {
    const cols = this.columnas();
    return this.tablasConsulta().flatMap((t) =>
      (cols[t] ?? []).map((c) => ({
        valor: `${t}|${c.nombre}`,
        texto: `${this.titulo(t)} · ${c.alias}`,
      })),
    );
  });

  protected readonly puedeGuardar = computed(
    () => !this.ocupado() && (this.modo() === 'dinamica' || this.admin()),
  );

  private readonly tiposResultado = computed<ColumnaResultado[]>(() => {
    const r = this.resultado();
    if (!r) return [];
    const p = this.p();
    return r.columnas.map((c, i) => ({
      clave: `c${i}`,
      nombre: c.nombre,
      tipo: tipoColumna(
        c.formato,
        r.filas.slice(0, 50).map((f) => f[c.nombre]),
      ),
      ancho: c.ancho,
      cfg: configDeColumna(p, c.nombre),
    }));
  });

  /** Los filtros de columna de siempre (como en los demás listados), aplicados en el navegador. */
  protected readonly filtrosResultado = new FiltrosGrilla();

  protected readonly columnasGrilla = computed<ColumnaGrilla[]>(() => {
    const sql = this.modo() === 'sql';
    return this.tiposResultado().map((c) => {
      const { cfg } = c;
      const alineacion = cfg.alineacion ? ALINEACION[cfg.alineacion] : null;
      const lado = cfg.fija === 'izquierda' ? 'Left' : cfg.fija === 'derecha' ? 'Right' : null;
      return {
        field: c.clave,
        headerText: cfg.titulo || c.nombre,
        // En SQL el ancho es % del total; en el constructor, caracteres (como el diccionario).
        width:
          sql && c.ancho > 0
            ? `${Math.min(100, c.ancho)}%`
            : c.ancho > 0
              ? Math.min(400, Math.max(80, c.ancho * 9))
              : anchoPorTipo(c.tipo),
        textAlign: alineacion ?? (aLaDerecha(c.tipo) ? 'Right' : 'Left'),
        headerTextAlign: alineacion ?? undefined,
        ...(lado ? { freeze: lado } : {}),
        disableHtmlEncode: cfg.formato !== 'html',
        clipMode: 'EllipsisWithTooltip',
        filtro: tipoFiltroDe(c.tipo, cfg.tipoFiltro),
        opciones:
          cfg.tipoFiltro === 'select' || cfg.tipoFiltro === 'multiselect'
            ? this.valoresDistintos(c.clave)
            : [],
        valueAccessor: (campo: string, fila: object) => {
          const v = (fila as Record<string, unknown>)[campo];
          // «Enlace/HTML»: el SQL arma el HTML (p. ej. un <a>); se limpia antes de mostrarlo,
          // porque los datos que lleva adentro los escribe cualquiera.
          if (cfg.formato === 'html') {
            return this.sanear.sanitize(SecurityContext.HTML, String(v ?? '')) ?? '';
          }
          return formatoNombrado(v, cfg.formato ?? '') ?? formatear(c.tipo, v);
        },
      };
    });
  });

  /** Las filas que cumplen los filtros de columna. */
  protected readonly filasVisibles = computed(() => {
    this.filtrosResultado.filtros();
    return this.filasGrilla().filter((f) => this.filtrosResultado.cumple(f));
  });

  /** Valores distintos de una columna, para los filtros de tipo lista (hasta 300). */
  private valoresDistintos(clave: string): OpcionFiltro[] {
    const vistos = new Set<string>();
    for (const f of this.filasGrilla()) {
      const v = f[clave];
      if (v !== null && v !== undefined && v !== '') vistos.add(String(v as string));
      if (vistos.size >= 300) break;
    }
    return [...vistos]
      .sort((a, b) => a.localeCompare(b, 'es', { numeric: true }))
      .map((valor) => ({ valor, texto: valor }));
  }

  /** Totales al pie (Totalizar: suma, conteo o promedio). */
  protected readonly totalesGrilla = computed<AggregateRowModel[]>(() => {
    const columnas = this.tiposResultado()
      .filter((c) => c.cfg.totalizar)
      .map((c) => {
        const tipo = AGREGADO[c.cfg.totalizar as keyof typeof AGREGADO];
        return {
          field: c.clave,
          type: tipo,
          columnName: c.clave,
          // Sin decimales en conteos y sumas de enteros; dos en lo demás.
          format: tipo === 'Count' || (tipo === 'Sum' && c.tipo === 'entero') ? 'N0' : 'N2',
          footerTemplate: `${tipo === 'Count' ? 'Filas' : tipo === 'Sum' ? 'Total' : 'Promedio'}: \${${tipo}}`,
        };
      });
    return columnas.length ? [{ columns: columnas }] : [];
  });

  /** Color condicional: pinta el fondo o la letra de la celda que cumple una regla. */
  protected pintarCelda(e: QueryCellInfoEventArgs): void {
    const campo = e.column?.field;
    if (!campo || !e.cell || !e.data) return;
    const cols = this.tiposResultado();
    const col = cols.find((c) => c.clave === campo);
    const reglas = col?.cfg.colorReglas;
    if (!reglas?.length) return;
    const datos = e.data as Record<string, unknown>;
    const porNombre = Object.fromEntries(cols.map((c) => [c.nombre, datos[c.clave]]));
    const regla = reglas.find((r) => cumpleRegla(r, datos[campo], porNombre));
    if (!regla) return;
    const celda = e.cell as HTMLElement;
    if (regla.aplicaA !== 'letra') celda.style.backgroundColor = regla.color;
    if (regla.aplicaA !== 'fondo') celda.style.color = regla.color;
    if (regla.aplicaA === 'fondo') celda.style.color = contraste(regla.color);
  }

  /**
   * Filas con claves c0, c1…: los títulos pueden tener puntos o espacios, que la grilla tomaría
   * por rutas. Los números van como número para ordenar y filtrar bien.
   */
  protected readonly filasGrilla = computed(() => {
    const r = this.resultado();
    const cols = this.tiposResultado();
    if (!r) return [];
    return r.filas.map((f) => {
      const fila: Record<string, unknown> = {};
      cols.forEach((c, i) => {
        const v = f[r.columnas[i]?.nombre ?? ''];
        fila[c.clave] =
          (c.tipo === 'moneda' || c.tipo === 'numero' || c.tipo === 'entero') &&
          v !== null &&
          v !== '' &&
          Number.isFinite(Number(v))
            ? Number(v)
            : v;
      });
      // La fila tal como llegó (con las columnas ocultas __cdp_), para la subconsulta.
      fila['__original'] = f;
      return fila;
    });
  });

  // ── Subconsulta ───────────────────────────────────────────────────────────────

  protected readonly subconsulta = computed(() => normalizarNivel(this.p()['subconsulta']));
  /** La del resultado principal, si está lista: las filas de Resultados se expanden. */
  protected readonly subconsultaRaiz = computed(() => {
    const n = this.subconsulta();
    return n && n.sql.trim() && n.columnas.length ? n : null;
  });
  /** La grilla se vuelve a crear con cada resultado y al activar o quitar la subconsulta. */
  protected readonly claveGrilla = computed(
    () => `${this.grillaId()}:${this.subconsultaRaiz() ? 1 : 0}`,
  );
  /** Las entradas con que se ejecutó el resultado (para los $_WHEREn de la subconsulta). */
  protected readonly entradasEjecutadas = signal<Record<number, ValorEntrada>>({});

  protected cambiarSubconsulta(raiz: NivelSubconsulta | null): void {
    this.actualizar((p) => ({ ...p, subconsulta: raiz }));
  }

  protected filaOriginal(fila: Record<string, unknown>): Record<string, unknown> {
    return (fila['__original'] as Record<string, unknown>) ?? fila;
  }

  constructor() {
    inject(Syncfusion).preparar();
    // La empresa (encabezado del informe) se pide una vez, al abrir «Informe y PDF».
    effect(() => {
      if (this.vista() === 'informe' && !this.empresa()) {
        untracked(() => {
          this.api
            .empresa()
            .then((e) => this.empresa.set(e))
            .catch(() => undefined);
        });
      }
    });
    // Vista previa del PDF: se regenera (con una pausa) al abrir «Informe y PDF» o al cambiar
    // el resultado, los filtros de la grilla o el formato.
    effect(() => {
      const cuerpo = this.cuerpoPdf();
      if (this.vista() !== 'informe' || !cuerpo) return;
      untracked(() => {
        if (this.temporizadorPdf) clearTimeout(this.temporizadorPdf);
        this.temporizadorPdf = setTimeout(() => void this.generarPdf(), 500);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      const u = this.pdfUrl();
      if (u) URL.revokeObjectURL(u);
      if (this.temporizadorPdf) clearTimeout(this.temporizadorPdf);
    });
    // Las listas de la barra Parámetros cargan sus opciones al mostrarse los resultados.
    effect(() => {
      if (this.vista() === 'resultados' && this.entradas().length) {
        untracked(() => this.cargarOpcionesEntradas());
      }
    });
    // Modo SQL: las tablas que nombra el SQL se suman al panel (como «Tablas agregadas» de
    // Dolibarr), para ver sus columnas, insertarlas y usarlas en los filtros. No marca cambios.
    effect(() => {
      const nuevas = this.tablasDelSql().filter((t) => !this.tablasConsulta().includes(t));
      if (!nuevas.length) return;
      untracked(() => {
        this.p.update((p) => ({ ...p, tablasVisibles: [...(p.tablasVisibles ?? []), ...nuevas] }));
        void this.cargarColumnas(nuevas);
      });
    });
  }

  ngOnInit(): void {
    void this.cargarTablas();
    const id = Number(this.ruta.snapshot.queryParamMap.get('consulta'));
    if (Number.isInteger(id) && id > 0) void this.cargarConsulta(id);
  }

  protected titulo = (tabla: string): string =>
    nombreTabla(tabla, this.aliasTablas().get(tabla) ?? null);

  protected columnasDe(tabla: string): ColumnaTabla[] {
    return this.columnas()[tabla] ?? [];
  }

  protected atajo(evento: Event, accion: 'ejecutar' | 'guardar'): void {
    evento.preventDefault();
    if (accion === 'ejecutar') void this.ejecutar();
    else if (this.puedeGuardar()) void this.guardar();
  }

  // ── Tablas y columnas ────────────────────────────────────────────────────────

  protected agregarPrimera(): void {
    const t = this.tablasFiltradas()[0];
    if (t) void this.agregarTabla(t.nombre);
  }

  protected async agregarTabla(tabla: string): Promise<void> {
    if (this.tablasConsulta().includes(tabla)) return;
    this.actualizar((p) => ({ ...p, tablasVisibles: [...(p.tablasVisibles ?? []), tabla] }));
    this.busqueda.set('');
    this.abierta.set(tabla);
    if (this.modo() !== 'dinamica') {
      await this.cargarColumnas([tabla]);
      return;
    }
    await Promise.all([this.cargarColumnas([tabla]), this.cargarRelaciones()]);
    this.sugerirRelaciones(true);
  }

  /** Abre o cierra una tabla del panel (y carga sus columnas si hace falta). */
  protected expandir(tabla: string): void {
    const abrir = this.abierta() !== tabla;
    this.abierta.set(abrir ? tabla : null);
    if (abrir) void this.cargarColumnas([tabla]);
  }

  // ── Modo SQL ─────────────────────────────────────────────────────────────────

  /** Inserta el texto donde está el cursor del editor SQL (o al final). */
  protected insertarEnSql(texto: string): void {
    if (!this.admin() || this.modo() !== 'sql') return;
    const area = this.editorSql()?.nativeElement;
    const actual = this.p().sqlAvanzado ?? this.p().rawSql ?? '';
    const inicio = area ? area.selectionStart : actual.length;
    const fin = area ? area.selectionEnd : actual.length;
    this.cambiarSql(actual.slice(0, inicio) + texto + actual.slice(fin));
    setTimeout(() => {
      if (!area) return;
      area.focus();
      area.setSelectionRange(inicio + texto.length, inicio + texto.length);
    });
  }

  protected async copiarSql(): Promise<void> {
    const sql = this.p().sqlAvanzado ?? this.p().rawSql ?? '';
    try {
      await navigator.clipboard.writeText(sql);
      this.aviso.open('SQL copiado.', 'Cerrar', { duration: 2500 });
    } catch {
      this.aviso.open('El navegador no dejó copiar.', 'Cerrar', { duration: 4000 });
    }
  }

  protected async ayudaIaSql(): Promise<void> {
    const hayActual = !!(this.p().sqlAvanzado ?? '').trim();
    const r = await firstValueFrom(
      this.dialogo
        .open<AyudaIaSql, DatosAyudaIaSql, RespuestaAyudaIaSql>(AyudaIaSql, {
          data: { hayActual },
          maxWidth: '95vw',
        })
        .afterClosed(),
    );
    if (!r) return;
    if (r.modo === 'insertar') this.insertarEnSql(r.sql);
    else this.cambiarSql(r.sql);
  }

  protected async quitar(tabla: string): Promise<void> {
    const usados = (this.p().campos ?? []).filter((c) => !c.manual && c.tabla === tabla).length;
    if (usados > 0) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Quitar tabla',
        mensaje: `Se quitarán también sus ${usados} columnas y los filtros, relaciones y órdenes que la usan.`,
        aceptar: 'Quitar',
        icono: 'close',
      });
      if (!ok) return;
    }
    this.actualizar((p) => quitarTabla(p, tabla));
    if (this.abierta() === tabla) this.abierta.set(null);
  }

  protected tieneCampo(tabla: string, campo: string): boolean {
    return (this.p().campos ?? []).some((c) => !c.manual && c.tabla === tabla && c.campo === campo);
  }

  protected alternarCampo(tabla: string, columna: ColumnaTabla): void {
    this.actualizar((p) => {
      const campos = p.campos ?? [];
      if (this.tieneCampo(tabla, columna.nombre)) {
        return {
          ...p,
          campos: campos.filter((c) => c.manual || c.tabla !== tabla || c.campo !== columna.nombre),
        };
      }
      const nuevo: CampoConsulta = {
        tabla,
        campo: columna.nombre,
        alias: aliasUnico(campos, columna.alias || columna.nombre),
        aliasCustom: false,
        funcion: '',
        activo: true,
        ...(columna.formato ? { formato: columna.formato } : {}),
        ...(columna.ancho ? { ancho: columna.ancho } : {}),
      };
      return { ...p, campos: [...campos, nuevo] };
    });
  }

  protected agregarCalculado(): void {
    this.actualizar((p) => ({
      ...p,
      campos: [
        ...(p.campos ?? []),
        {
          manual: true,
          expresion: '',
          alias: aliasUnico(p.campos ?? [], 'Calculado'),
          activo: true,
        },
      ],
    }));
  }

  protected cambiarAlias(i: number, texto: string): void {
    const campos = this.p().campos ?? [];
    const actual = campos[i];
    if (!actual) return;
    const alias = limpiarAlias(texto);
    this.cambiar('campos', i, { alias, aliasCustom: true });
  }

  // ── Listas (campos, filtros, grupos, orden, relaciones) ──────────────────────

  protected cambiar(lista: Lista, i: number, cambios: Record<string, unknown>): void {
    this.actualizar((p) => {
      const items = [...((p[lista] as Array<Record<string, unknown>> | undefined) ?? [])];
      const item = items[i];
      if (!item) return p;
      items[i] = { ...item, ...cambios };
      return { ...p, [lista]: items };
    });
  }

  /** Condiciones sobre los totales (HAVING), como en Dolibarr: expresiones SQL. */
  protected having(): CondicionHaving[] {
    return (this.p()['having'] as CondicionHaving[] | undefined) ?? [];
  }

  protected agregarHaving(): void {
    this.actualizar((p) => ({
      ...p,
      having: [
        ...((p['having'] as CondicionHaving[] | undefined) ?? []),
        { manual: true, expresion: '', conj: 'AND', activo: true },
      ],
    }));
  }

  protected cambiarHaving(i: number, cambio: Partial<CondicionHaving>): void {
    this.actualizar((p) => ({
      ...p,
      having: ((p['having'] as CondicionHaving[] | undefined) ?? []).map((h, j) =>
        j === i ? { ...h, ...cambio } : h,
      ),
    }));
  }

  /** Condición adicional del ON de una relación (p. ej. `llx_societe`.client = 1). */
  protected cambiarExtraJoin(i: number, extra: string): void {
    this.actualizar((p) => ({
      ...p,
      joins: (p.joins ?? []).map((j, k) => {
        if (k !== i) return j;
        const { extra: _antes, ...resto } = j;
        return extra.trim() ? { ...resto, extra } : resto;
      }),
    }));
  }

  protected quitarDe(lista: Lista, i: number): void {
    this.actualizar((p) => ({
      ...p,
      [lista]: ((p[lista] as unknown[] | undefined) ?? []).filter((_, j) => j !== i),
    }));
  }

  protected moverEn(lista: Lista, i: number, paso: -1 | 1): void {
    this.actualizar((p) => ({
      ...p,
      [lista]: mover((p[lista] as unknown[] | undefined) ?? [], i, paso),
    }));
  }

  protected valorCampo(x: { tabla?: string; campo?: string }): string | null {
    return x.tabla && x.campo ? `${x.tabla}|${x.campo}` : null;
  }

  protected cambiarCampoDe(lista: Lista, i: number, valor: string): void {
    const [tabla, campo] = valor.split('|');
    this.cambiar(lista, i, { tabla, campo });
  }

  protected sinValor(w: FiltroConsulta): boolean {
    return !!OPERADORES.find((o) => o.valor === (w.operador ?? '='))?.sinValor;
  }

  protected textoValor(v: unknown): string {
    if (v === null || v === undefined) return '';
    return Array.isArray(v) ? v.join(', ') : String(v);
  }

  private primerCampo(): { tabla?: string; campo?: string } {
    const c = (this.p().campos ?? []).find((x) => !x.manual);
    if (c) return { tabla: c.tabla, campo: c.campo };
    const [tabla, campo] = (this.opcionesCampo()[0]?.valor ?? '').split('|');
    return tabla && campo ? { tabla, campo } : {};
  }

  protected agregarFiltro(): void {
    const nuevo: FiltroConsulta = { conj: 'AND', ...this.primerCampo(), operador: '=', valor: '' };
    this.actualizar((p) => ({ ...p, where: [...(p.where ?? []), nuevo] }));
  }

  protected agregarCondicion(): void {
    const nuevo: FiltroConsulta = { conj: 'AND', manual: true, expresion: '' };
    this.actualizar((p) => ({ ...p, where: [...(p.where ?? []), nuevo] }));
  }

  protected agregarGrupo(): void {
    this.actualizar((p) => ({
      ...p,
      groupBy: [...(p.groupBy ?? []), { ...this.primerCampo(), activo: true }],
    }));
  }

  /** Agrupa por cada columna que muestra el valor (sin Suma, Conteo…), sin repetir. */
  protected agruparPorValores(): void {
    this.actualizar((p) => {
      const grupos = [...(p.groupBy ?? [])];
      for (const c of p.campos ?? []) {
        if (c.manual || c.funcion || c.activo === false) continue;
        if (!grupos.some((g) => !g.manual && g.tabla === c.tabla && g.campo === c.campo)) {
          grupos.push({ tabla: c.tabla, campo: c.campo, activo: true });
        }
      }
      return { ...p, groupBy: grupos };
    });
  }

  protected agregarOrden(): void {
    const nuevo: OrdenConsulta = { ...this.primerCampo(), dir: 'ASC', activo: true };
    this.actualizar((p) => ({ ...p, orderBy: [...(p.orderBy ?? []), nuevo] }));
  }

  protected agregarRelacion(): void {
    const a = this.nuevaRelacionA?.split('|');
    const b = this.nuevaRelacionB?.split('|');
    if (!a?.[0] || !a[1] || !b?.[0] || !b[1]) {
      this.aviso.open('Elija los dos campos que unen las tablas.', 'Cerrar', { duration: 4000 });
      return;
    }
    if (a[0] === b[0]) {
      this.aviso.open('Los campos deben ser de tablas distintas.', 'Cerrar', { duration: 4000 });
      return;
    }
    const j: JoinConsulta = { tabla_a: a[0], campo_a: a[1], tabla_b: b[0], campo_b: b[1] };
    this.actualizar((p) => ({ ...p, joins: [...(p.joins ?? []), j] }));
    this.nuevaRelacionA = null;
    this.nuevaRelacionB = null;
  }

  protected sugerirRelaciones(silencioso = false): void {
    const antes = (this.p().joins ?? []).length;
    const joins = completarJoins(
      this.tablasConsulta(),
      this.p().joins ?? [],
      this.relacionesConocidas(),
    );
    if (joins.length > antes) this.actualizar((p) => ({ ...p, joins }));
    else if (!silencioso && this.sueltas().length) {
      this.aviso.open(
        'No se conoce una relación para esas tablas: agréguela eligiendo los campos.',
        'Cerrar',
        { duration: 5000 },
      );
    }
  }

  protected cambiarLimite(v: unknown): void {
    const n = Math.trunc(Number(v));
    if (!Number.isFinite(n) || n < 1) return;
    this.actualizar((p) => ({ ...p, limit: Math.min(LIMITE_MAXIMO, n) }));
  }

  // ── Modo SQL ─────────────────────────────────────────────────────────────────

  protected async cambiarModo(modo: 'dinamica' | 'sql'): Promise<void> {
    if (modo === this.modo()) return;
    if (modo === 'sql') {
      // Parte del SQL que genera el constructor, si ya se ejecutó.
      const sql = this.p().sqlAvanzado || this.resultado()?.sql || '';
      this.actualizar((p) => ({ ...p, tipoConsulta: 'sql', sqlAvanzado: sql }));
      return;
    }
    const ok = await confirmar(this.dialogo, {
      titulo: 'Volver al constructor',
      mensaje:
        'La consulta se ejecutará con lo elegido en el constructor; el SQL escrito queda guardado en la consulta pero no se usa.',
      aceptar: 'Volver',
      icono: 'view_column',
    });
    if (!ok) {
      // El grupo de botones ya marcó «Constructor»: se vuelve a pintar con el modo real.
      this.p.update((p) => ({ ...p }));
      return;
    }
    this.actualizar((p) => {
      const { rawSql: _sinRaw, ...resto } = p;
      return { ...resto, tipoConsulta: 'dinamica' };
    });
    await this.cargarColumnas(this.tablasConsulta());
  }

  protected cambiarSql(sql: string): void {
    this.actualizar((p) => {
      const { rawSql: _sinRaw, ...resto } = p;
      return { ...resto, tipoConsulta: 'sql', sqlAvanzado: sql };
    });
  }

  // ── Ejecutar, guardar, abrir ─────────────────────────────────────────────────

  protected async ejecutar(): Promise<void> {
    if (this.ocupado()) return;
    const p = this.p();
    // Como Dolibarr: sin el valor de una Entrada requerida no se ejecuta.
    const faltan = this.entradas()
      .filter(({ w, indice }) => w.entradaRequerido && entradaVacia(this.valoresEntrada()[indice]))
      .map(({ titulo }) => titulo);
    if (faltan.length) {
      this.vista.set('resultados');
      this.cargarOpcionesEntradas();
      this.aviso.open(`Falta el valor de: ${faltan.join(', ')}.`, 'Cerrar', { duration: 5000 });
      return;
    }
    if (this.modo() === 'dinamica' && !(p.campos ?? []).some((c) => c.activo !== false)) {
      this.aviso.open('Elija al menos una columna.', 'Cerrar', { duration: 4000 });
      return;
    }
    // Como en Dolibarr: al ejecutar se pasa a «Resultados».
    this.vista.set('resultados');
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const entradas = this.valoresParaEnviar();
      const r = await this.api.ejecutar(p, this.id(), entradas);
      this.entradasEjecutadas.set(entradas);
      if (this.modo() === 'sql') this.leerColumnasSql(r.columnas);
      this.filtrosResultado.limpiar();
      this.parametrosEjecutados.set(this.textoParametros());
      this.resultado.set(r);
      this.grillaId.update((n) => n + 1);
    } catch (e) {
      this.resultado.set(null);
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  // ── Informe y PDF ─────────────────────────────────────────────────────────────

  // ── Gráficas ──────────────────────────────────────────────────────────────────

  protected readonly tiposGrafica = TIPOS_GRAFICA;
  protected readonly graficas = computed(() => normalizarGraficas(this.p()['charts']));
  /** Cuál tiene abierta su configuración. */
  protected readonly graficaAbierta = signal<number | null>(null);
  private readonly graficasInforme = viewChildren<GraficaComponente>('graficaInforme');

  /** Lo que muestra la grilla (con sus filtros), con los nombres de las columnas como claves. */
  protected readonly filasGrafica = computed(() => {
    const tipos = this.tiposResultado();
    return this.filasVisibles().map((f) =>
      Object.fromEntries(tipos.map((t) => [t.nombre, f[t.clave]])),
    );
  });
  protected readonly columnasGrafica = computed(() => this.tiposResultado().map((t) => t.nombre));
  protected readonly numericasGrafica = computed(
    () => new Set(columnasNumericas(this.columnasGrafica(), this.filasGrafica().slice(0, 500))),
  );
  protected readonly graficasEnInforme = computed(() =>
    this.graficas().filter((g) => g.mostrarEnInforme && g.series.length),
  );

  private guardarGraficas(lista: Grafica[]): void {
    this.actualizar((p) => ({ ...p, charts: lista }));
  }

  protected agregarGrafica(): void {
    const lista = this.graficas();
    const g = graficaNueva(lista.length + 1, this.columnasGrafica(), this.filasGrafica());
    this.guardarGraficas([...lista, g]);
    this.graficaAbierta.set(lista.length);
  }

  protected cambiarGrafica(i: number, cambio: Partial<Grafica>): void {
    this.guardarGraficas(this.graficas().map((g, j) => (j === i ? { ...g, ...cambio } : g)));
  }

  protected alternarSerie(i: number, columna: string, marcada: boolean): void {
    const g = this.graficas()[i];
    const series = marcada
      ? this.columnasGrafica().filter((c) => c === columna || g.series.includes(c))
      : g.series.filter((s) => s !== columna);
    this.cambiarGrafica(i, { series });
  }

  protected quitarGrafica(i: number): void {
    this.guardarGraficas(this.graficas().filter((_, j) => j !== i));
    this.graficaAbierta.set(null);
  }

  /** PNG de las gráficas «Mostrar en informe» (dibujadas ocultas en «Informe y PDF»). */
  private async imagenesGraficas(): Promise<Array<{ titulo: string; imagen: string }>> {
    const lista = this.graficasEnInforme();
    const comps = this.graficasInforme();
    const r: Array<{ titulo: string; imagen: string }> = [];
    for (const [i, c] of comps.entries()) {
      const imagen = await c.imagenPng();
      if (imagen && lista[i]) r.push({ titulo: lista[i].titulo, imagen });
    }
    return r.slice(0, 10);
  }

  // ── Envío de correo ────────────────────────────────────────────────────────────

  protected readonly correo = computed(() => normalizarCorreo(this.p()['correo']));
  /** Las imágenes de las gráficas para el PDF del correo o del Reporte IA (dibujadas ocultas). */
  protected readonly graficasPdf = () =>
    this.graficasEnInforme().length ? this.imagenesGraficas() : Promise.resolve([]);

  protected cambiarCorreo(c: CorreoConsulta): void {
    this.actualizar((p) => ({ ...p, correo: c }));
  }

  /** ¿El formato tiene algo diseñado? Si no, el PDF sale con el formato estándar. */
  protected readonly conDiseno = computed(() => {
    const regiones = this.p().formato?.['regiones'] as
      Record<string, { elementos?: unknown[] }> | undefined;
    return Object.values(regiones ?? {}).some((r) => (r?.elementos ?? []).length > 0);
  });

  protected cambiarFormato(cambio: Partial<NonNullable<PayloadConsulta['formato']>>): void {
    this.actualizar((p) => ({ ...p, formato: { ...(p.formato ?? {}), ...cambio } }));
  }

  /** Variables propias de la consulta: entradas ($_<slug título>) y totales ($_total_<slug>). */
  protected readonly variablesConsulta = computed(() => {
    const r: string[] = this.entradas().map((e) => `$_${slugVariable(e.titulo)}`);
    for (const t of this.tiposResultado()) {
      if (t.cfg.totalizar) r.push(`$_total_${slugVariable(t.nombre)}`);
    }
    return [...new Set(r)];
  });

  /** Lo que se manda al PDF: lo que muestra la grilla (con sus filtros), formatos y colores. */
  protected readonly cuerpoPdf = computed<CuerpoPdf | null>(() => {
    const r = this.resultado();
    if (!r) return null;
    const cols = this.columnasGrilla();
    const tipos = this.tiposResultado();
    const filas = this.filasVisibles().slice(0, MAX_FILAS_PDF);
    const estilos: CuerpoPdf['estilos'] = [];
    const celdas = filas.map((fila, i) => {
      const porNombre = Object.fromEntries(tipos.map((t) => [t.nombre, fila[t.clave]]));
      return tipos.map((t, j) => {
        const v = fila[t.clave];
        const col = cols[j];
        let texto = col?.valueAccessor
          ? String((col.valueAccessor as (c: string, f: object) => unknown)(t.clave, fila) ?? '')
          : String(v ?? '');
        if (t.cfg.formato === 'html') texto = sinEtiquetas(texto);
        const regla = t.cfg.colorReglas?.find((rg) => cumpleRegla(rg, v, porNombre));
        if (regla) {
          const fondo = regla.aplicaA !== 'letra' ? regla.color : undefined;
          const letra = regla.aplicaA === 'fondo' ? contraste(regla.color) : regla.color;
          estilos.push({
            fila: i,
            columna: j,
            ...(fondo ? { fondo } : {}),
            ...(letra ? { texto: letra } : {}),
          });
        }
        return texto.slice(0, 2000);
      });
    });
    const todas = this.filasVisibles();
    const totales = tipos.map((t) => {
      const modo = t.cfg.totalizar;
      if (!modo) return '';
      const nums = todas.map((f) => Number(f[t.clave])).filter((n) => Number.isFinite(n));
      if (modo === 'conteo') return formatear('entero', todas.length);
      const suma = nums.reduce((a, b) => a + b, 0);
      const valor = modo === 'promedio' ? (nums.length ? suma / nums.length : 0) : suma;
      const tipo =
        t.tipo === 'moneda'
          ? 'moneda'
          : t.tipo === 'entero' && modo === 'suma'
            ? 'entero'
            : 'numero';
      return formatear(tipo, valor);
    });
    const variables: Record<string, string> = {};
    const pares: string[] = [];
    for (const par of this.parametrosEjecutados()) {
      variables[slugVariable(par.titulo)] = par.texto;
      if (par.texto !== 'Todos') pares.push(`${par.titulo}: ${par.texto}`);
    }
    variables['filtros_aplicados'] = pares.length ? pares.join('  ·  ') : 'Sin filtros aplicados';
    tipos.forEach((t, j) => {
      if (totales[j]) variables[`total_${slugVariable(t.nombre)}`] = totales[j];
    });
    const sql = this.modo() === 'sql';
    return {
      titulo: this.nombre() || 'Informe',
      columnas: tipos.map((t, j) => ({
        nombre: t.nombre,
        titulo: ((cols[j]?.headerText as string | undefined) || t.nombre).slice(0, 200),
        alinea: cols[j]?.textAlign === 'Right' ? 'R' : cols[j]?.textAlign === 'Center' ? 'C' : 'L',
        ...(sql && t.ancho > 0 ? { ancho: t.ancho } : {}),
      })),
      filas: celdas,
      totales: totales.some((x) => x !== '') ? totales : [],
      estilos,
      variables,
      formato: this.p().formato ?? {},
    };
  });

  /** Pide el PDF al servidor para la vista previa (o para descargarlo). */
  protected async generarPdf(descargar = false): Promise<void> {
    const cuerpo = this.cuerpoPdf();
    if (!cuerpo) return;
    this.generandoPdf.set(true);
    this.errorPdf.set(null);
    try {
      const graficas = this.graficasEnInforme().length ? await this.imagenesGraficas() : [];
      const blob = await this.api.pdf({ ...cuerpo, graficas });
      this.pdfBlob = blob;
      const anterior = this.pdfUrl();
      this.pdfUrl.set(URL.createObjectURL(blob));
      if (anterior) URL.revokeObjectURL(anterior);
      if (descargar) this.descargarPdf();
    } catch (e) {
      this.errorPdf.set(mensajeDeError(e));
    } finally {
      this.generandoPdf.set(false);
    }
  }

  protected descargarPdf(): void {
    if (!this.pdfBlob) {
      void this.generarPdf(true);
      return;
    }
    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(this.pdfBlob);
    const nombre = (this.nombre() || 'informe').replace(/[^\p{L}\p{N} _-]+/gu, '').trim();
    enlace.download = `${nombre || 'informe'}.pdf`;
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(enlace.href), 10_000);
  }

  /** Abre el diseñador del formato; al cerrar, el formato queda en la consulta. */
  protected disenarFormato(): void {
    const datos: DisenadorFormatoEntrada = {
      formato: this.p().formato ?? {},
      titulo: this.nombre(),
      columnas: this.tiposResultado().map((t) => t.nombre),
      variables: this.variablesConsulta(),
      empresa: this.empresa(),
      editable: true,
    };
    this.dialogo
      .open<DisenadorFormato, DisenadorFormatoEntrada, DisenadorFormatoSalida>(DisenadorFormato, {
        data: datos,
        width: '96vw',
        maxWidth: '96vw',
        height: '94dvh',
        autoFocus: false,
      })
      .afterClosed()
      .subscribe((r) => {
        if (!r) return;
        this.actualizar((p) => ({ ...p, formato: { ...r.formato } }));
        if (r.generar) void this.generarPdf(true);
      });
  }

  /** «Periodo: 01/11/2026 → 30/11/2026», «Empleado: Ana, Luis»… de lo elegido al ejecutar. */
  private textoParametros(): Array<{ titulo: string; texto: string }> {
    const valores = this.valoresEntrada();
    return this.entradas().map(({ indice, titulo }) => {
      const v = valores[indice];
      if (entradaVacia(v)) return { titulo, texto: 'Todos' };
      if (Array.isArray(v)) {
        const ops = this.opcionesEntrada(indice);
        return {
          titulo,
          texto: v.map((x) => ops.find((o) => o.valor === x)?.etiqueta ?? x).join(', '),
        };
      }
      if (typeof v === 'object') {
        const f = (x: string) => (x ? fechaCorta(x) : '…');
        return { titulo, texto: `${f(v.desde)} → ${f(v.hasta)}` };
      }
      const etiqueta = this.opcionesEntrada(indice).find((o) => o.valor === v)?.etiqueta;
      return { titulo, texto: etiqueta ?? (/^\d{4}-\d{2}-\d{2}$/.test(v) ? fechaCorta(v) : v) };
    });
  }

  // ── Entradas (barra Parámetros) ─────────────────────────────────────────────────

  /** Solo las de los filtros de Entrada activos y con valor. */
  private valoresParaEnviar(): Record<number, ValorEntrada> {
    const valores = this.valoresEntrada();
    const salida: Record<number, ValorEntrada> = {};
    for (const { indice } of this.entradas()) {
      const v = valores[indice];
      if (!entradaVacia(v)) salida[indice] = v!;
    }
    return salida;
  }

  protected valorEntrada(indice: number): ValorEntrada | undefined {
    return this.valoresEntrada()[indice];
  }

  protected textoEntrada(indice: number): string {
    const v = this.valoresEntrada()[indice];
    return typeof v === 'string' ? v : '';
  }

  protected rangoEntrada(indice: number): { desde: string; hasta: string } {
    const v = this.valoresEntrada()[indice];
    return v && typeof v === 'object' && !Array.isArray(v) ? v : { desde: '', hasta: '' };
  }

  protected ponerEntrada(indice: number, v: ValorEntrada): void {
    this.valoresEntrada.update((m) => ({ ...m, [indice]: v }));
  }

  protected ponerLado(indice: number, lado: 'desde' | 'hasta', fecha: string): void {
    this.ponerEntrada(indice, { ...this.rangoEntrada(indice), [lado]: fecha });
  }

  protected limpiarEntradas(): void {
    this.valoresEntrada.set({});
  }

  protected opcionesEntrada(indice: number): OpcionEntrada[] {
    const o = this.opcionesDeEntrada()[indice];
    return Array.isArray(o) ? o : [];
  }

  /** Carga las opciones de las listas que todavía no las tienen. */
  protected cargarOpcionesEntradas(): void {
    for (const { w, indice } of this.entradas()) {
      if ((w.entradaTipo ?? 'texto') !== 'select' || this.opcionesDeEntrada()[indice]) continue;
      this.opcionesDeEntrada.update((m) => ({ ...m, [indice]: 'cargando' }));
      this.api
        .opcionesEntrada(this.p(), this.id(), indice)
        .then((lista) => this.opcionesDeEntrada.update((m) => ({ ...m, [indice]: lista })))
        .catch(() => this.opcionesDeEntrada.update((m) => ({ ...m, [indice]: [] })));
    }
  }

  /** Texto del botón de opciones de una lista ya configurada (vacío si no lo está). */
  protected resumenOpciones(w: FiltroConsulta): string {
    const o = w.entradaOpciones;
    if (o?.tipo === 'consulta' && o.consulta) return 'Opciones: SQL';
    if (o?.tipo === 'manual' && o.manual.length) return `Opciones: ${o.manual.length}`;
    return '';
  }

  protected configurarOpciones(indice: number): void {
    const w = this.p().where?.[indice];
    if (!w) return;
    const datos: OpcionesListaEntrada = {
      titulo: tituloEntrada(w),
      opciones: w.entradaOpciones,
      editable: this.modo() === 'dinamica' || this.admin(),
      probar: this.admin()
        ? (o: OpcionesEntrada) =>
            this.api.opcionesEntrada(
              { ...this.p(), where: [{ ...w, esEntrada: true, entradaOpciones: o }] },
              null,
              0,
            )
        : null,
    };
    this.dialogo
      .open<OpcionesLista, OpcionesListaEntrada, OpcionesEntrada>(OpcionesLista, {
        data: datos,
        width: '46rem',
        maxWidth: '96vw',
      })
      .afterClosed()
      .subscribe((o) => {
        if (!o) return;
        this.cambiar('where', indice, { entradaOpciones: o });
        this.opcionesDeEntrada.update((m) => {
          const { [indice]: _quitada, ...resto } = m;
          return resto;
        });
      });
  }

  // ── Columnas del resultado (modo SQL) ──────────────────────────────────────────

  /**
   * Completa «Columnas del resultado» con las columnas leídas: agrega las nuevas con alineación
   * y filtro según su tipo y el título del diccionario. No cuenta como cambio del usuario.
   */
  private leerColumnasSql(columnas: Array<{ nombre: string; tipo?: string }>): void {
    const leidas = columnas.map(({ nombre, tipo }) => ({ nombre, tipo }));
    this.columnasSqlLeidas.set(leidas);
    this.p.update((p) => ({
      ...p,
      sqlColumnas: completarConfigSql(p.sqlColumnas, leidas, (n) => this.tituloDelDiccionario(n)),
    }));
  }

  /** El nombre para mostrar que el diccionario da a una columna con ese nombre, si lo hay. */
  private tituloDelDiccionario(columna: string): string {
    for (const lista of Object.values(this.columnas())) {
      const c = lista.find((x) => x.nombre === columna);
      if (c?.alias && c.alias !== columna) return c.alias;
    }
    return '';
  }

  /**
   * «Obtener columnas»: lee las columnas y sus tipos ejecutando el SQL con una sola fila.
   * `silencioso`: al abrir una consulta guardada, sin avisos.
   */
  protected async obtenerColumnasSql(silencioso = false): Promise<void> {
    const p = this.p();
    if (!(p.sqlAvanzado ?? p.rawSql ?? '').trim()) {
      if (!silencioso) this.aviso.open('Escriba el SQL primero.', 'Cerrar', { duration: 4000 });
      return;
    }
    this.obteniendoColumnas.set(true);
    try {
      const r = await this.api.ejecutar({ ...p, limit: 1 }, this.id());
      this.leerColumnasSql(r.columnas);
      if (!silencioso) {
        const n = r.columnas.length;
        this.aviso.open(
          `${n} ${n === 1 ? 'columna detectada' : 'columnas detectadas'}.`,
          'Cerrar',
          {
            duration: 3000,
          },
        );
      }
    } catch (e) {
      if (!silencioso) this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.obteniendoColumnas.set(false);
    }
  }

  protected cambiarColumnasSql(config: Record<string, ConfigColumnaSql>): void {
    this.actualizar((p) => ({ ...p, sqlColumnas: config }));
  }

  protected titulosSqlDesdeNombre(): void {
    this.actualizar((p) => ({ ...p, sqlColumnas: titulosDesdeNombre(p.sqlColumnas ?? {}) }));
  }

  protected calcularAnchosSql(): void {
    this.actualizar((p) => ({
      ...p,
      sqlColumnas: calcularAnchos(p.sqlColumnas ?? {}, this.columnasSql()),
    }));
    this.aviso.open('Anchos calculados en % según el tipo y el título de cada columna.', 'Cerrar', {
      duration: 3000,
    });
  }

  protected async guardar(): Promise<void> {
    const datos: DatosGuardarConsulta = {
      nombre: this.nombre(),
      descripcion: this.descripcion(),
      existente: this.id() !== null,
    };
    const r = await firstValueFrom(
      this.dialogo
        .open<GuardarConsulta, DatosGuardarConsulta, RespuestaGuardarConsulta>(GuardarConsulta, {
          data: datos,
        })
        .afterClosed(),
    );
    if (!r) return;
    this.ocupado.set(true);
    try {
      const g = await this.api.guardar({
        id: r.comoNueva ? null : this.id(),
        nombre: r.nombre,
        descripcion: r.descripcion,
        payload: this.p(),
      });
      this.id.set(g.id);
      this.nombre.set(r.nombre);
      this.descripcion.set(r.descripcion);
      this.modificado.set(false);
      this.marcarEnUrl(g.id);
      this.aviso.open(g.creada ? 'Consulta guardada.' : 'Consulta actualizada.', 'Cerrar', {
        duration: 3000,
      });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async nueva(): Promise<void> {
    if (!(await this.descartarCambios())) return;
    this.p.set(nuevoPayload());
    this.columnasSqlLeidas.set(null);
    this.valoresEntrada.set({});
    this.opcionesDeEntrada.set({});
    this.id.set(null);
    this.nombre.set('');
    this.descripcion.set('');
    this.modificado.set(false);
    this.resultado.set(null);
    this.error.set(null);
    this.abierta.set(null);
    this.marcarEnUrl(null);
  }

  // ── Más opciones ─────────────────────────────────────────────────────────────

  protected disponible(o: OpcionMenu): boolean {
    if (o.pendiente) return false;
    if (o.soloAdmin && !this.admin()) return false;
    if (o.soloConstructor && this.modo() !== 'dinamica') return false;
    if ((o.clave === 'guardar' || o.clave === 'guardarDirecto') && !this.puedeGuardar())
      return false;
    return true;
  }

  protected motivo(o: OpcionMenu): string {
    if (o.pendiente) return 'Todavía no está disponible';
    if (o.soloAdmin && !this.admin()) return 'Solo administradores';
    if (o.soloConstructor && this.modo() !== 'dinamica') return 'Solo en el constructor';
    return '';
  }

  /** F1–F11 como en Dolibarr (sin otro diálogo abierto). */
  protected teclaFuncion(e: KeyboardEvent): void {
    if (this.dialogo.openDialogs.length) return;
    const clave = e.key === 'F9' && e.shiftKey ? 'guardarDirecto' : TECLAS[e.key];
    if (!clave) return;
    e.preventDefault();
    const o = OPCIONES.find((x) => x.clave === clave);
    if (o && !this.disponible(o)) {
      const m = this.motivo(o);
      if (m) this.aviso.open(`${o.texto}: ${m.toLowerCase()}.`, 'Cerrar', { duration: 4000 });
      return;
    }
    void this.accion(clave);
  }

  protected async accion(clave: Accion): Promise<void> {
    switch (clave) {
      case 'ejecutar':
        return this.ejecutar();
      case 'guardar':
        return this.guardar();
      case 'guardarDirecto':
        return this.guardarDirecto();
      case 'misConsultas':
        return this.abrir();
      case 'importarSql':
        return this.importarSql();
      case 'exportarJson':
        return this.exportarJson();
      case 'importarJson':
        this.archivo()?.nativeElement.click();
        return;
      case 'pole':
        return this.relacionPole();
      case 'organizarMenus':
        return this.organizarMenus();
      case 'ia':
        return this.consultaIa();
      case 'predeterminadas':
        return this.predeterminadas();
      case 'diccionario':
        return this.diccionario();
      case 'verSql':
        return this.mostrarSql();
      case 'limpiar':
        return this.nueva();
      default:
        return;
    }
  }

  /** Guarda sin preguntar nombre si ya está guardada (si no, como Guardar). */
  private async guardarDirecto(): Promise<void> {
    const id = this.id();
    if (!id) return this.guardar();
    this.ocupado.set(true);
    try {
      await this.api.guardar({
        id,
        nombre: this.nombre(),
        descripcion: this.descripcion(),
        payload: this.p(),
      });
      this.modificado.set(false);
      this.aviso.open('Consulta actualizada.', 'Cerrar', { duration: 3000 });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  private async mostrarSql(): Promise<void> {
    let sql = '';
    try {
      sql = (await this.api.sql(this.p(), this.id())).sql;
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
      return;
    }
    this.dialogo.open<DialogoSql, DatosDialogoSql>(DialogoSql, {
      data: { titulo: 'SQL de la consulta', sql, editable: false },
      maxWidth: '95vw',
    });
  }

  /** Importar consulta: pega un SELECT y lo abre en modo SQL (solo administradores). */
  private async importarSql(): Promise<void> {
    if (!(await this.descartarCambios())) return;
    const sql = await firstValueFrom(
      this.dialogo
        .open<DialogoSql, DatosDialogoSql, string>(DialogoSql, {
          data: {
            titulo: 'Importar consulta',
            sql: '',
            editable: true,
            nota: 'Pegue una consulta SELECT: se abre en modo SQL como una consulta nueva.',
          },
          maxWidth: '95vw',
        })
        .afterClosed(),
    );
    if (!sql) return;
    await this.cargarSql(sql, 'importado');
  }

  /**
   * usarSqlEnConstructor / iaUsarEnConstructor de Dolibarr: detecta si el SQL se puede armar en
   * el constructor, deja elegir y lo carga. Antes de cargarlo en el constructor, el servidor lo
   * arma: si no puede (columna inexistente, expresión rechazada), se abre en modo SQL.
   * Devuelve false si el usuario canceló.
   */
  private async cargarSql(sql: string, origen: 'ia' | 'importado'): Promise<boolean> {
    const deteccion = detectarTipo(sql);
    const tipo = await firstValueFrom(
      this.dialogo
        .open<ElegirTipo, DatosElegirTipo, TipoDetectado>(ElegirTipo, {
          data: { deteccion, origen },
          maxWidth: '95vw',
        })
        .afterClosed(),
    );
    if (!tipo) return false;
    const comoSql = () =>
      this.empezarNueva({ ...nuevoPayload(), tipoConsulta: 'sql', sqlAvanzado: sql }, '');
    if (tipo === 'sql' || !deteccion.payload) {
      comoSql();
      this.aviso.open('Cargada como SQL.', 'Cerrar', { duration: 3000 });
      return true;
    }
    const payload = { ...nuevoPayload(), ...deteccion.payload };
    try {
      await this.api.sql(payload, null);
    } catch (e) {
      comoSql();
      this.aviso.open(
        `No se pudo armar en el constructor (${mensajeDeError(e)}). Se cargó como SQL.`,
        'Cerrar',
        { duration: 10000 },
      );
      return true;
    }
    this.empezarNueva(payload, '');
    this.aviso.open('Cargada en el constructor (Dinámica).', 'Cerrar', { duration: 3000 });
    return true;
  }

  /** Diálogo de pantalla casi completa (grillas). */
  private readonly grande = { width: '96vw', maxWidth: '96vw', height: '90vh' };

  private async organizarMenus(): Promise<void> {
    await firstValueFrom(this.dialogo.open(OrganizarMenus, this.grande).afterClosed());
  }

  /** Diccionario: al cerrarlo se vuelven a leer los nombres de tablas y columnas. */
  private async diccionario(): Promise<void> {
    await firstValueFrom(this.dialogo.open(Diccionario, this.grande).afterClosed());
    await this.cargarTablas();
    const usadas = Object.keys(this.columnas());
    this.columnas.set({});
    await this.cargarColumnas(usadas);
  }

  private async predeterminadas(): Promise<void> {
    const elegida = await firstValueFrom(
      this.dialogo
        .open<ConsultasPredeterminadas, void, PlantillaElegida>(ConsultasPredeterminadas, {
          maxWidth: '95vw',
        })
        .afterClosed(),
    );
    if (!elegida || !(await this.descartarCambios())) return;
    this.empezarNueva({ ...nuevoPayload(), ...elegida.payload }, elegida.nombre);
    if (tipoDe(this.p()) === 'dinamica') {
      await this.cargarColumnas(this.p().tablasVisibles ?? []);
      void this.cargarRelaciones();
    }
    this.aviso.open(`«${elegida.nombre}» cargada: revísela y guárdela.`, 'Cerrar', {
      duration: 4000,
    });
  }

  /** Consulta Inteligente: el SQL generado se abre en modo SQL (solo administradores). */
  private async consultaIa(): Promise<void> {
    const r = await firstValueFrom(
      this.dialogo.open<ConsultaIa, void, SqlDeIa>(ConsultaIa, this.grande).afterClosed(),
    );
    if (!r || !(await this.descartarCambios())) return;
    if (await this.cargarSql(r.sql, 'ia')) this.descripcion.set(r.explicacion.slice(0, 5000));
  }

  /** Abre un contenido nuevo (sin guardar) en el editor. */
  private empezarNueva(payload: PayloadConsulta, nombre: string): void {
    this.vista.set('consulta');
    this.p.set(payload);
    this.id.set(null);
    this.nombre.set(nombre);
    this.descripcion.set('');
    this.modificado.set(true);
    this.resultado.set(null);
    this.error.set(null);
    this.abierta.set(null);
    this.marcarEnUrl(null);
  }

  private async exportarJson(): Promise<void> {
    const total = await firstValueFrom(
      this.dialogo
        .open<ExportarConsultas, void, number>(ExportarConsultas, {
          width: '36rem',
          maxWidth: '95vw',
        })
        .afterClosed(),
    );
    if (total) this.aviso.open(`${total} consultas exportadas.`, 'Cerrar', { duration: 3000 });
  }

  /**
   * Importar consultas (JSON) de aquí o de Dolibarr: las que tienen el nombre de una consulta
   * propia la actualizan; las demás se crean a nombre del usuario.
   */
  protected async importarArchivo(evento: Event): Promise<void> {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0];
    entrada.value = '';
    if (!archivo) return;
    let consultas: ReturnType<typeof leerArchivoConsultas>;
    try {
      consultas = leerArchivoConsultas(await archivo.text());
    } catch (e) {
      this.aviso.open((e as Error).message, 'Cerrar', { duration: 6000 });
      return;
    }
    if (!consultas.length) {
      this.aviso.open('El archivo no trae consultas.', 'Cerrar', { duration: 5000 });
      return;
    }
    const ok = await confirmar(this.dialogo, {
      titulo: 'Importar consultas',
      mensaje: `Se importarán ${consultas.length} consultas. Las que tengan el mismo nombre que una consulta suya la reemplazan; las demás se crean nuevas.`,
      detalles: consultas.slice(0, 15).map((c) => c.nombre),
      aceptar: 'Importar',
      icono: 'data_object',
    });
    if (!ok) return;
    this.ocupado.set(true);
    let creadas = 0;
    let actualizadas = 0;
    const errores: string[] = [];
    try {
      const propias = new Map(
        (await this.api.consultas()).filter((c) => c.propia).map((c) => [c.nombre, c.id]),
      );
      for (const c of consultas) {
        try {
          const r = await this.api.guardar({
            id: propias.get(c.nombre.trim()) ?? null,
            nombre: c.nombre.trim(),
            descripcion: c.descripcion ?? '',
            payload: c.payload,
          });
          if (r.creada) creadas++;
          else actualizadas++;
        } catch (e) {
          errores.push(`${c.nombre}: ${mensajeDeError(e)}`);
        }
      }
    } catch (e) {
      errores.push(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
    await confirmar(this.dialogo, {
      titulo: 'Importación terminada',
      mensaje: `${creadas} creadas, ${actualizadas} actualizadas${errores.length ? `, ${errores.length} con error` : ''}.`,
      detalles: errores.slice(0, 15),
      aceptar: 'Aceptar',
      cancelar: null,
      icono: errores.length ? 'warning' : 'check_circle',
    });
  }

  private async relacionPole(): Promise<void> {
    if (this.modo() !== 'dinamica') return;
    const tablas = await firstValueFrom(
      this.dialogo
        .open<RelacionPole, DatosRelacionPole, string[]>(RelacionPole, {
          data: {
            tablas: this.tablas(),
            inicial: this.tablasConsulta()[0] ?? null,
            enConsulta: this.tablasConsulta(),
          },
          ...this.grande,
        })
        .afterClosed(),
    );
    for (const t of tablas ?? []) await this.agregarTabla(t);
  }

  protected async abrir(): Promise<void> {
    if (!(await this.descartarCambios())) return;
    const id = await firstValueFrom(
      this.dialogo
        .open<AbrirConsulta, void, number>(AbrirConsulta, {
          width: '96vw',
          maxWidth: '96vw',
          height: '90vh',
        })
        .afterClosed(),
    );
    if (id) await this.cargarConsulta(id);
  }

  protected async exportar(formato: 'excel' | 'csv'): Promise<void> {
    const g = this.grilla();
    if (!g) return;
    const dos = (n: number) => String(n).padStart(2, '0');
    const d = new Date();
    const base =
      (this.nombre() || 'informe')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .toLowerCase() || 'informe';
    const fileName = `${base}-${d.getFullYear()}${dos(d.getMonth() + 1)}${dos(d.getDate())}.${formato === 'excel' ? 'xlsx' : 'csv'}`;
    if (formato === 'excel') await g.excelExport({ fileName });
    else await g.csvExport({ fileName });
  }

  // ── Carga ────────────────────────────────────────────────────────────────────

  private async cargarConsulta(id: number): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const c = await this.api.consulta(id);
      this.p.set({ ...nuevoPayload(), ...c.payload });
      this.columnasSqlLeidas.set(null);
      this.valoresEntrada.set({});
      this.opcionesDeEntrada.set({});
      this.id.set(c.id);
      this.nombre.set(c.nombre);
      this.descripcion.set(c.descripcion ?? '');
      this.modificado.set(false);
      this.resultado.set(null);
      this.abierta.set(null);
      this.marcarEnUrl(c.id);
      if (tipoDe(c.payload) === 'dinamica') {
        await Promise.all([this.cargarColumnas(this.tablasConsulta()), this.cargarRelaciones()]);
      } else if (tipoDe(c.payload) === 'sql') {
        // Como Dolibarr: los tipos de las columnas se leen en segundo plano al abrirla.
        void this.obtenerColumnasSql(true);
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
      this.marcarEnUrl(null);
    } finally {
      this.ocupado.set(false);
    }
  }

  private async cargarTablas(): Promise<void> {
    try {
      this.tablas.set(await this.api.tablas());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private async cargarColumnas(tablas: string[]): Promise<void> {
    const faltan = tablas.filter((t) => !this.columnas()[t]);
    const resultados = await Promise.all(
      faltan.map(async (t) => {
        try {
          return [t, await this.api.columnas(t)] as const;
        } catch {
          return [t, [] as ColumnaTabla[]] as const;
        }
      }),
    );
    if (resultados.length) {
      this.columnas.update((c) => ({ ...c, ...Object.fromEntries(resultados) }));
    }
  }

  private async cargarRelaciones(): Promise<void> {
    try {
      this.relacionesConocidas.set(await this.api.relaciones(this.tablasConsulta()));
    } catch {
      // Sin sugerencias: el usuario puede agregar las relaciones a mano.
    }
  }

  // ── Estado ───────────────────────────────────────────────────────────────────

  private actualizar(cambio: (p: PayloadConsulta) => PayloadConsulta): void {
    this.p.update(cambio);
    this.modificado.set(true);
  }

  private async descartarCambios(): Promise<boolean> {
    const vacia = !this.id() && !(this.p().tablasVisibles ?? []).length && !this.p().sqlAvanzado;
    if (!this.modificado() || vacia) return true;
    return confirmar(this.dialogo, {
      titulo: 'Cambios sin guardar',
      mensaje: 'La consulta tiene cambios sin guardar. ¿Descartarlos?',
      aceptar: 'Descartar',
      peligro: true,
      icono: 'warning',
    });
  }

  /** ?consulta=<id> en la URL: al recargar la página vuelve a abrir la misma consulta. */
  private marcarEnUrl(id: number | null): void {
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { consulta: id },
      replaceUrl: true,
    });
  }
}

function anchoPorTipo(tipo: TipoColumna): number {
  switch (tipo) {
    case 'moneda':
      return 140;
    case 'numero':
    case 'entero':
      return 110;
    case 'fecha':
      return 110;
    default:
      return 180;
  }
}

/**
 * Lo configurado para una columna del resultado: en SQL, «Columnas del resultado»; en el
 * constructor, el campo con ese alias (formato, fijación, totalizar y color vienen de Dolibarr).
 */
function configDeColumna(p: PayloadConsulta, nombre: string): Partial<ConfigColumnaSql> {
  if (tipoDe(p) === 'sql') return p.sqlColumnas?.[nombre] ?? {};
  const campo = (p.campos ?? []).find(
    (c) => c.activo !== false && (c.manual ? c.alias : (c.alias ?? c.campo)) === nombre,
  );
  if (!campo) return {};
  return {
    formato: typeof campo.formato === 'string' ? campo.formato : '',
    fija: (campo['fija'] as ConfigColumnaSql['fija']) ?? '',
    totalizar: (campo['totalizar'] as ConfigColumnaSql['totalizar']) ?? '',
    colorReglas: Array.isArray(campo['colorReglas'])
      ? (campo['colorReglas'] as ConfigColumnaSql['colorReglas'])
      : [],
  };
}

/** Letra legible (casi negra o blanca) sobre un fondo de color elegido por el usuario. */
function contraste(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '';
  const n = parseInt(m[1]!, 16);
  const luz = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return luz > 0.6 ? '#1b1b1b' : '#ffffff';
}

/** Columna de la grilla de resultados con su filtro (null: sin filtro). */
type ColumnaGrilla = ColumnModel & {
  field: string;
  filtro: TipoFiltro | null;
  opciones: OpcionFiltro[];
};

/** El filtro de una columna: el elegido en «Columnas del resultado» o el de su tipo. */
function tipoFiltroDe(tipo: TipoColumna, elegido: string | undefined): TipoFiltro | null {
  switch (elegido) {
    case 'ninguno':
      return null;
    case 'texto':
      return 'texto';
    case 'numero':
      return 'numero';
    case 'fecha':
      return 'fecha';
    case 'select':
    case 'multiselect':
      return 'lista';
  }
  if (tipo === 'moneda' || tipo === 'numero' || tipo === 'entero') return 'numero';
  return tipo === 'fecha' ? 'fecha' : 'texto';
}

/** Filas como máximo en la hoja del informe (el PDF de muchas más no es legible). */
/** Filas como máximo en el PDF (las de una ejecución). */
const MAX_FILAS_PDF = 5000;

/** El texto visible de un valor con HTML (formato «Enlace/HTML»): en papel no hay enlaces. */
function sinEtiquetas(html: string): string {
  return new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
}
