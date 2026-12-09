import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../atajos/atajo';
import { BotonesGrilla } from './botones-grilla';
import { ConfigurarVista } from './configurar-vista';
import type { VistaGrilla } from './vista-grilla';

/**
 * Barra de herramientas de una grilla (va DENTRO de la grilla, en `#toolbarTemplate`): exportar a
 * Excel y CSV, recargar, quitar filtros, columnas y vista (columnas fijas, orden, visibles y la
 * predeterminada de todos para administradores).
 *
 *   <ejs-grid erpVistaGrilla="terceros" #vista="vistaGrilla" …>
 *     <ng-template #toolbarTemplate>
 *       <erp-barra-grilla [vista]="vista" [filtrosActivos]="…" (excel)="…" (csv)="…"
 *         (recargar)="…" (quitarFiltros)="…" />
 *     </ng-template>
 */
@Component({
  selector: 'erp-barra-grilla',
  imports: [Atajo, BotonesGrilla, MatButtonModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-content />
    <span class="espacio"></span>
    <erp-botones-grilla
      [filtrosActivos]="filtrosActivos()"
      [exportable]="exportable()"
      [conCsv]="conCsv()"
      [conPdf]="conPdf()"
      [ayudaExcel]="ayudaExcel()"
      [ocupado]="ocupado()"
      (excel)="excel.emit()"
      (csv)="csv.emit()"
      (pdf)="pdf.emit()"
      (recargar)="recargar.emit()"
      (quitarFiltros)="quitarFiltros.emit()"
    />
    <span class="separador"></span>
    <button
      mat-button
      type="button"
      erpAtajo="C"
      (click)="vista().abrirSelectorColumnas($any($event.currentTarget))"
    >
      <mat-icon>view_week</mat-icon> Columnas
    </button>
    <button
      mat-button
      type="button"
      erpAtajo="T"
      erpAtajoEtiqueta="Vista (configurar columnas fijas y orden)"
      (click)="configurar()"
      matTooltip="Columnas fijas, orden y vista predeterminada"
    >
      <mat-icon>tune</mat-icon> Vista
    </button>
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      width: 100%;
      padding: 0.4rem 0.5rem;
      box-sizing: border-box;
    }
    .espacio {
      flex: 1;
    }
    .separador {
      width: 1px;
      height: 28px;
      margin: 0 0.25rem;
      background: var(--mat-sys-outline-variant);
    }
  `,
})
export class BarraGrilla {
  private readonly dialogo = inject(MatDialog);

  readonly vista = input.required<VistaGrilla>();
  readonly filtrosActivos = input(0);
  readonly exportable = input(true);
  /** Sin botón CSV (ver BotonesGrilla). */
  readonly conCsv = input(true);
  /** Con botón PDF (ver BotonesGrilla). */
  readonly conPdf = input(false);
  readonly ayudaExcel = input('Exportar a Excel (con los filtros aplicados)');
  readonly ocupado = input(false);
  readonly excel = output();
  readonly csv = output();
  readonly pdf = output();
  readonly recargar = output();
  readonly quitarFiltros = output();

  protected configurar(): void {
    this.dialogo.open(ConfigurarVista, {
      data: this.vista(),
      width: '46rem',
      maxWidth: '95vw',
      autoFocus: false,
    });
  }
}
