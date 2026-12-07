import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';

export interface SerieLineas {
  nombre: string;
  /** Un valor por etiqueta; null = sin dato todavía (p. ej. horas que no han llegado). */
  valores: Array<number | null>;
  /** 'principal' = periodo actual (color del área); 'comparacion' = anterior (gris punteado). */
  tipo: 'principal' | 'comparacion';
}

/** Ancho y alto del sistema de coordenadas del SVG (se estira al tamaño del panel). */
const W = 1000;
const H = 100;

/**
 * Trazo suave por los puntos con interpolación cúbica monótona (Fritsch–Carlson): no inventa picos
 * ni baja de cero entre dos puntos, a diferencia de una curva Bézier simple.
 */
export function trazoMonotono(puntos: Array<[number, number]>): string {
  const n = puntos.length;
  if (n === 0) return '';
  if (n === 1) return `M${puntos[0]![0]},${puntos[0]![1]}`;
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(puntos[i + 1]![0] - puntos[i]![0]);
    m.push((puntos[i + 1]![1] - puntos[i]![1]) / (dx[i] || 1));
  }
  const t: number[] = [m[0]!];
  for (let i = 1; i < n - 1; i++) {
    t.push(m[i - 1]! * m[i]! <= 0 ? 0 : (m[i - 1]! + m[i]!) / 2);
  }
  t.push(m[n - 2]!);
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      t[i] = 0;
      t[i + 1] = 0;
      continue;
    }
    const a = t[i]! / m[i]!;
    const b = t[i + 1]! / m[i]!;
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      t[i] = k * a * m[i]!;
      t[i + 1] = k * b * m[i]!;
    }
  }
  const r = (v: number) => Math.round(v * 100) / 100;
  let d = `M${r(puntos[0]![0])},${r(puntos[0]![1])}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = puntos[i]!;
    const [x1, y1] = puntos[i + 1]!;
    const h = dx[i]! / 3;
    d += ` C${r(x0 + h)},${r(y0 + t[i]! * h)} ${r(x1 - h)},${r(y1 - t[i + 1]! * h)} ${r(x1)},${r(y1)}`;
  }
  return d;
}

/** Tramos continuos (sin null) de una serie, como índices. */
function tramos(valores: Array<number | null>): number[][] {
  const lista: number[][] = [];
  let actual: number[] = [];
  valores.forEach((v, i) => {
    if (v === null) {
      if (actual.length) lista.push(actual);
      actual = [];
    } else actual.push(i);
  });
  if (actual.length) lista.push(actual);
  return lista;
}

/**
 * Gráfico de líneas en SVG + HTML (sin biblioteca de gráficos): periodo actual contra el mismo
 * periodo anterior en una sola escala, cuadrícula tenue, leyenda con dos series y, al pasar el
 * mouse o con el teclado (flechas), una guía vertical con el valor de cada serie. El texto va en
 * HTML (no se deforma al estirar el SVG). Tabla equivalente para lectores de pantalla.
 */
@Component({
  selector: 'erp-grafico-lineas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (series().length > 1) {
      <div class="leyenda">
        @for (s of series(); track s.nombre) {
          <span><i [class]="s.tipo"></i>{{ s.nombre }}</span>
        }
      </div>
    }
    <div class="marco">
      <div class="eje" [style.height.px]="alto()" aria-hidden="true">
        @for (g of cuadricula(); track $index) {
          <span [style.bottom.%]="g.pos">{{ g.texto }}</span>
        }
      </div>
      <div class="columna">
        <div
          class="area"
          [style.height.px]="alto()"
          tabindex="0"
          role="img"
          [attr.aria-label]="titulo()"
          (mouseleave)="activo.set(null)"
          (blur)="activo.set(null)"
          (keydown)="teclado($event)"
        >
          @for (g of cuadricula(); track $index) {
            <div class="linea-guia" [style.bottom.%]="g.pos"></div>
          }
          <svg
            [attr.viewBox]="'0 0 ' + ancho + ' ' + altoSvg"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient [attr.id]="idDegradado" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stop-color="currentColor" stop-opacity="0.22" />
                <stop offset="1" stop-color="currentColor" stop-opacity="0" />
              </linearGradient>
            </defs>
            @for (t of trazos(); track $index) {
              @if (t.relleno) {
                <path
                  class="relleno"
                  [attr.d]="t.relleno"
                  [attr.fill]="'url(#' + idDegradado + ')'"
                />
              }
              <path [class]="'trazo ' + t.tipo" [attr.d]="t.d" vector-effect="non-scaling-stroke" />
            }
          </svg>
          @if (resaltar() !== null) {
            <div class="marca-actual" [style.left.%]="xPct(resaltar()!)"></div>
          }
          @if (activo(); as i) {
            <div class="guia" [style.left.%]="xPct(i - 1)"></div>
            @for (p of puntosActivos(); track p.tipo) {
              <span
                [class]="'punto ' + p.tipo"
                [style.left.%]="xPct(i - 1)"
                [style.bottom.%]="p.y"
              ></span>
            }
            <div
              class="detalle"
              [class.derecha]="i - 1 > etiquetas().length / 2"
              [style.left.%]="xPct(i - 1)"
            >
              <strong>{{ etiquetasLargas()[i - 1] ?? etiquetas()[i - 1] }}</strong>
              @for (s of series(); track s.nombre) {
                <span>
                  <i [class]="s.tipo"></i>{{ s.nombre }}:
                  {{ s.valores[i - 1] === null ? '—' : formato()(s.valores[i - 1]!) }}
                </span>
              }
            </div>
          }
          @for (e of etiquetas(); track $index; let i = $index) {
            <div
              class="zona"
              [style.left.%]="zona(i).desde"
              [style.width.%]="zona(i).ancho"
              (mouseenter)="activo.set(i + 1)"
            ></div>
          }
        </div>
        <div class="etiquetas" aria-hidden="true">
          @for (e of etiquetas(); track $index; let i = $index) {
            @if (i % cadaEtiqueta() === 0 || i === etiquetas().length - 1) {
              <span
                [style.left.%]="xPct(i)"
                [class.inicio]="i === 0"
                [class.fin]="i === etiquetas().length - 1"
                >{{ e }}</span
              >
            }
          }
        </div>
      </div>
    </div>
    <!-- Datos del gráfico para lectores de pantalla (invisibles): tabla accesible con roles ARIA,
         sin tabla HTML ni grilla (la grilla de Syncfusion no se carga en el inicio). -->
    <div class="solo-lectores" role="table" [attr.aria-label]="titulo()">
      <div role="rowgroup">
        <div role="row">
          <span role="columnheader">Periodo</span>
          @for (s of series(); track s.nombre) {
            <span role="columnheader">{{ s.nombre }}</span>
          }
        </div>
      </div>
      <div role="rowgroup">
        @for (e of etiquetas(); track $index; let i = $index) {
          <div role="row">
            <span role="rowheader">{{ etiquetasLargas()[i] ?? e }}</span>
            @for (s of series(); track s.nombre) {
              <span role="cell">{{ s.valores[i] === null ? '—' : formato()(s.valores[i]!) }}</span>
            }
          </div>
        }
      </div>
    </div>
  `,
  styles: `
    :host {
      display: block;
      position: relative;
      --serie-principal: var(--color-area, #257de0);
      --serie-comparacion: color-mix(in srgb, var(--mat-sys-on-surface) 45%, transparent);
    }
    .leyenda {
      display: flex;
      gap: 1rem;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
      margin-bottom: 0.5rem;
    }
    .leyenda span,
    .detalle span {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
    }
    i {
      display: inline-block;
      width: 0.9rem;
      height: 0;
      border-top: 2px solid var(--serie-principal);
    }
    i.comparacion {
      border-top: 2px dashed var(--serie-comparacion);
    }
    .marco {
      display: flex;
      gap: 0.4rem;
    }
    .eje {
      position: relative;
      width: 3.2rem;
      flex: none;
      font-size: 0.7rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .eje span {
      position: absolute;
      right: 0;
      transform: translateY(50%);
      white-space: nowrap;
    }
    .columna {
      flex: 1;
      min-width: 0;
    }
    .area {
      position: relative;
      color: var(--serie-principal);
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      outline: none;
    }
    .area:focus-visible {
      box-shadow: 0 0 0 2px var(--mat-sys-primary);
      border-radius: 0;
    }
    svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      overflow: visible;
    }
    .linea-guia {
      position: absolute;
      left: 0;
      right: 0;
      border-top: 1px dashed color-mix(in srgb, var(--mat-sys-outline-variant) 70%, transparent);
      pointer-events: none;
    }
    .trazo {
      fill: none;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .trazo.principal {
      stroke: var(--serie-principal);
      stroke-width: 2.5;
    }
    .trazo.comparacion {
      stroke: var(--serie-comparacion);
      stroke-dasharray: 5 4;
    }
    .relleno {
      stroke: none;
    }
    .marca-actual {
      position: absolute;
      top: 0;
      bottom: 0;
      border-left: 1px dotted var(--serie-principal);
      opacity: 0.6;
      pointer-events: none;
    }
    .guia {
      position: absolute;
      top: 0;
      bottom: 0;
      border-left: 1px solid var(--mat-sys-outline);
      pointer-events: none;
    }
    .punto {
      position: absolute;
      width: 10px;
      height: 10px;
      margin: 0 0 -5px -5px;
      border-radius: 0;
      border: 2px solid var(--mat-sys-surface);
      background: var(--serie-principal);
      pointer-events: none;
    }
    .punto.comparacion {
      background: var(--serie-comparacion);
    }
    .detalle {
      position: absolute;
      top: 0;
      z-index: 2;
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      margin-left: 0.6rem;
      padding: 0.5rem 0.65rem;
      min-width: 11rem;
      border-radius: 0;
      background: var(--mat-sys-inverse-surface);
      color: var(--mat-sys-inverse-on-surface);
      font-size: 0.78rem;
      white-space: nowrap;
      pointer-events: none;
    }
    .detalle i {
      border-top-color: color-mix(in srgb, var(--serie-principal) 60%, white);
    }
    .detalle i.comparacion {
      border-top-color: var(--mat-sys-inverse-on-surface);
    }
    .detalle.derecha {
      margin-left: 0;
      transform: translateX(calc(-100% - 0.6rem));
    }
    .zona {
      position: absolute;
      top: 0;
      bottom: 0;
    }
    .etiquetas {
      position: relative;
      height: 1.2rem;
      font-size: 0.7rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .etiquetas span {
      position: absolute;
      top: 0.2rem;
      transform: translateX(-50%);
      white-space: nowrap;
    }
    .etiquetas span.inicio {
      transform: none;
    }
    .etiquetas span.fin {
      transform: translateX(-100%);
    }
    /* Visible solo para lectores de pantalla (tabla con roles ARIA; su título va en aria-label). */
    .solo-lectores {
      position: absolute;
      width: 1px;
      height: 1px;
      margin: -1px;
      padding: 0;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
      border: 0;
    }
  `,
})
export class GraficoLineas {
  readonly titulo = input.required<string>();
  readonly etiquetas = input.required<string[]>();
  /** Etiqueta completa para el detalle (p. ej. "nov 26"); por defecto la corta. */
  readonly etiquetasLargas = input<string[]>([]);
  readonly series = input.required<SerieLineas[]>();
  readonly formato = input<(v: number) => string>((v) => String(v));
  readonly formatoEje = input<(v: number) => string>((v) => String(v));
  readonly alto = input(170);
  /** Mostrar una de cada N etiquetas del eje horizontal (la última siempre). */
  readonly cadaEtiqueta = input(1);
  /** Índice con una marca vertical (p. ej. la hora actual). */
  readonly resaltar = input<number | null>(null);

  protected readonly ancho = W;
  protected readonly altoSvg = H;
  /** id único del degradado (puede haber varios gráficos en la página). */
  protected readonly idDegradado = `degradado-${Math.random().toString(36).slice(2, 9)}`;
  /** Índice activo + 1 (0/null = ninguno; así `@if` no descarta el índice 0). */
  protected readonly activo = signal<number | null>(null);

  /** Máximo redondeado hacia arriba a un valor "limpio" (1, 2, 2.5 o 5 × 10^n). */
  protected readonly maximo = computed(() => {
    const max = Math.max(
      0,
      ...this.series().flatMap((s) => s.valores.filter((v): v is number => v !== null)),
    );
    if (max <= 0) return 1;
    const potencia = 10 ** Math.floor(Math.log10(max));
    const paso = [1, 2, 2.5, 5, 10].find((m) => m * potencia >= max) ?? 10;
    return paso * potencia;
  });

  protected readonly cuadricula = computed(() =>
    [0, 0.5, 1].map((f) => ({ pos: f * 100, texto: this.formatoEje()(f * this.maximo()) })),
  );

  private x(i: number): number {
    const n = this.etiquetas().length;
    return n <= 1 ? W / 2 : (i / (n - 1)) * W;
  }

  private y(v: number): number {
    return H - (Math.max(0, v) / this.maximo()) * H;
  }

  protected xPct(i: number): number {
    return (this.x(i) / W) * 100;
  }

  /** Zona del mouse de cada punto: desde la mitad hacia el anterior hasta la mitad al siguiente. */
  protected zona(i: number): { desde: number; ancho: number } {
    const n = this.etiquetas().length;
    if (n <= 1) return { desde: 0, ancho: 100 };
    const paso = 100 / (n - 1);
    const desde = Math.max(0, this.xPct(i) - paso / 2);
    const hasta = Math.min(100, this.xPct(i) + paso / 2);
    return { desde, ancho: hasta - desde };
  }

  /** Trazos por serie y tramo continuo; la comparación primero (queda debajo). */
  protected readonly trazos = computed(() => {
    const ordenadas = [...this.series()].sort((a, b) =>
      a.tipo === b.tipo ? 0 : a.tipo === 'comparacion' ? -1 : 1,
    );
    return ordenadas.flatMap((s) =>
      tramos(s.valores).map((indices) => {
        const puntos = indices.map((i) => [this.x(i), this.y(s.valores[i]!)] as [number, number]);
        const d = trazoMonotono(puntos);
        const relleno =
          s.tipo === 'principal' && puntos.length > 1
            ? `${d} L${puntos[puntos.length - 1]![0]},${H} L${puntos[0]![0]},${H} Z`
            : null;
        return { tipo: s.tipo, d, relleno };
      }),
    );
  });

  protected readonly puntosActivos = computed(() => {
    const i = this.activo();
    if (!i) return [];
    return this.series()
      .filter((s) => s.valores[i - 1] !== null && s.valores[i - 1] !== undefined)
      .map((s) => ({ tipo: s.tipo, y: ((H - this.y(s.valores[i - 1]!)) / H) * 100 }));
  });

  /** Flechas izquierda/derecha recorren los puntos con el teclado. */
  protected teclado(e: KeyboardEvent): void {
    const n = this.etiquetas().length;
    if (n === 0 || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const actual = (this.activo() ?? 0) - 1;
    const siguiente =
      e.key === 'ArrowRight'
        ? Math.min(n - 1, actual + 1)
        : Math.max(0, actual < 0 ? n - 1 : actual - 1);
    this.activo.set(siguiente + 1);
  }
}
