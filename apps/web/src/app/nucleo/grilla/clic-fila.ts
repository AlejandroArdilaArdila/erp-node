import { DestroyRef, Directive, inject, input, output } from '@angular/core';
import {
  GridComponent,
  type RecordClickEventArgs,
  type RecordDoubleClickEventArgs,
} from '@syncfusion/ej2-angular-grids';

/** Espera tras un clic antes de abrir el panel (si llega el segundo clic, es doble clic). */
export const ESPERA_DOBLE_CLIC_MS = 250;

/**
 * Clic en una fila de una grilla: un clic abre el elemento en el panel lateral (`clicFila`);
 * doble clic lo abre en una pestaña independiente (`urlFila(fila)`, la ventana /v/<módulo>/:id).
 * El clic se aplaza un instante para no abrir el panel cuando en realidad es un doble clic.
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
      this.pendiente = setTimeout(() => {
        this.pendiente = null;
        this.clicFila.emit(e);
      }, ESPERA_DOBLE_CLIC_MS);
    });
    const doble = this.grilla.recordDoubleClick.subscribe((e: RecordDoubleClickEventArgs) => {
      this.cancelar();
      const url = e.rowData ? this.urlFila()(e.rowData as never) : null;
      if (url) window.open(url, '_blank', 'noopener');
      else if (e.rowData) this.clicFila.emit({ rowData: e.rowData } as RecordClickEventArgs);
    });
    inject(DestroyRef).onDestroy(() => {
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
