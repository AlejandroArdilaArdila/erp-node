import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import type { LineaListaMateriales } from './fabricacion-api';
import { textoAviso, textoOrigen, textoProducto } from './textos-lista-materiales';

/** Fila de la grilla: números para ordenar y filtrar, textos para mostrar. */
interface Fila {
  id: number;
  posicion: number;
  producto: string;
  existeProducto: boolean;
  cantidad: number;
  unidad: string;
  congelada: string;
  sinStock: string;
  eficiencia: number;
  sublista: string;
  puesto: string;
  /** Id del puesto si existe (enlace a su ficha). */
  idPuesto: number | null;
  horas: number | null;
  costoUnitario: number;
  origen: string;
  costoTotal: number;
  avisos: string;
}

const siNo = (v: boolean) => (v ? 'Sí' : 'No');

function aFila(l: LineaListaMateriales): Fila {
  return {
    id: l.id,
    posicion: l.posicion,
    producto: textoProducto(l.refProducto, l.nombreProducto, l.idProducto),
    existeProducto: l.existeProducto,
    cantidad: Number(l.cantidad),
    unidad: l.unidad ?? '',
    congelada: siNo(l.cantidadCongelada),
    sinStock: siNo(l.sinMovimientoStock),
    eficiencia: Number(l.eficiencia),
    sublista: l.refSublista ?? (l.idSublista ? `#${l.idSublista} (no existe)` : ''),
    puesto: l.puesto ?? (l.idPuesto ? `#${l.idPuesto} (no existe)` : ''),
    idPuesto: l.puesto !== null ? l.idPuesto : null,
    horas: l.horas === null ? null : Number(l.horas),
    costoUnitario: Number(l.costoUnitario),
    origen: textoOrigen(l.origenCosto),
    costoTotal: Number(l.costoTotal),
    avisos: l.avisos.map(textoAviso).join(' '),
  };
}

/**
 * Líneas de una lista de materiales (pestañas Productos y Servicios de la ficha): grilla del núcleo
 * con filtro por columna, orden, vista y exportación, en el navegador. Con `editable` (lista en
 * borrador y permiso de escribir) cada fila tiene editar y eliminar; la ficha hace el resto.
 */
@Component({
  selector: 'erp-lineas-lista-materiales',
  imports: [
    BarraGrilla,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (lineas().length === 0) {
      <p class="vacio">
        <mat-icon>inventory</mat-icon>
        {{ servicios() ? 'La lista no tiene servicios.' : 'La lista no tiene productos.' }}
      </p>
    } @else {
      <ejs-grid
        [erpVistaGrilla]="servicios() ? 'lista-materiales-servicios' : 'lista-materiales-productos'"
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
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="filtros.filtros().size"
            [exportable]="true"
            (excel)="exportar(vista, 'excel')"
            (csv)="exportar(vista, 'csv')"
            (recargar)="filtros.limpiar()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          @if (editable()) {
            <e-column
              headerText=""
              width="96"
              [allowFiltering]="false"
              [allowSorting]="false"
              [allowReordering]="false"
              [showInColumnChooser]="false"
            >
              <ng-template #template let-f>
                <button
                  mat-icon-button
                  class="mini"
                  matTooltip="Editar línea"
                  [attr.aria-label]="'Editar ' + f.producto"
                  (click)="accion($event, f.id, 'editar')"
                >
                  <mat-icon>edit</mat-icon>
                </button>
                <button
                  mat-icon-button
                  class="mini peligro"
                  matTooltip="Eliminar línea"
                  [attr.aria-label]="'Eliminar ' + f.producto"
                  (click)="accion($event, f.id, 'eliminar')"
                >
                  <mat-icon>delete</mat-icon>
                </button>
              </ng-template>
            </e-column>
          }
          <e-column field="posicion" headerText="#" width="70" textAlign="Right" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="posicion" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="producto" [headerText]="servicios() ? 'Servicio' : 'Producto'" width="280">
            <ng-template #template let-f>
              <span [class.huerfano]="!f.existeProducto">{{ f.producto }}</span>
              @if (f.avisos) {
                <mat-icon class="aviso" [matTooltip]="f.avisos">warning</mat-icon>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="producto" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="cantidad" headerText="Cantidad" width="110" textAlign="Right" format="N4">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cantidad" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="unidad" headerText="Unidad" width="100" [visible]="servicios()">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="unidad" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          @if (servicios()) {
            <e-column field="puesto" headerText="Puesto de trabajo" width="200">
              <ng-template #template let-fila>
                @if (fila.idPuesto !== null && verPuestos()) {
                  <a
                    class="enlace"
                    [href]="'/v/puestos-trabajo/' + fila.idPuesto"
                    target="_blank"
                    rel="noopener"
                    matTooltip="Abrir la ficha del puesto en una pestaña nueva"
                    (click)="$event.stopPropagation()"
                    >{{ fila.puesto }}</a
                  >
                } @else {
                  {{ fila.puesto }}
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="puesto" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="horas" headerText="Horas" width="100" textAlign="Right" format="N4">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="horas" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
          } @else {
            <e-column
              field="eficiencia"
              headerText="Eficiencia"
              width="110"
              textAlign="Right"
              format="N4"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="eficiencia" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="sublista" headerText="Lista hija" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="sublista" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="congelada" headerText="Cantidad fija" width="130" textAlign="Center">
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="congelada"
                  tipo="lista"
                  [filtros]="filtros"
                  [opciones]="opcionesSiNo"
                />
              </ng-template>
            </e-column>
            <e-column
              field="sinStock"
              headerText="No mueve stock"
              width="140"
              textAlign="Center"
              [visible]="false"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="sinStock"
                  tipo="lista"
                  [filtros]="filtros"
                  [opciones]="opcionesSiNo"
                />
              </ng-template>
            </e-column>
          }
          <e-column
            field="costoUnitario"
            headerText="Costo unitario"
            width="140"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="costoUnitario" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="origen" headerText="Origen del costo" width="190" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="origen" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="costoTotal"
            headerText="Costo total"
            width="140"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="costoTotal" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
      <div class="total">
        <span>Costo de {{ servicios() ? 'los servicios' : 'los productos' }}</span>
        <strong>{{ total() }}</strong>
      </div>
    }
  `,
  styles: `
    .mini {
      width: 32px;
      height: 32px;
      padding: 4px;
    }
    .mini mat-icon {
      font-size: 20px;
      width: 20px;
      height: 20px;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .enlace {
      color: var(--mat-sys-primary);
      text-decoration: none;
    }
    .enlace:hover {
      text-decoration: underline;
    }
    .vacio {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .huerfano {
      color: var(--mat-sys-error);
      font-style: italic;
    }
    .aviso {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
      vertical-align: middle;
      margin-left: 0.25rem;
      color: #9a5b00;
    }
    .total {
      display: flex;
      justify-content: flex-end;
      gap: 1rem;
      padding: 0.45rem 0.75rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-top: 0;
      background: var(--mat-sys-surface-container-high);
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class LineasListaMateriales {
  private readonly sesion = inject(SesionService);
  readonly lineas = input.required<LineaListaMateriales[]>();
  /** Pestaña Servicios (unidad, puesto, horas) o Productos (eficiencia, lista hija). */
  readonly servicios = input(false);
  /** Muestra editar y eliminar en cada fila. */
  readonly editable = input(false);
  readonly editar = output<LineaListaMateriales>();
  readonly eliminar = output<LineaListaMateriales>();

  /** Enlace a la ficha del puesto solo con permiso de ver puestos de trabajo. */
  protected readonly verPuestos = computed(() =>
    this.sesion.tiene('workstation.workstation.read'),
  );

  protected readonly filtros = new FiltrosGrilla();
  protected readonly opcionesSiNo = [
    { valor: 'Sí', texto: 'Sí' },
    { valor: 'No', texto: 'No' },
  ];
  protected readonly filas = computed(() =>
    this.lineas()
      .map(aFila)
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  /** Suma de los costos de las líneas (sin redondear por línea, como el total de la lista). */
  protected readonly total = computed(() =>
    this.lineas()
      .reduce((s, l) => s + Number(l.costoTotal), 0)
      .toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  );

  constructor() {
    inject(Syncfusion).preparar();
  }

  protected accion(e: Event, id: number, que: 'editar' | 'eliminar'): void {
    e.stopPropagation();
    const l = this.lineas().find((x) => x.id === id);
    if (l) (que === 'editar' ? this.editar : this.eliminar).emit(l);
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filas(),
      this.servicios() ? 'lista-materiales-servicios' : 'lista-materiales-productos',
    );
  }
}
