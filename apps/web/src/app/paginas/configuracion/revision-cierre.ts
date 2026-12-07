import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';

export interface Hallazgo {
  codigo: string;
  titulo: string;
  descripcion: string;
  cantidad: number;
  columnas: Record<string, string>;
  filas: Array<Record<string, unknown>>;
}
export interface Revision {
  puede_cerrar: boolean;
  bloqueantes: Hallazgo[];
  alertas: Hallazgo[];
}

/** Columnas con valores en pesos. */
const DINERO = new Set(['total', 'debito', 'credito', 'diferencia', 'saldo']);
const MONEDA = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Revisión de un periodo antes de cerrarlo: lo que impide el cierre (rojo) y los avisos que
 * quedan en el acta (ámbar), cada uno con su detalle desplegable: una grilla de solo lectura
 * (filtro por columna, ordenar, vista configurable y exportar; una vista por código de hallazgo).
 * Atajos de la grilla: G ir a ella, F filtrar, C columnas, T vista.
 */
@Component({
  selector: 'erp-revision-cierre',
  imports: [
    BarraGrilla,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let r = revision();
    @if (!r.bloqueantes.length && !r.alertas.length) {
      <p class="limpio"><mat-icon>task_alt</mat-icon> No hay pendientes ni avisos.</p>
    }
    @for (grupo of [r.bloqueantes, r.alertas]; track $index; let esAviso = $index) {
      @for (h of grupo; track h.codigo) {
        <section class="hallazgo" [class.aviso]="esAviso" [class.bloqueante]="!esAviso">
          <button
            mat-button
            type="button"
            class="cabeza"
            [attr.aria-expanded]="abierto() === h.codigo"
            (click)="alternar(h.codigo)"
          >
            <mat-icon>{{ esAviso ? 'warning' : 'block' }}</mat-icon>
            <span class="titulo">{{ h.titulo }}</span>
            <span class="cantidad">{{ h.cantidad }}</span>
            <mat-icon class="flecha">{{
              abierto() === h.codigo ? 'expand_less' : 'expand_more'
            }}</mat-icon>
          </button>
          @if (abierto() === h.codigo) {
            <p class="descripcion">{{ h.descripcion }}</p>
            <div class="grilla">
              <ejs-grid
                [erpVistaGrilla]="'revision-cierre-' + h.codigo"
                #vista="vistaGrilla"
                [dataSource]="filasDe(h)"
                locale="es"
                [allowPaging]="h.filas.length > 50"
                [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
                [allowSorting]="true"
                [allowFiltering]="true"
                [filterSettings]="{
                  type: 'FilterBar',
                  showFilterBarOperator: false,
                  showFilterBarStatus: false,
                }"
                [allowResizing]="true"
                [allowReordering]="true"
                [showColumnChooser]="true"
                gridLines="Both"
                [enableHover]="true"
              >
                <ng-template #toolbarTemplate>
                  <erp-barra-grilla
                    [vista]="vista"
                    [filtrosActivos]="filtros.filtros().size"
                    [exportable]="true"
                    (excel)="exportar(vista, h, 'excel')"
                    (csv)="exportar(vista, h, 'csv')"
                    (recargar)="filtros.limpiar(); recargar.emit()"
                    (quitarFiltros)="filtros.limpiar()"
                  />
                </ng-template>
                <e-columns>
                  @for (c of columnas(h); track c[0]) {
                    @if (esDinero(c[0])) {
                      <e-column
                        [field]="c[0]"
                        [headerText]="c[1]"
                        width="150"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-f>{{ valor(c[0], f[c[0]]) }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna [campo]="c[0]" tipo="numero" [filtros]="filtros" />
                        </ng-template>
                      </e-column>
                    } @else {
                      <e-column [field]="c[0]" [headerText]="c[1]" width="170">
                        <ng-template #template let-f>{{ valor(c[0], f[c[0]]) }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna [campo]="c[0]" tipo="texto" [filtros]="filtros" />
                        </ng-template>
                      </e-column>
                    }
                  }
                </e-columns>
              </ejs-grid>
            </div>
            @if (h.filas.length < h.cantidad) {
              <p class="corte">Se muestran {{ h.filas.length }} de {{ h.cantidad }}.</p>
            }
          }
        </section>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .limpio {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      color: var(--erp-exito);
    }
    .hallazgo {
      border-left: 4px solid;
      background: var(--mat-sys-surface);
    }
    .hallazgo.bloqueante {
      border-color: var(--mat-sys-error);
    }
    .hallazgo.aviso {
      border-color: #b26a00;
    }
    .cabeza {
      width: 100%;
      justify-content: flex-start;
      border-radius: 0;
    }
    .bloqueante .cabeza mat-icon:first-child {
      color: var(--mat-sys-error);
    }
    .aviso .cabeza mat-icon:first-child {
      color: #8a5300;
    }
    .titulo {
      flex: 1;
      text-align: left;
    }
    .cantidad {
      font-weight: 600;
      margin: 0 0.5rem;
    }
    .descripcion,
    .corte {
      margin: 0.25rem 0.75rem 0.5rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .grilla {
      margin: 0 0.75rem 0.5rem;
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
  `,
})
export class RevisionCierre {
  readonly revision = input.required<Revision>();
  /**
   * Botón Recargar de la grilla de un hallazgo: la revisión la trae quien usa este componente,
   * que puede volver a pedirla aquí (si no lo escucha, Recargar solo quita los filtros).
   */
  readonly recargar = output();
  protected readonly abierto = signal<string | null>(null);
  /** Filtros de la grilla del hallazgo abierto (solo hay uno abierto a la vez). */
  protected readonly filtros = new FiltrosGrilla();

  protected alternar(codigo: string): void {
    this.filtros.limpiar();
    this.abierto.update((a) => (a === codigo ? null : codigo));
  }

  /**
   * Filas del hallazgo con los filtros: el dinero como número (para ordenar y filtrar; se muestra
   * con `valor`). Memorizado por hallazgo y filtros para no pasarle otra lista a la grilla en cada
   * revisión de cambios.
   */
  private cache: {
    h: Hallazgo;
    filtros: unknown;
    filas: Array<Record<string, unknown>>;
  } | null = null;

  protected filasDe(h: Hallazgo): Array<Record<string, unknown>> {
    const filtros = this.filtros.filtros();
    if (this.cache?.h === h && this.cache.filtros === filtros) return this.cache.filas;
    const filas = h.filas
      .map((f) => {
        const r: Record<string, unknown> = { ...f };
        for (const k of Object.keys(h.columnas)) {
          if (DINERO.has(k) && f[k] !== null && f[k] !== undefined && f[k] !== '') {
            r[k] = Number(f[k]);
          }
        }
        return r;
      })
      .filter((f) => this.filtros.cumple(f));
    this.cache = { h, filtros, filas };
    return filas;
  }

  /** Exporta las filas filtradas con el texto que se ve (fechas dd/mm/aaaa); dinero como número. */
  protected exportar(vista: VistaGrilla, h: Hallazgo, formato: 'excel' | 'csv'): void {
    const filas = this.filasDe(h).map((f) => {
      const r: Record<string, unknown> = {};
      for (const k of Object.keys(h.columnas)) {
        r[k] = DINERO.has(k) ? f[k] : this.valor(k, f[k]);
      }
      return r;
    });
    void vista.exportar(formato, filas, `revision-cierre-${h.codigo}`);
  }

  protected columnas(h: Hallazgo): Array<[string, string]> {
    return Object.entries(h.columnas);
  }

  protected esDinero(clave: string): boolean {
    return DINERO.has(clave);
  }

  protected valor(clave: string, v: unknown): string {
    if (v === null || v === undefined || v === '') return '—';
    if (DINERO.has(clave)) return MONEDA.format(Number(v)).replace(/ /g, ' ');
    const texto = typeof v === 'string' ? v : String(v as number);
    const f = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
    return f ? `${f[3]}/${f[2]}/${f[1]}` : texto;
  }
}
