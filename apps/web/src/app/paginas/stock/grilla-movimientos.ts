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
import { aFecha, aNumero, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ESTILOS_GRILLA } from './estilos-grilla';
import {
  type MovimientoFila,
  ORDENABLES_MOVIMIENTO,
  StockApi,
  TIPOS_MOVIMIENTO,
} from './stock-api';
import { CeldaProducto } from '../../nucleo/celda-producto';

type Fila = Omit<MovimientoFila, 'fecha' | 'cantidad' | 'costo'> & {
  fecha: Date | null;
  cantidad: number;
  costo: number | null;
};

/**
 * Movimientos de inventario (reemplaza product/stock/movement_list.php y listMovimientos de
 * integros): bodega, producto, tipo, cantidad (negativa = sale), causa, documento de origen,
 * contabilización y usuario. Clic: ficha del producto.
 */
@Component({
  selector: 'erp-grilla-movimientos',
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
        erpVistaGrilla="stock-movimientos"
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
          <e-column field="id" headerText="Ref." width="100" textAlign="Right">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="id" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="fecha"
            headerText="Fecha"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy hh:mm a' }"
            width="175"
            textAlign="Right"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="bodega" headerText="Bodega" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="bodega" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="ref" headerText="Producto ref." width="130" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="producto" headerText="Producto" width="260">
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
          <e-column field="tipo" headerText="Tipo" width="140">
            <ng-template #template let-fila>{{ tipos[fila.tipo] ?? fila.tipo }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="tipo"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesTipo"
              />
            </ng-template>
          </e-column>
          <e-column field="cantidad" headerText="Cantidad" width="120" textAlign="Right">
            <ng-template #template let-fila>
              <span [class.negativo]="fila.cantidad < 0" [class.entrada]="fila.cantidad > 0">{{
                numero(fila.cantidad)
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cantidad" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="costo"
            headerText="Costo (mov.)"
            width="140"
            textAlign="Right"
            format="N2"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="costo" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="causa" headerText="Causa" width="140">
            <ng-template #template let-fila>{{ nombreCausa(fila.causa) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="causa"
                tipo="texto"
                [filtros]="c.filtros"
                operadorInicial="igual"
              />
            </ng-template>
          </e-column>
          <e-column field="origen" headerText="Origen" width="160" [allowSorting]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="origen" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="etiqueta" headerText="Descripción" width="280">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="etiqueta" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="codigoInventario"
            headerText="Cód. inventario"
            width="160"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="codigoInventario" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="lote" headerText="Lote" width="120" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="lote" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="contabilizado" headerText="Contabilidad" width="140" textAlign="Center">
            <ng-template #template let-fila>
              <span class="estado" [class.activo]="fila.contabilizado">{{
                fila.contabilizado ? 'Contabilizado' : 'Pendiente'
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="contabilizado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesContable"
              />
            </ng-template>
          </e-column>
          <e-column field="notaContable" headerText="Nota contable" width="150" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="notaContable" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="usuario" headerText="Usuario" width="140">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles: ESTILOS_GRILLA,
})
export class GrillaMovimientos implements OnInit {
  private readonly api = inject(StockApi);
  private readonly sesion = inject(SesionService);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);
  /** Causas de integros (código → nombre). */
  readonly causas = input<Array<{ codigo: string; nombre: string }>>([]);
  /** Clic en un movimiento: ficha del producto. */
  readonly producto = output<{ id: number; titulo: string }>();

  protected readonly tipos = TIPOS_MOVIMIENTO;
  protected readonly opcionesTipo = [0, 1, 2, 3].map((v) => ({
    valor: String(v),
    texto: TIPOS_MOVIMIENTO[v] ?? '',
  }));
  protected readonly opcionesContable = [
    { valor: '1', texto: 'Contabilizado' },
    { valor: '0', texto: 'Pendiente' },
  ];
  private readonly nombresCausa = computed(
    () => new Map(this.causas().map((c) => [c.codigo, c.nombre])),
  );
  protected readonly puedeExportar = computed(() => this.sesion.tiene('stock.lire'));
  protected readonly c = new CargadorGrilla<MovimientoFila, Fila>(
    (q) => this.api.movimientos(q),
    (f) => ({
      ...f,
      fecha: aFecha(f.fecha),
      cantidad: Number(f.cantidad),
      costo: aNumero(f.costo),
    }),
    ORDENABLES_MOVIMIENTO,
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
    void this.c.cargar();
  }

  protected nombreCausa(codigo: string): string {
    return this.nombresCausa().get(codigo) ?? codigo;
  }

  protected numero(n: number): string {
    return n.toLocaleString('es-CO', { maximumFractionDigits: 4 });
  }

  /** Doble clic: el elemento en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null =>
    f.idProducto ? '/v/productos/' + f.idProducto : null;

  protected seleccionar(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f?.idProducto)
      this.producto.emit({ id: f.idProducto, titulo: `${f.ref ?? ''} · ${f.producto ?? ''}` });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'movimientos-stock', (f) => ({
      ...f,
      fecha: aFecha(f.fecha),
      cantidad: Number(f.cantidad),
      costo: aNumero(f.costo),
      tipo: TIPOS_MOVIMIENTO[f.tipo] ?? f.tipo,
      causa: this.nombreCausa(f.causa),
      contabilizado: f.contabilizado ? 'Contabilizado' : 'Pendiente',
    }));
  }
}
