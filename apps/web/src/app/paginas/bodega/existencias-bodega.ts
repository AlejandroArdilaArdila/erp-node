import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { type ExistenciaBodega, InformesBodegaApi } from './bodega-api';

interface FilaExistencia extends ExistenciaBodega {
  posicion: string;
}

/**
 * Bodega (EWM) · Informe de existencias (reemplaza custom/integrosewm/src/bodega/listado_existencias.php):
 * lo ubicado en cada posición de los racks, con su producto, lote, almacén y pasillo. Exportar exige
 * «Exportar informe existencias».
 */
@Component({
  selector: 'erp-existencias-bodega',
  imports: [BarraGrilla, DecimalPipe, GridModule, MatIconModule, VistaGrilla],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>fact_check</mat-icon> Informe de existencias</h1>
      <div class="tarjetas" aria-label="Resumen de existencias">
        <div class="tarjeta">
          <span>Posiciones con producto</span><strong>{{ totales().posiciones | number }}</strong>
        </div>
        <div class="tarjeta">
          <span>Productos</span><strong>{{ totales().productos | number }}</strong>
        </div>
        <div class="tarjeta">
          <span>Unidades ubicadas</span><strong>{{ totales().unidades | number }}</strong>
        </div>
      </div>
    </header>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="ocupado()">
      <ejs-grid
        #grilla
        erpVistaGrilla="bodega-existencias"
        #vista="vistaGrilla"
        [dataSource]="filas()"
        locale="es"
        height="100%"
        [allowSorting]="true"
        [allowFiltering]="true"
        [filterSettings]="{
          type: 'FilterBar',
          showFilterBarOperator: false,
          showFilterBarStatus: false,
        }"
        [allowResizing]="true"
        [showColumnChooser]="true"
        gridLines="Both"
        [enableHover]="true"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="0"
            [exportable]="puedeExportar()"
            [ocupado]="ocupado()"
            (recargar)="cargar()"
            (quitarFiltros)="grilla.clearFiltering()"
          >
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column field="ref" headerText="Ref." width="110" />
          <e-column field="etiqueta" headerText="Producto" width="260" />
          <e-column field="lote" headerText="Lote" width="110" />
          <e-column field="almacen" headerText="Almacén" width="150" />
          <e-column field="posicion" headerText="Posición" width="220" />
          <e-column
            field="cantidad"
            headerText="Cantidad"
            width="100"
            textAlign="Right"
            format="N0"
          />
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 24rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .tarjetas {
      display: flex;
      gap: 0.5rem;
      margin-left: auto;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.35rem 0.75rem;
      min-width: 6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.1rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      color: var(--mat-sys-error);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
  `,
})
export class ExistenciasBodega implements OnInit {
  private readonly api = inject(InformesBodegaApi);

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly datos = signal<ExistenciaBodega[]>([]);
  protected readonly puedeExportar = signal(false);

  protected readonly filas = computed<FilaExistencia[]>(() =>
    this.datos().map((d) => ({
      ...d,
      posicion: `Pasillo ${d.pasillo} · ${d.lado} · N${d.nivel} E${d.estiba}`,
    })),
  );

  protected readonly totales = computed(() => ({
    posiciones: new Set(this.filas().map((d) => `${d.almacen}·${d.posicion}`)).size,
    productos: new Set(this.datos().map((d) => d.idProducto)).size,
    unidades: this.datos().reduce((s, d) => s + d.cantidad, 0),
  }));

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.existencias();
      this.datos.set(r.filas);
      this.puedeExportar.set(r.puedeExportar);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
