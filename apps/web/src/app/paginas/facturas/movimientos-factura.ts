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
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { FacturasApi, type MovimientoContable, type MovimientosFactura } from './facturas-api';

/** Débito y crédito como integros: $36.400,00. */
function pesosContables(v: string): string {
  const n = Number(v);
  return `$${n.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Fila de la grilla: los montos como número solo para ordenar y filtrar (se muestran los textos). */
type FilaMovimiento = MovimientoContable & { debitoN: number; creditoN: number };

/** Suma exacta de montos decimales (en centavos enteros). */
const sumar = (xs: string[]): string =>
  (xs.reduce((s, v) => s + Math.round(Number(v) * 100), 0) / 100).toFixed(2);

/**
 * Pestaña Movimientos contables de la factura (custom/integros/cuentasContables.php): el asiento
 * registrado o, si la factura no está contabilizada, la vista previa del asiento que se generaría;
 * si la configuración contable no lo permite, el motivo. Grilla con filtros por columna, exportar y
 * vista (clave `factura-movimientos`); bajo la grilla, los totales del asiento y, si hay filtros,
 * los de las filas filtradas.
 */
@Component({
  selector: 'erp-movimientos-factura',
  imports: [
    BarraGrilla,
    ClicFila,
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
    @if (m(); as m) {
      @switch (m.estado) {
        <!-- Registrado y vista previa van en la barra de la grilla; sin movimientos, aquí. -->
        @case ('registrado') {
          @if (m.movimientos.length === 0) {
            <p class="aviso ok"><mat-icon>verified</mat-icon> Asiento registrado en contabilidad.</p>
          }
        }
        @case ('vista_previa') {
          @if (m.movimientos.length === 0) {
            <p class="aviso info">
              <mat-icon>visibility</mat-icon>
              <span><strong>Factura sin contabilizar.</strong> Sin asiento que generar.</span>
            </p>
          }
        }
        @case ('error') {
          <p class="aviso error" role="alert">
            <mat-icon>error</mat-icon>
            <span
              ><strong>No se puede generar el asiento.</strong>
              {{ m.mensaje ?? 'Revise la configuración contable.' }}</span
            >
          </p>
        }
      }
      @if (m.errorContable && m.estado !== 'registrado' && m.errorContable !== m.mensaje) {
        <p class="aviso alerta">
          <mat-icon>warning</mat-icon>
          <span><strong>Último intento de contabilizar:</strong> {{ m.errorContable }}</span>
        </p>
      }
      @if (m.movimientos.length > 0) {
        <div class="grilla">
        <ejs-grid
          erpVistaGrilla="factura-movimientos"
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
          [urlFila]="urlTercero"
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
              @if (m.estado === 'registrado') {
                <span class="estado ok"
                  ><mat-icon>verified</mat-icon> Asiento registrado en contabilidad.</span
                >
              } @else if (m.estado === 'vista_previa') {
                <span
                  class="estado info"
                  title="Vista previa del asiento que se generaría con la configuración contable actual."
                  ><mat-icon>visibility</mat-icon> Factura sin contabilizar: vista previa del
                  asiento.</span
                >
              }
            </erp-barra-grilla>
          </ng-template>
          <e-columns>
            <e-column field="cuenta" headerText="Código" width="120">
              <ng-template #template let-x
                ><span class="codigo">{{ x.cuenta }}</span></ng-template
              >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="cuenta" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="nombreCuenta" headerText="Cuenta contable" width="260">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="nombreCuenta" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="tercero" headerText="Tercero" width="220">
              <ng-template #template let-x>
                @if (x.idTercero) {
                  <a [href]="'/v/terceros/' + x.idTercero" target="_blank" rel="noopener">{{
                    x.tercero
                  }}</a>
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="debitoN"
              headerText="Débito"
              width="150"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>{{ pesos(x.debito) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="debitoN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="creditoN"
              headerText="Crédito"
              width="150"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>{{ pesos(x.credito) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="creditoN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
        </div>
        <div class="totales">
          @if (filtros.filtros().size) {
            <span>Filas filtradas</span>
            <span
              >Débito <strong>{{ pesos(totalesFiltrados().debito) }}</strong></span
            >
            <span
              >Crédito <strong>{{ pesos(totalesFiltrados().credito) }}</strong></span
            >
            <span class="separador"></span>
          }
          <span>Total</span>
          <span
            >Débito <strong>{{ pesos(m.totalDebito) }}</strong></span
          >
          <span
            >Crédito <strong>{{ pesos(m.totalCredito) }}</strong></span
          >
        </div>
        @if (m.totalDebito !== m.totalCredito) {
          <p class="aviso error"><mat-icon>balance</mat-icon> El asiento no está cuadrado.</p>
        }
      }
    }
  `,
  styles: `
    /* Llena lo visible de la pestaña: la grilla se desplaza sola; avisos y totales quedan fijos. */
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
      align-items: flex-start;
      gap: 0.6rem;
      padding: 0.7rem 1rem;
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
    }
    .estado mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
    .estado.ok {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado.info {
      background: var(--erp-info-fondo);
      color: var(--erp-info);
    }
    .aviso.info {
      background: var(--erp-info-fondo);
      color: var(--erp-info);
    }
    .aviso.ok {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .aviso.alerta {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 12%, transparent);
    }
    .aviso.error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .totales {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.4rem 1.5rem;
      padding: 0.5rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .separador {
      width: 1px;
      height: 1.2rem;
      background: var(--mat-sys-outline-variant);
    }
    .codigo {
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class PestanaMovimientosFactura implements OnInit {
  private readonly api = inject(FacturasApi);
  readonly idFactura = input.required<number>();
  protected readonly m = signal<MovimientosFactura | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pesos = pesosContables;
  protected readonly filtros = new FiltrosGrilla();
  /** Doble clic o Ctrl+Enter en un movimiento: abre su tercero. */
  protected readonly urlTercero = (x: { idTercero: number | null }): string | null =>
    x.idTercero ? `/v/terceros/${x.idTercero}` : null;

  protected readonly filas = computed<FilaMovimiento[]>(() =>
    (this.m()?.movimientos ?? [])
      .map((x) => ({ ...x, debitoN: Number(x.debito), creditoN: Number(x.credito) }))
      .filter((x) => this.filtros.cumple(x as unknown as Record<string, unknown>)),
  );
  protected readonly totalesFiltrados = computed(() => ({
    debito: sumar(this.filas().map((x) => x.debito)),
    credito: sumar(this.filas().map((x) => x.credito)),
  }));

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.m.set(await this.api.movimientosContables(this.idFactura()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(formato, this.filas(), 'factura-movimientos');
  }
}
