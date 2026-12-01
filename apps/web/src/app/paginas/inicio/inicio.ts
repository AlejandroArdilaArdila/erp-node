import { type CdkDragDrop, DragDropModule } from '@angular/cdk/drag-drop';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { COLORES, colorDe, hexDe, PALETA } from './colores';
import {
  alternarContraido,
  aPreferencias,
  cambiarAncho,
  cambiarColor,
  contraerTodos,
  mostrar,
  moverVisible,
  ocultar,
} from './orden-tablero';
import {
  type ClaveWidget,
  type ColorTablero,
  TableroApi,
  type WidgetCatalogo,
} from './tablero-api';
import { TarjetaWidget } from './tarjeta-widget';

/** Cada cuánto se actualizan solos los widgets (solo con la pestaña visible). */
const ACTUALIZAR_CADA_MS = 5 * 60_000;
/** Espera antes de guardar el orden (varios cambios seguidos = una sola petición). */
const GUARDAR_TRAS_MS = 600;

type EstadoGuardado = 'listo' | 'pendiente' | 'guardando' | 'guardado' | 'error';

/**
 * Inicio: tablero con la versión nueva de los widgets de la página de inicio de Dolibarr (cada
 * uno según los permisos del usuario, ver GET /api/web/tablero). Los módulos están en el menú.
 * Cada panel se arrastra desde su asa, se contrae o se oculta desde su cabecera; "Personalizar"
 * reúne el orden con flechas (teclado), el ancho, los ocultos y restablecer. Todo se guarda por
 * usuario en el servidor (PUT /api/web/tablero/preferencias).
 */
@Component({
  selector: 'erp-inicio',
  imports: [
    DragDropModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatIconModule,
    MatTooltipModule,
    TarjetaWidget,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <div>
        <h1>Hola, {{ sesion.usuario()?.nombre }}</h1>
        <p class="sub">{{ hoy }} · actualizado {{ actualizado() }}</p>
      </div>
      <div class="acciones">
        <span class="guardado" aria-live="polite">{{ textoGuardado() }}</span>
        @if (editando()) {
          <button mat-button (click)="restablecer()" matTooltip="Orden original, todo visible">
            <mat-icon>restart_alt</mat-icon> Restablecer
          </button>
          <button mat-flat-button (click)="terminar()"><mat-icon>check</mat-icon> Listo</button>
        } @else {
          @if (visibles().length > 0) {
            <button
              mat-button
              (click)="cambiar(contraerTodosW(!todosContraidos()))"
              [matTooltip]="
                todosContraidos() ? 'Abrir todos los paneles' : 'Dejar solo los títulos'
              "
            >
              <mat-icon>{{ todosContraidos() ? 'unfold_more' : 'unfold_less' }}</mat-icon>
              {{ todosContraidos() ? 'Abrir todo' : 'Contraer todo' }}
            </button>
          }
          <button
            mat-stroked-button
            (click)="editando.set(true)"
            [disabled]="widgets().length === 0"
            matTooltip="Orden, tamaño y paneles ocultos"
          >
            <mat-icon>dashboard_customize</mat-icon> Personalizar
          </button>
          <button
            mat-stroked-button
            (click)="actualizar()"
            matTooltip="Actualizar todos los widgets"
          >
            <mat-icon>refresh</mat-icon> Actualizar
          </button>
        }
      </div>
    </header>

    @if (error(); as e) {
      <p class="aviso" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    @if (editando()) {
      <p class="ayuda">
        <mat-icon>drag_indicator</mat-icon> Arrastre los paneles (o use las flechas) para ordenarlos
        y elija su tamaño. Los cambios se guardan solos y se aplican solo a su usuario.
      </p>
      <section
        class="tablero"
        aria-label="Orden de los widgets"
        cdkDropList
        cdkDropListOrientation="mixed"
        (cdkDropListDropped)="soltar($event)"
      >
        @for (w of visibles(); track w.clave; let i = $index, ultimo = $last) {
          <div class="ficha" cdkDrag [class]="'ancho-' + w.ancho" [style.--color-area]="hexDe(w)">
            <div class="ficha-placeholder" *cdkDragPlaceholder [class]="'ancho-' + w.ancho"></div>
            <mat-icon class="asa" cdkDragHandle aria-hidden="true">drag_indicator</mat-icon>
            <div class="ficha-texto">
              <strong
                ><mat-icon>{{ w.icono }}</mat-icon> {{ w.titulo }}</strong
              >
              <span>{{ w.descripcion }}</span>
              <div class="muestras" role="radiogroup" [attr.aria-label]="'Color de ' + w.titulo">
                @for (c of colores; track c) {
                  <button
                    type="button"
                    class="muestra"
                    role="radio"
                    [attr.aria-checked]="colorDe(w) === c"
                    [class.elegida]="colorDe(w) === c"
                    [style.background]="paleta[c].hex"
                    [attr.aria-label]="paleta[c].nombre"
                    [matTooltip]="paleta[c].nombre"
                    (click)="cambiar(colorW(w.clave, c))"
                  >
                    @if (colorDe(w) === c) {
                      <mat-icon>check</mat-icon>
                    }
                  </button>
                }
              </div>
            </div>
            <div class="ficha-botones">
              <mat-button-toggle-group
                class="tamano"
                hideSingleSelectionIndicator
                [value]="w.ancho"
                (change)="cambiar(anchoW(w.clave, $event.value))"
                [attr.aria-label]="'Tamaño de ' + w.titulo"
              >
                <mat-button-toggle [value]="1" matTooltip="Un tercio">S</mat-button-toggle>
                <mat-button-toggle [value]="2" matTooltip="Dos tercios">M</mat-button-toggle>
                <mat-button-toggle [value]="3" matTooltip="Todo el ancho">L</mat-button-toggle>
              </mat-button-toggle-group>
              <button
                mat-icon-button
                [disabled]="i === 0"
                (click)="mover(i, i - 1)"
                [attr.aria-label]="'Subir ' + w.titulo"
                matTooltip="Subir"
              >
                <mat-icon>arrow_upward</mat-icon>
              </button>
              <button
                mat-icon-button
                [disabled]="ultimo"
                (click)="mover(i, i + 1)"
                [attr.aria-label]="'Bajar ' + w.titulo"
                matTooltip="Bajar"
              >
                <mat-icon>arrow_downward</mat-icon>
              </button>
              <button
                mat-icon-button
                (click)="cambiar(ocultarW(w.clave))"
                [attr.aria-label]="'Ocultar ' + w.titulo"
                matTooltip="Ocultar"
              >
                <mat-icon>visibility_off</mat-icon>
              </button>
            </div>
          </div>
        } @empty {
          <p class="sub">Todos los widgets están ocultos.</p>
        }
      </section>
      @if (ocultos().length > 0) {
        <h2>Ocultos</h2>
        <div class="ocultos">
          @for (w of ocultos(); track w.clave) {
            <button mat-stroked-button (click)="cambiar(mostrarW(w.clave))">
              <mat-icon>visibility</mat-icon> {{ w.titulo }}
            </button>
          }
        </div>
      }
    } @else {
      <section
        class="tablero"
        aria-label="Tablero"
        cdkDropList
        cdkDropListOrientation="mixed"
        (cdkDropListDropped)="soltar($event)"
      >
        @for (w of visibles(); track w.clave) {
          <erp-tarjeta-widget
            cdkDrag
            [widget]="w"
            [version]="version()"
            [movible]="true"
            [class]="'ancho-' + w.ancho"
            (contraer)="cambiar(contraerW(w.clave))"
            (ocultar)="cambiar(ocultarW(w.clave))"
          >
            <div class="ficha-placeholder" *cdkDragPlaceholder [class]="'ancho-' + w.ancho"></div>
          </erp-tarjeta-widget>
        }
      </section>

      @if (ocultos().length > 0) {
        <p class="sub ocultos-nota">
          {{ ocultos().length }} {{ ocultos().length === 1 ? 'widget oculto' : 'widgets ocultos' }}
          ·
          <button mat-button (click)="editando.set(true)">Personalizar</button>
        </p>
      }
      @if (cargado() && widgets().length === 0 && !error()) {
        <p class="sub">Su usuario no tiene permisos sobre los indicadores del tablero.</p>
      }
    }
  `,
  styles: `
    .cabecera {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 1rem;
      margin-bottom: 1rem;
    }
    .acciones {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .guardado {
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    h1 {
      margin: 0 0 0.25rem;
      font-size: 1.5rem;
    }
    h2 {
      margin: 2rem 0 0.75rem;
      font-size: 1.05rem;
    }
    .sub {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .ayuda {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0 0 1rem;
      padding: 0.6rem 0.9rem;
      border-radius: var(--mat-sys-corner-medium);
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .tablero {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 1rem;
      align-items: start;
    }
    .ancho-1 {
      grid-column: span 1;
    }
    .ancho-2 {
      grid-column: span 2;
    }
    .ancho-3 {
      grid-column: 1 / -1;
    }
    @media (max-width: 1100px) {
      .tablero {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .ancho-2 {
        grid-column: 1 / -1;
      }
    }
    @media (max-width: 700px) {
      .tablero {
        grid-template-columns: minmax(0, 1fr);
      }
      .ancho-1 {
        grid-column: 1 / -1;
      }
    }
    .ficha {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      min-height: 5rem;
      padding: 0.75rem;
      border-radius: var(--mat-sys-corner-large);
      background: var(--mat-sys-surface);
      border: 1px dashed var(--mat-sys-outline);
      border-left: 5px solid var(--color-area, var(--mat-sys-primary));
      min-width: 0;
    }
    erp-tarjeta-widget.cdk-drag-preview {
      box-shadow: var(--mat-sys-level4);
      opacity: 0.95;
    }
    erp-tarjeta-widget.cdk-drag-animating,
    .tablero.cdk-drop-list-dragging erp-tarjeta-widget:not(.cdk-drag-placeholder) {
      transition: transform 200ms cubic-bezier(0, 0, 0.2, 1);
    }
    .tamano {
      --mat-button-toggle-height: 28px;
      font-size: 0.75rem;
      margin-right: 0.25rem;
      align-self: center;
    }
    .ficha.cdk-drag-preview {
      box-shadow: var(--mat-sys-level3);
      border-style: solid;
    }
    .ficha.cdk-drag-animating,
    .tablero.cdk-drop-list-dragging .ficha:not(.cdk-drag-placeholder) {
      transition: transform 200ms cubic-bezier(0, 0, 0.2, 1);
    }
    .ficha-placeholder {
      min-height: 5rem;
      border-radius: var(--mat-sys-corner-large);
      background: color-mix(in srgb, var(--mat-sys-primary) 10%, transparent);
      border: 2px dashed var(--mat-sys-primary);
    }
    .asa {
      cursor: grab;
      color: var(--mat-sys-on-surface-variant);
      flex: none;
    }
    .ficha-texto {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
    }
    .ficha-texto strong {
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
    .ficha-texto strong mat-icon {
      color: var(--color-area, var(--mat-sys-primary));
    }
    .ficha-texto span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
      overflow: hidden;
      text-overflow: ellipsis;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
    }
    .muestras {
      display: flex;
      flex-wrap: wrap;
      gap: 0.3rem;
      margin-top: 0.35rem;
    }
    .muestra {
      display: grid;
      place-items: center;
      width: 1.4rem;
      height: 1.4rem;
      padding: 0;
      border-radius: 50%;
      border: 2px solid var(--mat-sys-surface);
      box-shadow: 0 0 0 1px var(--mat-sys-outline-variant);
      color: #fff;
      cursor: pointer;
    }
    .muestra.elegida {
      box-shadow: 0 0 0 2px var(--mat-sys-on-surface);
    }
    .muestra:focus-visible {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: 2px;
    }
    .muestra mat-icon {
      font-size: 0.9rem;
      width: 0.9rem;
      height: 0.9rem;
    }
    .ficha-botones {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      flex: none;
    }
    .ocultos {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .ocultos-nota {
      margin-top: 1rem;
    }
  `,
})
export class Inicio implements OnInit {
  protected readonly sesion = inject(SesionService);
  private readonly api = inject(TableroApi);
  private readonly destroyRef = inject(DestroyRef);

  /** Todos los widgets permitidos: visibles en su orden y después los ocultos. */
  protected readonly widgets = signal<WidgetCatalogo[]>([]);
  protected readonly visibles = computed(() => this.widgets().filter((w) => !w.oculto));
  protected readonly ocultos = computed(() => this.widgets().filter((w) => w.oculto));
  protected readonly cargado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly version = signal(0);
  protected readonly editando = signal(false);
  protected readonly guardado = signal<EstadoGuardado>('listo');
  protected readonly textoGuardado = computed(
    () =>
      ({
        listo: '',
        pendiente: 'Cambios sin guardar…',
        guardando: 'Guardando…',
        guardado: 'Guardado',
        error: 'No se pudo guardar',
      })[this.guardado()],
  );
  private readonly ultimaActualizacion = signal(new Date());
  protected readonly actualizado = computed(() =>
    this.ultimaActualizacion().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
  );
  protected readonly hoy = new Date().toLocaleDateString('es-CO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  private temporizadorGuardar: ReturnType<typeof setTimeout> | null = null;

  async ngOnInit(): Promise<void> {
    const temporizador = setInterval(() => {
      if (document.visibilityState === 'visible' && !this.editando()) this.actualizar();
    }, ACTUALIZAR_CADA_MS);
    this.destroyRef.onDestroy(() => {
      clearInterval(temporizador);
      // Si sale de la página con un cambio pendiente, se guarda de una vez.
      if (this.temporizadorGuardar) void this.guardar();
    });
    try {
      this.widgets.set((await this.api.catalogo()).widgets);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargado.set(true);
    }
  }

  protected actualizar(): void {
    this.version.update((v) => v + 1);
    this.ultimaActualizacion.set(new Date());
  }

  protected soltar(evento: CdkDragDrop<unknown>): void {
    this.mover(evento.previousIndex, evento.currentIndex);
  }

  protected mover(desde: number, hasta: number): void {
    this.cambiar(moverVisible(this.widgets(), desde, hasta));
  }

  protected readonly ocultarW = (clave: ClaveWidget) => ocultar(this.widgets(), clave);
  protected readonly mostrarW = (clave: ClaveWidget) => mostrar(this.widgets(), clave);
  protected readonly contraerW = (clave: ClaveWidget) => alternarContraido(this.widgets(), clave);
  protected readonly contraerTodosW = (c: boolean) => contraerTodos(this.widgets(), c);
  protected readonly anchoW = (clave: ClaveWidget, ancho: 1 | 2 | 3) =>
    cambiarAncho(this.widgets(), clave, ancho);
  protected readonly colorW = (clave: ClaveWidget, color: ColorTablero) =>
    cambiarColor(this.widgets(), clave, color);
  protected readonly colores = COLORES;
  protected readonly paleta = PALETA;
  protected readonly colorDe = colorDe;
  protected readonly hexDe = hexDe;
  protected readonly todosContraidos = computed(
    () => this.visibles().length > 0 && this.visibles().every((w) => w.contraido),
  );

  /** Aplica el cambio en pantalla de una vez y lo guarda poco después. */
  protected cambiar(widgets: WidgetCatalogo[]): void {
    if (widgets === this.widgets()) return;
    this.widgets.set(widgets);
    this.guardado.set('pendiente');
    if (this.temporizadorGuardar) clearTimeout(this.temporizadorGuardar);
    this.temporizadorGuardar = setTimeout(() => void this.guardar(), GUARDAR_TRAS_MS);
  }

  private async guardar(): Promise<void> {
    if (this.temporizadorGuardar) clearTimeout(this.temporizadorGuardar);
    this.temporizadorGuardar = null;
    this.guardado.set('guardando');
    try {
      await this.api.guardarPreferencias(aPreferencias(this.widgets()));
      // Si hubo otro cambio mientras se guardaba, su propio guardado actualiza el estado.
      if (!this.temporizadorGuardar) this.marcarGuardado();
    } catch (e) {
      this.guardado.set('error');
      this.error.set(`No se pudo guardar el orden del tablero: ${mensajeDeError(e)}`);
    }
  }

  protected async restablecer(): Promise<void> {
    if (this.temporizadorGuardar) clearTimeout(this.temporizadorGuardar);
    this.temporizadorGuardar = null;
    this.guardado.set('guardando');
    try {
      this.widgets.set(await this.api.restablecerPreferencias());
      this.marcarGuardado();
      this.error.set(null);
    } catch (e) {
      this.guardado.set('error');
      this.error.set(`No se pudo restablecer el tablero: ${mensajeDeError(e)}`);
    }
  }

  /** "Guardado" se ve un momento y se va solo. */
  private marcarGuardado(): void {
    this.guardado.set('guardado');
    setTimeout(() => {
      if (this.guardado() === 'guardado') this.guardado.set('listo');
    }, 2500);
  }

  protected async terminar(): Promise<void> {
    if (this.temporizadorGuardar) await this.guardar();
    this.editando.set(false);
    this.guardado.set('listo');
  }
}
