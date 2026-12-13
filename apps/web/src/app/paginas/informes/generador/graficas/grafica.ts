import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
} from '@angular/core';
import {
  AccumulationChartModule,
  AccumulationDataLabelService,
  AccumulationLegendService,
  AccumulationTooltipService,
  AreaSeriesService,
  BarSeries3DService,
  BarSeriesService,
  Category3DService,
  CategoryService,
  Chart3DModule,
  ChartModule,
  CircularChart3DModule,
  CircularChartDataLabel3DService,
  CircularChartLegend3DService,
  CircularChartTooltip3DService,
  ColumnSeries3DService,
  ColumnSeriesService,
  DataLabel3DService,
  DataLabelService,
  Legend3DService,
  LegendService,
  LineSeriesService,
  PieSeries3DService,
  PieSeriesService,
  ScatterSeriesService,
  SplineAreaSeriesService,
  SplineSeriesService,
  Tooltip3DService,
  TooltipService,
} from '@syncfusion/ej2-angular-charts';
import { claseGrafica, datosGrafica, type Grafica } from './grafica-modelo';

/**
 * Una gráfica del generador: columnas, barras, líneas, curvas, áreas y dispersión (planas o, en
 * columnas y barras, 3D), y torta o dona (plana o 3D), con los valores sumados por categoría.
 */
@Component({
  selector: 'erp-grafica',
  imports: [ChartModule, AccumulationChartModule, Chart3DModule, CircularChart3DModule],
  providers: [
    CategoryService,
    ColumnSeriesService,
    BarSeriesService,
    LineSeriesService,
    SplineSeriesService,
    AreaSeriesService,
    SplineAreaSeriesService,
    ScatterSeriesService,
    LegendService,
    TooltipService,
    DataLabelService,
    PieSeriesService,
    AccumulationLegendService,
    AccumulationTooltipService,
    AccumulationDataLabelService,
    Category3DService,
    ColumnSeries3DService,
    BarSeries3DService,
    Legend3DService,
    Tooltip3DService,
    DataLabel3DService,
    PieSeries3DService,
    CircularChartLegend3DService,
    CircularChartTooltip3DService,
    CircularChartDataLabel3DService,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let c = clase();
    @let d = datos();
    @if (!grafica().series.length) {
      <p class="vacio">Marque al menos una serie (eje Y).</p>
    } @else if (!filas().length) {
      <p class="vacio">Ejecute la consulta para graficar.</p>
    } @else if (c.circular && c.tresD) {
      <ejs-circularchart3d
        [titleStyle]="estiloTitulo"
        [title]="grafica().titulo"
        [legendSettings]="{ visible: true }"
        [tooltip]="{ enable: true }"
        [tilt]="-45"
        width="100%"
        height="100%"
      >
        <e-circularchart3d-series-collection>
          <e-circularchart3d-series
            [dataSource]="puntosCirculares()"
            [palettes]="paleta"
            xName="x"
            yName="y"
            [innerRadius]="c.dona ? '50%' : '0%'"
            [animation]="{ enable: animar() }"
            [dataLabel]="etiquetasCirculares"
          />
        </e-circularchart3d-series-collection>
      </ejs-circularchart3d>
    } @else if (c.circular) {
      <ejs-accumulationchart
        [titleStyle]="estiloTitulo"
        [title]="grafica().titulo"
        [legendSettings]="{ visible: true }"
        [tooltip]="{
          enable: true,
          format: '\${point.x}: <b>\${point.y}</b> (\${point.percentage}%)',
        }"
        [enableSmartLabels]="true"
        width="100%"
        height="100%"
      >
        <e-accumulation-series-collection>
          <e-accumulation-series
            [dataSource]="puntosCirculares()"
            [palettes]="paleta"
            xName="x"
            yName="y"
            [innerRadius]="c.dona ? '50%' : '0%'"
            [animation]="{ enable: animar() }"
            [dataLabel]="etiquetasCirculares"
          />
        </e-accumulation-series-collection>
      </ejs-accumulationchart>
    } @else if (c.tresD) {
      <ejs-chart3d
        [palettes]="paleta"
        [titleStyle]="estiloTitulo"
        [title]="grafica().titulo"
        [primaryXAxis]="ejeX()"
        [legendSettings]="{ visible: d.series.length > 1 }"
        [tooltip]="{ enable: true }"
        [enableRotation]="true"
        [rotation]="7"
        [tilt]="10"
        [depth]="100"
        width="100%"
        height="100%"
      >
        <e-chart3d-series-collection>
          @for (s of d.series; track s.nombre) {
            <e-chart3d-series
              [dataSource]="s.puntos"
              xName="x"
              yName="y"
              [name]="s.nombre"
              [type]="c.serie === 'Bar' ? 'Bar' : 'Column'"
              [animation]="{ enable: animar() }"
              [dataLabel]="{ visible: grafica().mostrarValores }"
            />
          }
        </e-chart3d-series-collection>
      </ejs-chart3d>
    } @else {
      <ejs-chart
        [palettes]="paleta"
        [titleStyle]="estiloTitulo"
        [title]="grafica().titulo"
        [primaryXAxis]="ejeX()"
        [primaryYAxis]="{
          labelFormat: 'n0',
          lineStyle: { width: 0 },
          majorTickLines: { width: 0 },
        }"
        [chartArea]="{ border: { width: 0 } }"
        [legendSettings]="{ visible: d.series.length > 1 }"
        [tooltip]="{ enable: true, shared: !c.dispersion }"
        width="100%"
        height="100%"
      >
        <e-series-collection>
          @for (s of d.series; track s.nombre) {
            <e-series
              [dataSource]="s.puntos"
              xName="x"
              yName="y"
              [name]="s.nombre"
              [type]="c.serie"
              [animation]="{ enable: animar() }"
              [marker]="{
                visible: c.serie === 'Line' || c.serie === 'Spline' || c.dispersion,
                dataLabel: { visible: grafica().mostrarValores },
              }"
            />
          }
        </e-series-collection>
      </ejs-chart>
    }
  `,
  styles: `
    :host {
      display: block;
      height: 100%;
      min-height: 16rem;
    }
    .vacio {
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100%;
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class GraficaComponente {
  readonly grafica = input.required<Grafica>();
  /** Filas con los nombres de las columnas como claves. */
  readonly filas = input.required<Array<Record<string, unknown>>>();
  /** Sin animación cuando se dibuja para capturarla (PDF, reporte IA). */
  readonly animar = input(true);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly clase = computed(() => claseGrafica(this.grafica().tipo));
  /** Colores por defecto de Highcharts (los de las gráficas del sistema anterior). */
  protected readonly paleta = [
    '#2caffe',
    '#544fc5',
    '#00e272',
    '#fe6a35',
    '#6b8abc',
    '#d568fb',
    '#2ee0ca',
    '#fa4b42',
    '#feb56a',
    '#91e8e1',
  ];
  protected readonly estiloTitulo = { size: '16px', fontWeight: '600', color: '#333' };
  /**
   * Eje X: etiquetas inclinadas y recortadas (no aplastan el dibujo); con muchas categorías
   * se ocultan las que se encimarían.
   */
  protected readonly ejeX = computed(() => {
    const c = this.clase();
    const n = this.datos().series[0]?.puntos.length ?? 0;
    return {
      valueType: c.dispersion ? 'Double' : 'Category',
      title: this.grafica().categoria,
      labelIntersectAction: n > 60 ? 'Hide' : 'Rotate45',
      labelRotation: n > 12 && n <= 60 ? -45 : 0,
      maximumLabelWidth: 110,
      enableTrim: true,
      majorGridLines: { width: 0 },
      majorTickLines: { width: 0 },
      labelStyle: { size: '11px', color: '#555' },
      titleStyle: { size: '12px', color: '#555' },
    };
  });
  protected readonly datos = computed(() => datosGrafica(this.grafica(), this.filas()));
  /** Torta/dona: la etiqueta es la categoría, o «categoría: valor (porcentaje)» con valores. */
  protected readonly puntosCirculares = computed(() => {
    const puntos = this.datos().series[0]?.puntos ?? [];
    const total = puntos.reduce((s, p) => s + (p.y ?? 0), 0) || 1;
    const fmt = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });
    return puntos.map((p) => ({
      ...p,
      texto: this.grafica().mostrarValores
        ? `${p.x}: ${fmt.format(p.y ?? 0)} (${fmt.format(((p.y ?? 0) * 100) / total)}%)`
        : String(p.x),
    }));
  });
  protected readonly etiquetasCirculares = { visible: true, position: 'Outside', name: 'texto' };

  /** PNG de la gráfica (data URL) para el PDF y el reporte IA; null si no hay dibujo. */
  async imagenPng(ancho = 1240, alto = 760): Promise<string | null> {
    const svg = this.host.nativeElement.querySelector('svg');
    if (!svg) return null;
    const copia = svg.cloneNode(true) as SVGSVGElement;
    const caja = svg.getBoundingClientRect();
    copia.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    copia.setAttribute('width', String(caja.width));
    copia.setAttribute('height', String(caja.height));
    const texto = new XMLSerializer().serializeToString(copia);
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(texto)}`;
    const img = new Image();
    await new Promise<void>((ok, mal) => {
      img.onload = () => ok();
      img.onerror = () => mal(new Error('svg'));
      img.src = url;
    }).catch(() => null);
    if (!img.complete || !img.naturalWidth) return null;
    const lienzo = document.createElement('canvas');
    const escala = Math.min(ancho / caja.width, alto / caja.height);
    lienzo.width = Math.round(caja.width * escala);
    lienzo.height = Math.round(caja.height * escala);
    const ctx = lienzo.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, lienzo.width, lienzo.height);
    ctx.drawImage(img, 0, 0, lienzo.width, lienzo.height);
    return lienzo.toDataURL('image/png');
  }
}
