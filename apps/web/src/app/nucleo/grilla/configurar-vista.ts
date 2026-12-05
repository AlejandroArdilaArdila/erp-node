import {
  CdkDrag,
  CdkDragHandle,
  type CdkDragDrop,
  CdkDropList,
  moveItemInArray,
} from '@angular/cdk/drag-drop';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { ColumnaGuardada } from './grillas-api';
import type { VistaGrilla } from './vista-grilla';

type Fila = ColumnaGuardada & { titulo: string };

/**
 * Ventana "Vista de la grilla": por cada columna, visible o no, fijarla a la izquierda o a la
 * derecha, y el orden (arrastrando). Aplica para el usuario; un administrador también la guarda
 * como predeterminada para todos.
 */
@Component({
  selector: 'erp-configurar-vista',
  imports: [
    CdkDrag,
    CdkDragHandle,
    CdkDropList,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatDialogModule,
    MatIconModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Vista de la grilla</h2>
    <mat-dialog-content>
      <p class="ayuda">
        Arrastre para cambiar el orden. Las columnas fijas quedan siempre a la vista al desplazarse
        a los lados.
      </p>
      <div class="encabezado">
        <span></span>
        <span>Columna</span>
        <span>Visible</span>
        <span>Fijar</span>
      </div>
      <ul cdkDropList (cdkDropListDropped)="mover($event)" class="lista">
        @for (c of columnas(); track c.campo) {
          <li cdkDrag cdkDragLockAxis="y" [class.oculta]="!c.visible">
            <mat-icon cdkDragHandle class="asa" aria-label="Arrastrar para mover"
              >drag_indicator</mat-icon
            >
            <span class="titulo">{{ c.titulo }}</span>
            <mat-checkbox
              [checked]="c.visible"
              (change)="cambiar(c.campo, { visible: $event.checked })"
              [disabled]="c.visible && visibles() === 1"
              [attr.aria-label]="'Mostrar ' + c.titulo"
            />
            <mat-button-toggle-group
              [value]="c.fijar ?? 'no'"
              (change)="cambiar(c.campo, { fijar: $event.value === 'no' ? null : $event.value })"
              hideSingleSelectionIndicator
              [attr.aria-label]="'Fijar ' + c.titulo"
            >
              <mat-button-toggle value="izquierda" matTooltip="Fijar a la izquierda">
                <mat-icon>align_horizontal_left</mat-icon>
              </mat-button-toggle>
              <mat-button-toggle value="no" matTooltip="Sin fijar">—</mat-button-toggle>
              <mat-button-toggle value="derecha" matTooltip="Fijar a la derecha">
                <mat-icon>align_horizontal_right</mat-icon>
              </mat-button-toggle>
            </mat-button-toggle-group>
          </li>
        }
      </ul>
    </mat-dialog-content>
    <mat-dialog-actions>
      @if (vista.tienePropia()) {
        <button mat-button (click)="restablecer()" class="izquierda">
          <mat-icon>restart_alt</mat-icon> Restablecer mi vista
        </button>
      }
      <span class="espacio"></span>
      @if (vista.puedeAdministrar()) {
        @if (vista.tienePredeterminada()) {
          <button mat-button (click)="quitarPredeterminada()">Quitar predeterminada</button>
        }
        <button mat-stroked-button (click)="guardar(true)">
          <mat-icon>groups</mat-icon> Predeterminada para todos
        </button>
      }
      <button mat-flat-button (click)="guardar(false)">Aplicar para mí</button>
    </mat-dialog-actions>
  `,
  styles: `
    .ayuda {
      margin: 0 0 0.75rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .encabezado,
    li {
      display: grid;
      grid-template-columns: 28px 1fr 64px 150px;
      align-items: center;
      gap: 0.5rem;
    }
    .encabezado {
      padding: 0 0.5rem 0.25rem;
      font-size: 0.75rem;
      font-weight: 600;
      text-transform: uppercase;
      color: var(--mat-sys-on-surface-variant);
    }
    .lista {
      list-style: none;
      margin: 0;
      padding: 0;
      min-width: 26rem;
    }
    li {
      padding: 0.2rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-high);
    }
    li.oculta .titulo {
      color: var(--mat-sys-on-surface-variant);
      text-decoration: line-through;
    }
    .asa {
      cursor: grab;
      color: var(--mat-sys-on-surface-variant);
    }
    .cdk-drag-preview {
      box-shadow: var(--mat-sys-level3);
    }
    .cdk-drag-placeholder {
      opacity: 0.3;
    }
    mat-button-toggle-group {
      height: 32px;
      align-items: center;
    }
    mat-button-toggle mat-icon {
      font-size: 18px;
      width: 18px;
      height: 18px;
    }
    .espacio {
      flex: 1;
    }
  `,
})
export class ConfigurarVista {
  protected readonly vista = inject<VistaGrilla>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<ConfigurarVista>);

  protected readonly columnas = signal<Fila[]>(this.vista.columnasConTitulo());
  protected readonly visibles = () => this.columnas().filter((c) => c.visible).length;

  protected mover(e: CdkDragDrop<Fila[]>): void {
    const l = [...this.columnas()];
    moveItemInArray(l, e.previousIndex, e.currentIndex);
    this.columnas.set(l);
  }

  protected cambiar(campo: string, cambio: Partial<ColumnaGuardada>): void {
    this.columnas.update((l) => l.map((c) => (c.campo === campo ? { ...c, ...cambio } : c)));
  }

  protected async guardar(paraTodos: boolean): Promise<void> {
    const actual = this.vista.leer();
    await this.vista.aplicarConfiguracion(
      {
        columnas: this.columnas().map(({ titulo: _t, ...c }) => c),
        tamanoPagina: actual.tamanoPagina,
      },
      paraTodos,
    );
    this.ref.close();
  }

  protected async restablecer(): Promise<void> {
    await this.vista.restablecer();
    this.ref.close();
  }

  protected async quitarPredeterminada(): Promise<void> {
    await this.vista.quitarPredeterminada();
    this.ref.close();
  }
}
