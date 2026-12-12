import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  ContabilidadApi,
  type CuentaLibro,
  ORDENABLES_CUENTA_LIBRO,
  pesosLibro,
  type TotalesLibro,
} from './contabilidad-api';
import { MovimientosLibro } from './movimientos-libro';
import { Conteo } from '../../nucleo/conteo';

type FilaCuenta = Omit<CuentaLibro, 'debito' | 'credito' | 'saldo'> & {
  debito: number;
  credito: number;
  saldo: number;
};
const aFilaCuenta = (f: CuentaLibro): FilaCuenta => ({
  ...f,
  debito: Number(f.debito),
  credito: Number(f.credito),
  saldo: Number(f.saldo),
});

/**
 * Registros contables (reemplaza contabilidad_list.php?action=registrosContables): el libro del
 * año fiscal por movimiento o agrupado por cuenta; en la vista por cuenta, clic en una cuenta →
 * sus movimientos en el panel lateral. Atajos: A año, M por movimiento, U por cuenta.
 */
@Component({
  selector: 'erp-registros-contables',
  imports: [
    Conteo,
    Atajo,
    FormsModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatSelectModule,
    GridModule,
    BarraGrilla,
    FiltroColumnaComponente,
    VistaGrilla,
    PanelLateral,
    MovimientosLibro,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="controles">
      <mat-form-field subscriptSizing="dynamic" class="anio">
        <mat-label>Año fiscal</mat-label>
        <mat-select erpAtajo="A" [ngModel]="anio()" (ngModelChange)="anio.set($event)">
          @for (a of anios(); track a) {
            <mat-option [value]="a">{{ a }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-button-toggle-group
        [value]="vista()"
        (change)="vista.set($event.value)"
        aria-label="Vista"
        hideSingleSelectionIndicator
      >
        <mat-button-toggle value="movimientos" erpAtajo="M">Por movimiento</mat-button-toggle>
        <mat-button-toggle value="cuentas" erpAtajo="U">Por cuenta</mat-button-toggle>
      </mat-button-toggle-group>
      @if (errorAnios(); as e) {
        <span class="error-texto">{{ e }}</span>
      }
    </div>

    @if (vista() === 'movimientos') {
      <erp-movimientos-libro class="cuerpo" [anio]="anio()" />
    } @else {
      @if (c.error(); as e) {
        <div class="error" role="alert">{{ e }}</div>
      }
      <div class="contenedor-grilla cuerpo" [class.cargando]="c.cargando()">
        <ejs-grid
          #grilla
          erpVistaGrilla="libro-por-cuenta"
          #vistaGrilla="vistaGrilla"
          [dataSource]="c.datos()"
          locale="es"
          height="100%"
          [allowPaging]="true"
          [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
          [allowSorting]="true"
          [allowMultiSorting]="false"
          [allowFiltering]="true"
          [filterSettings]="{
            type: 'FilterBar',
            showFilterBarOperator: false,
            showFilterBarStatus: false,
          }"
          [allowResizing]="true"
          gridLines="Both"
          [enableHover]="true"
          (dataStateChange)="c.cargar($event)"
          (recordClick)="abrir($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaGrilla"
              [filtrosActivos]="c.filtros.filtros().size"
              [ocupado]="c.exportando()"
              (excel)="exportar('excel')"
              (csv)="exportar('csv')"
              (recargar)="c.cargar()"
              (quitarFiltros)="c.filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="cuenta" headerText="Número cuenta" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="cuenta" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="nombreCuenta" headerText="Cuenta" width="320">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="nombreCuenta" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="debito" headerText="Débito" width="170" textAlign="Right">
              <ng-template #template let-fila>{{ pesos(fila.debito) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="debito" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="credito" headerText="Crédito" width="170" textAlign="Right">
              <ng-template #template let-fila>{{ pesos(fila.credito) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="credito" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="saldo" headerText="Saldo" width="170" textAlign="Right">
              <ng-template #template let-fila>
                <span [class.negativo]="fila.saldo < 0">{{ pesos(fila.saldo) }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="saldo" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
      <footer class="totales" aria-label="Totales de lo filtrado">
        <span>{{ c.datos().count | conteo: 'cuenta' : 'cuentas' }}</span>
        <span class="espacio"></span>
        <span>Débito <strong>{{ pesos(totales().debito) }}</strong></span>
        <span>Crédito <strong>{{ pesos(totales().credito) }}</strong></span>
      </footer>
    }

    @if (cuentaAbierta(); as cta) {
      <erp-panel-lateral
        [titulo]="cta.cuenta + ' · ' + cta.nombreCuenta"
        [subtitulo]="'Movimientos de ' + anio()"
        (cerrar)="cuentaAbierta.set(null)"
      >
        <erp-movimientos-libro class="en-panel" [anio]="anio()" [cuenta]="cta.cuenta" />
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 9rem);
      min-height: 26rem;
    }
    .controles {
      display: flex;
      align-items: center;
      gap: 1rem;
      flex-wrap: wrap;
    }
    .anio {
      width: 9rem;
    }
    .cuerpo {
      flex: 1;
      min-height: 0;
    }
    .contenedor-grilla {
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .contenedor-grilla ::ng-deep .e-row {
      cursor: pointer;
    }
    .en-panel {
      height: calc(100dvh - 10rem);
    }
    .error,
    .error-texto {
      color: var(--mat-sys-error);
    }
    .error {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .totales {
      display: flex;
      gap: 1.5rem;
      align-items: baseline;
      padding: 0.5rem 0.75rem;
      background: var(--mat-sys-surface-container);
      font-variant-numeric: tabular-nums;
    }
    .espacio {
      flex: 1;
    }
    .negativo {
      color: var(--mat-sys-error);
    }
  `,
})
export class RegistrosContables implements OnInit {
  private readonly api = inject(ContabilidadApi);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vistaGrilla = viewChild(VistaGrilla);

  protected readonly anio = signal(new Date().getFullYear());
  protected readonly anios = signal<number[]>([new Date().getFullYear()]);
  protected readonly errorAnios = signal<string | null>(null);
  protected readonly vista = signal<'movimientos' | 'cuentas'>('movimientos');
  protected readonly cuentaAbierta = signal<FilaCuenta | null>(null);
  protected readonly totales = signal<TotalesLibro>({ debito: '0', credito: '0' });
  protected readonly pesos = pesosLibro;
  protected readonly c = new CargadorGrilla<CuentaLibro, FilaCuenta>(
    async (q) => {
      const r = await this.api.registrosPorCuenta(this.anio(), q);
      this.totales.set(r.totales);
      return r;
    },
    aFilaCuenta,
    ORDENABLES_CUENTA_LIBRO,
  );

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.anio();
      this.c.filtros.filtros();
      if (this.vista() !== 'cuentas') return;
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  async ngOnInit(): Promise<void> {
    try {
      this.anios.set(await this.api.aniosRegistros());
    } catch (e) {
      this.errorAnios.set(mensajeDeError(e));
    }
  }

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaCuenta | undefined;
    if (f) this.cuentaAbierta.set(f);
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vistaGrilla(), formato, `libro-por-cuenta-${this.anio()}`, aFilaCuenta);
  }
}
