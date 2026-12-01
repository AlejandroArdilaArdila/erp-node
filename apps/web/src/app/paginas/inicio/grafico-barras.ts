import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';

export interface SerieBarras {
  nombre: string;
  /** Un valor por etiqueta (mismo orden que `etiquetas`). */
  valores: number[];
  /** 'principal' = el periodo actual; 'comparacion' = el anterior, en gris (menos peso visual). */
  tipo: 'principal' | 'comparacion';
}

/**
 * Gráfico de barras simple en HTML/CSS (sin biblioteca de gráficos; ver apps/web/README.md):
 * una o dos series agrupadas por etiqueta, una sola escala, cuadrícula tenue, leyenda con dos o más
 * series y detalle al pasar el mouse o enfocar con el teclado. Debajo hay una tabla oculta para
 * lectores de pantalla.
 */
@Component({
  selector: 'erp-grafico-barras',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (series().length > 1) {
      <div class="leyenda">
        @for (s of series(); track s.nombre) {
          <span><i [class]="s.tipo"></i>{{ s.nombre }}</span>
        }
      </div>
    }
    <div class="grafico" [style.height.px]="alto()" aria-hidden="true">
      <div class="eje">
        @for (g of cuadricula(); track $index) {
          <span [style.bottom.%]="g.pos">{{ g.texto }}</span>
        }
      </div>
      <div class="area">
        @for (g of cuadricula(); track $index) {
          <div class="linea" [style.bottom.%]="g.pos"></div>
        }
        @for (etiqueta of etiquetas(); track $index; let i = $index) {
          <div
            class="grupo"
            [class.activo]="activo() === i"
            [class.resaltado]="resaltar() === i"
            tabindex="0"
            (mouseenter)="activo.set(i)"
            (mouseleave)="activo.set(null)"
            (focus)="activo.set(i)"
            (blur)="activo.set(null)"
          >
            @for (s of seriesOrdenadas(); track s.nombre) {
              <div [class]="'barra ' + s.tipo" [style.height.%]="altura(s.valores[i] ?? 0)"></div>
            }
            @if (activo() === i) {
              <div class="detalle" [class.derecha]="i > etiquetas().length / 2">
                <strong>{{ etiquetasLargas()[i] ?? etiqueta }}</strong>
                @for (s of series(); track s.nombre) {
                  <span
                    ><i [class]="s.tipo"></i>{{ s.nombre }}:
                    {{ formato()(s.valores[i] ?? 0) }}</span
                  >
                }
              </div>
            }
          </div>
        }
      </div>
    </div>
    <div class="etiquetas" aria-hidden="true">
      @for (etiqueta of etiquetas(); track $index; let i = $index) {
        <span>{{ i % cadaEtiqueta() === 0 ? etiqueta : '' }}</span>
      }
    </div>
    <table class="solo-lectores">
      <caption>
        {{
          titulo()
        }}
      </caption>
      <tr>
        <th scope="col">Periodo</th>
        @for (s of series(); track s.nombre) {
          <th scope="col">{{ s.nombre }}</th>
        }
      </tr>
      @for (etiqueta of etiquetas(); track $index; let i = $index) {
        <tr>
          <th scope="row">{{ etiquetasLargas()[i] ?? etiqueta }}</th>
          @for (s of series(); track s.nombre) {
            <td>{{ formato()(s.valores[i] ?? 0) }}</td>
          }
        </tr>
      }
    </table>
  `,
  styles: `
    :host {
      display: block;
      --serie-principal: var(--color-area, #257de0);
      --serie-comparacion: color-mix(in srgb, var(--mat-sys-on-surface) 22%, transparent);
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
      width: 0.7rem;
      height: 0.7rem;
      border-radius: 2px;
    }
    i.principal {
      background: var(--serie-principal);
    }
    i.comparacion {
      background: var(--serie-comparacion);
    }
    .grafico {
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
    }
    .area {
      position: relative;
      flex: 1;
      display: flex;
      align-items: flex-end;
      gap: 2px;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .linea {
      position: absolute;
      left: 0;
      right: 0;
      border-top: 1px dashed color-mix(in srgb, var(--mat-sys-outline-variant) 70%, transparent);
      pointer-events: none;
    }
    .grupo {
      position: relative;
      flex: 1;
      height: 100%;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      gap: 2px;
      border-radius: 4px;
      outline: none;
    }
    .grupo.activo,
    .grupo:focus-visible {
      background: color-mix(in srgb, var(--mat-sys-primary) 8%, transparent);
    }
    .grupo.resaltado .barra.principal {
      filter: saturate(1.3);
    }
    .barra {
      flex: 1;
      max-width: 1.6rem;
      min-height: 0;
      border-radius: 4px 4px 0 0;
    }
    .barra.principal {
      background: var(--serie-principal);
    }
    .barra.comparacion {
      background: var(--serie-comparacion);
    }
    .detalle {
      position: absolute;
      bottom: calc(100% + 0.3rem);
      left: 0;
      z-index: 2;
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      padding: 0.5rem 0.65rem;
      min-width: 11rem;
      border-radius: var(--mat-sys-corner-small);
      background: var(--mat-sys-inverse-surface);
      color: var(--mat-sys-inverse-on-surface);
      font-size: 0.78rem;
      white-space: nowrap;
      pointer-events: none;
    }
    .detalle.derecha {
      left: auto;
      right: 0;
    }
    .etiquetas {
      display: flex;
      gap: 2px;
      margin-left: 3.6rem;
      font-size: 0.7rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .etiquetas span {
      flex: 1;
      text-align: center;
      overflow: hidden;
    }
    .solo-lectores {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  `,
})
export class GraficoBarras {
  readonly titulo = input.required<string>();
  readonly etiquetas = input.required<string[]>();
  /** Etiqueta completa para el detalle (p. ej. "noviembre 2026"); por defecto la corta. */
  readonly etiquetasLargas = input<string[]>([]);
  readonly series = input.required<SerieBarras[]>();
  readonly formato = input<(v: number) => string>((v) => String(v));
  readonly formatoEje = input<(v: number) => string>((v) => String(v));
  readonly alto = input(180);
  /** Mostrar una de cada N etiquetas (p. ej. 3 en las 24 horas). */
  readonly cadaEtiqueta = input(1);
  /** Índice a destacar (p. ej. la hora o el mes actual). */
  readonly resaltar = input<number | null>(null);

  protected readonly activo = signal<number | null>(null);

  /** La comparación primero (a la izquierda) y el periodo actual al lado. */
  protected readonly seriesOrdenadas = computed(() =>
    [...this.series()].sort((a, b) => (a.tipo === b.tipo ? 0 : a.tipo === 'comparacion' ? -1 : 1)),
  );

  /** Máximo redondeado hacia arriba a un valor "limpio" (1, 2, 2.5 o 5 × 10^n). */
  protected readonly maximo = computed(() => {
    const max = Math.max(0, ...this.series().flatMap((s) => s.valores));
    if (max <= 0) return 1;
    const potencia = 10 ** Math.floor(Math.log10(max));
    const paso = [1, 2, 2.5, 5, 10].find((m) => m * potencia >= max) ?? 10;
    return paso * potencia;
  });

  protected readonly cuadricula = computed(() =>
    [0, 0.5, 1].map((f) => ({ pos: f * 100, texto: this.formatoEje()(f * this.maximo()) })),
  );

  protected altura(valor: number): number {
    return Math.max(0, (valor / this.maximo()) * 100);
  }
}
