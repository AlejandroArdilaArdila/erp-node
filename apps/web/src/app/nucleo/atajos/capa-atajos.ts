import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { AtajosService, TECLAS_GRILLA } from './atajos.service';

/**
 * Lo que se ve al tocar Shift: una etiqueta con la letra sobre cada acción y, abajo a la derecha, la
 * lista de todas las acciones disponibles. Va una sola vez, en la raíz de la aplicación.
 */
@Component({
  selector: 'erp-capa-atajos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (atajos.activo()) {
      @for (a of filtrados(); track a.tecla) {
        <span class="etiqueta" [style.top.px]="a.arriba" [style.left.px]="a.izquierda"
          ><span class="escrito">{{ atajos.prefijo() }}</span>{{
            a.tecla.slice(atajos.prefijo().length)
          }}</span
        >
      }
      <aside class="lista" role="dialog" aria-label="Atajos de teclado">
        <header>Atajos de teclado <span>Esc o Shift para cerrar</span></header>
        @if (filtrados().length === 0 && !atajos.conGrilla()) {
          <p class="vacio">No hay atajos en esta pantalla.</p>
        }
        <ul>
          @for (a of filtrados(); track a.tecla) {
            <li>
              <!-- mousedown: el clic normal llega tarde, la capa se cierra al bajar el botón. -->
              <button type="button" (mousedown)="$event.stopPropagation(); atajos.ejecutar(a)">
                <kbd>{{ a.tecla }}</kbd> {{ a.etiqueta }}
              </button>
            </li>
          }
          @if (atajos.conGrilla() && !atajos.prefijo()) {
            @for (t of teclasGrilla; track t.teclas) {
              <li class="general">
                <kbd>{{ t.teclas }}</kbd> {{ t.etiqueta }}
              </li>
            }
          }
        </ul>
      </aside>
    }
  `,
  styles: `
    .etiqueta {
      position: fixed;
      z-index: 100001;
      min-width: 18px;
      padding: 1px 5px;
      background: #202124;
      color: #fff;
      border: 1px solid #fff;
      font: 700 12px/16px monospace;
      text-align: center;
      pointer-events: none;
      box-shadow: 0 1px 3px rgb(0 0 0 / 40%);
    }
    .escrito {
      opacity: 0.45;
    }
    .lista {
      position: fixed;
      z-index: 100000;
      right: 12px;
      bottom: 12px;
      width: min(360px, 90vw);
      max-height: 70vh;
      overflow: auto;
      /* Fondo transparente: la lista no tapa lo que hay detrás. El halo del color de la
         superficie mantiene el texto legible sobre cualquier contenido. */
      background: transparent;
      color: var(--mat-sys-on-surface, #202124);
      border: 1px solid var(--mat-sys-outline-variant, #ccc);
      font-size: 0.85rem;
      font-weight: 600;
      --halo: var(--mat-sys-surface, #fff);
      text-shadow:
        0 0 2px var(--halo),
        0 0 3px var(--halo),
        0 0 4px var(--halo);
    }
    header {
      display: flex;
      justify-content: space-between;
      gap: 0.5rem;
      padding: 0.5rem 0.75rem;
      font-weight: 600;
      border-bottom: 1px solid var(--mat-sys-outline-variant, #ccc);
    }
    header span {
      font-weight: 400;
      opacity: 0.7;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0.25rem 0;
    }
    li button,
    li.general {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      width: 100%;
      padding: 0.3rem 0.75rem;
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      text-align: left;
    }
    li button {
      cursor: pointer;
    }
    li button:hover {
      background: color-mix(in srgb, currentColor 8%, transparent);
    }
    li.general {
      opacity: 0.75;
    }
    kbd {
      text-shadow: none;
      min-width: 22px;
      padding: 0 5px;
      background: #202124;
      color: #fff;
      font: 700 12px/18px monospace;
      text-align: center;
      white-space: nowrap;
    }
    .vacio {
      margin: 0.5rem 0.75rem;
      opacity: 0.7;
    }
  `,
})
export class CapaAtajos {
  protected readonly atajos = inject(AtajosService);
  protected readonly teclasGrilla = TECLAS_GRILLA;
  /** Con la primera letra de un código de dos ya tecleada, solo los que empiezan por ella. */
  protected readonly filtrados = computed(() => {
    const p = this.atajos.prefijo();
    return this.atajos.visibles().filter((a) => a.tecla.startsWith(p));
  });
}
