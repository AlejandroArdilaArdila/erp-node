import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  ComprasSugeridasApi,
  type DetalleAnalisis,
  type ResumenAnalisis,
} from './compras-sugeridas-api';

const PERIODOS: Record<string, string> = { week: 'Semanal', '15d': 'Quincenal', month: 'Mensual' };
const URGENCIAS: OpcionFiltro[] = ['Quiebre', 'Critico', 'Alerta', 'OK'].map((u) => ({
  valor: u,
  texto: u,
}));

type ProductoAnalisis = DetalleAnalisis['productos'][number];
type FilaProducto = ProductoAnalisis & {
  producto: string;
  stockN: number | null;
  enCaminoN: number | null;
  sugerN: number | null;
  margenN: number | null;
};
type FilaAnalisis = ResumenAnalisis & {
  periodoTexto: string;
  urgencias: string;
  original: ResumenAnalisis;
};

/** Texto numérico a número para ordenar y filtrar (vacío: null). */
const numero = (v: string | null | undefined): number | null =>
  v === null || v === undefined || v.trim() === '' ? null : Number(v);

/** "Guardar análisis": notas opcionales. Teclas: Enter o C guarda. */
@Component({
  selector: 'erp-notas-analisis',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Guardar análisis</h2>
    <mat-dialog-content>
      <p class="ayuda">
        Se guarda lo que muestra la grilla (con sus filtros) en el historial: conteos por urgencia y
        el detalle de cada producto.
      </p>
      <mat-form-field subscriptSizing="dynamic" class="ancho">
        <mat-label>Notas (opcional)</mat-label>
        <input
          matInput
          maxlength="500"
          placeholder="Ej.: revisión semanal"
          [(ngModel)]="notas"
          (keydown.enter)="guardar()"
          cdkFocusInitial
        />
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button
        mat-flat-button
        erpAtajo="C"
        erpAtajoEtiqueta="Guardar el análisis"
        (click)="guardar()"
      >
        Guardar
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .ayuda {
      margin-top: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .ancho {
      width: 100%;
    }
  `,
})
export class NotasAnalisis {
  private readonly ref = inject(MatDialogRef<NotasAnalisis, string>);
  protected notas = '';
  protected guardar(): void {
    this.ref.close(this.notas.trim());
  }
}

/**
 * Historial de análisis de Compras sugeridas (pestaña "Historial" de integros): los análisis
 * guardados, del más reciente, y su detalle (filtros con que se calculó y cada producto; integros
 * no dejaba verlo). Elimina quien lo guardó o un administrador.
 *
 * La lista y el detalle son grillas con filtros por columna, exportar y vista (claves
 * `compras-sugeridas-historial` y `compras-sugeridas-historial-detalle`).
 *
 * Teclas: B buscar; G ir a las filas (↑ ↓) y Enter abre el detalle (Ctrl+Enter también); V volver
 * a la lista; X eliminar el análisis; de las grillas: F filtrar, C columnas, T vista.
 */
@Component({
  selector: 'erp-historial-compras-sugeridas',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSlideToggleModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="historial" aria-label="Historial de análisis">
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (detalle(); as d) {
        <div class="fila">
          <button
            mat-stroked-button
            erpAtajo="V"
            erpAtajoEtiqueta="Volver a la lista"
            (click)="volver()"
          >
            <mat-icon>arrow_back</mat-icon> Volver
          </button>
          <span class="espacio"></span>
          @if (d.puedeBorrar) {
            <button
              mat-stroked-button
              class="peligro"
              erpAtajo="X"
              erpAtajoEtiqueta="Eliminar el análisis"
              (click)="borrar(d)"
              [disabled]="ocupado()"
            >
              <mat-icon>delete</mat-icon> Eliminar
            </button>
          }
        </div>
        <dl class="datos">
          <dt>Guardado</dt>
          <dd>{{ d.fecha }} por {{ d.usuario ?? 'desconocido' }}</dd>
          <dt>Período</dt>
          <dd>{{ periodo(d) }}</dd>
          @if (d.notas) {
            <dt>Notas</dt>
            <dd>{{ d.notas }}</dd>
          }
          <dt>Urgencias</dt>
          <dd>
            {{ d.total }} productos: {{ d.quiebre }} quiebre · {{ d.critico }} crítico ·
            {{ d.alerta }} alerta · {{ d.ok }} OK
          </dd>
          @if (d.filtros; as f) {
            <dt>Precio de compra</dt>
            <dd>{{ f.fuente }}</dd>
            <dt>Almacenes</dt>
            <dd>{{ f.almacenes.length ? f.almacenes.join(', ') : 'Todos' }}</dd>
            @if (f.categoriasProducto.length) {
              <dt>Categorías de producto</dt>
              <dd>{{ f.categoriasProducto.join(', ') }}</dd>
            }
            @if (f.categoriasProveedor.length) {
              <dt>Categorías de proveedor</dt>
              <dd>{{ f.categoriasProveedor.join(', ') }}</dd>
            }
            @if (f.soloPendientes) {
              <dt>Filtro</dt>
              <dd>Solo pendientes</dd>
            }
            @if (f.columnas.length) {
              <dt>Filtros de columna</dt>
              <dd>{{ f.columnas.length }}</dd>
            }
          } @else {
            <dt>Filtros</dt>
            <dd>No guardados (análisis de integros)</dd>
          }
        </dl>
        <div class="fila">
          <mat-form-field subscriptSizing="dynamic" class="ancho">
            <mat-icon matIconPrefix>search</mat-icon>
            <input
              matInput
              erpAtajo="B"
              erpAtajoEtiqueta="Buscar producto"
              placeholder="Producto (referencia o nombre)"
              [ngModel]="qProducto()"
              (ngModelChange)="qProducto.set($event)"
            />
          </mat-form-field>
          <mat-slide-toggle
            [ngModel]="soloPendientes()"
            (ngModelChange)="soloPendientes.set($event)"
          >
            Solo pendientes
          </mat-slide-toggle>
        </div>
        <p class="pista">{{ productos().length }} productos</p>
        <ejs-grid
          erpVistaGrilla="compras-sugeridas-historial-detalle"
          #vistaD="vistaGrilla"
          [dataSource]="productos()"
          locale="es"
          [allowPaging]="true"
          [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
              [vista]="vistaD"
              [filtrosActivos]="filtrosD.filtros().size"
              [exportable]="true"
              [ocupado]="ocupado()"
              (excel)="exportarDetalle(vistaD, 'excel')"
              (csv)="exportarDetalle(vistaD, 'csv')"
              (recargar)="abrir(d)"
              (quitarFiltros)="filtrosD.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="producto" headerText="Producto" width="260">
              <ng-template #template let-p>
                {{ p.nombre }}<span class="pista">{{ p.ref }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="producto" tipo="texto" [filtros]="filtrosD" />
              </ng-template>
            </e-column>
            @if (conAlmacen()) {
              <e-column field="almacen" headerText="Almacén" width="140">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="almacen" tipo="texto" [filtros]="filtrosD" />
                </ng-template>
              </e-column>
            }
            <e-column field="urgencia" headerText="Urgencia" width="110">
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="urgencia"
                  tipo="lista"
                  [filtros]="filtrosD"
                  [opciones]="opcionesUrgencia"
                />
              </ng-template>
            </e-column>
            <e-column field="stockN" headerText="Stock" width="100" textAlign="Right" type="number">
              <ng-template #template let-p>{{ p.stock }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="stockN" tipo="numero" [filtros]="filtrosD" />
              </ng-template>
            </e-column>
            <e-column
              field="enCaminoN"
              headerText="En camino"
              width="100"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-p>{{ p.enCamino ?? '' }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="enCaminoN" tipo="numero" [filtros]="filtrosD" />
              </ng-template>
            </e-column>
            <e-column
              field="sugerN"
              headerText="Sugerencia"
              width="110"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-p>{{ p.suger }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="sugerN" tipo="numero" [filtros]="filtrosD" />
              </ng-template>
            </e-column>
            <e-column
              field="margenN"
              headerText="Margen %"
              width="100"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-p>{{ p.margen ?? '' }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="margenN" tipo="numero" [filtros]="filtrosD" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      } @else {
        <div class="fila">
          <mat-form-field subscriptSizing="dynamic" class="ancho">
            <mat-icon matIconPrefix>search</mat-icon>
            <input
              matInput
              erpAtajo="B"
              erpAtajoEtiqueta="Buscar análisis"
              placeholder="Notas, proveedor o usuario"
              [ngModel]="q()"
              (ngModelChange)="buscar($event)"
            />
          </mat-form-field>
        </div>
        <ejs-grid
          erpVistaGrilla="compras-sugeridas-historial"
          class="lista"
          #vista="vistaGrilla"
          [dataSource]="filasVista()"
          locale="es"
          [allowPaging]="true"
          [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
          [urlFila]="sinVentana"
          (clicFila)="abrir($any($event.rowData).original)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="filtros.filtros().size"
              [exportable]="true"
              [ocupado]="ocupado()"
              (excel)="exportar(vista, 'excel')"
              (csv)="exportar(vista, 'csv')"
              (recargar)="cargar()"
              (quitarFiltros)="filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="fecha" headerText="Fecha" width="160">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="usuario" headerText="Usuario" width="140">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="periodoTexto" headerText="Período" width="240">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="periodoTexto" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="total"
              headerText="Productos"
              width="110"
              textAlign="Right"
              type="number"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="total" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="urgencias" headerText="Q / C / A / OK" width="140" textAlign="Right">
              <ng-template #headerTemplate>
                <span matTooltip="Quiebre / Crítico / Alerta / OK">Q / C / A / OK</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="urgencias" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="notas" headerText="Notas" width="240">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="notas" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
        @if (filas().length < total()) {
          <button mat-button (click)="mas()" [disabled]="ocupado()">
            Ver más ({{ filas().length }} de {{ total() }})
          </button>
        }
      }
    </section>
  `,
  styles: `
    .historial {
      padding: 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .error {
      color: var(--mat-sys-error);
      display: flex;
      gap: 0.5rem;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .espacio {
      flex: 1;
    }
    .ancho {
      flex: 1;
      min-width: 18rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .datos {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.25rem 1rem;
      margin: 0;
    }
    .datos dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
    }
    .lista ::ng-deep .e-row {
      cursor: pointer;
    }
    .pista {
      display: block;
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class HistorialComprasSugeridas implements OnInit {
  private readonly api = inject(ComprasSugeridasApi);
  private readonly dialogo = inject(MatDialog);

  protected readonly q = signal('');
  protected readonly filas = signal<ResumenAnalisis[]>([]);
  protected readonly total = signal(0);
  protected readonly detalle = signal<DetalleAnalisis | null>(null);
  protected readonly qProducto = signal('');
  protected readonly soloPendientes = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly conAlmacen = computed(
    () => this.detalle()?.productos.some((p) => !!p.almacen) ?? false,
  );
  protected readonly filtros = new FiltrosGrilla();
  protected readonly filtrosD = new FiltrosGrilla();
  protected readonly opcionesUrgencia = URGENCIAS;
  /** La lista no tiene ventana propia: doble clic y Ctrl+Enter también abren el detalle. */
  protected readonly sinVentana = (): string | null => null;
  protected readonly filasVista = computed<FilaAnalisis[]>(() =>
    this.filas()
      .map((h) => ({
        ...h,
        periodoTexto: this.periodo(h),
        urgencias: `${h.quiebre} / ${h.critico} / ${h.alerta} / ${h.ok}`,
        original: h,
      }))
      .filter((h) => this.filtros.cumple(h as unknown as Record<string, unknown>)),
  );
  /** Productos del detalle: el buscador, "Solo pendientes" y los filtros de columna. */
  protected readonly productos = computed<FilaProducto[]>(() => {
    const d = this.detalle();
    if (!d) return [];
    const q = this.qProducto().trim().toLowerCase();
    return d.productos
      .filter(
        (p) =>
          (!this.soloPendientes() || ['Quiebre', 'Critico', 'Alerta'].includes(p.urgencia)) &&
          (q === '' || p.ref.toLowerCase().includes(q) || p.nombre.toLowerCase().includes(q)),
      )
      .map((p) => ({
        ...p,
        producto: `${p.nombre} ${p.ref}`,
        stockN: numero(p.stock),
        enCaminoN: numero(p.enCamino),
        sugerN: numero(p.suger),
        margenN: numero(p.margen),
      }))
      .filter((p) => this.filtrosD.cumple(p as unknown as Record<string, unknown>));
  });
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.espera));
  }

  ngOnInit(): void {
    void this.cargar();
  }

  /** Recarga la lista (p. ej. al guardar un análisis nuevo). */
  recargar(): void {
    this.detalle.set(null);
    void this.cargar();
  }

  protected periodo(h: ResumenAnalisis): string {
    const p = PERIODOS[h.periodo] ?? h.periodo;
    return h.fechaInicio && h.fechaFin ? `${p}, del ${h.fechaInicio} al ${h.fechaFin}` : p;
  }

  protected buscar(q: string): void {
    this.q.set(q);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.cargar(), 300);
  }

  protected async cargar(desde = 0): Promise<void> {
    const n = ++this.peticion;
    try {
      const r = await this.api.historial(this.q().trim(), desde);
      if (n !== this.peticion) return;
      this.filas.set(desde === 0 ? r.filas : [...this.filas(), ...r.filas]);
      this.total.set(r.total);
      this.error.set(null);
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected async mas(): Promise<void> {
    this.ocupado.set(true);
    await this.cargar(this.filas().length);
    this.ocupado.set(false);
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasVista().map(({ original: _o, ...h }) => h),
      'historial-compras-sugeridas',
    );
  }

  protected exportarDetalle(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.productos().map((p) => ({ ...p, producto: `${p.ref} ${p.nombre}` })),
      'analisis-compras-sugeridas',
    );
  }

  protected async abrir(h: ResumenAnalisis): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.qProducto.set('');
      this.soloPendientes.set(false);
      this.filtrosD.limpiar();
      this.detalle.set(await this.api.analisis(h.id));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected volver(): void {
    this.detalle.set(null);
  }

  protected async borrar(d: DetalleAnalisis): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar el análisis',
      mensaje: `¿Eliminar el análisis del ${d.fecha}${d.notas ? ` (${d.notas})` : ''}?`,
      aceptar: 'Eliminar',
      peligro: true,
      icono: 'delete',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.borrarAnalisis(d.id);
      this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
