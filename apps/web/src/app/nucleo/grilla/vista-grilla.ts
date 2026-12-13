import {
  DestroyRef,
  Directive,
  ElementRef,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import type {
  ContextMenuClickEventArgs,
  ContextMenuOpenEventArgs,
  QueryCellInfoEventArgs,
} from '@syncfusion/ej2-grids';
import {
  type Column,
  ColumnChooserService,
  ContextMenuService,
  FreezeService,
  GridComponent,
  ReorderService,
  ResizeService,
} from '@syncfusion/ej2-angular-grids';
import { AtajosService } from '../atajos/atajos.service';
import {
  type ColumnaOrigen,
  ExportacionesService,
  type PedidoExportacion,
} from '../exportacion/exportaciones.service';
import type { TipoColumnaExportacion } from '../exportacion/escritor-exportacion';
import { mensajeDeError } from '../sesion.service';
import { enCampoEditable } from './campo-editable';
import { type ColumnaGuardada, type ConfigGrilla, GrillasApi } from './grillas-api';
import { esNegativo, valorDeCampo } from './negativo';
import { Syncfusion } from '../syncfusion';

/**
 * Valores negativos en rojo (regla general, color en Administración › Apariencia): las celdas de
 * columnas numéricas (alineadas a la derecha: montos, cantidades) cuyo valor es menor que cero.
 */
function marcarNegativo(e: QueryCellInfoEventArgs): void {
  const col = e.column;
  if (!e.cell || !col?.field || col.textAlign !== 'Right') return;
  if (esNegativo(valorDeCampo(e.data, col.field)))
    (e.cell as HTMLElement).classList.add('erp-negativo');
}

/** Opciones del clic derecho en el encabezado (ids propios). */
const MENU = [
  { text: 'Fijar a la izquierda', id: 'erp_fijar_izq', iconCss: 'erp-ico erp-ico-izq' },
  { text: 'Fijar a la derecha', id: 'erp_fijar_der', iconCss: 'erp-ico erp-ico-der' },
  { text: 'Quitar fijación', id: 'erp_desfijar', iconCss: 'erp-ico erp-ico-desfijar' },
  { text: 'Ajustar ancho al contenido', id: 'erp_ajustar', iconCss: 'erp-ico erp-ico-ajustar' },
  { text: 'Ocultar columna', id: 'erp_ocultar', iconCss: 'erp-ico erp-ico-ocultar' },
].map((i) => ({ ...i, target: '.e-gridheader' }));

/** Espera tras el último cambio antes de guardar la vista del usuario. */
const ESPERA_GUARDAR_MS = 800;

const aFreeze = (f: 'izquierda' | 'derecha' | null) =>
  f === 'izquierda' ? 'Left' : f === 'derecha' ? 'Right' : 'None';
const deFreeze = (f: string | undefined): 'izquierda' | 'derecha' | null =>
  f === 'Left' ? 'izquierda' : f === 'Right' ? 'derecha' : null;
const ancho = (w: unknown): number | null => {
  const n = Number.parseInt(String(w ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * Vista configurable de una grilla de Syncfusion: columnas (orden, ancho, visibles), columnas fijas
 * a la izquierda o la derecha y tamaño de página.
 *  - Al crearse aplica la vista del usuario o, si no tiene, la predeterminada (la define un
 *    administrador); si no hay ninguna, la del código.
 *  - Cada cambio (mover, cambiar ancho, ocultar, fijar, tamaño de página) se guarda solo para ese
 *    usuario.
 *  - Clic derecho en el encabezado: fijar a la izquierda/derecha, quitar fijación, ajustar ancho y
 *    ocultar.
 *
 *   <ejs-grid erpVistaGrilla="terceros" #vista="vistaGrilla" [allowReordering]="true" …>
 *   <ng-template #toolbarTemplate><erp-barra-grilla [vista]="vista" … /></ng-template>
 */
@Directive({
  selector: 'ejs-grid[erpVistaGrilla]',
  exportAs: 'vistaGrilla',
  providers: [
    ContextMenuService,
    FreezeService,
    ResizeService,
    ReorderService,
    ColumnChooserService,
  ],
})
export class VistaGrilla implements OnInit {
  private readonly grid = inject(GridComponent);
  private readonly api = inject(GrillasApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly destruir = inject(DestroyRef);
  private readonly atajos = inject(AtajosService);
  private readonly exportaciones = inject(ExportacionesService);
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** Clave de la grilla (`terceros`, `usuarios`…): una vista por clave y usuario. */
  readonly clave = input.required<string>({ alias: 'erpVistaGrilla' });

  /** La vista del código (antes de aplicar nada), para volver a ella. */
  private original: ConfigGrilla | null = null;
  private espera: ReturnType<typeof setTimeout> | undefined;
  private aplicando = false;
  private lista = false;

  constructor() {
    // Respaldo: estilos y textos de Syncfusion aunque la pantalla no llame a preparar(). La licencia
    // se valida al crear la grilla, así que cada pantalla debe seguir llamándolo en su constructor.
    inject(Syncfusion).preparar();
  }

  readonly puedeAdministrar = signal(false);
  readonly tienePredeterminada = signal(false);
  readonly tienePropia = signal(false);
  /** El usuario quiere ver los indicadores (KPI) del listado; se guarda con su vista. */
  readonly indicadores = signal(true);

  /** Muestra u oculta los indicadores del listado y lo guarda en la vista del usuario. */
  alternarIndicadores(): void {
    this.indicadores.update((v) => !v);
    this.cambio();
  }

  ngOnInit(): void {
    this.grid.contextMenuItems = MENU;
    const subs = [
      this.grid.created.subscribe(() => void this.iniciar()),
      this.grid.actionComplete.subscribe((e: { requestType?: string }) => {
        if (['reorder', 'columnstate', 'paging'].includes(e.requestType ?? '')) this.cambio();
      }),
      this.grid.resizeStop.subscribe(() => this.cambio()),
      this.grid.dataBound.subscribe(() => this.alCargarFilas()),
      this.grid.queryCellInfo.subscribe((e: QueryCellInfoEventArgs) => marcarNegativo(e)),
      this.grid.contextMenuOpen.subscribe((e: ContextMenuOpenEventArgs) => this.alAbrirMenu(e)),
      this.grid.contextMenuClick.subscribe((e: ContextMenuClickEventArgs) => this.alElegir(e)),
    ];
    const quitarAtajos = this.registrarAtajos();
    this.destruir.onDestroy(() => {
      clearTimeout(this.espera);
      subs.forEach((s) => s.unsubscribe());
      quitarAtajos();
    });
  }

  /**
   * Atajos de teclado de la grilla (ver AtajosService): F lleva al primer filtro, G pone el foco en
   * las filas (luego ↑ ↓ y Enter, ver ClicFila) y AvPág/RePág cambian de página. Los botones de la
   * barra traen los suyos (BarraGrilla).
   */
  private registrarAtajos(): () => void {
    const el = this.elemento;
    const primerFiltro = () =>
      [
        ...el.querySelectorAll<HTMLElement>('.e-filterbar input, .e-filterbar [role="combobox"]'),
      ].find((i) => i.getClientRects().length > 0 && !i.matches(':disabled')) ?? null;
    const quitar = [
      this.atajos.registrar({
        tecla: () => 'F',
        etiqueta: () => 'Filtrar (ir al primer filtro)',
        elemento: primerFiltro,
        ejecutar: () => {
          const f = primerFiltro();
          f?.focus();
          if (f instanceof HTMLInputElement) f.select();
        },
      }),
      this.atajos.registrar({
        tecla: () => 'G',
        etiqueta: () => 'Ir a la grilla (moverse con las flechas)',
        elemento: () => el.querySelector<HTMLElement>('.e-gridcontent'),
        ejecutar: () => this.enfocarFilas(),
      }),
      ((): (() => void) => {
        const teclado = (e: KeyboardEvent) => this.alTeclear(e);
        el.addEventListener('keydown', teclado, true);
        return () => el.removeEventListener('keydown', teclado, true);
      })(),
      this.atajos.registrarGrilla({
        elemento: el,
        cambiarPagina: (paso) => {
          const b = el.querySelector<HTMLElement>(
            paso === 1 ? '.e-pager .e-next' : '.e-pager .e-prev',
          );
          if (b && !b.classList.contains('e-disable')) b.click();
        },
      }),
    ];
    return () => quitar.forEach((q) => q());
  }

  /** Si al cargar las filas la siguiente con foco: 'primera', 'ultima' o null. */
  private focoAlCargar: 'primera' | 'ultima' | null = null;
  private primeraCarga = true;

  /**
   * Cada carga deja seleccionada una fila (la primera, o la última si se llegó subiendo desde la
   * página siguiente), para que Enter y las flechas tengan de dónde partir. La primera carga además
   * le da el foco, salvo que el usuario ya esté escribiendo en un campo, tenga abierto un panel u
   * otra grilla tenga el foco. Una grilla cuya primera fila no está en pantalla no selecciona ni
   * enfoca nada (la página no salta).
   */
  private alCargarFilas(): void {
    if (this.recuperarDatosPerdidos()) return;
    const filas = this.grid.getRows();
    const pedido = this.focoAlCargar;
    this.focoAlCargar = null;
    const primera = this.primeraCarga;
    this.primeraCarga = false;
    if (!filas.length) return;
    const indice = pedido === 'ultima' ? filas.length - 1 : 0;
    if (pedido) {
      this.grid.selectRow(indice);
      this.enfocarFila(indice);
      return;
    }
    // Solo se selecciona sola una fila que ya está en pantalla: Syncfusion enfoca la fila
    // seleccionada (sin preventScroll) y, con varias grillas en la pantalla, una más abajo hacía
    // saltar la página hasta ella. A una grilla fuera de la vista se entra con G o con un clic.
    // Dentro de un panel, el foco inicial es del formulario (p. ej. la fecha de la nota).
    if (this.elemento.closest('erp-panel-lateral')) return;
    // Con casillas, seleccionar es marcar: una fila marcada sola recibiría las acciones de la barra.
    if (this.grid.selectionSettings.checkboxOnly) return;
    const r = (filas[indice] as HTMLElement).getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) return;
    const activo = document.activeElement as HTMLElement | null;
    const escribiendo =
      !!activo && (/^(INPUT|TEXTAREA|SELECT)$/.test(activo.tagName) || activo.isContentEditable);
    // Seleccionar enfoca la fila: con alguien escribiendo (p. ej. en un filtro de esta misma
    // grilla, que al filtrar se vuelve a dibujar) le quitaba el foco a la caja.
    if (escribiendo) return;
    if (!this.grid.getSelectedRowIndexes().length) this.grid.selectRow(indice);
    const ocupado =
      !!activo &&
      activo !== document.body &&
      !!activo.closest('erp-panel-lateral, .cdk-overlay-container, .e-grid');
    if (primera && !ocupado) this.enfocarFila(indice, false);
  }

  /**
   * ↑ ↓ con el foco en las filas: cambian la fila seleccionada (y pasan de página en los bordes).
   * Inicio/Fin: primera y última de la página. Se atienden antes que Syncfusion, que con la
   * paginación del servidor movía el foco sin seleccionar.
   */
  private alTeclear(e: KeyboardEvent): void {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    // Dentro de un campo editable de la fila (cantidades de compras sugeridas, toma física…) las
    // teclas son del campo: si no, la flecha sacaba el foco del campo a la fila.
    if (enCampoEditable(e.target)) return;
    const celda = (e.target as HTMLElement).closest?.('td.e-rowcell');
    if (!celda || !this.elemento.contains(celda)) return;
    const filas = this.grid.getRows();
    if (!filas.length) return;
    const fila = celda.closest('tr') as HTMLElement;
    const actual = Math.max(0, filas.indexOf(fila));
    let destino = actual;
    if (e.key === 'Home') destino = 0;
    else if (e.key === 'End') destino = filas.length - 1;
    else destino = actual + (e.key === 'ArrowDown' ? 1 : -1);
    e.preventDefault();
    e.stopPropagation();
    if (destino >= filas.length || destino < 0) {
      const paso = destino < 0 ? -1 : 1;
      const boton = this.elemento.querySelector<HTMLElement>(
        paso === 1 ? '.e-pager .e-next' : '.e-pager .e-prev',
      );
      if (boton && !boton.classList.contains('e-disable')) {
        this.focoAlCargar = paso === 1 ? 'primera' : 'ultima';
        boton.click();
      }
      return;
    }
    this.grid.selectRow(destino);
    this.enfocarFila(destino);
  }

  /** Foco en la fila seleccionada (o la primera) para moverse con las flechas. */
  private enfocarFilas(): void {
    const seleccionadas = this.grid.getSelectedRowIndexes();
    const indice = seleccionadas.length ? seleccionadas[0] : 0;
    if (!seleccionadas.length) this.grid.selectRow(indice);
    this.enfocarFila(indice);
  }

  /** Foco nativo en la primera celda visible de la fila (sin clic: no abre el panel). */
  private enfocarFila(indice: number, desplazar = true): void {
    const fila = this.grid.getRows()[indice] as HTMLElement | undefined;
    const celda = [...(fila?.querySelectorAll<HTMLElement>('td.e-rowcell') ?? [])].find(
      (c) => c.getClientRects().length > 0,
    );
    if (!celda) return;
    if (!desplazar) {
      const r = celda.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) return;
    }
    celda.focus({ preventScroll: true });
    if (desplazar) celda.scrollIntoView({ block: 'nearest' });
  }

  /**
   * Exporta a Excel o CSV las columnas visibles, en el orden de la vista, con las filas dadas
   * (todas las que cumplen los filtros, no solo la página). Corre en segundo plano: el avance se ve
   * en el panel de exportaciones y el archivo se descarga solo al terminar.
   */
  async exportar(formato: 'excel' | 'csv', filas: object[], nombre = this.clave()): Promise<void> {
    this.exportarPorPaginas(formato, nombre, async function* () {
      yield { filas, total: filas.length };
    });
  }

  /**
   * Como `exportar`, pero con las filas por bloques (listados grandes: se piden al servidor a medida
   * que se escriben, con el avance real en el panel).
   */
  exportarPorPaginas(
    formato: 'excel' | 'csv',
    nombre: string,
    paginas: PedidoExportacion['paginas'],
  ): void {
    const dos = (n: number) => String(n).padStart(2, '0');
    const d = new Date();
    this.exportaciones.iniciar({
      archivo: `${nombre}-${d.getFullYear()}${dos(d.getMonth() + 1)}${dos(d.getDate())}`,
      titulo: document.title.split(' · ')[0] || nombre,
      formato,
      columnas: this.columnasExportacion(),
      paginas,
    });
  }

  /** Columnas visibles con campo, en el orden de la vista, como columnas de exportación. */
  private columnasExportacion(): ColumnaOrigen[] {
    return (this.grid.getColumns() as Column[])
      .filter((c) => !!c.field && c.visible !== false && c.type !== 'checkbox')
      .map((c) => ({
        titulo: c.headerText || c.field,
        tipo: tipoExportacion(c),
        valor: (fila: object) => valorDeCampo(fila, c.field),
      }));
  }

  /** Columnas de la vista actual con su título (para la ventana de configurar vista). */
  columnasConTitulo(): Array<ColumnaGuardada & { titulo: string }> {
    const titulos = new Map(
      (this.grid.getColumns() as Column[]).map((c) => [c.field, c.headerText || c.field]),
    );
    return this.leer().columnas.map((c) => ({ ...c, titulo: titulos.get(c.campo) ?? c.campo }));
  }

  /** Aplica una configuración elegida en la ventana y la guarda (para el usuario o para todos). */
  async aplicarConfiguracion(config: ConfigGrilla, paraTodos: boolean): Promise<void> {
    config = { ...config, indicadores: config.indicadores ?? this.indicadores() };
    this.aplicar(config);
    try {
      if (paraTodos) {
        await this.api.guardarPredeterminada(this.clave(), config);
        this.tienePredeterminada.set(true);
        this.aviso.open('Vista guardada como predeterminada para todos.', 'Cerrar', {
          duration: 3000,
        });
      } else {
        await this.api.guardarUsuario(this.clave(), config);
        this.tienePropia.set(true);
        this.aviso.open('Vista guardada.', 'Cerrar', { duration: 3000 });
      }
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 5000 });
    }
  }

  /** Abre el selector de columnas de Syncfusion junto al botón que lo pidió. */
  abrirSelectorColumnas(boton: HTMLElement): void {
    const r = boton.getBoundingClientRect();
    const g = this.grid.element.getBoundingClientRect();
    this.grid.columnChooserModule?.openColumnChooser(r.left - g.left - 180, r.bottom - g.top);
  }

  /** Vuelve a la predeterminada (o a la del código) y borra la propia. */
  async restablecer(): Promise<void> {
    try {
      const v = await this.api.borrarUsuario(this.clave());
      this.tienePropia.set(false);
      this.aplicar(v.predeterminada ?? this.original);
      this.aviso.open('Vista restablecida.', 'Cerrar', { duration: 3000 });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 5000 });
    }
  }

  /** Administradores: la vista actual pasa a ser la predeterminada de todos. */
  async guardarComoPredeterminada(): Promise<void> {
    try {
      await this.api.guardarPredeterminada(this.clave(), this.leer());
      this.tienePredeterminada.set(true);
      this.aviso.open('Vista guardada como predeterminada para todos.', 'Cerrar', {
        duration: 3000,
      });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 5000 });
    }
  }

  /** Administradores: quita la predeterminada (todos vuelven a la del código). */
  async quitarPredeterminada(): Promise<void> {
    try {
      await this.api.borrarPredeterminada(this.clave());
      this.tienePredeterminada.set(false);
      this.aviso.open('Vista predeterminada quitada.', 'Cerrar', { duration: 3000 });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 5000 });
    }
  }

  private async iniciar(): Promise<void> {
    this.original = this.leer();
    try {
      const v = await this.api.leer(this.clave());
      this.puedeAdministrar.set(v.puedeAdministrar);
      this.tienePredeterminada.set(v.predeterminada !== null);
      this.tienePropia.set(v.usuario !== null);
      const config = v.usuario ?? v.predeterminada;
      if (config) this.aplicar(config);
    } catch {
      // Sin la vista guardada, la grilla funciona con la del código.
    } finally {
      this.lista = true;
    }
  }

  /** Columnas del grid en su orden actual → configuración. */
  leer(): ConfigGrilla {
    const columnas = (this.grid.getColumns() as Column[])
      .filter((c) => !!c.field)
      .map((c) => ({
        campo: c.field,
        visible: c.visible !== false,
        ancho: ancho(c.width),
        fijar: deFreeze(c.freeze),
      }));
    return {
      columnas,
      tamanoPagina: this.grid.pageSettings?.pageSize ?? null,
      indicadores: this.indicadores(),
    };
  }

  /** Reasignaciones seguidas hechas por recuperarDatosPerdidos (tope contra un ciclo). */
  private recuperaciones = 0;

  /**
   * Si las filas de una grilla con datos locales llegan mientras se reconstruye por columnas fijadas
   * (aplicar → refreshColumns), Syncfusion descarta ese cambio y la grilla queda vacía aunque su
   * dataSource ya las tenga (pasaba en Usuarios y en Aperturas y cierres del POS, a veces sí y a
   * veces no). Se detecta al terminar de dibujar y se vuelven a asignar los datos. Devuelve si lo hizo.
   */
  private recuperarDatosPerdidos(): boolean {
    const datos: unknown = this.grid.dataSource;
    const perdidos =
      Array.isArray(datos) &&
      datos.length > 0 &&
      this.grid.getCurrentViewRecords().length === 0 &&
      !this.grid.filterSettings?.columns?.length &&
      !this.grid.searchSettings?.key;
    if (!perdidos || this.recuperaciones >= 2) {
      if (!perdidos) this.recuperaciones = 0;
      return false;
    }
    this.recuperaciones++;
    this.grid.dataSource = datos.slice();
    return true;
  }

  /** Configuración → columnas (las que no están en ella conservan su lugar al final). */
  private aplicar(config: ConfigGrilla | null): void {
    if (!config) return;
    this.indicadores.set(config.indicadores ?? true);
    this.aplicando = true;
    try {
      const actuales = this.grid.columns as Column[];
      const porCampo = new Map(actuales.filter((c) => c.field).map((c) => [c.field, c]));
      const ordenadas: Column[] = [];
      for (const g of config.columnas) {
        const c = porCampo.get(g.campo);
        if (!c) continue;
        c.visible = g.visible;
        if (g.ancho) c.width = g.ancho;
        c.freeze = aFreeze(g.fijar);
        ordenadas.push(c);
        porCampo.delete(g.campo);
      }
      // La casilla de selección va siempre primero (fija si la primera columna lo está); las demás
      // sin campo y las nuevas, al final.
      const casillas = actuales.filter((c) => c.type === 'checkbox');
      if (ordenadas[0]?.freeze === 'Left') for (const c of casillas) c.freeze = 'Left';
      const resto = actuales.filter(
        (c) => c.type !== 'checkbox' && (!c.field || porCampo.has(c.field)),
      );
      this.grid.columns = [...casillas, ...ordenadas, ...resto];
      if (config.tamanoPagina && this.grid.pageSettings) {
        this.grid.pageSettings.pageSize = config.tamanoPagina;
      }
      this.grid.refreshColumns();
    } finally {
      // refreshColumns dispara actionComplete: no cuenta como cambio del usuario.
      setTimeout(() => (this.aplicando = false));
    }
  }

  private cambio(): void {
    if (!this.lista || this.aplicando) return;
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.guardar(), ESPERA_GUARDAR_MS);
  }

  private async guardar(): Promise<void> {
    try {
      await this.api.guardarUsuario(this.clave(), this.leer());
      this.tienePropia.set(true);
    } catch {
      // Guardar la vista es una comodidad: si falla, se intenta con el próximo cambio.
    }
  }

  private alAbrirMenu(e: ContextMenuOpenEventArgs): void {
    const col = e.column as Column | undefined;
    const menu = this.grid.contextMenuModule?.contextMenu;
    if (!col?.field || !menu) {
      e.cancel = true;
      return;
    }
    const fija = deFreeze(col.freeze);
    const visibles = (this.grid.getColumns() as Column[]).filter((c) => c.visible !== false);
    menu.showItems(['Fijar a la izquierda', 'Fijar a la derecha', 'Quitar fijación'], false);
    if (fija === 'izquierda') menu.hideItems(['Fijar a la izquierda'], false);
    if (fija === 'derecha') menu.hideItems(['Fijar a la derecha'], false);
    if (!fija) menu.hideItems(['Quitar fijación'], false);
    // La última columna visible no se puede ocultar.
    menu.enableItems(['Ocultar columna'], visibles.length > 1, false);
  }

  private alElegir(e: ContextMenuClickEventArgs): void {
    const col = e.column as Column | undefined;
    if (!col?.field) return;
    switch (e.item.id) {
      case 'erp_fijar_izq':
        col.freeze = 'Left';
        break;
      case 'erp_fijar_der':
        col.freeze = 'Right';
        break;
      case 'erp_desfijar':
        col.freeze = 'None';
        break;
      case 'erp_ajustar':
        this.grid.autoFitColumns([col.field]);
        this.cambio();
        return;
      case 'erp_ocultar':
        this.grid.hideColumns([col.field], 'field');
        return; // columnstate → cambio()
      default:
        return;
    }
    this.grid.refreshColumns();
    this.cambio();
  }
}

/** Tipo de la columna para el archivo: números como números y fechas como fechas de Excel. */
function tipoExportacion(c: Column): TipoColumnaExportacion {
  const formato = typeof c.format === 'string' ? c.format : (c.format as { type?: string })?.type;
  if (c.type === 'number' || /^[NCP]\d*$/.test(formato ?? '')) return 'numero';
  if (c.type === 'date' || formato === 'date') return 'fecha';
  if (c.type === 'datetime' || formato === 'dateTime') return 'fechaHora';
  return 'texto';
}
