import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  type OnInit,
  output,
  untracked,
  viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { aNumero, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ESTILOS_GRILLA } from './estilos-grilla';
import { type ExistenciaFila, ORDENABLES_EXISTENCIA, StockApi } from './stock-api';
import { CeldaProducto } from '../../nucleo/celda-producto';

type Fila = Omit<
  ExistenciaFila,
  'cantidad' | 'alerta' | 'deseado' | 'costoUnitario' | 'valorCosto' | 'precioVenta' | 'valorVenta'
> & {
  cantidad: number;
  alerta: number | null;
  deseado: number | null;
  costoUnitario: number;
  valorCosto: number;
  precioVenta: number;
  valorVenta: number;
};

const ESTADOS: Record<ExistenciaFila['estado'], string> = {
  negativo: 'Negativo',
  bajo: 'Bajo el mínimo',
  normal: 'Normal',
};
const aFila = (f: ExistenciaFila): Fila => ({
  ...f,
  cantidad: Number(f.cantidad),
  alerta: aNumero(f.alerta),
  deseado: aNumero(f.deseado),
  costoUnitario: Number(f.costoUnitario),
  valorCosto: Number(f.valorCosto),
  precioVenta: Number(f.precioVenta),
  valorVenta: Number(f.valorVenta),
});

/**
 * Existencias por producto y bodega (llx_product_stock), con su estado frente al stock de alerta
 * de la ficha y su valor al costo (promedio ponderado o, si no hay, costo) y a la venta.
 */
@Component({
  selector: 'erp-grilla-existencias',
  imports: [
    CeldaProducto,GridModule, ClicFila, MatIconModule, BarraGrilla, FiltroColumnaComponente, VistaGrilla],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="stock-existencias"
        #vista="vistaGrilla"
        [dataSource]="c.datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
        [allowSorting]="true"
        [allowMultiSorting]="false"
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
        (dataStateChange)="c.cargar($event)"
        [urlFila]="urlFila"
        (clicFila)="seleccionar($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="c.filtros.filtros().size"
            [exportable]="puedeExportar()"
            [ocupado]="c.exportando()"
            (excel)="exportar('excel')"
            (csv)="exportar('csv')"
            (recargar)="c.cargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="ref" headerText="Ref" width="120" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="producto" headerText="Producto" width="300">
            <ng-template #template let-p>
              <erp-celda-producto
                [nombre]="p.producto"
                [ref]="p.ref"
                [idProducto]="p.idProducto"
                [codigoBarras]="p.codigoBarras"
              />
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="producto" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="codigoBarras"
            headerText="Código de barras"
            width="160"
            [visible]="false"
            [allowSorting]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="codigoBarras" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="bodega" headerText="Bodega" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="bodega" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="cantidad" headerText="Existencias" width="130" textAlign="Right">
            <ng-template #template let-fila>
              <span [class.negativo]="fila.cantidad < 0">{{ numero(fila.cantidad) }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cantidad" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estado" headerText="Estado" width="150" textAlign="Center">
            <ng-template #template let-fila>
              <span
                class="estado"
                [class.peligro]="fila.estado === 'negativo'"
                [class.alerta]="fila.estado === 'bajo'"
                >{{ nombreEstado(fila.estado) }}</span
              >
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesEstado"
              />
            </ng-template>
          </e-column>
          <e-column
            field="alerta"
            headerText="Stock de alerta"
            width="140"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="alerta" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="deseado"
            headerText="Stock deseado"
            width="140"
            textAlign="Right"
            format="N2"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="deseado" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="costoUnitario"
            headerText="Costo unitario"
            width="150"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="costoUnitario" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="valorCosto"
            headerText="Valor al costo"
            width="160"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="valorCosto" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="precioVenta"
            headerText="Precio de venta"
            width="150"
            textAlign="Right"
            format="N2"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="precioVenta" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="valorVenta"
            headerText="Valor de venta"
            width="160"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="valorVenta" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="enVenta"
            headerText="En venta"
            width="110"
            textAlign="Center"
            [visible]="false"
          >
            <ng-template #template let-fila>
              <span class="estado" [class.activo]="fila.enVenta">{{
                fila.enVenta ? 'Sí' : 'No'
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="enVenta"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="siNo"
              />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles: ESTILOS_GRILLA,
})
export class GrillaExistencias implements OnInit {
  private readonly api = inject(StockApi);
  private readonly sesion = inject(SesionService);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);
  /** Bodega elegida en la pestaña Bodegas: filtro inicial. */
  readonly bodega = input<string | null>(null);
  /** Solo un estado (p. ej. negativos, desde el resumen). */
  readonly estado = input<ExistenciaFila['estado'] | null>(null);
  readonly producto = output<{ id: number; titulo: string }>();

  protected readonly opcionesEstado = (['negativo', 'bajo', 'normal'] as const).map((v) => ({
    valor: v,
    texto: ESTADOS[v],
  }));
  protected readonly siNo = [
    { valor: '1', texto: 'Sí' },
    { valor: '0', texto: 'No' },
  ];
  protected readonly puedeExportar = computed(() => this.sesion.tiene('stock.lire'));
  protected readonly c = new CargadorGrilla<ExistenciaFila, Fila>(
    (q) => this.api.existencias(q),
    aFila,
    ORDENABLES_EXISTENCIA,
  );

  constructor() {
    inject(Syncfusion).preparar();
    let primera = true;
    effect(() => {
      this.c.filtros.filtros();
      if (primera) {
        primera = false;
        return;
      }
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  ngOnInit(): void {
    // Filtros que llegan de afuera (bodega elegida, negativos del resumen), antes de la primera carga.
    const bodega = this.bodega();
    const estado = this.estado();
    if (bodega) this.c.filtros.poner('bodega', { tipo: 'texto', operador: 'igual', valor: bodega });
    if (estado) this.c.filtros.poner('estado', { tipo: 'lista', valores: [estado] });
    void this.c.cargar();
  }

  protected nombreEstado(e: ExistenciaFila['estado']): string {
    return ESTADOS[e] ?? e;
  }

  protected numero(n: number): string {
    return n.toLocaleString('es-CO', { maximumFractionDigits: 4 });
  }

  /** Doble clic: el elemento en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null => '/v/productos/' + f.idProducto;

  protected seleccionar(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) this.producto.emit({ id: f.idProducto, titulo: `${f.ref} · ${f.producto ?? ''}` });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'existencias', (f) => ({
      ...aFila(f),
      estado: ESTADOS[f.estado],
      enVenta: f.enVenta ? 'Sí' : 'No',
    }));
  }
}
