import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  type OnInit,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  type GridComponent,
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
import { rutas } from '../categorias/arbol';
import { CategoriasApi } from '../categorias/categorias-api';
import { formatoPesos } from '../terceros/formato-tercero';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ESTILOS_GRILLA } from './estilos-grilla';
import {
  type CatalogosToma,
  type ClaveToma,
  type LineaToma,
  ORDENABLES_CONTEO,
  StockApi,
  type TotalesToma,
} from './stock-api';

type Fila = LineaToma;
const CANTIDAD = /^\d{1,15}([.,]\d{1,8})?$/;

/**
 * Toma física con concepto (reemplaza tomaFisica.php de integros): almacén, número de toma y
 * concepto; productos del almacén con su conteo (se guarda al salir de la casilla o con Enter, que
 * pasa a la siguiente), totales, inicializar (vacía o en cero) y cierre con resumen y observación.
 * Las mayores diferencias del cierre van en una grilla (filtro por columna, ordenar, vista,
 * exportar; atajos de la grilla F, G, C, T, E, V, R y L).
 * Es otra toma que la del POS (sin concepto): no se mezclan.
 */
@Component({
  selector: 'erp-toma-fisica',
  imports: [
    BarraGrilla,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    MatSelectModule,
    MatTooltipModule,
    FiltroColumnaComponente,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="clave">
      <mat-form-field subscriptSizing="dynamic">
        <mat-label>Almacén</mat-label>
        <mat-select [ngModel]="idAlmacen()" (ngModelChange)="cambiarAlmacen($event)">
          @for (b of cat()?.bodegas ?? []; track b.id) {
            <mat-option [value]="b.id">{{ b.ref }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-button-toggle-group
        [value]="numeroToma()"
        (change)="numeroToma.set($event.value)"
        aria-label="Número de toma"
      >
        <mat-button-toggle [value]="1">Toma 1</mat-button-toggle>
        <mat-button-toggle [value]="2">Toma 2</mat-button-toggle>
      </mat-button-toggle-group>
      <mat-form-field subscriptSizing="dynamic">
        <mat-label>Concepto</mat-label>
        <mat-select [ngModel]="idConcepto()" (ngModelChange)="idConcepto.set($event)">
          @for (c of cat()?.conceptos ?? []; track c.id) {
            <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field class="categorias" subscriptSizing="dynamic">
        <mat-label>Categorías</mat-label>
        <mat-select multiple [ngModel]="categorias()" (ngModelChange)="categorias.set($event)">
          @for (c of opcionesCategorias(); track c.id) {
            <mat-option [value]="c.id">{{ c.texto }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field subscriptSizing="dynamic">
        <mat-label>Ver</mat-label>
        <mat-select [ngModel]="filtroConteo()" (ngModelChange)="filtroConteo.set($event)">
          <mat-option [value]="null">Todos</mat-option>
          <mat-option value="con">Contados</mat-option>
          <mat-option value="sin">Sin contar</mat-option>
          <mat-option value="no_cero">Contados distintos de cero</mat-option>
        </mat-select>
      </mat-form-field>
    </div>

    @if (pendientes().length > 0) {
      <div class="pendientes">
        <span>Tomas en curso en este almacén:</span>
        @for (p of pendientes(); track p.numeroToma + '-' + p.idConcepto) {
          <button mat-stroked-button (click)="irA(p.numeroToma, p.idConcepto)">
            Toma {{ p.numeroToma }} · {{ p.concepto }} ({{ p.lineas }})
          </button>
        }
      </div>
    }

    @if (clave(); as k) {
      @if (totales(); as t) {
        <div class="totales">
          <div>
            <span>Contados</span><strong>{{ t.contados }} / {{ t.productos }}</strong>
          </div>
          <div>
            <span>Diferencia (unidades)</span><strong>{{ numero(t.diferencia) }}</strong>
          </div>
          @if (t.perdida !== null) {
            <div>
              <span>Pérdida valorizada</span
              ><strong class="moneda" [class.negativo]="+t.perdida > 0">{{
                pesos(t.perdida)
              }}</strong>
            </div>
            <div>
              <span>Faltante</span><strong class="moneda">{{ pesos(t.faltante ?? '0') }}</strong>
            </div>
            <div>
              <span>Sobrante</span><strong class="moneda">{{ pesos(t.sobrante ?? '0') }}</strong>
            </div>
          }
          <span class="espacio"></span>
          @if (puede('inicializar')) {
            <button mat-stroked-button [matMenuTriggerFor]="menuIni" [disabled]="ocupado()">
              <mat-icon>restart_alt</mat-icon> Inicializar
            </button>
            <mat-menu #menuIni="matMenu">
              <button mat-menu-item (click)="inicializar(false)">
                <mat-icon>delete_sweep</mat-icon> Vaciar mi conteo
              </button>
              <button mat-menu-item (click)="inicializar(true)">
                <mat-icon>exposure_zero</mat-icon> Todo en cero (según categorías)
              </button>
            </mat-menu>
          }
          @if (puede('cerrar')) {
            <button
              mat-flat-button
              (click)="prepararCierre()"
              [disabled]="ocupado() || t.contados === 0 || !cat()?.cerrarEnWeb"
              [matTooltip]="
                cat()?.cerrarEnWeb
                  ? ''
                  : 'Con contabilización automática el cierre se hace en el ERP clásico'
              "
            >
              <mat-icon>task_alt</mat-icon> Cerrar toma
            </button>
          }
        </div>
      }

      @if (cierre(); as r) {
        <section class="cierre" aria-label="Cerrar la toma">
          <h3>Cerrar Toma {{ k.numeroToma }}</h3>
          <p>
            {{ r.totales.contados }} productos contados ({{
              numero(r.totales.totalToma)
            }}
            unidades). Diferencia: {{ numero(r.totales.diferencia) }} unidades, pérdida
            {{ pesos(r.totales.perdida) }}. Al cerrar se corrige el stock de cada producto con
            diferencia; los que no contó no se tocan.
          </p>
          @if (r.mayores.length > 0) {
            <ejs-grid
              erpVistaGrilla="stock-toma-mayores-diferencias"
              #vistaMayores="vistaGrilla"
              [dataSource]="mayoresVista()"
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
                  [vista]="vistaMayores"
                  [filtrosActivos]="filtrosMayores.filtros().size"
                  [exportable]="true"
                  [ocupado]="ocupado()"
                  (excel)="exportarMayores(vistaMayores, 'excel')"
                  (csv)="exportarMayores(vistaMayores, 'csv')"
                  (recargar)="prepararCierre()"
                  (quitarFiltros)="filtrosMayores.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="busqueda" headerText="Mayores diferencias" width="280">
                  <ng-template #template let-m>
                    <strong>{{ m.ref }}</strong> {{ m.producto }}
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="busqueda" tipo="texto" [filtros]="filtrosMayores" />
                  </ng-template>
                </e-column>
                <e-column
                  field="conteoN"
                  headerText="Contado"
                  width="110"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-m>{{ numero(m.conteo) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="conteoN" tipo="numero" [filtros]="filtrosMayores" />
                  </ng-template>
                </e-column>
                <e-column
                  field="existenciaN"
                  headerText="Existencia"
                  width="110"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-m>{{ numero(m.existencia) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="existenciaN"
                      tipo="numero"
                      [filtros]="filtrosMayores"
                    />
                  </ng-template>
                </e-column>
                <e-column
                  field="diferenciaN"
                  headerText="Diferencia"
                  width="110"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-m>{{ numero(m.diferencia) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="diferenciaN"
                      tipo="numero"
                      [filtros]="filtrosMayores"
                    />
                  </ng-template>
                </e-column>
                <e-column
                  field="valorN"
                  headerText="Valor"
                  width="130"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-m>{{ pesos(m.valor) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="valorN" tipo="numero" [filtros]="filtrosMayores" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          }
          <mat-form-field class="observacion">
            <mat-label>Observación (opcional)</mat-label>
            <textarea
              matInput
              rows="2"
              [ngModel]="observacion()"
              (ngModelChange)="observacion.set($event)"
            ></textarea>
          </mat-form-field>
          <div class="botones">
            <button mat-button (click)="cierre.set(null)">Cancelar</button>
            <button mat-flat-button (click)="cerrar()" [disabled]="ocupado()">
              <mat-icon>task_alt</mat-icon> Confirmar cierre
            </button>
          </div>
        </section>
      }

      <div class="contenedor-grilla" [class.cargando]="c.cargando()">
        <ejs-grid
          #grilla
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
          (dataStateChange)="c.cargar($event)"
        >
          <e-columns>
            <e-column field="idProducto" [isPrimaryKey]="true" [visible]="false" />
            <e-column field="ref" headerText="Ref" width="110">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="producto" headerText="Producto" width="280">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="producto" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="codigoBarras" headerText="Código de barras" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="codigoBarras" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="existencia" headerText="Existencia" width="110" textAlign="Right">
              <ng-template #template let-fila>{{ numero(fila.existencia) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="existencia" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="conteo"
              headerText="Toma física"
              width="130"
              textAlign="Right"
              [allowFiltering]="false"
            >
              <ng-template #template let-fila>
                <input
                  class="conteo"
                  inputmode="decimal"
                  [value]="fila.conteo === null ? '' : numeroEditable(fila.conteo)"
                  [disabled]="!puede('generar')"
                  [class.guardado]="fila.conteo !== null"
                  (keydown.enter)="siguiente($event)"
                  (change)="guardar(fila, $event)"
                  [attr.aria-label]="'Toma física de ' + fila.ref"
                />
              </ng-template>
            </e-column>
            <e-column field="diferencia" headerText="Diferencia" width="110" textAlign="Right">
              <ng-template #template let-fila>
                @if (fila.diferencia !== null) {
                  <span
                    [class.negativo]="+fila.diferencia > 0"
                    [class.entrada]="+fila.diferencia < 0"
                    >{{ numero(fila.diferencia) }}</span
                  >
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="diferencia" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="otraToma"
              headerText="Otra toma"
              width="110"
              textAlign="Right"
              [allowSorting]="false"
              [allowFiltering]="false"
            >
              <ng-template #template let-fila>{{
                fila.otraToma === null ? '' : numero(fila.otraToma)
              }}</ng-template>
            </e-column>
            <e-column
              field="precio"
              headerText="Precio"
              width="120"
              textAlign="Right"
              [allowSorting]="false"
              [allowFiltering]="false"
            >
              <ng-template #template let-fila>{{
                fila.precio === null ? '' : pesos(fila.precio)
              }}</ng-template>
            </e-column>
            <e-column field="usuario" headerText="Contado por" width="130">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
    } @else {
      <p class="vacio">
        <mat-icon>fact_check</mat-icon> Elija el almacén, el número de toma y el concepto para
        empezar a contar.
      </p>
    }
  `,
  styles: [
    ESTILOS_GRILLA,
    `
      .clave {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.5rem 1rem;
      }
      .categorias {
        min-width: 16rem;
      }
      .pendientes {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.5rem;
        color: var(--mat-sys-on-surface-variant);
      }
      .totales {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.5rem 1.5rem;
        padding: 0.5rem 1rem;
        border: 1px solid var(--mat-sys-outline-variant);
        background: var(--mat-sys-surface-container-low);
      }
      .totales > div {
        display: flex;
        flex-direction: column;
      }
      .totales span {
        font-size: 0.78rem;
        color: var(--mat-sys-on-surface-variant);
      }
      .totales strong {
        font: var(--mat-sys-title-medium);
        font-variant-numeric: tabular-nums;
      }
      .espacio {
        flex: 1;
      }
      .cierre {
        padding: 0.75rem 1rem;
        border: 1px solid var(--mat-sys-primary);
        background: var(--mat-sys-surface);
      }
      .cierre h3 {
        margin: 0 0 0.5rem;
      }
      .observacion {
        width: 100%;
        margin-top: 0.75rem;
      }
      .botones {
        display: flex;
        justify-content: flex-end;
        gap: 0.5rem;
      }
      .num {
        text-align: right;
        font-variant-numeric: tabular-nums;
      }
      .conteo {
        width: 100%;
        box-sizing: border-box;
        padding: 0.2rem 0.4rem;
        border: 1px solid var(--mat-sys-outline-variant);
        background: var(--mat-sys-surface);
        color: inherit;
        font: inherit;
        text-align: right;
      }
      .conteo:focus {
        outline: 2px solid var(--mat-sys-primary);
      }
      .conteo.guardado {
        background: var(--mat-sys-secondary-container);
      }
      .contenedor-grilla ::ng-deep .e-row {
        cursor: default;
      }
      .vacio {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        color: var(--mat-sys-on-surface-variant);
      }
    `,
  ],
})
export class TomaFisicaComponente implements OnInit {
  private readonly api = inject(StockApi);
  private readonly categoriasApi = inject(CategoriasApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');
  /** Se cerró una toma (para refrescar el historial y el resumen). */
  readonly cerrada = output<number>();

  protected readonly pesos = formatoPesos;
  protected readonly cat = signal<CatalogosToma | null>(null);
  protected readonly idAlmacen = signal<number | null>(null);
  protected readonly numeroToma = signal<1 | 2>(1);
  protected readonly idConcepto = signal<number | null>(null);
  protected readonly categorias = signal<number[]>([]);
  protected readonly filtroConteo = signal<string | null>(null);
  protected readonly opcionesCategorias = signal<Array<{ id: number; texto: string }>>([]);
  protected readonly pendientes = signal<
    Array<{ numeroToma: number; idConcepto: number; concepto: string; lineas: number }>
  >([]);
  protected readonly totales = signal<TotalesToma | null>(null);
  protected readonly cierre = signal<Awaited<ReturnType<StockApi['tomaResumen']>> | null>(null);
  protected readonly observacion = signal('');
  protected readonly filtrosMayores = new FiltrosGrilla();
  /** Mayores diferencias del cierre: números solo para ordenar y filtrar (se muestran los textos). */
  protected readonly mayoresVista = computed(() =>
    (this.cierre()?.mayores ?? [])
      .map((m) => ({
        ...m,
        busqueda: `${m.ref} ${m.producto ?? ''}`.trim(),
        conteoN: Number(m.conteo),
        existenciaN: Number(m.existencia),
        diferenciaN: Number(m.diferencia),
        valorN: Number(m.valor),
      }))
      .filter((m) => this.filtrosMayores.cumple(m as unknown as Record<string, unknown>)),
  );
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly clave = computed((): ClaveToma | null => {
    const a = this.idAlmacen();
    const c = this.idConcepto();
    return a && c ? { idAlmacen: a, numeroToma: this.numeroToma(), idConcepto: c } : null;
  });

  protected readonly c = new CargadorGrilla<LineaToma, Fila>(
    (q) => {
      const k = this.clave();
      return k
        ? this.api.tomaProductos({
            clave: k,
            grilla: q,
            categorias: this.categorias(),
            existencia: null,
            conteo: this.filtroConteo(),
          })
        : Promise.resolve({ filas: [], total: 0 });
    },
    (f) => f,
    ORDENABLES_CONTEO,
  );

  constructor() {
    inject(Syncfusion).preparar();
    // Cambia la toma o un filtro: primera página y totales de nuevo.
    effect(() => {
      this.clave();
      this.categorias();
      this.filtroConteo();
      this.c.filtros.filtros();
      untracked(() => {
        this.cierre.set(null);
        if (!this.clave()) return;
        this.c.volverAPrimeraPagina(this.grilla());
        void this.cargarTotales();
      });
    });
  }

  async ngOnInit(): Promise<void> {
    try {
      const [cat, arbol] = await Promise.all([
        this.api.tomaCatalogos(),
        this.categoriasApi.arbol('producto'),
      ]);
      this.cat.set(cat);
      const r = rutas(arbol);
      this.opcionesCategorias.set(
        arbol
          .map((c) => ({ id: c.id, texto: r.get(c.id) ?? c.nombre }))
          .sort((a, b) => a.texto.localeCompare(b.texto, 'es')),
      );
      if (cat.bodegas.length === 1) await this.cambiarAlmacen(cat.bodegas[0]?.id ?? null);
      if (cat.conceptos.length === 1 && this.idConcepto() === null) {
        this.idConcepto.set(cat.conceptos[0]?.id ?? null);
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected puede(sub: string): boolean {
    return this.sesion.tiene(`integros.tomafisica.${sub}`);
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  /** Número para editar: con coma decimal y sin separador de miles. */
  protected numeroEditable(t: string): string {
    return String(Number(t)).replace('.', ',');
  }

  protected async cambiarAlmacen(id: number | null): Promise<void> {
    this.idAlmacen.set(id);
    this.pendientes.set([]);
    if (!id) return;
    try {
      const p = await this.api.tomaPendientes(id);
      this.pendientes.set(p);
      // Si tiene una toma en curso, se abre esa.
      const primera = p[0];
      if (primera) this.irA(primera.numeroToma, primera.idConcepto);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected irA(numero: number, concepto: number): void {
    this.numeroToma.set(numero === 2 ? 2 : 1);
    this.idConcepto.set(concepto);
  }

  private async cargarTotales(): Promise<void> {
    const k = this.clave();
    if (!k) return;
    try {
      this.totales.set(await this.api.tomaTotales(k, this.categorias()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  /** Enter: guarda (el change del input) y pasa a la casilla de la fila siguiente. */
  protected siguiente(e: Event): void {
    const actual = e.target as HTMLInputElement;
    const todas = [
      ...(actual
        .closest('.contenedor-grilla')
        ?.querySelectorAll<HTMLInputElement>('input.conteo') ?? []),
    ];
    const i = todas.indexOf(actual);
    actual.blur();
    todas[i + 1]?.focus();
    todas[i + 1]?.select();
  }

  protected async guardar(fila: Fila, e: Event): Promise<void> {
    const k = this.clave();
    const input = e.target as HTMLInputElement;
    const valor = input.value.trim();
    if (!k) return;
    if (valor !== '' && !CANTIDAD.test(valor)) {
      this.error.set(`${fila.ref}: la toma física debe ser un número mayor o igual a cero.`);
      input.value = fila.conteo === null ? '' : this.numeroEditable(fila.conteo);
      return;
    }
    this.error.set(null);
    try {
      const r = await this.api.tomaLinea(
        k,
        fila.idProducto,
        valor === '' ? null : valor.replace(',', '.'),
      );
      // Solo se vuelve a pintar esta fila (sin recargar la página: el foco sigue en la siguiente).
      this.grilla()?.setRowData(fila.idProducto, {
        ...fila,
        conteo: r.borrado ? null : valor.replace(',', '.'),
        diferencia: r.borrado ? null : (r.diferencia ?? null),
        usuario: r.borrado ? null : (r.usuario ?? null),
        otraToma: r.otraToma,
      });
      void this.cargarTotales();
    } catch (err) {
      this.error.set(mensajeDeError(err));
      input.value = fila.conteo === null ? '' : this.numeroEditable(fila.conteo);
    }
  }

  protected async inicializar(enCero: boolean): Promise<void> {
    const k = this.clave();
    if (!k) return;
    const ok = await confirmar(this.dialogo, {
      titulo: enCero ? 'Poner todo en cero' : 'Vaciar el conteo',
      mensaje: enCero
        ? `Todos los productos${this.categorias().length ? ' de las categorías elegidas' : ''} quedan contados en cero en la Toma ${k.numeroToma} (los que contó otro usuario no se tocan).`
        : `Se borra todo lo que usted contó en la Toma ${k.numeroToma} de este almacén y concepto.`,
      aceptar: enCero ? 'Poner en cero' : 'Vaciar',
      peligro: true,
      icono: 'restart_alt',
    });
    if (!ok) return;
    this.ocupado.set(true);
    try {
      const r = await this.api.tomaInicializar(k, enCero, this.categorias());
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 4000 });
      await this.c.cargar();
      await this.cargarTotales();
      if (this.idAlmacen()) this.pendientes.set(await this.api.tomaPendientes(k.idAlmacen));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async prepararCierre(): Promise<void> {
    const k = this.clave();
    if (!k) return;
    this.ocupado.set(true);
    try {
      this.cierre.set(await this.api.tomaResumen(k));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportarMayores(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.mayoresVista().map((m) => ({
        busqueda: m.busqueda,
        conteoN: m.conteo,
        existenciaN: m.existencia,
        diferenciaN: m.diferencia,
        valorN: m.valor,
      })),
      'toma-mayores-diferencias',
    );
  }

  protected async cerrar(): Promise<void> {
    const k = this.clave();
    if (!k) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.tomaCerrar(k, this.categorias(), this.observacion().trim() || null);
      this.cierre.set(null);
      this.observacion.set('');
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 6000 });
      await this.c.cargar();
      await this.cargarTotales();
      this.pendientes.set(await this.api.tomaPendientes(k.idAlmacen));
      this.cerrada.emit(r.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
