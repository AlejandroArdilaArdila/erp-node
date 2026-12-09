import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import {
  FilterService,
  GridModule,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { aLaDerecha, exportable, formatear, negativo } from './formato-informe';
import type { ColumnaInforme, DetalleInforme, SeccionDetalle, TipoColumna } from './informes-def';

/**
 * Detalle de una fila de un informe (panel lateral): pares etiqueta-valor arriba y cada sección en
 * una grilla con filtros, orden, vista y exportar en el navegador (claves
 * `inf-<clave>-d<n>`: la API admite 40 caracteres), con sus totales debajo.
 */
@Component({
  selector: 'erp-detalle-informe',
  imports: [BarraGrilla, ClicFila, FiltroColumnaComponente, GridModule, VistaGrilla],
  providers: [SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let det = detalle();
    @if (det.resumen?.length) {
      <dl class="resumen">
        @for (r of det.resumen; track r.etiqueta) {
          <div>
            <dt>{{ r.etiqueta }}</dt>
            <dd [class.negativo]="esNegativo(r.tipo, r.valor)">{{ texto(r.tipo, r.valor) }}</dd>
          </div>
        }
      </dl>
    }
    @for (s of secciones(); track $index; let i = $index) {
      @if (s.def.titulo) {
        <h3>{{ s.def.titulo }}</h3>
      }
      @if (s.def.filas.length === 0) {
        <p class="tenue">Sin filas.</p>
      } @else {
        <ejs-grid
          [erpVistaGrilla]="'inf-' + clave() + '-d' + i"
          #vista="vistaGrilla"
          [dataSource]="s.filas()"
          locale="es"
          [allowPaging]="s.def.filas.length > 200"
          [pageSettings]="{ pageSize: 200, pageSizes: [50, 200, 500] }"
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
          [urlFila]="s.def.url ?? sinUrl"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="s.filtros.filtros().size"
              [exportable]="true"
              (excel)="exportar(vista, s.def, s.filas(), i, 'excel')"
              (csv)="exportar(vista, s.def, s.filas(), i, 'csv')"
              (recargar)="s.filtros.limpiar()"
              (quitarFiltros)="s.filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            @for (col of s.def.columnas; track col.campo) {
              <e-column
                [field]="col.campo"
                [headerText]="col.titulo"
                [width]="col.ancho ?? ancho(col)"
                [visible]="col.visible !== false"
                [textAlign]="derecha(col.tipo) ? 'Right' : 'Left'"
                [clipMode]="'EllipsisWithTooltip'"
              >
                <ng-template #template let-fila>
                  <span [class.negativo]="esNegativo(col.tipo, fila[col.campo])">{{
                    texto(col.tipo, fila[col.campo])
                  }}</span>
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna
                    [campo]="col.campo"
                    [tipo]="tipoFiltro(col)"
                    [filtros]="s.filtros"
                  />
                </ng-template>
              </e-column>
            }
          </e-columns>
        </ejs-grid>
      }
      @if (s.def.totales?.length) {
        <div class="totales">
          @for (t of s.def.totales; track t.titulo) {
            <span
              >{{ t.titulo }}
              <strong [class.negativo]="esNegativo(t.tipo, t.valor)">{{
                texto(t.tipo, t.valor)
              }}</strong></span
            >
          }
        </div>
      }
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .resumen {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
      gap: 0.5rem 1rem;
      margin: 0 0 0.75rem;
    }
    .resumen dt {
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen dd {
      margin: 0;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    h3 {
      margin: 1rem 0 0.4rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .totales {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 0.3rem 1.5rem;
      padding: 0.45rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .totales strong {
      margin-left: 0.35rem;
    }
    .negativo {
      color: var(--mat-sys-error);
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class DetalleInformeComponente {
  protected readonly sinUrl = (): string | null => null;
  readonly detalle = input.required<DetalleInforme>();
  /** Clave del informe (vista de las grillas). */
  readonly clave = input.required<string>();

  /** Cada sección con sus filtros y sus filas filtradas (números como número para ordenar). */
  protected readonly secciones = computed(() =>
    this.detalle().secciones.map((def) => {
      const filtros = new FiltrosGrilla();
      const base = def.filas.map((f) => {
        const fila: Record<string, unknown> = { ...f };
        for (const c of def.columnas) {
          if (aLaDerecha(c.tipo) && c.tipo !== 'fecha' && f[c.campo] !== null && f[c.campo] !== '')
            fila[c.campo] = Number(f[c.campo]);
        }
        return fila;
      });
      return {
        def,
        filtros,
        filas: computed(() => base.filter((f) => filtros.cumple(f))),
      };
    }),
  );

  protected texto(tipo: TipoColumna, v: unknown): string {
    return formatear(tipo, v);
  }

  protected esNegativo(tipo: TipoColumna, v: unknown): boolean {
    return negativo(tipo, v);
  }

  protected derecha(tipo: TipoColumna): boolean {
    return aLaDerecha(tipo);
  }

  protected ancho(c: ColumnaInforme): number {
    return c.tipo === 'texto' ? 200 : c.tipo === 'fecha' ? 110 : 130;
  }

  protected tipoFiltro(c: ColumnaInforme): 'texto' | 'numero' | 'fecha' {
    return c.tipo === 'fecha' ? 'fecha' : aLaDerecha(c.tipo) ? 'numero' : 'texto';
  }

  protected exportar(
    vista: VistaGrilla,
    s: SeccionDetalle,
    filas: Record<string, unknown>[],
    i: number,
    formato: 'excel' | 'csv',
  ): void {
    void vista.exportar(
      formato,
      filas.map((f) => Object.fromEntries(s.columnas.map((c) => [c.campo, exportable(c.tipo, f[c.campo])]))),
      `informe-${this.clave()}-detalle-${i + 1}`,
    );
  }
}
