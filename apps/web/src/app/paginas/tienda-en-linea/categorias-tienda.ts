import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  type CategoriaDeLaTienda,
  type CategoriaTiendaFila,
  CategoriasTiendaApi,
  type PantallaCategoriasTienda,
} from './tienda-api';

interface Opcion {
  valor: string;
  texto: string;
}

/**
 * Tienda en línea · Categorías de la tienda (reemplaza custom/integrosecommerce/admin/categorias.php):
 * a qué categoría o subcategoría de la tienda va cada categoría de productos del ERP. Las de la
 * tienda se leen de su API (solo consulta); los productos de las categorías que cambian quedan
 * pendientes para que la tarea programada los reenvíe. Solo administradores.
 */
@Component({
  selector: 'erp-categorias-tienda',
  imports: [
    Atajo,
    BarraGrilla,
    DecimalPipe,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatCheckboxModule,
    MatIconModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <header class="cabecera">
      <h1><mat-icon>account_tree</mat-icon> Categorías de la tienda</h1>
      @if (datos(); as d) {
        <div class="tarjetas" aria-label="Categorías">
          <div class="tarjeta"><span>Categorías</span><strong>{{ d.filas.length | number }}</strong></div>
          <div class="tarjeta"><span>Asociadas</span><strong>{{ asociadas() | number }}</strong></div>
          <div class="tarjeta" [class.alerta]="d.sinAsociar > 0">
            <span>Con productos sin asociar</span><strong>{{ d.sinAsociar | number }}</strong>
          </div>
          <div class="tarjeta" [class.aviso]="porNombre() > 0">
            <span>Por nombre sin revisar</span><strong>{{ porNombre() | number }}</strong>
          </div>
        </div>
      }
    </header>
    <p class="nota">
      <mat-icon>info</mat-icon>
      @if (datos()?.conRaiz) {
        Se listan las categorías que están dentro de la categoría de e-commerce de la configuración.
      } @else {
        No hay categoría de e-commerce en la configuración: se listan todas las categorías de productos.
      }
      Un producto con varias categorías usa la más específica que esté asociada; si ninguna lo está,
      los productos nuevos usan la categoría por defecto de la configuración. Las categorías de la
      tienda se crean en su panel.
    </p>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (datos(); as d) {
      @if (!d.categoriasTienda) {
        <div class="error" role="alert">
          <mat-icon>cloud_off</mat-icon>
          No se pudieron leer las categorías de la tienda: {{ d.error }}. Revise la dirección y la clave
          en Tienda en línea → Configuración.
        </div>
      }
    }
    <div class="contenedor-grilla" [class.cargando]="ocupado()">
      <ejs-grid
        #grilla
        erpVistaGrilla="tienda-categorias"
        #vista="vistaGrilla"
        [dataSource]="filas()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
        [allowSorting]="true"
        [allowMultiSorting]="false"
        [allowFiltering]="true"
        [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
        [allowResizing]="true"
        [allowReordering]="true"
        [showColumnChooser]="true"
        gridLines="Both"
        [enableHover]="true"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="0"
            [exportable]="false"
            [ocupado]="ocupado()"
            (recargar)="cargar()"
            (quitarFiltros)="grilla.clearFiltering()"
          >
            <button
              mat-flat-button
              type="button"
              erpAtajo="G"
              [disabled]="ocupado() || cambios().size === 0 || !datos()?.categoriasTienda"
              (click)="guardar()"
            >
              <mat-icon>save</mat-icon> Guardar
              @if (cambios().size) {
                ({{ cambios().size }})
              }
            </button>
            <mat-checkbox erpAtajo="E" [(ngModel)]="reenviar">Reenviar sus productos</mat-checkbox>
            <button
              mat-stroked-button
              type="button"
              erpAtajo="N"
              [disabled]="ocupado() || !datos()?.categoriasTienda"
              (click)="asociarPorNombre()"
            >
              <mat-icon>auto_fix_high</mat-icon> Asociar por nombre las que faltan
            </button>
            @if (cambios().size) {
              <button mat-button type="button" erpAtajo="D" [disabled]="ocupado()" (click)="descartar()">
                <mat-icon>undo</mat-icon> Descartar cambios
              </button>
            }
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column field="nombre" headerText="Categoría del ERP" width="220" />
          <e-column field="ruta" headerText="Ruta" width="320" />
          <e-column field="productos" headerText="Productos" width="110" textAlign="Right" format="N0" />
          <e-column field="valor" headerText="Categoría de la tienda" width="340" [allowFiltering]="false" [allowSorting]="false">
            <ng-template #template let-fila>
              <select
                class="selector"
                [class.cambiado]="cambios().has(fila.id)"
                [attr.aria-label]="'Categoría de la tienda para ' + fila.nombre"
                [disabled]="!datos()?.categoriasTienda || ocupado()"
                [value]="valorDe(fila)"
                (change)="cambiar(fila, $any($event.target).value)"
                (keydown)="$event.stopPropagation()"
              >
                <option value="">Sin asociar (categoría por defecto)</option>
                @for (g of grupos(); track g.slug) {
                  <optgroup [label]="g.nombre">
                    @for (o of g.opciones; track o.valor) {
                      <option [value]="o.valor" [selected]="o.valor === valorDe(fila)">{{ o.texto }}</option>
                    }
                  </optgroup>
                }
                @if (valorDe(fila) && !existe(valorDe(fila))) {
                  <option [value]="valorDe(fila)" selected>{{ valorDe(fila) }} (ya no existe en la tienda)</option>
                }
              </select>
            </ng-template>
          </e-column>
          <e-column field="auto" headerText="Origen" width="130" textAlign="Center" [allowFiltering]="false">
            <ng-template #template let-fila>
              @if (fila.auto && !cambios().has(fila.id)) {
                <span class="auto">Por nombre</span>
              } @else if (cambios().has(fila.id)) {
                <span class="cambio">Sin guardar</span>
              }
            </ng-template>
          </e-column>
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
      min-height: 26rem;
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
      flex-wrap: wrap;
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
    .tarjeta.alerta {
      border-color: var(--mat-sys-error);
    }
    .tarjeta.aviso {
      border-color: #9a5b00;
    }
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.05rem;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .nota {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .nota mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
      flex: none;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .selector {
      width: 100%;
      padding: 0.2rem 0.3rem;
      font: inherit;
      font-size: 0.85rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 0;
      background: var(--mat-sys-surface);
      color: var(--mat-sys-on-surface);
    }
    .selector.cambiado {
      border-color: var(--mat-sys-primary);
      outline: 1px solid var(--mat-sys-primary);
    }
    .auto,
    .cambio {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      white-space: nowrap;
    }
    .auto {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .cambio {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
  `,
})
export class CategoriasTienda implements OnInit {
  private readonly api = inject(CategoriasTiendaApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly datos = signal<PantallaCategoriasTienda | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  /** id de la categoría del ERP → valor elegido y aún sin guardar. */
  protected readonly cambios = signal<Map<number, string>>(new Map());
  protected reenviar = true;

  protected readonly filas = computed(() => this.datos()?.filas ?? []);
  protected readonly asociadas = computed(() => this.filas().filter((f) => f.valor !== '').length);
  protected readonly porNombre = computed(() => this.filas().filter((f) => f.auto).length);
  protected readonly grupos = computed(() =>
    (this.datos()?.categoriasTienda ?? []).map((a: CategoriaDeLaTienda) => ({
      slug: a.slug,
      nombre: a.nombre,
      opciones: [
        { valor: `${a.slug}/`, texto: `${a.nombre} (toda la categoría)` },
        ...a.subcategorias.map((s): Opcion => ({
          valor: `${a.slug}/${s.slug}`,
          texto: `${a.nombre} › ${s.nombre}`,
        })),
      ],
    })),
  );
  private readonly validos = computed(
    () => new Set(this.grupos().flatMap((g) => g.opciones.map((o) => o.valor))),
  );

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
      this.datos.set(await this.api.pantalla());
      this.cambios.set(new Map());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected valorDe(f: CategoriaTiendaFila): string {
    return this.cambios().get(f.id) ?? f.valor;
  }

  protected existe(valor: string): boolean {
    return this.validos().has(valor);
  }

  protected cambiar(f: CategoriaTiendaFila, valor: string): void {
    const m = new Map(this.cambios());
    if (valor === f.valor) m.delete(f.id);
    else m.set(f.id, valor);
    this.cambios.set(m);
  }

  protected descartar(): void {
    this.cambios.set(new Map());
    this.grilla()?.refresh();
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (!this.ocupado() && this.cambios().size > 0) void this.guardar();
  }

  protected async guardar(): Promise<void> {
    const cambios = [...this.cambios()].map(([id, valor]) => ({ id, valor }));
    await this.ejecutar(() => this.api.guardar(cambios, this.reenviar));
  }

  protected async asociarPorNombre(): Promise<void> {
    if (this.cambios().size > 0) {
      this.aviso.open('Guarde o descarte primero los cambios.', 'Cerrar', { duration: 4000 });
      return;
    }
    const ok = await confirmar(this.dialogo, {
      titulo: 'Asociar por nombre',
      mensaje:
        'Las categorías que aún no tienen categoría de la tienda se asociarán con la subcategoría o la categoría de la tienda que tenga el mismo nombre (sin tildes ni mayúsculas). Quedan marcadas "Por nombre" para que las revise; sus productos no se reenvían hasta que las guarde.',
      aceptar: 'Asociar',
      icono: 'auto_fix_high',
    });
    if (!ok) return;
    await this.ejecutar(() => this.api.asociarPorNombre());
  }

  private async ejecutar(fn: () => Promise<{ mensaje: string }>): Promise<void> {
    this.ocupado.set(true);
    try {
      const r = await fn();
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 6000 });
      this.ocupado.set(false);
      await this.cargar();
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
      this.ocupado.set(false);
    }
  }
}
