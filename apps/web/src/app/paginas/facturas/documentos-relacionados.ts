import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { formatoPesos } from '../terceros/formato-tercero';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { fechaHora } from '../../nucleo/pestanas-ficha';

/** Documento relacionado con el de la ficha (factura origen, notas crédito, órdenes…). */
export interface DocumentoRelacionado {
  /** Única en la grilla (p. ej. `f12`, `o7`). */
  clave: string;
  /** Qué es: «Nota crédito», «Orden de compra», «Factura origen»… */
  documento: string;
  ref: string;
  /** Ventana del documento (/v/…); null si no tiene. */
  url: string | null;
  fecha: string | null;
  total: string | null;
}

type Fila = DocumentoRelacionado & { fechaIso: string | null; totalN: number | null };

/**
 * Grilla de documentos relacionados de una ficha (factura de venta o de proveedor), con barra,
 * filtros por columna, exportar y vista guardada (`clave`). Doble clic o Ctrl+Enter abren el
 * documento en su ventana; la referencia es además un enlace.
 */
@Component({
  selector: 'erp-documentos-relacionados',
  imports: [BarraGrilla, ClicFila, FiltroColumnaComponente, GridModule, VistaGrilla],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ejs-grid
      [erpVistaGrilla]="clave()"
      #vista="vistaGrilla"
      [dataSource]="filas()"
      locale="es"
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
      [urlFila]="urlFila"
    >
      <ng-template #toolbarTemplate>
        <erp-barra-grilla
          [vista]="vista"
          [filtrosActivos]="filtros.filtros().size"
          [exportable]="true"
          (excel)="exportar(vista, 'excel')"
          (csv)="exportar(vista, 'csv')"
          (quitarFiltros)="filtros.limpiar()"
        />
      </ng-template>
      <e-columns>
        <e-column field="documento" headerText="Documento" width="200">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="documento" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="ref" headerText="Ref." width="180">
          <ng-template #template let-d>
            @if (d.url) {
              <a [href]="d.url" target="_blank" rel="noopener">{{ d.ref }}</a>
            } @else {
              {{ d.ref }}
            }
          </ng-template>
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="fechaIso" headerText="Fecha" width="150">
          <ng-template #template let-d>{{ d.fecha ? fecha(d.fecha) : '' }}</ng-template>
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="fechaIso" tipo="fecha" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="totalN" headerText="Total" width="160" textAlign="Right" type="number">
          <ng-template #template let-d>{{ d.total === null ? '' : pesos(d.total) }}</ng-template>
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="totalN" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
      </e-columns>
    </ejs-grid>
  `,
})
export class DocumentosRelacionados {
  /** Clave de la vista guardada de la grilla. */
  readonly clave = input.required<string>();
  readonly documentos = input.required<DocumentoRelacionado[]>();

  protected readonly pesos = formatoPesos;
  protected readonly fecha = fechaHora;
  protected readonly filtros = new FiltrosGrilla();
  protected readonly urlFila = (d: Fila): string | null => d.url;

  protected readonly filas = computed<Fila[]>(() =>
    this.documentos()
      .map((d) => ({
        ...d,
        fechaIso: d.fecha ? d.fecha.slice(0, 10) : null,
        totalN: d.total === null ? null : Number(d.total),
      }))
      .filter((d) => this.filtros.cumple(d as unknown as Record<string, unknown>)),
  );

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filas().map(({ url: _url, clave: _clave, ...d }) => ({
        ...d,
        fechaIso: d.fecha ? this.fecha(d.fecha) : '',
      })),
      this.clave(),
    );
  }
}
