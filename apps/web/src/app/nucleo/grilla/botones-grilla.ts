import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../atajos/atajo';

/**
 * Botones de la barra de una grilla (como la de integros): exportar a Excel, a PDF (opcional) y a
 * CSV, recargar
 * (mantiene filtros, orden y página) y quitar todos los filtros.
 *
 *   <erp-botones-grilla [filtrosActivos]="filtros.filtros().size" [ocupado]="exportando()"
 *     (excel)="exportar('excel')" (csv)="exportar('csv')" (recargar)="…" (quitarFiltros)="…" />
 */
@Component({
  selector: 'erp-botones-grilla',
  imports: [MatIconModule, MatTooltipModule, Atajo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (exportable()) {
      <button
        type="button"
        class="b excel"
        erpAtajo="E"
        (click)="excel.emit()"
        [disabled]="ocupado()"
        [matTooltip]="ayudaExcel()"
        aria-label="Exportar a Excel"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" />
          <path class="hoja" d="M14 2v5h5" />
          <text x="11.5" y="18" text-anchor="middle">X</text>
        </svg>
      </button>
      @if (conPdf()) {
        <button
          type="button"
          class="b pdf"
          erpAtajo="P"
          erpAtajoEtiqueta="Exportar a PDF"
          (click)="pdf.emit()"
          [disabled]="ocupado()"
          matTooltip="Exportar a PDF (con los filtros aplicados)"
          aria-label="Exportar a PDF"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" />
            <path class="hoja" d="M14 2v5h5" />
            <text x="11.5" y="17.5" text-anchor="middle" class="chico">PDF</text>
          </svg>
        </button>
      }
      @if (conCsv()) {
        <button
          type="button"
          class="b csv"
          erpAtajo="V"
          (click)="csv.emit()"
          [disabled]="ocupado()"
          matTooltip="Exportar a CSV (con los filtros aplicados)"
          aria-label="Exportar a CSV"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" />
            <path class="hoja" d="M14 2v5h5" />
            <text x="11.5" y="17.5" text-anchor="middle" class="chico">CSV</text>
          </svg>
        </button>
      }
    }
    <button
      type="button"
      class="b recargar"
      erpAtajo="R"
      (click)="recargar.emit()"
      [disabled]="ocupado()"
      matTooltip="Recargar (mantiene los filtros)"
      aria-label="Recargar"
    >
      <mat-icon>sync</mat-icon>
    </button>
    <button
      type="button"
      class="b limpiar"
      erpAtajo="L"
      (click)="quitarFiltros.emit()"
      [disabled]="filtrosActivos() === 0"
      [matTooltip]="
        filtrosActivos() ? 'Quitar los ' + filtrosActivos() + ' filtros' : 'No hay filtros'
      "
      aria-label="Quitar filtros"
    >
      <mat-icon>recycling</mat-icon>
      @if (filtrosActivos() > 0) {
        <span class="contador">{{ filtrosActivos() }}</span>
      }
    </button>
  `,
  styles: `
    :host {
      display: inline-flex;
      gap: 0.5rem;
    }
    .b {
      --color: currentColor;
      position: relative;
      display: grid;
      place-items: center;
      width: 40px;
      height: 36px;
      padding: 0;
      border: 1.5px solid var(--color);
      border-radius: 0;
      background: var(--mat-sys-surface);
      color: var(--color);
      cursor: pointer;
      transition: background 0.15s;
    }
    .b:hover:not(:disabled) {
      background: color-mix(in srgb, var(--color) 10%, var(--mat-sys-surface));
    }
    .b:disabled {
      opacity: 0.45;
      cursor: default;
    }
    .excel {
      --color: #1e8e3e;
    }
    .csv {
      --color: #1a8fa3;
    }
    .pdf {
      --color: #a50e0e;
    }
    .recargar {
      --color: #e0a800;
    }
    .limpiar {
      --color: #d93025;
    }
    svg {
      width: 24px;
      height: 24px;
      fill: var(--color);
    }
    svg .hoja {
      fill: color-mix(in srgb, #fff 55%, var(--color));
    }
    svg text {
      fill: #fff;
      font: 700 8px sans-serif;
    }
    svg text.chico {
      font-size: 5.2px;
    }
    mat-icon {
      font-size: 22px;
      width: 22px;
      height: 22px;
    }
    .contador {
      position: absolute;
      top: -7px;
      right: -7px;
      min-width: 16px;
      height: 16px;
      padding: 0 3px;
      border-radius: 0;
      background: var(--color);
      color: #fff;
      font-size: 0.68rem;
      font-weight: 700;
      line-height: 16px;
    }
  `,
})
export class BotonesGrilla {
  /** Cuántos filtros hay (deshabilita "quitar filtros" si no hay). */
  readonly filtrosActivos = input(0);
  /** Muestra los botones de exportar (requieren el permiso de exportar del módulo). */
  readonly exportable = input(true);
  /** Sin botón CSV (módulos que exportan un libro de Excel propio). */
  readonly conCsv = input(true);
  /** Con botón PDF (atajo P); la pantalla arma el PDF en `(pdf)`. */
  readonly conPdf = input(false);
  readonly ayudaExcel = input('Exportar a Excel (con los filtros aplicados)');
  readonly ocupado = input(false);
  readonly excel = output();
  readonly csv = output();
  readonly pdf = output();
  readonly recargar = output();
  readonly quitarFiltros = output();
}
