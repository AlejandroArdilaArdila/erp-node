import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { GridComponent } from '@syncfusion/ej2-angular-grids';
import type { Subscription } from 'rxjs';
import { Atajo } from '../../nucleo/atajos/atajo';
import type { DocumentoMasivo } from './envio-masivo';

/**
 * «Enviar por correo» de un listado (CO5): cuenta las filas elegidas con las casillas de la grilla
 * y entrega sus documentos para el panel `erp-envio-masivo`. Va en la barra de la grilla:
 *
 *   <erp-barra-grilla …>
 *     <erp-boton-envio-masivo [grilla]="grilla" nombre="recibos" (abrir)="masivo.set($event)" />
 *   </erp-barra-grilla>
 *
 * La grilla lleva `[selectionSettings]="{ type: 'Multiple', checkboxOnly: true, persistSelection: true }"`,
 * una columna `type="checkbox"` y la columna `id` con `[isPrimaryKey]="true"`.
 */
@Component({
  selector: 'erp-boton-envio-masivo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Atajo, MatButtonModule, MatIconModule, MatTooltipModule],
  template: `
    @if (elegidos() > 0) {
      <span class="seleccion">Elegidos: {{ elegidos() }}</span>
    }
    <button
      mat-button
      type="button"
      erpAtajo="M"
      [disabled]="elegidos() === 0"
      (click)="enviar()"
      matTooltip="Envía por correo lo elegido con las casillas: cada documento a su destinatario"
    >
      <mat-icon>forward_to_inbox</mat-icon> Enviar por correo
    </button>
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
    }
    .seleccion {
      margin-right: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
  `,
})
export class BotonEnvioMasivo {
  readonly grilla = input<GridComponent | undefined>();
  /** Cómo se llaman en plural: «recibos de caja», «egresos»… */
  readonly nombre = input('documentos');
  /** Campo con la referencia que se muestra en el avance. */
  readonly campoRef = input('ref');
  readonly abrir = output<DocumentoMasivo[]>();

  protected readonly elegidos = signal(0);
  private suscripciones: Subscription[] = [];

  constructor() {
    effect(() => {
      const g = this.grilla();
      this.soltar();
      if (!g) return;
      const contar = () => this.elegidos.set(g.getSelectedRecords().length);
      this.suscripciones = [
        g.rowSelected.subscribe(contar),
        g.rowDeselected.subscribe(contar),
        g.dataBound.subscribe(contar),
      ];
      contar();
    });
    inject(DestroyRef).onDestroy(() => this.soltar());
  }

  private soltar(): void {
    for (const s of this.suscripciones) s.unsubscribe();
    this.suscripciones = [];
  }

  protected enviar(): void {
    const filas = (this.grilla()?.getSelectedRecords() ?? []) as Array<Record<string, unknown>>;
    const ref = this.campoRef();
    const docs = filas
      .map((f) => ({ id: Number(f['id']), ref: String(f[ref] ?? f['id']) }))
      .filter((d) => Number.isInteger(d.id) && d.id > 0);
    if (docs.length) this.abrir.emit(docs);
  }
}
