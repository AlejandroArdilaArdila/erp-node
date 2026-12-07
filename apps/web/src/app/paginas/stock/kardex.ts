import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  type MatAutocompleteSelectedEvent,
  MatAutocompleteModule,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { Syncfusion } from '../../nucleo/syncfusion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import { type BodegaCorta, type KardexProducto, StockApi, TIPOS_MOVIMIENTO } from './stock-api';

type Producto = { id: number; ref: string; nombre: string | null };

const aNumero = (t: string | null) => (t === null ? null : Number(t));

/**
 * Kárdex de un producto (reemplaza la vista por producto de listMovimientos de integros):
 * movimientos en orden cronológico con entradas, salidas y saldo valorizados por promedio
 * ponderado; lo anterior a "Desde" queda en el saldo inicial. Filtro por bodega opcional.
 * Los renglones van en una grilla (Fecha y Documento fijos a la izquierda; filtro por columna,
 * ordenar, vista, exportar; atajos de la grilla F, G, C, T, E, V, R y L); el saldo inicial arriba
 * y los totales y el saldo final debajo.
 */
@Component({
  selector: 'erp-kardex',
  imports: [
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="filtros">
      <mat-form-field class="producto" subscriptSizing="dynamic">
        <mat-label>Producto</mat-label>
        <mat-icon matIconPrefix>search</mat-icon>
        <input
          matInput
          [ngModel]="texto()"
          (ngModelChange)="buscarProductos($event)"
          [matAutocomplete]="auto"
          placeholder="Referencia, nombre o código de barras"
          autocomplete="off"
        />
        <mat-autocomplete
          #auto="matAutocomplete"
          [displayWith]="nombre"
          (optionSelected)="elegir($event)"
        >
          @for (p of candidatos(); track p.id) {
            <mat-option [value]="p">{{ p.ref }} · {{ p.nombre }}</mat-option>
          }
        </mat-autocomplete>
      </mat-form-field>
      <mat-form-field subscriptSizing="dynamic">
        <mat-label>Bodega</mat-label>
        <mat-select [ngModel]="bodega()" (ngModelChange)="bodega.set($event); consultar()">
          <mat-option [value]="null">Todas</mat-option>
          @for (b of bodegas(); track b.id) {
            <mat-option [value]="b.id">{{ b.ref }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Desde</mat-label>
        <input
          matInput
          type="date"
          [ngModel]="desde()"
          (ngModelChange)="desde.set($event || null); consultar()"
        />
      </mat-form-field>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Hasta</mat-label>
        <input
          matInput
          type="date"
          [ngModel]="hasta()"
          (ngModelChange)="hasta.set($event || null); consultar()"
        />
      </mat-form-field>
    </div>

    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @if (k(); as k) {
      <div class="saldo">
        <span>Saldo inicial{{ desde() ? ' al ' + fechaCorta(desde()) : '' }}</span>
        <span
          >Cant. <strong class="num">{{ numero(k.saldoInicial.cantidad) }}</strong></span
        >
        <span
          >Costo prom. <strong class="num">{{ pesos(k.saldoInicial.costo) }}</strong></span
        >
        <span
          >Valor <strong class="num">{{ pesos(k.saldoInicial.valor) }}</strong></span
        >
      </div>
      <div class="contenedor-grilla">
        <ejs-grid
          erpVistaGrilla="stock-kardex"
          #vista="vistaGrilla"
          [dataSource]="renglones()"
          locale="es"
          height="100%"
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
              (recargar)="consultar()"
              (quitarFiltros)="filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="fecha" headerText="Fecha" width="135" freeze="Left">
              <ng-template #template let-r>{{ fecha(r.fecha) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="documento" headerText="Documento" width="140" freeze="Left">
              <ng-template #template let-r>{{ r.documento ?? '' }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="documento" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="tipo" headerText="Tipo" width="125">
              <ng-template #template let-r>{{ tipos[r.tipo] ?? r.tipo }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="tipo"
                  tipo="lista"
                  [filtros]="filtros"
                  [opciones]="opcionesTipo"
                />
              </ng-template>
            </e-column>
            <e-column field="etiqueta" headerText="Descripción" width="240">
              <ng-template #template let-r>{{ r.etiqueta ?? '' }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="etiqueta" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="bodega" headerText="Bodega" width="130">
              <ng-template #template let-r>{{ r.bodega ?? '' }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="bodega" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="entradaCantidadN"
              headerText="Entrada cant."
              width="115"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-r>
                <span class="entrada">{{
                  r.entradaCantidad === null ? '' : numero(r.entradaCantidad)
                }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="entradaCantidadN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="entradaCostoN"
              headerText="Entrada costo unit."
              width="130"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-r>
                <span>{{ r.entradaCosto === null ? '' : pesos(r.entradaCosto) }}</span>
                @if (r.costoEstimado && r.entradaCosto !== null) {
                  <mat-icon
                    class="estimado"
                    matTooltip="Sin costo en el movimiento: se tomó el promedio"
                    >info</mat-icon
                  >
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="entradaCostoN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="entradaTotalN"
              headerText="Entrada total"
              width="130"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-r>
                <span>{{ r.entradaTotal === null ? '' : pesos(r.entradaTotal) }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="entradaTotalN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="salidaCantidadN"
              headerText="Salida cant."
              width="115"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-r>
                <span class="salida">{{
                  r.salidaCantidad === null ? '' : numero(r.salidaCantidad)
                }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="salidaCantidadN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="salidaCostoN"
              headerText="Salida costo unit."
              width="130"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-r>
                <span>{{ r.salidaCosto === null ? '' : pesos(r.salidaCosto) }}</span>
                @if (r.costoEstimado && r.salidaCosto !== null) {
                  <mat-icon
                    class="estimado"
                    matTooltip="Sin entradas con costo antes: se tomó el costo promedio del producto"
                    >info</mat-icon
                  >
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="salidaCostoN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="salidaTotalN"
              headerText="Salida total"
              width="130"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-r>
                <span>{{ r.salidaTotal === null ? '' : pesos(r.salidaTotal) }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="salidaTotalN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="saldoCantidadN"
              headerText="Saldo cant."
              width="115"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-r>
                <span [class.negativo]="r.saldoCantidadN < 0">{{ numero(r.saldoCantidad) }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="saldoCantidadN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="saldoCostoN"
              headerText="Costo prom."
              width="130"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-r>
                <span>{{ pesos(r.saldoCosto) }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="saldoCostoN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="saldoValorN"
              headerText="Saldo valor"
              width="130"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-r>
                <span>{{ pesos(r.saldoValor) }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="saldoValorN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="usuario" headerText="Usuario" width="130">
              <ng-template #template let-r>{{ r.usuario ?? '' }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
      <div class="saldo">
        <span>Totales del período</span>
        <span
          >Entradas <strong class="num entrada">{{ numero(k.totales.entradaCantidad) }}</strong> ·
          <strong class="num">{{ pesos(k.totales.entradaTotal) }}</strong></span
        >
        <span
          >Salidas <strong class="num salida">{{ numero(k.totales.salidaCantidad) }}</strong> ·
          <strong class="num">{{ pesos(k.totales.salidaTotal) }}</strong></span
        >
      </div>
      <div class="saldo">
        <span>Saldo final</span>
        <span
          >Cant.
          <strong class="num" [class.negativo]="+k.saldoFinal.cantidad < 0">{{
            numero(k.saldoFinal.cantidad)
          }}</strong></span
        >
        <span
          >Costo prom. <strong class="num">{{ pesos(k.saldoFinal.costo) }}</strong></span
        >
        <span
          >Valor <strong class="num">{{ pesos(k.saldoFinal.valor) }}</strong></span
        >
      </div>
    } @else if (!cargando()) {
      <p class="vacio"><mat-icon>receipt_long</mat-icon> Elija un producto para ver su kárdex.</p>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      height: 100%;
    }
    .filtros {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1rem;
    }
    .producto {
      flex: 1 1 22rem;
    }
    .fecha {
      width: 11rem;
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
      min-height: 20rem;
    }
    /* Saldo inicial, totales y saldo final: resumen a la derecha, fuera de la grilla. */
    .saldo {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 0.25rem 1.5rem;
      padding: 0.4rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
      border: 1px solid var(--mat-sys-outline-variant);
      font-size: 0.875rem;
    }
    .saldo > span:first-child {
      margin-right: auto;
      font-weight: 600;
    }
    .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .entrada {
      color: var(--erp-exito);
    }
    .salida,
    .negativo {
      color: var(--mat-sys-error);
    }
    .estimado {
      font-size: 14px;
      width: 14px;
      height: 14px;
      vertical-align: -2px;
      color: #9a5b00;
    }
    .vacio {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class KardexComponente implements OnInit {
  private readonly api = inject(StockApi);
  /** Producto con que abrir (de la URL). */
  readonly idProducto = input<number | null>(null);
  readonly producto = output<number | null>();

  protected readonly tipos = TIPOS_MOVIMIENTO;
  protected readonly pesos = formatoPesos;
  protected readonly nombre = (p: Producto | string | null) =>
    !p ? '' : typeof p === 'string' ? p : `${p.ref} · ${p.nombre ?? ''}`;
  protected readonly bodegas = signal<BodegaCorta[]>([]);
  protected readonly texto = signal<string | Producto>('');
  protected readonly candidatos = signal<Producto[]>([]);
  private readonly elegido = signal<number | null>(null);
  protected readonly bodega = signal<number | null>(null);
  protected readonly desde = signal<string | null>(null);
  protected readonly hasta = signal<string | null>(null);
  protected readonly k = signal<KardexProducto | null>(null);
  protected readonly opcionesTipo: OpcionFiltro[] = Object.entries(TIPOS_MOVIMIENTO).map(
    ([valor, texto]) => ({ valor, texto }),
  );
  protected readonly filtros = new FiltrosGrilla();
  /** Renglones de la grilla: números solo para ordenar y filtrar (se muestran los textos). */
  protected readonly renglones = computed(() =>
    (this.k()?.renglones ?? [])
      .map((r) => ({
        ...r,
        entradaCantidadN: aNumero(r.entradaCantidad),
        entradaCostoN: aNumero(r.entradaCosto),
        entradaTotalN: aNumero(r.entradaTotal),
        salidaCantidadN: aNumero(r.salidaCantidad),
        salidaCostoN: aNumero(r.salidaCosto),
        salidaTotalN: aNumero(r.salidaTotal),
        saldoCantidadN: Number(r.saldoCantidad),
        saldoCostoN: Number(r.saldoCosto),
        saldoValorN: Number(r.saldoValor),
      }))
      .filter((r) => this.filtros.cumple(r as unknown as Record<string, unknown>)),
  );
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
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
    }
    const id = this.idProducto();
    if (id) {
      this.elegido.set(id);
      await this.consultar();
    }
  }

  protected buscarProductos(t: string | Producto): void {
    this.texto.set(t);
    if (typeof t !== 'string') return;
    clearTimeout(this.espera);
    this.espera = setTimeout(async () => {
      if (!t.trim()) return this.candidatos.set([]);
      try {
        this.candidatos.set(await this.api.productosKardex(t.trim()));
      } catch (e) {
        this.error.set(mensajeDeError(e));
      }
    }, 250);
  }

  protected elegir(e: MatAutocompleteSelectedEvent): void {
    const p = e.option.value as Producto;
    this.elegido.set(p.id);
    this.producto.emit(p.id);
    void this.consultar();
  }

  protected async consultar(): Promise<void> {
    const producto = this.elegido();
    if (!producto) return;
    const numero = ++this.peticion;
    this.cargando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.kardex({
        producto,
        bodega: this.bodega(),
        desde: this.desde(),
        hasta: this.hasta(),
      });
      if (numero !== this.peticion) return;
      this.k.set(r);
      if (typeof this.texto() === 'string' && !this.texto()) this.texto.set(r.producto);
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    } finally {
      if (numero === this.peticion) this.cargando.set(false);
    }
  }

  /** Exporta los renglones filtrados con los textos decimales exactos. */
  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const k = this.k();
    const v = (t: string | null) => t ?? '';
    void vista.exportar(
      formato,
      this.renglones().map((r) => ({
        fecha: r.fecha,
        documento: v(r.documento),
        tipo: this.tipos[r.tipo] ?? String(r.tipo),
        etiqueta: v(r.etiqueta),
        bodega: v(r.bodega),
        entradaCantidadN: v(r.entradaCantidad),
        entradaCostoN: v(r.entradaCosto),
        entradaTotalN: v(r.entradaTotal),
        salidaCantidadN: v(r.salidaCantidad),
        salidaCostoN: v(r.salidaCosto),
        salidaTotalN: v(r.salidaTotal),
        saldoCantidadN: r.saldoCantidad,
        saldoCostoN: r.saldoCosto,
        saldoValorN: r.saldoValor,
        usuario: v(r.usuario),
      })),
      k ? `kardex-${k.producto.ref}` : 'stock-kardex',
    );
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  protected fecha(t: string): string {
    const [d, h] = t.split(' ');
    return `${this.fechaCorta(d ?? '')} ${h?.slice(0, 5) ?? ''}`;
  }

  protected fechaCorta(d: string | null): string {
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a}`;
  }
}
