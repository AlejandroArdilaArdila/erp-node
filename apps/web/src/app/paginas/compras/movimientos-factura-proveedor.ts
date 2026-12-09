import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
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
import { mensajeDeError } from '../../nucleo/sesion.service';
import { ComprasApi, type MovimientoFacturaProveedor } from './compras-api';

const pesos = (v: string) =>
  `$${Number(v).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type FilaMovimiento = MovimientoFacturaProveedor & {
  comprobanteTexto: string;
  cuentaTexto: string;
  debitoN: number;
  creditoN: number;
};

/**
 * Pestaña Movimientos contables de la factura de proveedor: el asiento que quedó registrado en el
 * libro de integros (integros lo recalcula al vuelo con las plantillas; aquí se ve lo real).
 * Grilla con filtros por columna, exportar y vista (clave `compras-factura-movimientos`); los
 * totales de débito y crédito van bajo la grilla y suman las filas filtradas.
 */
@Component({
  selector: 'erp-movimientos-factura-proveedor',
  imports: [
    BarraGrilla,
    FiltroColumnaComponente,
    GridModule,
    MatIconModule,
    MatProgressBarModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="aviso error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (movimientos(); as m) {
      @if (m.length === 0) {
        <p class="aviso info">
          <mat-icon>info</mat-icon> La factura no tiene asiento registrado en contabilidad.
        </p>
      } @else {
        <div class="grilla">
        <ejs-grid
          erpVistaGrilla="compras-factura-movimientos"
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
              [ocupado]="cargando()"
              (excel)="exportar(vista, 'excel')"
              (csv)="exportar(vista, 'csv')"
              (recargar)="cargar()"
              (quitarFiltros)="filtros.limpiar()"
            >
              <span class="estado"
                ><mat-icon>verified</mat-icon> Asiento registrado en contabilidad.</span
              >
            </erp-barra-grilla>
          </ng-template>
          <e-columns>
            <e-column field="comprobanteTexto" headerText="Comprobante" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="comprobanteTexto" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="cuentaTexto" headerText="Cuenta" width="260">
              <ng-template #template let-x>
                <strong>{{ x.cuenta }}</strong> {{ x.nombreCuenta }}
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="cuentaTexto" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="detalle" headerText="Detalle" width="220">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="detalle" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="tercero" headerText="Tercero" width="200">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="centroCostos" headerText="Centro de costos" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="centroCostos" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="debitoN"
              headerText="Débito"
              width="140"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>{{ x.debitoN ? pesos(x.debito) : '' }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="debitoN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="creditoN"
              headerText="Crédito"
              width="140"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>{{ x.creditoN ? pesos(x.credito) : '' }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="creditoN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
        </div>
        <div class="totales">
          <span>Totales{{ filtros.filtros().size ? ' (filas filtradas)' : '' }}</span>
          <span
            >Débito <strong>{{ pesos(totales().debito) }}</strong></span
          >
          <span
            >Crédito <strong>{{ pesos(totales().credito) }}</strong></span
          >
        </div>
      }
    }
  `,
  styles: `
    /* Llena la pestaña: la grilla toma el alto que queda y se desplaza sola. */
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 18rem;
    }
    :host > * {
      flex-shrink: 0;
    }
    :host > .grilla {
      flex: 1 1 0;
      min-height: 8rem;
    }
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.6rem 0.9rem;
      margin: 0 0 0.75rem;
      background: var(--mat-sys-surface-container-high);
    }
    /* Estado del asiento a la izquierda de la barra de la grilla. */
    .estado {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      padding: 0.15rem 0.6rem;
      font-size: 0.85rem;
      font-weight: 500;
      white-space: nowrap;
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
    .aviso.ok {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .aviso.error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .totales {
      display: flex;
      justify-content: flex-end;
      gap: 1.5rem;
      padding: 0.5rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
  `,
})
export class PestanaMovimientosFacturaProveedor implements OnInit {
  private readonly api = inject(ComprasApi);
  readonly idFactura = input.required<number>();
  protected readonly pesos = pesos;
  protected readonly movimientos = signal<MovimientoFacturaProveedor[] | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filtros = new FiltrosGrilla();
  /** Filas de la grilla: textos unidos y montos como número solo para ordenar y filtrar. */
  protected readonly filas = computed<FilaMovimiento[]>(() =>
    (this.movimientos() ?? [])
      .map((x) => ({
        ...x,
        comprobanteTexto: `${x.diario ?? ''} ${x.comprobante}`.trim(),
        cuentaTexto: `${x.cuenta} ${x.nombreCuenta ?? ''}`.trim(),
        debitoN: Number(x.debito),
        creditoN: Number(x.credito),
      }))
      .filter((x) => this.filtros.cumple(x as unknown as Record<string, unknown>)),
  );
  /** Sumas de las filas filtradas en centavos enteros (sin errores de coma flotante). */
  protected readonly totales = computed(() => {
    const centavos = (v: string) => Math.round(Number(v) * 100);
    let d = 0;
    let c = 0;
    for (const x of this.filas()) {
      d += centavos(x.debito);
      c += centavos(x.credito);
    }
    return { debito: (d / 100).toFixed(2), credito: (c / 100).toFixed(2) };
  });

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.movimientos.set(await this.api.movimientos(this.idFactura()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(formato, this.filas(), 'movimientos-factura-proveedor');
  }
}
