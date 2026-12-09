import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  effect,
  inject,
  Injectable,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { type PestanaTitulo, PestanasTitulo } from './pestanas-titulo';

export type LadoPanel = 'derecha' | 'izquierda';

const CLAVE = 'erp.panel-lateral';

/** Clase de los diálogos (MatDialog) mostrados como panel lateral: ver styles.scss. */
export const PANEL_DIALOGO = 'erp-dialogo-panel';

/**
 * Preferencias del panel de fichas de ESTE navegador (lado y maximizado): son de comodidad, no
 * datos del negocio, así que van en localStorage (sin tokens ni datos sensibles, ver README).
 */
@Injectable({ providedIn: 'root' })
export class PreferenciasPanel {
  readonly lado = signal<LadoPanel>('derecha');
  readonly maximizado = signal(false);

  constructor() {
    // Los diálogos (fuera de esta vista, en el overlay) se ubican al mismo lado con esta clase.
    const raiz = inject(DOCUMENT).documentElement;
    effect(() => raiz.classList.toggle('paneles-izquierda', this.lado() === 'izquierda'));
    try {
      const p = JSON.parse(localStorage.getItem(CLAVE) ?? '{}') as {
        lado?: unknown;
        maximizado?: unknown;
      };
      if (p.lado === 'izquierda') this.lado.set('izquierda');
      if (p.maximizado === true) this.maximizado.set(true);
    } catch {
      // Sin almacenamiento (modo privado, bloqueado): valores por defecto.
    }
  }

  alternarLado(): void {
    this.lado.update((l) => (l === 'derecha' ? 'izquierda' : 'derecha'));
    this.guardar();
  }

  alternarMaximizado(): void {
    this.maximizado.update((m) => !m);
    this.guardar();
  }

  private guardar(): void {
    try {
      localStorage.setItem(
        CLAVE,
        JSON.stringify({ lado: this.lado(), maximizado: this.maximizado() }),
      );
    } catch {
      // Sin almacenamiento: la preferencia dura hasta recargar.
    }
  }
}

/**
 * Panel flotante para las fichas (usuarios, terceros, productos…): se abre desde la derecha sobre
 * el listado, sin perderlo de vista. Botones: pasar al otro lado, maximizar, abrir en una ventana
 * nueva (`urlVentana`, la misma ficha sin el menú) y cerrar (también con Esc). En pantallas
 * angostas ocupa todo el ancho.
 *
 *   <erp-panel-lateral titulo="Ana Gómez" subtitulo="Usuario" urlVentana="/v/usuarios/5"
 *                      (cerrar)="cerrarFicha()">
 *     <erp-ficha-usuario … />
 *   </erp-panel-lateral>
 *
 * Se muestra mientras está en la plantilla (envolverlo en @if).
 */
@Component({
  selector: 'erp-panel-lateral',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule, PestanasTitulo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.izquierda]': 'prefs.lado() === "izquierda"',
    '[class.maximizado]': 'prefs.maximizado()',
    '(document:keydown.escape)': 'escape($event)',
  },
  template: `
    <div class="fondo" (click)="cerrar.emit()" aria-hidden="true"></div>
    <section
      #panel
      class="panel"
      role="dialog"
      aria-modal="false"
      [attr.aria-label]="titulo()"
      tabindex="-1"
    >
      <header>
        <div class="titulos">
          @if (subtitulo()) {
            <span class="subtitulo">{{ subtitulo() }}</span>
          }
          @if (pestanas().length > 0) {
            <erp-pestanas-titulo
              [titulo]="titulo()"
              [pestanas]="pestanas()"
              [activa]="pestanaActiva()"
              (elegir)="elegirPestana.emit($event)"
              (cerrarPestana)="cerrarPestana.emit($event)"
            />
          } @else {
            <h2>{{ titulo() }}</h2>
          }
        </div>
        <div class="botones">
          <button
            mat-icon-button
            (click)="prefs.alternarLado()"
            [matTooltip]="
              prefs.lado() === 'derecha' ? 'Pasar a la izquierda' : 'Pasar a la derecha'
            "
            [attr.aria-label]="
              prefs.lado() === 'derecha' ? 'Pasar a la izquierda' : 'Pasar a la derecha'
            "
          >
            <mat-icon>{{ prefs.lado() === 'derecha' ? 'dock_to_right' : 'dock_to_left' }}</mat-icon>
          </button>
          <button
            mat-icon-button
            (click)="prefs.alternarMaximizado()"
            [matTooltip]="prefs.maximizado() ? 'Restaurar tamaño' : 'Maximizar'"
            [attr.aria-label]="prefs.maximizado() ? 'Restaurar tamaño' : 'Maximizar'"
          >
            <mat-icon>{{ prefs.maximizado() ? 'close_fullscreen' : 'open_in_full' }}</mat-icon>
          </button>
          @if (urlVentana()) {
            <button
              mat-icon-button
              (click)="abrirVentana()"
              matTooltip="Abrir en una ventana nueva"
              aria-label="Abrir en una ventana nueva"
            >
              <mat-icon>open_in_new</mat-icon>
            </button>
          }
          <button
            mat-icon-button
            (click)="cerrar.emit()"
            matTooltip="Cerrar (Esc)"
            aria-label="Cerrar"
          >
            <mat-icon>close</mat-icon>
          </button>
        </div>
      </header>
      <div class="contenido">
        <ng-content />
      </div>
    </section>
  `,
  styles: `
    :host {
      /* Al menos 800 px; en pantallas grandes, la mitad; en angostas, todo el ancho. */
      --ancho-panel: min(max(800px, 50vw), 100%);
      position: fixed;
      /* Debajo de la barra y a la derecha del menú (el menú queda encima del contenido): maximizado
         o a la izquierda, el panel no queda tapado. */
      inset: var(--alto-barra, 64px) 0 0 var(--ancho-menu, 0px);
      z-index: 20;
      pointer-events: none;
    }
    .fondo {
      position: absolute;
      inset: 0;
      background: color-mix(in srgb, var(--mat-sys-scrim) 18%, transparent);
      pointer-events: auto;
      animation: aparecer 150ms ease-out;
    }
    .panel {
      position: absolute;
      top: 0;
      bottom: 0;
      right: 0;
      width: var(--ancho-panel);
      display: flex;
      flex-direction: column;
      background: var(--mat-sys-surface);
      border-left: 1px solid var(--mat-sys-outline-variant);
      box-shadow: var(--mat-sys-level4);
      pointer-events: auto;
      outline: none;
      animation: entrar-derecha 200ms cubic-bezier(0.2, 0, 0, 1);
      transition: width 200ms cubic-bezier(0.2, 0, 0, 1);
    }
    :host(.izquierda) .panel {
      right: auto;
      left: 0;
      border-left: 0;
      border-right: 1px solid var(--mat-sys-outline-variant);
      animation-name: entrar-izquierda;
    }
    :host(.maximizado) .panel {
      width: 100%;
    }
    header {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.5rem 0.5rem 0.5rem 1.25rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .titulos {
      flex: 1;
      min-width: 0;
    }
    .subtitulo {
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    h2 {
      margin: 0;
      font-size: 1.15rem;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .botones {
      display: flex;
      color: var(--mat-sys-on-surface-variant);
    }
    .contenido {
      flex: 1;
      overflow: auto;
      padding: 1rem 1.25rem 1.5rem;
    }
    :host(.maximizado) .contenido {
      padding-inline: 1.25rem;
    }
    @keyframes entrar-derecha {
      from {
        transform: translateX(100%);
      }
    }
    @keyframes entrar-izquierda {
      from {
        transform: translateX(-100%);
      }
    }
    @keyframes aparecer {
      from {
        opacity: 0;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .panel,
      .fondo {
        animation: none;
        transition: none;
      }
    }
  `,
})
export class PanelLateral {
  readonly titulo = input.required<string>();
  readonly subtitulo = input<string>('');
  /** Ruta de la ficha sola (sin menú) para "Abrir en una ventana nueva"; sin ella no se ofrece. */
  readonly urlVentana = input<string | null>(null);
  readonly cerrar = output<void>();
  /**
   * Pestañas junto al título (p. ej. la nota crédito de la factura): con alguna, el título es la
   * pestaña principal (`null`).
   */
  readonly pestanas = input<PestanaTitulo[]>([]);
  readonly pestanaActiva = input<string | null>(null);
  readonly elegirPestana = output<string | null>();
  readonly cerrarPestana = output<string>();

  protected readonly prefs = inject(PreferenciasPanel);
  private readonly doc = inject(DOCUMENT);
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');

  /**
   * Esc cierra el panel, salvo si ya lo atendió otro (un formulario adentro que cancela, un
   * selector abierto) o si hay un diálogo encima: ese se cierra primero.
   */
  protected escape(e: Event): void {
    if (e.defaultPrevented) return;
    if (this.doc.querySelector('.cdk-overlay-container .mat-mdc-dialog-container')) return;
    this.cerrar.emit();
  }

  constructor() {
    // Al abrir, el foco pasa al panel (lectores de pantalla y teclado empiezan ahí). Al cerrar
    // vuelve adonde estaba (la fila de la grilla que se abrió con Enter), para seguir con el teclado.
    const anterior = document.activeElement as HTMLElement | null;
    effect(() => this.panel().nativeElement.focus({ preventScroll: true }));
    inject(DestroyRef).onDestroy(() => {
      if (anterior?.isConnected && anterior !== document.body) {
        setTimeout(() => anterior.focus({ preventScroll: true }));
      }
    });
  }

  protected abrirVentana(): void {
    const url = this.urlVentana();
    if (url) window.open(url, '_blank', 'noopener');
  }
}
