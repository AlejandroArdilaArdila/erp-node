import { DestroyRef, Directive, ElementRef, inject, input } from '@angular/core';
import { activar } from './atajos-logica';
import { AtajosService } from './atajos.service';

/**
 * Atajo de teclado de un elemento: al tocar Shift aparece la letra junto a él y al presionarla se
 * hace clic (botones, enlaces) o se pone el foco (campos de texto).
 *
 *   <button mat-flat-button erpAtajo="N" (click)="nuevo()">Nuevo tercero</button>
 *   <input erpAtajo="B" erpAtajoEtiqueta="Buscar" … />
 */
@Directive({ selector: '[erpAtajo]' })
export class Atajo {
  readonly tecla = input.required<string>({ alias: 'erpAtajo' });
  /** Texto en la lista de atajos; sin él, el aria-label o el texto del elemento. */
  readonly etiqueta = input('', { alias: 'erpAtajoEtiqueta' });

  constructor() {
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const quitar = inject(AtajosService).registrar({
      tecla: () => this.tecla(),
      etiqueta: () => this.etiqueta(),
      elemento: () => el,
      ejecutar: () => activar(el),
    });
    inject(DestroyRef).onDestroy(quitar);
  }
}
