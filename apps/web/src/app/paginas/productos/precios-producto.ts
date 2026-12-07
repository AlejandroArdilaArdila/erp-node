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
import { toSignal } from '@angular/core/rxjs-interop';
import {
  type AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  type ValidationErrors,
  Validators,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { Syncfusion } from '../../nucleo/syncfusion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import { margenDesdePrecio, precioDesdeMargen, redondearPrecio } from './calculo-precio';
import { ProductosApi, type DatosPrecios, type ProductoFicha } from './productos-api';

const DECIMAL = /^\d{1,15}([.,]\d{1,8})?$/;
const num = (t: string | null | undefined) =>
  t === null || t === undefined || t.trim() === '' ? null : Number(t.trim().replace(',', '.'));

function minimoValido(g: AbstractControl): ValidationErrors | null {
  const precio = num(g.get('precioVenta')?.value as string);
  const minimo = num(g.get('precioMinimo')?.value as string);
  return precio !== null && minimo !== null && minimo > precio ? { minimoMayor: true } : null;
}

/**
 * Pestaña Precios del producto (custom/precios/product/price.php): precio vigente, base del margen
 * (último precio de proveedor o costo), cambio de precio con IVA y mínimo, y el historial. Escribir
 * el margen propone el precio; escribir el precio muestra el margen real.
 */
@Component({
  selector: 'erp-precios-producto',
  imports: [
    BarraGrilla,
    FiltroColumnaComponente,
    GridModule,
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (datos(); as d) {
      <div class="cifras">
        <div>
          <span>Precio con IVA</span><strong class="moneda">{{ pesos(d.precioVenta) }}</strong>
        </div>
        <div>
          <span>Sin IVA</span><strong class="moneda">{{ pesos(d.precioSinIva) }}</strong>
        </div>
        <div>
          <span>Mínimo con IVA</span
          ><strong class="moneda">{{
            d.precioMinimo !== null ? pesos(d.precioMinimo) : '—'
          }}</strong>
        </div>
        <div>
          <span>IVA</span><strong>{{ +d.iva }} %</strong>
        </div>
        <div>
          <span>{{ d.compraDeProveedor ? 'Último precio de proveedor' : 'Costo' }}</span>
          <strong class="moneda">{{
            d.precioCompra !== null ? pesos(d.precioCompra) : '—'
          }}</strong>
        </div>
        @if (margenActual(); as m) {
          <div>
            <span>Margen actual ({{ d.tipoMargen }})</span>
            <strong [class.negativo]="m < 0">{{ formatoPct(m) }}</strong>
          </div>
        }
      </div>

      @if (d.noSoportado) {
        <p class="nota" role="status"><mat-icon>info</mat-icon> {{ d.noSoportado }}</p>
      } @else if (d.editable) {
        <form [formGroup]="form" (ngSubmit)="guardar()" class="cambio">
          <h3>Cambiar precio</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Margen ({{ d.tipoMargen }})</mat-label>
              <input
                matInput
                formControlName="margen"
                inputmode="decimal"
                (input)="desdeMargen()"
                [readonly]="d.precioCompra === null"
              />
              <span matTextSuffix>%</span>
              @if (d.precioCompra === null) {
                <mat-hint>Sin precio de compra no se calcula</mat-hint>
              } @else if (d.margenMaximo) {
                <mat-hint>Máximo {{ +d.margenMaximo }} %</mat-hint>
              }
              @if (form.controls.margen.hasError('max')) {
                <mat-error>Máximo {{ +(d.margenMaximo ?? 0) }} %</mat-error>
              }
            </mat-form-field>
            <mat-form-field>
              <mat-label>Precio de venta con IVA</mat-label>
              <span matTextPrefix>$&nbsp;</span>
              <input
                class="moneda"
                matInput
                formControlName="precioVenta"
                inputmode="decimal"
                (input)="desdePrecio()"
                required
              />
              @if (vistaPrevia(); as v) {
                <mat-hint>{{ v }}</mat-hint>
              }
            </mat-form-field>
            <mat-form-field>
              <mat-label>Precio mínimo con IVA</mat-label>
              <span matTextPrefix>$&nbsp;</span>
              <input class="moneda" matInput formControlName="precioMinimo" inputmode="decimal" />
              <mat-hint>Vacío: el mismo precio de venta</mat-hint>
            </mat-form-field>
          </div>
          @if (form.hasError('minimoMayor')) {
            <p class="error-campo" role="alert">El precio mínimo supera el de venta.</p>
          }
          <div class="pie">
            <span class="tenue">
              {{
                d.redondeoMargen
                  ? 'Se redondea al entero si queda a $ ' + d.redondeoMargen + ' o menos.'
                  : 'El precio con IVA se redondea al peso.'
              }}
              Queda en el historial y se avisa al POS y a la tienda.
            </span>
            <button mat-button type="button" (click)="limpiar()" [disabled]="ocupado()">
              Descartar
            </button>
            <button
              mat-flat-button
              type="submit"
              [disabled]="form.invalid || !form.dirty || ocupado()"
            >
              <mat-icon>sell</mat-icon> Cambiar precio
            </button>
          </div>
        </form>
      }

      <h3>Historial de precios</h3>
      @if (d.historial.length === 0) {
        <p class="tenue">Sin cambios de precio registrados.</p>
      } @else {
        <ejs-grid
          erpVistaGrilla="producto-historial-precios"
          #vistaHistorial="vistaGrilla"
          [dataSource]="historialVista()"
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
              [vista]="vistaHistorial"
              [filtrosActivos]="filtros.filtros().size"
              [exportable]="true"
              [ocupado]="cargando()"
              (excel)="exportar(vistaHistorial, 'excel')"
              (csv)="exportar(vistaHistorial, 'csv')"
              (recargar)="recargar()"
              (quitarFiltros)="filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="fecha" headerText="Fecha" width="150">
              <ng-template #template let-h>{{ fecha(h.fecha) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtros" />
              </ng-template>
            </e-column>
            @for (c of columnasMonto; track c.campo) {
              <e-column
                [field]="c.campo"
                [headerText]="c.titulo"
                width="140"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-h>{{
                  h[c.texto] !== null ? pesos(h[c.texto]) : '—'
                }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna [campo]="c.campo" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
            }
            <e-column field="ivaN" headerText="IVA" width="90" textAlign="Right" type="number">
              <ng-template #template let-h>{{ +h.iva }} %</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="ivaN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="autor" headerText="Usuario" width="160">
              <ng-template #template let-h>{{ h.autor ?? '—' }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="autor" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
        @if (d.historial.length < d.total) {
          <button mat-button (click)="verMas()" [disabled]="cargando()" class="mas">
            Ver más ({{ d.total - d.historial.length }})
          </button>
        }
      }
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
    .error-campo {
      color: var(--mat-sys-error);
      font-size: 0.8rem;
      margin: 0 0 0.5rem;
    }
    .cifras {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1.75rem;
      padding: 0.6rem 1rem;
      margin-bottom: 0.75rem;
      background: var(--mat-sys-surface-container-low);
    }
    .cifras > div {
      display: flex;
      flex-direction: column;
    }
    .cifras span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .cifras strong {
      font: var(--mat-sys-title-medium);
      font-variant-numeric: tabular-nums;
    }
    .negativo {
      color: var(--mat-sys-error);
    }
    .nota {
      display: flex;
      gap: 0.5rem;
      align-items: flex-start;
      padding: 0.6rem 0.8rem;
      font-size: 0.875rem;
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    h3 {
      margin: 1rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 12rem;
      margin-bottom: 0.9rem;
    }
    .pie {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
      padding-bottom: 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .pie .tenue {
      flex: 1;
      min-width: 14rem;
      font-size: 0.8rem;
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
    .mas {
      margin-top: 0.5rem;
    }
  `,
})
export class PreciosProducto {
  private readonly api = inject(ProductosApi);
  private readonly aviso = inject(MatSnackBar);

  readonly idProducto = input.required<number>();
  /** Se cambió el precio (para refrescar la ficha y el listado). */
  readonly cambiado = output<ProductoFicha>();

  protected readonly datos = signal<DatosPrecios | null>(null);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly form = new FormGroup(
    {
      margen: new FormControl('', {
        nonNullable: true,
        validators: [Validators.pattern(DECIMAL)],
      }),
      precioVenta: new FormControl('', {
        nonNullable: true,
        validators: [Validators.required, Validators.pattern(DECIMAL), Validators.min(1)],
      }),
      precioMinimo: new FormControl('', {
        nonNullable: true,
        validators: [Validators.pattern(DECIMAL)],
      }),
    },
    { validators: minimoValido },
  );
  private readonly valorPrecio = toSignal(this.form.controls.precioVenta.valueChanges, {
    initialValue: '',
  });

  protected readonly pesos = formatoPesos;

  /** Columnas de dinero del historial: número para ordenar y filtrar, texto para mostrar. */
  protected readonly columnasMonto = [
    { campo: 'precioVentaN', texto: 'precioVenta', titulo: 'Con IVA' },
    { campo: 'precioSinIvaN', texto: 'precioSinIva', titulo: 'Sin IVA' },
    { campo: 'precioMinimoN', texto: 'precioMinimo', titulo: 'Mínimo' },
  ] as const;
  protected readonly filtros = new FiltrosGrilla();
  protected readonly historialVista = computed(() =>
    (this.datos()?.historial ?? [])
      .map((h) => ({
        ...h,
        precioVentaN: Number(h.precioVenta),
        precioSinIvaN: Number(h.precioSinIva),
        precioMinimoN: h.precioMinimo === null ? null : Number(h.precioMinimo),
        ivaN: Number(h.iva),
      }))
      .filter((h) => this.filtros.cumple(h as unknown as Record<string, unknown>)),
  );

  /** Margen real del precio vigente. */
  protected readonly margenActual = computed(() => {
    const d = this.datos();
    const compra = num(d?.precioCompra);
    if (!d || compra === null) return null;
    return margenDesdePrecio(Number(d.precioVenta), compra, d.tipoMargen, Number(d.iva));
  });

  /** Lo que se guardará (redondeado) y su margen. */
  protected readonly vistaPrevia = computed(() => {
    const d = this.datos();
    const precio = num(this.valorPrecio());
    if (!d || precio === null || !Number.isFinite(precio) || precio <= 0) return null;
    const final = redondearPrecio(precio, num(d.redondeoMargen));
    const compra = num(d.precioCompra);
    const margen =
      compra === null ? null : margenDesdePrecio(final, compra, d.tipoMargen, Number(d.iva));
    return (
      `Se guarda ${formatoPesos(String(final))}` +
      (margen === null ? '' : ` (${this.formatoPct(margen)})`)
    );
  });

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      const id = this.idProducto();
      untracked(() => void this.cargar(id));
    });
  }

  protected formatoPct(m: number): string {
    return `${m.toLocaleString('es-CO', { maximumFractionDigits: 2 })} %`;
  }

  protected fecha(t: string): string {
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a} ${h?.slice(0, 5) ?? ''}`;
  }

  /** Margen escrito → precio propuesto (redondeado como el servidor). */
  protected desdeMargen(): void {
    const d = this.datos();
    const margen = num(this.form.controls.margen.value);
    const compra = num(d?.precioCompra);
    if (!d || margen === null || compra === null || !Number.isFinite(margen)) return;
    const precio = precioDesdeMargen(compra, margen, d.tipoMargen, Number(d.iva));
    if (precio === null) return;
    this.form.controls.precioVenta.setValue(String(redondearPrecio(precio, num(d.redondeoMargen))));
  }

  /** Precio escrito → margen real. */
  protected desdePrecio(): void {
    const d = this.datos();
    const precio = num(this.form.controls.precioVenta.value);
    const compra = num(d?.precioCompra);
    if (!d || precio === null || compra === null || !Number.isFinite(precio)) return;
    const m = margenDesdePrecio(precio, compra, d.tipoMargen, Number(d.iva));
    this.form.controls.margen.setValue(m === null ? '' : String(Math.round(m * 100) / 100));
  }

  protected limpiar(): void {
    const d = this.datos();
    this.form.reset({
      margen: d?.margen ? String(Number(d.margen)) : '',
      precioVenta: d ? String(Number(d.precioVenta)) : '',
      precioMinimo: d?.precioMinimo ? String(Number(d.precioMinimo)) : '',
    });
    const max = num(d?.margenMaximo);
    this.form.controls.margen.setValidators(
      max === null
        ? [Validators.pattern(DECIMAL)]
        : [Validators.pattern(DECIMAL), Validators.max(max)],
    );
    this.form.controls.margen.updateValueAndValidity({ emitEvent: false });
  }

  private async cargar(id: number, desde = 0): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.precios(id, desde);
      if (desde > 0) {
        this.datos.update((d) => (d ? { ...r, historial: [...d.historial, ...r.historial] } : r));
      } else {
        this.datos.set(r);
        this.limpiar();
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected recargar(): void {
    void this.cargar(this.idProducto());
  }

  /** Exporta lo filtrado con los montos tal como llegan (texto decimal exacto). */
  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.historialVista().map((h) => ({
        fecha: h.fecha,
        precioVentaN: h.precioVenta,
        precioSinIvaN: h.precioSinIva,
        precioMinimoN: h.precioMinimo ?? '',
        ivaN: h.iva,
        autor: h.autor ?? '',
      })),
      'producto-historial-precios',
    );
  }

  protected verMas(): void {
    void this.cargar(this.idProducto(), this.datos()?.historial.length ?? 0);
  }

  protected async guardar(): Promise<void> {
    if (this.form.invalid) return;
    const v = this.form.getRawValue();
    const limpio = (t: string) => (t.trim() ? t.trim().replace(',', '.') : null);
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const p = await this.api.cambiarPrecio(this.idProducto(), {
        precioVenta: limpio(v.precioVenta) ?? '0',
        precioMinimo: limpio(v.precioMinimo),
        margen: limpio(v.margen),
      });
      this.aviso.open(`Precio actualizado: ${formatoPesos(p.precioVenta)}`, 'Cerrar', {
        duration: 4000,
      });
      this.cambiado.emit(p);
      await this.cargar(this.idProducto());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
