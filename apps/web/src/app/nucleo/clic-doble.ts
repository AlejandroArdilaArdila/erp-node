import { DestroyRef, Directive, inject, input, output } from '@angular/core';
import { ESPERA_DOBLE_CLIC_MS } from './grilla/clic-fila';

/**
 * Lo mismo que ClicFila para listas que no son grillas (tarjetas, árboles): un clic → `clicSimple`
 * (abrir en el panel), doble clic → `urlDobleClic` en una pestaña independiente.
 *
 *   <button [urlDobleClic]="'/v/grupos/' + g.id" (clicSimple)="abrir(g.id)">
 */
@Directive({
  selector: '[urlDobleClic]',
  host: { '(click)': 'clic()', '(dblclick)': 'doble()' },
})
export class ClicDoble {
  readonly urlDobleClic = input.required<string | null>();
  readonly clicSimple = output<void>();
  private pendiente: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancelar());
  }

  protected clic(): void {
    this.cancelar();
    this.pendiente = setTimeout(() => {
      this.pendiente = null;
      this.clicSimple.emit();
    }, ESPERA_DOBLE_CLIC_MS);
  }

  protected doble(): void {
    this.cancelar();
    const url = this.urlDobleClic();
    if (url) window.open(url, '_blank', 'noopener');
    else this.clicSimple.emit();
  }

  private cancelar(): void {
    if (this.pendiente) clearTimeout(this.pendiente);
    this.pendiente = null;
  }
}
