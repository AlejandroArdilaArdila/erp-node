import { DragDropModule } from '@angular/cdk/drag-drop';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { COLOR_WIDGET } from './colores';
import { ETIQUETA_PERIODO } from './formato';
import { type Periodo, TableroApi, type WidgetCatalogo } from './tablero-api';
import {
  WFacturasClientes,
  WFacturasProveedores,
  WMejoresClientes,
  WPedidos,
  WProductosVendidos,
} from './widgets-comercial';
import { WActividad, WAgenda, WStock } from './widgets-operacion';
import { WCajasPos, WDian, WIndicadores, WMovimientoHoy, WVentasMensuales } from './widgets-ventas';

/** Periodos que ofrecen los widgets con selector. */
const PERIODOS_SELECTOR: Periodo[] = ['hoy', 'semana', 'mes', 'anio'];

/**
 * Un widget del tablero: carga sus datos por separado (si falla uno, los demás siguen), con su
 * selector de periodo si lo tiene. Recarga cuando cambia `version` (botón "Actualizar" del tablero
 * o la actualización automática), sin borrar lo que ya muestra mientras llega lo nuevo.
 */
@Component({
  selector: 'erp-tarjeta-widget',
  imports: [
    DragDropModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
    WIndicadores,
    WMovimientoHoy,
    WCajasPos,
    WVentasMensuales,
    WDian,
    WFacturasClientes,
    WMejoresClientes,
    WProductosVendidos,
    WStock,
    WPedidos,
    WFacturasProveedores,
    WAgenda,
    WActividad,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.--color-area]': 'color()',
    '[class.contraido]': 'widget().contraido',
  },
  template: `
    @let w = widget();
    <header>
      @if (movible()) {
        <mat-icon
          class="asa"
          cdkDragHandle
          matTooltip="Arrastrar para mover"
          [attr.aria-label]="'Mover ' + w.titulo"
          >drag_indicator</mat-icon
        >
      }
      <span class="icono-area" aria-hidden="true"
        ><mat-icon>{{ w.icono }}</mat-icon></span
      >
      <h2 [matTooltip]="w.descripcion" matTooltipPosition="above">{{ w.titulo }}</h2>
      @if (w.periodo && !w.contraido) {
        <mat-button-toggle-group
          class="periodo"
          hideSingleSelectionIndicator
          [value]="periodo()"
          (change)="cambiarPeriodo($event.value)"
          [attr.aria-label]="'Periodo de ' + w.titulo"
        >
          @for (p of periodos; track p) {
            <mat-button-toggle [value]="p">{{ etiquetaPeriodo[p] }}</mat-button-toggle>
          }
        </mat-button-toggle-group>
      }
      <div class="botones">
        <button
          mat-icon-button
          (click)="contraer.emit()"
          [attr.aria-expanded]="!w.contraido"
          [attr.aria-label]="(w.contraido ? 'Abrir ' : 'Contraer ') + w.titulo"
          [matTooltip]="w.contraido ? 'Abrir' : 'Contraer'"
        >
          <mat-icon>{{ w.contraido ? 'expand_more' : 'expand_less' }}</mat-icon>
        </button>
        <button
          mat-icon-button
          (click)="ocultar.emit()"
          [attr.aria-label]="'Ocultar ' + w.titulo"
          matTooltip="Ocultar (se vuelve a mostrar en Personalizar)"
        >
          <mat-icon>close</mat-icon>
        </button>
      </div>
    </header>
    @if (cargando() && !w.contraido) {
      <mat-progress-bar mode="indeterminate" class="progreso" />
    }
    @if (!w.contraido) {
      <div class="cuerpo">
        @if (error(); as e) {
          <div class="error" role="alert">
            <mat-icon>error</mat-icon>
            <span>{{ e }}</span>
            <button mat-button (click)="cargar()">Reintentar</button>
          </div>
        } @else if (datos(); as d) {
          @switch (w.clave) {
            @case ('indicadores') {
              <erp-w-indicadores [datos]="$any(d)" />
            }
            @case ('movimiento-hoy') {
              <erp-w-movimiento-hoy [datos]="$any(d)" />
            }
            @case ('cajas-pos') {
              <erp-w-cajas-pos [datos]="$any(d)" />
            }
            @case ('ventas-mensuales') {
              <erp-w-ventas-mensuales [datos]="$any(d)" />
            }
            @case ('dian') {
              <erp-w-dian [datos]="$any(d)" />
            }
            @case ('facturas-clientes') {
              <erp-w-facturas-clientes [datos]="$any(d)" />
            }
            @case ('mejores-clientes') {
              <erp-w-mejores-clientes [datos]="$any(d)" />
            }
            @case ('productos-vendidos') {
              <erp-w-productos-vendidos [datos]="$any(d)" />
            }
            @case ('stock') {
              <erp-w-stock [datos]="$any(d)" />
            }
            @case ('pedidos') {
              <erp-w-pedidos [datos]="$any(d)" />
            }
            @case ('facturas-proveedores') {
              <erp-w-facturas-proveedores [datos]="$any(d)" />
            }
            @case ('agenda') {
              <erp-w-agenda [datos]="$any(d)" />
            }
            @case ('actividad') {
              <erp-w-actividad [datos]="$any(d)" />
            }
          }
        } @else {
          <div class="esqueleto" aria-hidden="true">
            <div></div>
            <div></div>
            <div></div>
          </div>
        }
      </div>
    }
  `,
  styles: `
    :host {
      --color-area: var(--mat-sys-primary);
      display: flex;
      flex-direction: column;
      min-width: 0;
      border-radius: var(--mat-sys-corner-large);
      background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline-variant);
      border-top: 4px solid var(--color-area);
      overflow: hidden;
      box-shadow: var(--mat-sys-level1);
    }
    header {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.5rem;
      padding: 0.5rem 0.5rem 0.5rem 0.75rem;
      background: color-mix(in srgb, var(--color-area) 7%, var(--mat-sys-surface));
      border-bottom: 1px solid color-mix(in srgb, var(--color-area) 18%, transparent);
    }
    :host(.contraido) header {
      border-bottom: 0;
    }
    .asa {
      cursor: grab;
      color: var(--mat-sys-on-surface-variant);
      margin-right: -0.25rem;
    }
    .icono-area {
      display: grid;
      place-items: center;
      width: 2rem;
      height: 2rem;
      border-radius: 50%;
      background: var(--color-area);
      color: #fff;
      flex: none;
    }
    .icono-area mat-icon {
      font-size: 1.15rem;
      width: 1.15rem;
      height: 1.15rem;
    }
    h2 {
      flex: 1;
      min-width: 8rem;
      margin: 0;
      font-size: 1rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface);
    }
    .botones {
      display: flex;
      color: var(--mat-sys-on-surface-variant);
    }
    .botones button {
      --mat-icon-button-state-layer-size: 32px;
      width: 32px;
      height: 32px;
      padding: 4px;
    }
    .periodo {
      --mat-button-toggle-height: 28px;
      font-size: 0.8rem;
    }
    .progreso {
      height: 2px;
      margin-bottom: -2px;
      --mat-progress-bar-active-indicator-color: var(--color-area);
    }
    .cuerpo {
      padding: 0.5rem 1rem 1rem;
      flex: 1;
      min-width: 0;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-error);
    }
    .esqueleto {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
    }
    .esqueleto div {
      height: 1rem;
      border-radius: 4px;
      background: var(--mat-sys-surface-container-high);
      animation: pulso 1.2s ease-in-out infinite alternate;
    }
    .esqueleto div:nth-child(2) {
      width: 80%;
    }
    .esqueleto div:nth-child(3) {
      width: 60%;
    }
    @keyframes pulso {
      to {
        opacity: 0.45;
      }
    }
  `,
})
export class TarjetaWidget {
  private readonly api = inject(TableroApi);

  readonly widget = input.required<WidgetCatalogo>();
  /** Cambia para pedir una recarga. */
  readonly version = input(0);
  /** Muestra el asa para arrastrar (el tablero la conecta a su lista de cdkDrag). */
  readonly movible = input(false);
  readonly contraer = output<void>();
  readonly ocultar = output<void>();

  protected readonly color = computed(() => COLOR_WIDGET[this.widget().clave]);
  private readonly clave = computed(() => this.widget().clave);
  private readonly contraido = computed(() => this.widget().contraido);

  protected readonly datos = signal<unknown>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly periodo = signal<Periodo | undefined>(undefined);
  protected readonly periodos = PERIODOS_SELECTOR;
  protected readonly etiquetaPeriodo = ETIQUETA_PERIODO;
  /** Descarta respuestas viejas si se pidió otra recarga antes de que llegaran. */
  private solicitud = 0;

  constructor() {
    // Carga al aparecer, al pedir una recarga y al abrirlo. Contraído no pide datos; reordenar o
    // cambiar el ancho (otro objeto `widget`, misma clave) no recarga.
    effect(() => {
      this.version();
      this.clave();
      if (this.contraido()) return;
      untracked(() => {
        if (this.periodo() === undefined) this.periodo.set(this.widget().periodo);
        void this.cargar();
      });
    });
  }

  protected cambiarPeriodo(p: Periodo): void {
    this.periodo.set(p);
    this.datos.set(null);
    void this.cargar();
  }

  async cargar(): Promise<void> {
    const id = ++this.solicitud;
    this.cargando.set(true);
    this.error.set(null);
    try {
      const datos = await this.api.datos(this.widget().clave, this.periodo());
      if (id === this.solicitud) this.datos.set(datos);
    } catch (e) {
      if (id === this.solicitud) this.error.set(mensajeDeError(e));
    } finally {
      if (id === this.solicitud) this.cargando.set(false);
    }
  }
}
