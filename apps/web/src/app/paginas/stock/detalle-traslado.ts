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
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { confirmar } from '../../nucleo/confirmacion';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import { type DetalleTraslado, StockApi } from './stock-api';

/**
 * Traslado interno con sus líneas (existencias de origen y destino antes del traslado y PMP), en
 * una grilla con filtro por columna, ordenar, vista y exportar (atajos de la grilla F, G, C, T, E,
 * V, R y L) y los totales debajo.
 */
@Component({
  selector: 'erp-detalle-traslado',
  imports: [
    BarraGrilla,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <div class="error" role="alert">
        <mat-icon>error</mat-icon>
        <div>
          {{ e }}
          @if (errores().length > 0) {
            <ul>
              @for (x of errores(); track $index) {
                <li>{{ x }}</li>
              }
            </ul>
          }
        </div>
      </div>
    }
    @if (t(); as t) {
      <div class="encabezado">
        <span class="estado" [class.anulado]="t.estado === 'anulado'">{{
          t.estado === 'anulado' ? 'Anulado' : 'Realizado'
        }}</span>
        <span class="ruta">
          <strong>{{ t.origen }}</strong> <mat-icon>arrow_forward</mat-icon>
          <strong>{{ t.destino }}</strong>
        </span>
        <span class="espacio"></span>
        @if (puedeAnular() && t.estado !== 'anulado') {
          <button mat-stroked-button class="peligro" (click)="anular()" [disabled]="ocupado()">
            <mat-icon>undo</mat-icon> Anular
          </button>
        }
      </div>
      <dl class="info">
        <dt>Fecha</dt>
        <dd>{{ fecha(t.fecha) }}</dd>
        <dt>Realizado por</dt>
        <dd>{{ t.usuario ?? '—' }}</dd>
        @if (t.nota) {
          <dt>Nota</dt>
          <dd>{{ t.nota }}</dd>
        }
      </dl>
      <ejs-grid
        erpVistaGrilla="stock-detalle-traslado"
        #vista="vistaGrilla"
        [dataSource]="lineasVista()"
        locale="es"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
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
            (recargar)="recargar()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="busqueda" headerText="Producto" width="280">
            <ng-template #template let-l>
              <strong>{{ l.ref }}</strong> {{ l.producto }}
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="busqueda" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="cantidadN"
            headerText="Cantidad"
            width="130"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-l>{{ numero(l.cantidad) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cantidadN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="stockOrigenN"
            headerText="En origen (antes)"
            width="130"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-l>{{ numero(l.stockOrigen) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="stockOrigenN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="stockDestinoN"
            headerText="En destino (antes)"
            width="130"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-l>{{ numero(l.stockDestino) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="stockDestinoN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="pmpN"
            headerText="Costo (PMP)"
            width="140"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-l>{{ pesos(l.pmp) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="pmpN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
      <div class="totales">
        <span>{{ t.productos }} productos</span>
        <span
          >Unidades trasladadas <strong class="num">{{ numero(t.unidades) }}</strong></span
        >
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      padding: 0.6rem 0.9rem;
      margin-bottom: 0.75rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .error ul {
      margin: 0.25rem 0 0;
      padding-left: 1.1rem;
    }
    .espacio {
      flex: 1;
    }
    button.peligro {
      color: var(--mat-sys-error);
    }
    .encabezado {
      display: flex;
      align-items: center;
      gap: 1rem;
      margin-bottom: 0.75rem;
    }
    .ruta {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      font: var(--mat-sys-title-medium);
    }
    .estado {
      padding: 0.1rem 0.6rem;
      font-size: 0.8rem;
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado.anulado {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .info {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.25rem 1rem;
      margin: 0 0 1rem;
      font-size: 0.9rem;
    }
    .info dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .info dd {
      margin: 0;
    }
    .totales {
      display: flex;
      justify-content: flex-end;
      gap: 1.5rem;
      padding: 0.35rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-top: 0;
      background: var(--mat-sys-surface-container-high);
      font-weight: 600;
    }
    .num {
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class DetalleTrasladoComponente {
  private readonly api = inject(StockApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly id = input.required<number>();
  /** Se anuló: la grilla y el resumen se refrescan. */
  readonly anulado = output<void>();
  protected readonly puedeAnular = computed(() => this.sesion.tiene('integros.traslados.anular'));
  protected readonly ocupado = signal(false);
  protected readonly errores = signal<string[]>([]);
  protected readonly t = signal<DetalleTraslado | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pesos = formatoPesos;
  protected readonly filtros = new FiltrosGrilla();
  /** Filas de la grilla: números solo para ordenar y filtrar (se muestran los textos exactos). */
  protected readonly lineasVista = computed(() =>
    (this.t()?.lineas ?? [])
      .map((l) => ({
        ...l,
        busqueda: `${l.ref ?? ''} ${l.producto ?? ''}`.trim(),
        cantidadN: Number(l.cantidad),
        stockOrigenN: Number(l.stockOrigen),
        stockDestinoN: Number(l.stockDestino),
        pmpN: Number(l.pmp),
      }))
      .filter((l) => this.filtros.cumple(l as unknown as Record<string, unknown>)),
  );

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id));
    });
  }

  private async cargar(id: number): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.t.set(await this.api.traslado(id));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected async anular(): Promise<void> {
    const t = this.t();
    if (!t) return;
    const ok = await confirmar(this.dialogo, {
      titulo: `Anular ${t.ref}`,
      mensaje: `Se devuelven ${t.productos} productos (${this.numero(t.unidades)} unidades) de ${t.destino} a ${t.origen}, al mismo costo con que se trasladaron.`,
      aceptar: 'Anular traslado',
      icono: 'undo',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    this.errores.set([]);
    try {
      const r = await this.api.anularTraslado(t.id);
      this.aviso.open(`Traslado ${r.ref} anulado.`, 'Cerrar', { duration: 4000 });
      await this.cargar(t.id);
      this.anulado.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
      const detalle = (e as { error?: { errores?: unknown } }).error?.errores;
      if (Array.isArray(detalle)) {
        this.errores.set(detalle.map(String));
        this.error.set('No se puede anular:');
      }
    } finally {
      this.ocupado.set(false);
    }
  }

  protected recargar(): void {
    void this.cargar(this.id());
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.lineasVista().map((l) => ({
        busqueda: l.busqueda,
        cantidadN: l.cantidad,
        stockOrigenN: l.stockOrigen,
        stockDestinoN: l.stockDestino,
        pmpN: l.pmp,
      })),
      this.t()?.ref ?? 'stock-detalle-traslado',
    );
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a} ${h?.slice(0, 5) ?? ''}`;
  }
}
