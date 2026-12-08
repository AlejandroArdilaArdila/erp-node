import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  type OnInit,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  type MatAutocompleteSelectedEvent,
  MatAutocompleteModule,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { type BodegaCorta, type ProductoTraslado, StockApi } from './stock-api';
import { CeldaProducto } from '../../nucleo/celda-producto';

interface Linea extends ProductoTraslado {
  cantidad: string;
}

const CANTIDAD = /^\d{1,15}([.,]\d{1,8})?$/;

/**
 * Traslado interno nuevo (reemplaza trasladoInterno.php de integros): bodega de origen y destino
 * (abiertas o solo para movimientos internos), productos con existencias en el origen (búsqueda
 * por referencia, nombre o código de barras) y cantidad de cada uno. El servidor vuelve a revisar
 * las existencias con los productos bloqueados.
 *
 * Los productos van en una grilla (filtro por columna, ordenar, vista, exportar; "Recargar" vuelve
 * a leer las existencias en el origen) con la cantidad editable en la fila. Teclado en las
 * cantidades: ↓/Enter la de abajo, ↑/Mayús+Enter la de arriba; Ctrl+S traslada (pide confirmar).
 * Atajos: A agregar producto (además de los de la grilla: F, G, C, T, E, V, R y L).
 */
@Component({
  selector: 'erp-nuevo-traslado',
  imports: [
    CeldaProducto,
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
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

    <div class="fila">
      <mat-form-field>
        <mat-label>Bodega de origen</mat-label>
        <mat-select [ngModel]="origen()" (ngModelChange)="cambiarOrigen($event)" required>
          @for (b of abiertas(); track b.id) {
            <mat-option [value]="b.id">{{ b.ref }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-icon class="flecha">arrow_forward</mat-icon>
      <mat-form-field>
        <mat-label>Bodega de destino</mat-label>
        <mat-select [ngModel]="destino()" (ngModelChange)="destino.set($event)" required>
          @for (b of abiertas(); track b.id) {
            <mat-option [value]="b.id" [disabled]="b.id === origen()">{{ b.ref }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
    </div>
    @if (abiertas().length < 2 && !cargando()) {
      <p class="aviso">
        <mat-icon>info</mat-icon> Para trasladar se necesitan al menos dos bodegas abiertas. Cree
        otra en la pestaña Bodegas.
      </p>
    }

    <mat-form-field class="ancho-total">
      <mat-label>Agregar producto</mat-label>
      <mat-icon matIconPrefix>add</mat-icon>
      <input
        matInput
        erpAtajo="A"
        erpAtajoEtiqueta="Agregar producto"
        [ngModel]="buscar()"
        (ngModelChange)="buscarProductos($event)"
        [matAutocomplete]="auto"
        [disabled]="!origen()"
        placeholder="Referencia, nombre o código de barras"
        autocomplete="off"
      />
      <mat-autocomplete
        #auto="matAutocomplete"
        [displayWith]="sinTexto"
        (optionSelected)="agregar($event)"
      >
        @for (p of candidatos(); track p.id) {
          <mat-option [value]="p" [disabled]="enLista().has(p.id)">
            <span class="opcion">
              <span>{{ p.ref }} · {{ p.nombre }}</span>
              <small>Existencias: {{ numero(p.existencia) }}</small>
            </span>
          </mat-option>
        } @empty {
          @if (buscar().trim()) {
            <mat-option disabled>Sin productos con existencias en el origen</mat-option>
          }
        }
      </mat-autocomplete>
      @if (!origen()) {
        <mat-hint>Elija primero la bodega de origen</mat-hint>
      }
    </mat-form-field>

    @if (lineas().length > 0) {
      <ejs-grid
        erpVistaGrilla="stock-nuevo-traslado"
        #vista="vistaGrilla"
        [dataSource]="visibles()"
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
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="filtros.filtros().size"
            [exportable]="true"
            [ocupado]="ocupado()"
            ayudaExcel="Exportar a Excel los productos del traslado (con los filtros aplicados)"
            (excel)="exportar(vista, 'excel')"
            (csv)="exportar(vista, 'csv')"
            (recargar)="recargarExistencias()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="id" [isPrimaryKey]="true" [visible]="false" />
          <e-column field="busqueda" headerText="Producto" width="300">
            <ng-template #template let-x>
              <erp-celda-producto
                [nombre]="x.nombre"
                [ref]="x.ref"
                [idProducto]="x.id"
              />
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="busqueda" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="existenciaN"
            headerText="En origen"
            width="120"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-x>{{ numero(x.existencia) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="existenciaN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="cantidad"
            headerText="Cantidad"
            width="170"
            textAlign="Right"
            [allowFiltering]="false"
            [allowSorting]="false"
          >
            <ng-template #template let-x>
              @if (linea(x.id); as l) {
                <input
                  class="cantidad celda"
                  [class.mal]="!valida(l)"
                  inputmode="decimal"
                  [ngModel]="l.cantidad"
                  (ngModelChange)="cambiarCantidad(x.id, $event)"
                  (keydown)="teclaCelda($event)"
                  (click)="$event.stopPropagation()"
                  [attr.aria-label]="'Cantidad de ' + l.ref"
                />
                @if (excede(l)) {
                  <small class="mal">Supera las existencias</small>
                }
              }
            </ng-template>
          </e-column>
          <e-column
            headerText=""
            width="64"
            textAlign="Center"
            [allowFiltering]="false"
            [allowSorting]="false"
            [allowReordering]="false"
            [showInColumnChooser]="false"
          >
            <ng-template #template let-x>
              <button
                mat-icon-button
                type="button"
                (click)="quitar(x.id)"
                (keydown)="$event.stopPropagation()"
                [attr.aria-label]="'Quitar ' + x.ref"
              >
                <mat-icon>close</mat-icon>
              </button>
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
      <div class="totales">
        <span>{{ lineas().length }} productos</span>
        <span
          >Unidades <strong class="num">{{ numero(String(totalUnidades())) }}</strong></span
        >
      </div>
    }

    <mat-form-field class="ancho-total nota">
      <mat-label>Nota</mat-label>
      <input matInput [ngModel]="nota()" (ngModelChange)="nota.set($event)" maxlength="250" />
    </mat-form-field>

    <div class="pie">
      <button mat-flat-button (click)="trasladar()" [disabled]="!listo() || ocupado()">
        <mat-icon>local_shipping</mat-icon> Trasladar
      </button>
    </div>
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
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 12rem;
    }
    .flecha {
      color: var(--mat-sys-on-surface-variant);
      margin-bottom: 1.25rem;
    }
    .ancho-total {
      width: 100%;
    }
    .nota {
      margin-top: 1rem;
    }
    .opcion {
      display: flex;
      flex-direction: column;
      line-height: 1.2;
    }
    .opcion small {
      color: var(--mat-sys-on-surface-variant);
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
    .cantidad {
      width: 7rem;
      padding: 0.3rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      text-align: right;
    }
    .cantidad.mal {
      border-color: var(--mat-sys-error);
    }
    small.mal {
      display: block;
      color: var(--mat-sys-error);
    }
    .pie {
      position: sticky;
      bottom: -1.5rem;
      display: flex;
      justify-content: flex-end;
      padding: 0.75rem 0;
      background: var(--mat-sys-surface);
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
  `,
})
export class NuevoTraslado implements OnInit {
  private readonly api = inject(StockApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly hecho = output<number>();

  protected readonly String = String;
  protected readonly sinTexto = () => '';
  private readonly bodegas = signal<BodegaCorta[]>([]);
  protected readonly abiertas = computed(() => this.bodegas().filter((b) => b.estado !== 0));
  protected readonly origen = signal<number | null>(null);
  protected readonly destino = signal<number | null>(null);
  protected readonly nota = signal('');
  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ProductoTraslado[]>([]);
  protected readonly lineas = signal<Linea[]>([]);
  protected readonly cargando = signal(true);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errores = signal<string[]>([]);
  /** Línea por producto, siempre al día (la grilla no se redibuja al escribir la cantidad). */
  private readonly porId = computed(() => new Map(this.lineas().map((l) => [l.id, l])));
  protected readonly filtros = new FiltrosGrilla();
  /** Sube al recargar las existencias: la grilla recibe otra lista. */
  private readonly version = signal(0);
  /**
   * Solo cambia con los productos (agregar o quitar) o al recargar: escribir una cantidad no le
   * cambia la lista a la grilla (se redibujaría entera y la casilla perdería el foco).
   */
  private readonly estructura = computed(
    () =>
      `${this.version()}|${this.lineas()
        .map((l) => l.id)
        .join(',')}`,
  );
  protected readonly visibles = computed(() => {
    this.estructura();
    return untracked(this.lineas)
      .map((l) => ({
        ...l,
        busqueda: `${l.ref} ${l.nombre ?? ''}`.trim(),
        existenciaN: Number(l.existencia),
      }))
      .filter((l) => this.filtros.cumple(l as unknown as Record<string, unknown>));
  });
  protected readonly enLista = computed(() => new Set(this.lineas().map((l) => l.id)));
  protected readonly totalUnidades = computed(() =>
    this.lineas().reduce((s, l) => s + (Number(l.cantidad.replace(',', '.')) || 0), 0),
  );
  protected readonly listo = computed(
    () =>
      this.origen() !== null &&
      this.destino() !== null &&
      this.origen() !== this.destino() &&
      this.lineas().length > 0 &&
      this.lineas().every((l) => this.valida(l)),
  );
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  constructor() {
    inject(Syncfusion).preparar();
    inject(DestroyRef).onDestroy(() => clearTimeout(this.espera));
  }

  async ngOnInit(): Promise<void> {
    try {
      this.bodegas.set(await this.api.listaBodegas());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  /** Hay algo escrito (para preguntar antes de cerrar el panel). */
  sucio(): boolean {
    return this.lineas().length > 0;
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  protected valida(l: Linea): boolean {
    return CANTIDAD.test(l.cantidad.trim()) && Number(l.cantidad.replace(',', '.')) > 0;
  }

  protected excede(l: Linea): boolean {
    return this.valida(l) && Number(l.cantidad.replace(',', '.')) > Number(l.existencia);
  }

  protected async cambiarOrigen(id: number): Promise<void> {
    if (this.lineas().length > 0 && id !== this.origen()) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Cambiar la bodega de origen',
        mensaje: 'Las existencias son de la bodega anterior: se quitan los productos agregados.',
        aceptar: 'Cambiar',
        cancelar: 'Dejar como está',
      });
      if (!ok) {
        // El selector ya cambió: se vuelve a pintar con el valor anterior.
        this.origen.set(this.origen());
        return;
      }
      this.lineas.set([]);
    }
    this.origen.set(id);
    if (this.destino() === id) this.destino.set(null);
    this.candidatos.set([]);
  }

  protected buscarProductos(texto: string | ProductoTraslado): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedir(texto), 250);
  }

  private async pedir(texto: string): Promise<void> {
    const numero = ++this.peticion;
    const origen = this.origen();
    if (!texto.trim() || origen === null) {
      this.candidatos.set([]);
      return;
    }
    try {
      const r = await this.api.productosTraslado(origen, texto.trim());
      if (numero === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected agregar(e: MatAutocompleteSelectedEvent): void {
    const p = e.option.value as ProductoTraslado;
    if (!this.enLista().has(p.id)) this.lineas.update((l) => [...l, { ...p, cantidad: '1' }]);
    this.buscar.set('');
    this.candidatos.set([]);
  }

  protected linea(id: number): Linea | undefined {
    return this.porId().get(id);
  }

  protected cambiarCantidad(id: number, cantidad: string): void {
    this.lineas.update((l) => l.map((x) => (x.id === id ? { ...x, cantidad } : x)));
  }

  protected quitar(id: number): void {
    this.lineas.update((l) => l.filter((x) => x.id !== id));
  }

  /**
   * Teclado en las cantidades: ↓/Enter la de abajo, ↑/Mayús+Enter la de arriba (en el orden de la
   * grilla). Ctrl+S traslada. Las demás teclas son de la casilla (la grilla de Syncfusion no las
   * recibe; Esc sí sigue su curso).
   */
  protected teclaCelda(e: KeyboardEvent): void {
    if (e.key !== 'Escape') e.stopPropagation();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void this.trasladar();
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
    const actual = e.target as HTMLInputElement;
    const raiz = actual.closest('ejs-grid');
    const todas = [...(raiz?.querySelectorAll<HTMLInputElement>('input.celda') ?? [])];
    const i = todas.indexOf(actual);
    const arriba = e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey);
    const destino = i < 0 ? undefined : todas[i + (arriba ? -1 : 1)];
    if (!destino) return;
    e.preventDefault();
    destino.focus();
    destino.select();
  }

  /** Vuelve a leer las existencias en el origen de los productos de la lista. */
  protected async recargarExistencias(): Promise<void> {
    const origen = this.origen();
    if (origen === null || this.lineas().length === 0) return;
    this.ocupado.set(true);
    try {
      const actuales = await Promise.all(
        this.lineas().map(async (l) => {
          const r = await this.api.productosTraslado(origen, l.ref);
          return [l.id, r.find((p) => p.id === l.id)?.existencia ?? '0'] as const;
        }),
      );
      const existencias = new Map(actuales);
      this.lineas.update((ls) =>
        ls.map((l) => ({ ...l, existencia: existencias.get(l.id) ?? l.existencia })),
      );
      this.version.update((n) => n + 1);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.visibles().map((x) => ({
        busqueda: x.busqueda,
        existenciaN: x.existencia,
        cantidad: this.linea(x.id)?.cantidad ?? x.cantidad,
      })),
      'stock-nuevo-traslado',
    );
  }

  protected async trasladar(): Promise<void> {
    const origen = this.origen();
    const destino = this.destino();
    if (!this.listo() || origen === null || destino === null) return;
    const nombre = (id: number) => this.bodegas().find((b) => b.id === id)?.ref ?? '';
    const ok = await confirmar(this.dialogo, {
      titulo: 'Confirmar traslado',
      mensaje: `${this.lineas().length} productos (${this.numero(String(this.totalUnidades()))} unidades) de ${nombre(origen)} a ${nombre(destino)}.`,
      aceptar: 'Trasladar',
      icono: 'local_shipping',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    this.errores.set([]);
    try {
      const r = await this.api.trasladar({
        origen,
        destino,
        nota: this.nota().trim() || null,
        lineas: this.lineas().map((l) => ({
          idProducto: l.id,
          cantidad: l.cantidad.trim().replace(',', '.'),
        })),
      });
      this.lineas.set([]);
      this.aviso.open(`Traslado ${r.ref} realizado.`, 'Cerrar', { duration: 5000 });
      this.hecho.emit(r.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
      const detalle = (e as { error?: { errores?: unknown } }).error?.errores;
      if (Array.isArray(detalle)) {
        this.errores.set(detalle.map(String));
        // El mensaje general ya no repite la lista.
        this.error.set('No se hizo el traslado:');
      }
    } finally {
      this.ocupado.set(false);
    }
  }
}
