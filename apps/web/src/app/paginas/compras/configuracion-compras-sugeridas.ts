import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatRadioModule } from '@angular/material/radio';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { Atajo } from '../../nucleo/atajos/atajo';
import type { OpcionesComprasSugeridas } from './compras-sugeridas-api';

export interface ConfiguracionGrilla {
  fuente: string;
  negociadoConIva: boolean;
}

/**
 * Configuración de la grilla de Compras sugeridas (los diálogos "Precio de compra a usar" y el
 * engranaje del precio negociado de integros): aplica para todos los usuarios de la empresa.
 * Devuelve solo lo que cambió. Teclas: C guarda (también Ctrl+S).
 */
@Component({
  selector: 'erp-configuracion-compras-sugeridas',
  imports: [Atajo, FormsModule, MatButtonModule, MatDialogModule, MatRadioModule, MatSlideToggleModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'teclado($event)' },
  template: `
    <h2 mat-dialog-title>Configuración de compras sugeridas</h2>
    <mat-dialog-content>
      <p class="ayuda">Aplica para todos los usuarios de la empresa.</p>
      <h4>Precio de compra a usar</h4>
      <mat-radio-group class="fuentes" [(ngModel)]="fuente" aria-label="Precio de compra">
        @for (o of d.fuentes; track o.codigo) {
          <mat-radio-button [value]="o.codigo">
            <strong>{{ o.etiqueta }}</strong>
            <span class="descripcion">{{ o.descripcion }}</span>
          </mat-radio-button>
        }
      </mat-radio-group>
      <h4>Precio negociado</h4>
      <mat-slide-toggle [(ngModel)]="negociadoConIva">
        Se escribe con IVA incluido
      </mat-slide-toggle>
      @if (negociadoConIva !== d.negociadoConIva) {
        <p class="aviso">Al cambiarlo se borran los precios negociados que ya escribió.</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button erpAtajo="C" erpAtajoEtiqueta="Guardar la configuración" (click)="guardar()">
        Guardar
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .ayuda {
      margin-top: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .fuentes {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .descripcion {
      display: block;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
      white-space: normal;
    }
    .aviso {
      color: #7a4a00;
    }
  `,
})
export class ConfiguracionComprasSugeridas {
  protected readonly d = inject<
    Pick<OpcionesComprasSugeridas, 'fuentes' | 'negociadoConIva'> & { fuente: string }
  >(MAT_DIALOG_DATA);
  private readonly ref = inject(
    MatDialogRef<ConfiguracionComprasSugeridas, Partial<ConfiguracionGrilla>>,
  );
  protected fuente = this.d.fuente;
  protected negociadoConIva = this.d.negociadoConIva;

  protected teclado(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      this.guardar();
    }
  }

  protected guardar(): void {
    const cambios: Partial<ConfiguracionGrilla> = {};
    if (this.fuente !== this.d.fuente) cambios.fuente = this.fuente;
    if (this.negociadoConIva !== this.d.negociadoConIva) {
      cambios.negociadoConIva = this.negociadoConIva;
    }
    this.ref.close(cambios);
  }
}
