import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import {
  FilterService,
  GridModule,
  type RecordClickEventArgs,
  ResizeService,
  type RowDataBoundEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import { ESTADOS_RECIBO, FichaRecibo, TIPOS_RECIBO } from '../recibos/ficha-recibo';
import { type ReciboDeFactura, RecibosApi } from '../recibos/recibos-api';

interface Fila extends ReciboDeFactura {
  fechaIso: string | null;
  estadoTexto: string;
  tipoTexto: string;
  aplicadoN: number;
  valorN: number;
}

const ESTADOS_FILTRO: OpcionFiltro[] = Object.values(ESTADOS_RECIBO).map((t) => ({
  valor: t,
  texto: t,
}));

/**
 * Pestaña «Recibos de caja» de la factura de venta: los recibos que la abonan (integros los ve en
 * Contabilidad › Recibos de caja, filtrando por la factura), en cualquier estado y con lo que cada
 * uno aplicó a esta factura. Clic o Enter abre la ficha del recibo debajo (anular borradores, X);
 * doble clic o Ctrl+Enter, en su ventana. P registra un pago nuevo (crea su recibo).
 */
@Component({
  selector: 'erp-recibos-factura',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FichaRecibo,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ResizeService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="acciones">
      @if (puedePagar()) {
        <button
          mat-stroked-button
          erpAtajo="P"
          erpAtajoEtiqueta="Registrar pago (recibo de caja)"
          (click)="pagar.emit()"
        >
          <mat-icon>payments</mat-icon> Registrar pago
        </button>
      }
    </div>
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (recibos(); as rs) {
      @if (rs.length === 0) {
        <p class="vacio">La factura no tiene recibos de caja.</p>
      } @else {
        <ejs-grid
          erpVistaGrilla="factura-recibos"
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
          [urlFila]="urlRecibo"
          (clicFila)="abrir($event)"
          (rowDataBound)="marcarFila($event)"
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
            />
          </ng-template>
          <e-columns>
            <e-column field="id" [isPrimaryKey]="true" [visible]="false" [showInColumnChooser]="false" />
            <e-column field="ref" headerText="Recibo" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="fechaIso" headerText="Fecha" width="120">
              <ng-template #template let-x>{{ x.fecha ?? '' }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="fechaIso" tipo="fecha" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="estadoTexto" headerText="Estado" width="120">
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="estadoTexto"
                  tipo="lista"
                  [opciones]="estadosFiltro"
                  [filtros]="filtros"
                />
              </ng-template>
            </e-column>
            <e-column field="tipoTexto" headerText="Tipo" width="110" [visible]="false">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tipoTexto" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="medioPago" headerText="Medio de pago" width="200">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="medioPago" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="observacion" headerText="Observación" width="220">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="observacion" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="aplicadoN"
              headerText="Aplicado a la factura"
              width="170"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>{{ pesos(x.aplicado) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="aplicadoN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="valorN"
              headerText="Valor del recibo"
              width="160"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>{{ pesos(x.valor) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="valorN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
        <div class="totales">
          <span>Aplicado por recibos validados{{ filtros.filtros().size ? ' (filtrados)' : '' }}</span>
          <strong class="moneda">{{ pesos(aplicadoValidado()) }}</strong>
        </div>
      }
    } @else if (!error()) {
      <p class="vacio">Cargando…</p>
    }
    @if (abierto(); as id) {
      <section class="ficha" aria-label="Recibo de caja">
        <header>
          <h3>Recibo de caja</h3>
          <a mat-button [href]="'/v/recibos/' + id" target="_blank" rel="noopener">
            <mat-icon>open_in_new</mat-icon> Abrir en una ventana
          </a>
          <button mat-button (click)="abierto.set(null)"><mat-icon>close</mat-icon> Cerrar</button>
        </header>
        <erp-ficha-recibo [id]="id" (cambiado)="cargar(); cambiado.emit()" />
      </section>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .acciones {
      display: flex;
      gap: 0.5rem;
      margin-bottom: 0.5rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-error);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .totales {
      display: flex;
      justify-content: flex-end;
      gap: 1rem;
      padding: 0.5rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    :host ::ng-deep .e-row.anulado td {
      color: var(--mat-sys-on-surface-variant);
      text-decoration: line-through;
    }
    .ficha {
      margin-top: 1rem;
      padding: 0.75rem 1rem;
      border: 1px solid var(--mat-sys-primary);
    }
    .ficha header {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .ficha h3 {
      flex: 1;
      margin: 0;
    }
  `,
})
export class RecibosFactura {
  private readonly api = inject(RecibosApi);
  readonly idFactura = input.required<number>();
  readonly puedePagar = input(false);
  readonly pagar = output<void>();
  /** Se anuló un borrador: la factura recarga su resumen. */
  readonly cambiado = output<void>();

  protected readonly pesos = formatoPesos;
  protected readonly estadosFiltro = ESTADOS_FILTRO;
  protected readonly filtros = new FiltrosGrilla();
  protected readonly recibos = signal<ReciboDeFactura[] | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly abierto = signal<number | null>(null);

  protected readonly filas = computed<Fila[]>(() =>
    (this.recibos() ?? [])
      .map((r) => ({
        ...r,
        fechaIso: r.fecha,
        estadoTexto: ESTADOS_RECIBO[r.estado],
        tipoTexto: TIPOS_RECIBO[r.tipo],
        aplicadoN: Number(r.aplicado),
        valorN: Number(r.valor),
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );

  /** Suma en centavos enteros (sin errores de coma flotante). */
  protected readonly aplicadoValidado = computed(() =>
    (
      this.filas()
        .filter((f) => f.estado === 'validado')
        .reduce((s, f) => s + Math.round(Number(f.aplicado) * 100), 0) / 100
    ).toFixed(2),
  );

  protected readonly urlRecibo = (r: Fila): string => `/v/recibos/${r.id}`;

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.idFactura();
      untracked(() => {
        this.abierto.set(null);
        this.filtros.limpiar();
        void this.cargar();
      });
    });
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.recibos.set(await this.api.deFactura(this.idFactura()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) this.abierto.set(f.id);
  }

  protected marcarFila(a: RowDataBoundEventArgs): void {
    if ((a.data as Fila | undefined)?.estado === 'anulado') a.row?.classList.add('anulado');
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filas().map((f) => ({ ...f, valor: Number(f.valor), aplicado: Number(f.aplicado) })),
      'factura-recibos',
    );
  }
}
