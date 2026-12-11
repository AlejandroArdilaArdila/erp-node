import { DestroyRef, Directive, ElementRef, inject, input, output } from '@angular/core';
import {
  GridComponent,
  type RecordClickEventArgs,
  type RecordDoubleClickEventArgs,
} from '@syncfusion/ej2-angular-grids';

/** Clic o tecla dentro de un control de la fila (un campo editable): no abre el elemento. */
const enControl = (t: EventTarget | null | undefined): boolean =>
  !!(t as HTMLElement | null)?.closest?.(
    'input, textarea, select, button, a[href], .e-checkbox-wrapper, .e-gridchkbox',
  );

/** Espera tras un clic antes de abrir el panel (si llega el segundo clic, es doble clic). */
export const ESPERA_DOBLE_CLIC_MS = 250;

/**
 * Clic en una fila de una grilla: un clic abre el elemento en el panel lateral (`clicFila`);
 * doble clic lo abre en una pestaña independiente (`urlFila(fila)`, la ventana /v/<módulo>/:id).
 * El clic se aplaza un instante para no abrir el panel cuando en realidad es un doble clic.
 * Con teclado: Enter en una fila equivale al clic y Ctrl+Enter al doble clic.
 *
 *   <ejs-grid … [urlFila]="urlFila" (clicFila)="seleccionar($event)">
 */
@Directive({ selector: 'ejs-grid[urlFila]' })
export class ClicFila {
  private readonly grilla = inject(GridComponent);
  /** URL de la ventana del elemento de la fila (null: no tiene ventana propia). */
  readonly urlFila = input.required<(fila: never) => string | null>();
  readonly clicFila = output<RecordClickEventArgs>();
  private pendiente: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const clic = this.grilla.recordClick.subscribe((e: RecordClickEventArgs) => {
      this.cancelar();
      if (enControl(e.target)) return;
      this.pendiente = setTimeout(() => {
        this.pendiente = null;
        this.clicFila.emit(e);
      }, ESPERA_DOBLE_CLIC_MS);
    });
    const doble = this.grilla.recordDoubleClick.subscribe((e: RecordDoubleClickEventArgs) => {
      this.cancelar();
      if (enControl(e.target)) return;
      const url = e.rowData ? this.urlFila()(e.rowData as never) : null;
      if (url) window.open(url, '_blank', 'noopener');
      else if (e.rowData) this.clicFila.emit({ rowData: e.rowData } as RecordClickEventArgs);
    });
    // Enter en una fila (con el foco en la grilla): la abre como el clic; Ctrl+Enter, como el doble
    // clic. Fase de captura porque Syncfusion usa Enter para bajar a la fila siguiente.
    const elemento = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const teclado = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.altKey || e.shiftKey || e.metaKey || enControl(e.target)) return;
      const celda = (e.target as HTMLElement).closest?.('td.e-rowcell');
      if (!celda || !elemento.contains(celda)) return;
      const fila = this.grilla.getRowInfo(celda).rowData;
      if (!fila) return;
      e.preventDefault();
      e.stopPropagation();
      this.cancelar();
      if (e.ctrlKey) {
        const url = this.urlFila()(fila as never);
        if (url) window.open(url, '_blank', 'noopener');
        else this.clicFila.emit({ rowData: fila } as RecordClickEventArgs);
      } else {
        this.clicFila.emit({ rowData: fila } as RecordClickEventArgs);
      }
    };
    elemento.addEventListener('keydown', teclado, true);
    inject(DestroyRef).onDestroy(() => {
      elemento.removeEventListener('keydown', teclado, true);
      this.cancelar();
      clic.unsubscribe();
      doble.unsubscribe();
    });
  }

  private cancelar(): void {
    if (this.pendiente) clearTimeout(this.pendiente);
    this.pendiente = null;
  }
}
