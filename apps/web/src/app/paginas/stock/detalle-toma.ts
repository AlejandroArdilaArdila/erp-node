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
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import { type LineaToma, StockApi, type TomaFila } from './stock-api';

/**
 * Toma física cerrada: encabezado, líneas (grilla con filtro por columna, ordenar, vista y
 * exportar; atajos de la grilla F, G, C, T, E, V, R y L), PDF y anular.
 */
@Component({
  selector: 'erp-detalle-toma',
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
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (t(); as t) {
      <div class="encabezado">
        <span class="estado" [class.anulado]="t.estado === 'anulado'">{{
          t.estado === 'anulado' ? 'Anulada' : 'Cerrada'
        }}</span>
        <strong
          >{{ t.almacen }} · Toma {{ t.numeroToma }} · {{ t.concepto ?? 'Sin concepto' }}</strong
        >
        <span class="espacio"></span>
        @if (sesion.tiene('integros.tomafisica.pdf_export')) {
          <a
            mat-stroked-button
            [href]="'/api/web/stock/toma/' + t.id + '/pdf'"
            target="_blank"
            rel="noopener"
          >
            <mat-icon>picture_as_pdf</mat-icon> PDF
          </a>
        }
        @if (puedeAnular() && t.estado === 'cerrado') {
          <button mat-stroked-button class="peligro" (click)="anular()" [disabled]="ocupado()">
            <mat-icon>undo</mat-icon> Anular
          </button>
        }
      </div>
      <dl class="info">
        <dt>Fecha</dt>
        <dd>{{ t.fecha ?? '—' }}</dd>
        <dt>Cerrada por</dt>
        <dd>{{ t.usuario ?? '—' }}</dd>
        <dt>Categorías</dt>
        <dd>{{ t.categorias || 'Todas las categorías' }}</dd>
        <dt>Productos contados</dt>
        <dd>{{ t.productos }} ({{ numero(t.totalToma) }} unidades)</dd>
        @if (+t.costoTotal !== 0 || +t.perdida !== 0) {
          <dt>Costo total</dt>
          <dd class="moneda">{{ pesos(t.costoTotal) }}</dd>
          <dt>Pérdida</dt>
          <dd class="moneda">{{ pesos(t.perdida) }}</dd>
        }
        @if (t.observacion) {
          <dt>Observación</dt>
          <dd>{{ t.observacion }}</dd>
        }
      </dl>
      <ejs-grid
        erpVistaGrilla="stock-detalle-toma"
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
            field="existenciaN"
            headerText="Existencia"
            width="110"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-l>{{ numero(l.existencia) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="existenciaN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="conteoN"
            headerText="Contado"
            width="110"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-l>{{
              l.conteo === null ? '' : numero(l.conteo)
            }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="conteoN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="diferenciaN"
            headerText="Diferencia"
            width="110"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-l>
              <span [class.negativo]="(l.diferenciaN ?? 0) > 0">{{
                l.diferencia === null ? '' : numero(l.diferencia)
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="diferenciaN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          @if (conPrecio()) {
            <e-column
              field="precioN"
              headerText="Precio"
              width="130"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-l>{{
                l.precio === null ? '' : pesos(l.precio)
              }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="precioN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
          }
          <e-column field="usuario" headerText="Contado por" width="150">
            <ng-template #template let-l>{{ l.usuario ?? '' }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .encabezado {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
      margin-bottom: 0.75rem;
    }
    .espacio {
      flex: 1;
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
    .peligro {
      color: var(--mat-sys-error);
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
    .negativo {
      color: var(--mat-sys-error);
    }
  `,
})
export class DetalleTomaComponente {
  private readonly api = inject(StockApi);
  protected readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly id = input.required<number>();
  readonly anulada = output<void>();

  protected readonly t = signal<TomaFila | null>(null);
  protected readonly lineas = signal<LineaToma[]>([]);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pesos = formatoPesos;
  protected readonly puedeAnular = computed(() => this.sesion.tiene('integros.tomafisica.anular'));
  protected readonly conPrecio = computed(() => this.lineas().some((l) => l.precio !== null));
  protected readonly filtros = new FiltrosGrilla();
  /** Filas de la grilla: números solo para ordenar y filtrar (se muestran los textos exactos). */
  protected readonly lineasVista = computed(() =>
    this.lineas()
      .map((l) => ({
        ...l,
        busqueda: `${l.ref} ${l.producto ?? ''}`.trim(),
        existenciaN: Number(l.existencia),
        conteoN: l.conteo === null ? null : Number(l.conteo),
        diferenciaN: l.diferencia === null ? null : Number(l.diferencia),
        precioN: l.precio === null ? null : Number(l.precio),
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
      const { lineas, ...t } = await this.api.toma(id);
      this.t.set(t);
      this.lineas.set(lineas);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected recargar(): void {
    void this.cargar(this.id());
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const t = this.t();
    void vista.exportar(
      formato,
      this.lineasVista().map((l) => ({
        busqueda: l.busqueda,
        existenciaN: l.existencia,
        conteoN: l.conteo ?? '',
        diferenciaN: l.diferencia ?? '',
        precioN: l.precio ?? '',
        usuario: l.usuario ?? '',
      })),
      t ? `toma-${t.numeroToma}` : 'stock-detalle-toma',
    );
  }

  protected numero(v: string): string {
    const n = Number(v);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : v;
  }

  protected async anular(): Promise<void> {
    const t = this.t();
    if (!t) return;
    const ok = await confirmar(this.dialogo, {
      titulo: `Anular ${t.ref}`,
      mensaje:
        'Se revierte la corrección de stock de cada producto con diferencia, al mismo precio. Esta acción no se puede deshacer.',
      aceptar: 'Anular toma',
      icono: 'undo',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.anularToma(t.id);
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 5000 });
      await this.cargar(t.id);
      this.anulada.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
