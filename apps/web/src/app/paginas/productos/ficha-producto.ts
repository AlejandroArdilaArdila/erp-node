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
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { type MatChipInputEvent, MatChipsModule } from '@angular/material/chips';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  type CatalogosProducto,
  type CategoriaCatalogo,
  type DatosProducto,
  type InicialProducto,
  ProductosApi,
  type ProductoFicha,
} from './productos-api';
import { partirDuracion, UNIDADES_DURACION, unirDuracion } from './duracion-servicio';
import { plantillaPorIva } from './plantilla-por-iva';

const DECIMAL = /^\d{1,15}([.,]\d{1,8})?$/;
const REF = /^[^\s,;'"`<>\\]+$/;
const CODIGO_BARRAS = /^[0-9A-Za-z-]{1,20}$/;
const WEB = /^(https?:\/\/)?[^\s/$.?#][^\s]*\.[^\s]{2,}$/i;
const VALOR_DURACION = /^[1-9]\d{0,5}$/;

/** El precio mínimo no puede superar el de venta (solo al crear; ambos con IVA). */
function minimoValido(g: AbstractControl): ValidationErrors | null {
  const venta = Number(String(g.get('precioVenta')?.value ?? '').replace(',', '.'));
  const min = String(g.get('precioMinimo')?.value ?? '').trim();
  if (!min) return null;
  return Number(min.replace(',', '.')) > venta ? { minimoMayor: true } : null;
}

/** Categorías con su ruta ("Padre › Hija") y su código rápido, ordenadas por la ruta. */
function conRutas(
  todas: CategoriaCatalogo[],
): Array<{ id: number; texto: string; codigo: string | null }> {
  const porId = new Map(todas.map((c) => [c.id, c]));
  const ruta = (id: number | null, vistos = new Set<number>()): string[] => {
    const c = id === null ? undefined : porId.get(id);
    if (!c || vistos.has(c.id)) return [];
    vistos.add(c.id);
    return [...ruta(c.idPadre, vistos), c.texto];
  };
  return todas
    .map((c) => ({ id: c.id, texto: ruta(c.id).join(' › '), codigo: c.codigo }))
    .sort((a, b) => a.texto.localeCompare(b.texto, 'es'));
}

/**
 * Ficha de un producto o servicio (reemplaza product/card.php con los campos de integros): datos,
 * plantilla contable (define el IVA), códigos de barras, categorías, inventario y opciones del POS
 * y la tienda en línea. Al crear también se fija el precio de venta con IVA; después el precio se
 * cambia en la pestaña Precios (deja historial). `id` = número para ver/editar o 'nuevo'.
 */
@Component({
  selector: 'erp-ficha-producto',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    @if (catalogos(); as cat) {
      @if (producto(); as p) {
        <div class="cifras">
          <div>
            <span class="tenue">Precio con IVA</span>
            <strong class="moneda">{{ pesos(p.precioVenta) }}</strong>
          </div>
          <div>
            <span class="tenue">Sin IVA</span>
            <strong class="moneda">{{ pesos(p.precioSinIva) }}</strong>
          </div>
          <div>
            <span class="tenue">IVA</span>
            <strong>{{ numero(p.iva) }} %</strong>
          </div>
          @if (p.costo !== null) {
            <div>
              <span class="tenue">Costo</span>
              <strong class="moneda">{{ pesos(p.costo) }}</strong>
            </div>
          }
          @if (p.tipo === 0) {
            <div>
              <span class="tenue">Existencias</span>
              <strong [class.negativo]="Number(p.stock) < 0">{{ numero(p.stock) }}</strong>
            </div>
          }
        </div>

        @if (puedeEliminar()) {
          <div class="acciones">
            <button mat-stroked-button class="peligro" (click)="eliminar(p)" [disabled]="ocupado()">
              <mat-icon>delete</mat-icon> Eliminar
            </button>
          </div>
        }
      }

      <form [formGroup]="form" (ngSubmit)="guardar()" class="formulario">
        <fieldset>
          <h3>Producto</h3>
          <div class="fila">
            <mat-button-toggle-group formControlName="tipo" aria-label="Tipo" class="tipo">
              <mat-button-toggle [value]="0"
                ><mat-icon>inventory_2</mat-icon> Producto</mat-button-toggle
              >
              <mat-button-toggle [value]="1" [disabled]="!puedeServicios()"
                ><mat-icon>design_services</mat-icon> Servicio</mat-button-toggle
              >
            </mat-button-toggle-group>
          </div>
          @if (conExistencias()) {
            <p class="error-campo" role="alert">
              Tiene existencias en bodega: no se puede convertir en servicio hasta llevar el
              inventario a cero.
            </p>
          }
          @if (valorTipo() === 1) {
            <div class="fila">
              <mat-form-field class="corto">
                <mat-label>Duración</mat-label>
                <input matInput formControlName="duracionValor" inputmode="numeric" />
                @if (form.controls.duracionValor.hasError('pattern')) {
                  <mat-error>Número entero mayor que 0</mat-error>
                }
              </mat-form-field>
              <mat-form-field class="corto">
                <mat-label>Unidad</mat-label>
                <mat-select formControlName="duracionUnidad">
                  @for (u of unidadesDuracion; track u.valor) {
                    <mat-option [value]="u.valor">{{ u.texto }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
            </div>
          }
          <div class="fila">
            <mat-form-field class="corto">
              <mat-label>Referencia</mat-label>
              <input matInput formControlName="ref" autocomplete="off" required />
              @if (form.controls.ref.hasError('pattern')) {
                <mat-error>Sin espacios ni , ; ' " &#96; &lt; &gt; \\</mat-error>
              }
            </mat-form-field>
            <mat-form-field>
              <mat-label>Etiqueta (nombre)</mat-label>
              <input matInput formControlName="nombre" autocomplete="off" required />
            </mat-form-field>
          </div>
          <mat-form-field class="ancho-total">
            <mat-label>Descripción</mat-label>
            <textarea matInput formControlName="descripcion" rows="2"></textarea>
          </mat-form-field>
          <div class="casillas">
            <mat-checkbox formControlName="enVenta">En venta</mat-checkbox>
            <mat-checkbox formControlName="enCompra">En compra</mat-checkbox>
          </div>
        </fieldset>

        <fieldset>
          <h3>Contabilidad e impuestos</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Plantilla contable</mat-label>
              <mat-select formControlName="idPlantilla" required>
                @for (pl of cat.plantillas; track pl.id) {
                  <mat-option [value]="pl.id"
                    >{{ pl.texto }} · IVA {{ numero(pl.iva) }} %</mat-option
                  >
                }
              </mat-select>
              <mat-hint>Define el IVA y las cuentas contables</mat-hint>
            </mat-form-field>
          </div>
          @if (cambioIva(); as c) {
            <p class="nota" role="status">
              <mat-icon>info</mat-icon>
              El IVA pasa de {{ numero(c.antes) }} % a {{ numero(c.despues) }} %: se conserva el
              precio con IVA ({{ pesos(c.precio) }}), se recalcula el precio sin IVA y queda en el
              historial de precios.
            </p>
          }
          @if (esNuevo()) {
            <div class="fila">
              <mat-form-field>
                <mat-label>Precio de venta con IVA</mat-label>
                <span matTextPrefix>$&nbsp;</span>
                <input
                  class="moneda"
                  matInput
                  formControlName="precioVenta"
                  inputmode="decimal"
                  required
                />
                @if (sinIvaNuevo(); as s) {
                  <mat-hint>Sin IVA: {{ s }}</mat-hint>
                }
              </mat-form-field>
              <mat-form-field>
                <mat-label>Precio mínimo con IVA</mat-label>
                <span matTextPrefix>$&nbsp;</span>
                <input class="moneda" matInput formControlName="precioMinimo" inputmode="decimal" />
                <mat-hint>Opcional</mat-hint>
              </mat-form-field>
            </div>
            @if (form.hasError('minimoMayor')) {
              <p class="error-campo" role="alert">El precio mínimo supera el de venta.</p>
            }
          }
        </fieldset>

        <fieldset>
          <h3>Códigos y clasificación</h3>
          <mat-form-field class="ancho-total">
            <mat-label>Códigos de barras</mat-label>
            <mat-chip-grid #codigos [disabled]="form.disabled" aria-label="Códigos de barras">
              @for (c of form.controls.codigosBarras.value; track c) {
                <mat-chip-row (removed)="quitarCodigo(c)">
                  {{ c }}
                  <button matChipRemove [attr.aria-label]="'Quitar ' + c">
                    <mat-icon>cancel</mat-icon>
                  </button>
                </mat-chip-row>
              }
              <input
                placeholder="Escanee o escriba y pulse Enter"
                [matChipInputFor]="codigos"
                [matChipInputAddOnBlur]="true"
                (matChipInputTokenEnd)="agregarCodigo($event)"
              />
            </mat-chip-grid>
            @if (errorCodigo(); as e) {
              <mat-hint class="error-campo">{{ e }}</mat-hint>
            } @else {
              <mat-hint>Hasta 20; letras, números o guion</mat-hint>
            }
          </mat-form-field>
          <mat-form-field class="ancho-total">
            <mat-label>Categorías</mat-label>
            <mat-select formControlName="idsCategorias" multiple>
              @for (c of categorias(); track c.id) {
                <mat-option [value]="c.id"
                  >@if (c.codigo) {
                    <span class="codigo-cat">{{ c.codigo }}</span>
                  }
                  {{ c.texto }}</mat-option
                >
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field class="ancho-total">
            <mat-label>Categorías de proveedor (líneas)</mat-label>
            <mat-select formControlName="idsCategoriasProveedor" multiple>
              @for (c of categoriasProveedor(); track c.id) {
                <mat-option [value]="c.id"
                  >@if (c.codigo) {
                    <span class="codigo-cat">{{ c.codigo }}</span>
                  }
                  {{ c.texto }}</mat-option
                >
              } @empty {
                <mat-option disabled>No hay categorías de proveedor</mat-option>
              }
            </mat-select>
            <mat-hint>Para listar y comprar los productos de una línea</mat-hint>
          </mat-form-field>
          <mat-form-field class="ancho-total">
            <mat-label>URL pública</mat-label>
            <input matInput formControlName="url" autocomplete="off" />
          </mat-form-field>
        </fieldset>

        @if (valorTipo() === 0) {
          <fieldset>
            <h3>Inventario</h3>
            <div class="fila">
              <mat-form-field>
                <mat-label>Bodega por defecto</mat-label>
                <mat-select formControlName="idBodega">
                  <mat-option [value]="null">—</mat-option>
                  @for (b of cat.bodegas; track b.id) {
                    <mat-option [value]="b.id">{{ b.texto }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              <mat-form-field class="corto">
                <mat-label>Stock de alerta</mat-label>
                <input matInput formControlName="stockAlerta" inputmode="decimal" />
              </mat-form-field>
              <mat-form-field class="corto">
                <mat-label>Stock deseado</mat-label>
                <input matInput formControlName="stockDeseado" inputmode="decimal" />
              </mat-form-field>
            </div>
          </fieldset>
        }

        <fieldset>
          <h3>Punto de venta y tienda en línea</h3>
          <div class="casillas">
            <mat-checkbox formControlName="publicado">Publicado en el POS</mat-checkbox>
            <mat-checkbox formControlName="ecommerce">Enviar a la tienda en línea</mat-checkbox>
            <mat-checkbox formControlName="ventaGramos">Venta por gramos</mat-checkbox>
            <mat-checkbox formControlName="ventaPrecio">Venta por precio</mat-checkbox>
            <mat-checkbox formControlName="ventaCantidad">Venta por cantidad</mat-checkbox>
            <mat-checkbox formControlName="aplicaFlete">Aplica flete</mat-checkbox>
            <mat-checkbox formControlName="consignacion">Consignación</mat-checkbox>
            <mat-checkbox formControlName="retiro">Retiro</mat-checkbox>
            <mat-checkbox formControlName="resumenCierreCaja"
              >En el resumen del cierre de caja</mat-checkbox
            >
            <mat-checkbox formControlName="productoPuntos">Redimible con puntos</mat-checkbox>
          </div>
          <div class="fila">
            @if (valorPuntos()) {
              <mat-form-field class="corto">
                <mat-label>Puntos para redimir</mat-label>
                <input matInput type="number" min="0" formControlName="cantidadPuntos" />
              </mat-form-field>
            }
            <mat-form-field class="corto">
              <mat-label>Descuento global</mat-label>
              <input matInput formControlName="descuentoGlobal" inputmode="decimal" />
              <span matTextSuffix>%</span>
              <mat-hint>Parte del descuento global del POS que aplica</mat-hint>
            </mat-form-field>
          </div>
        </fieldset>

        @if (producto(); as p) {
          <h3>Información</h3>
          <dl class="info">
            <dt>Creado</dt>
            <dd>{{ fecha(p.creado) }}</dd>
            <dt>Modificado</dt>
            <dd>{{ fecha(p.modificado) }}</dd>
          </dl>
        }

        @if (puedeEditar()) {
          <div class="pie">
            @if (!esNuevo()) {
              <button
                mat-button
                type="button"
                (click)="descartar()"
                [disabled]="!form.dirty || ocupado()"
              >
                Descartar cambios
              </button>
            }
            <button
              mat-flat-button
              type="submit"
              [disabled]="form.invalid || (!esNuevo() && !form.dirty) || ocupado()"
            >
              <mat-icon>save</mat-icon> {{ esNuevo() ? 'Crear producto' : 'Guardar' }}
            </button>
          </div>
        }
      </form>
    }
  `,
  styles: `
    .codigo-cat {
      margin-right: 0.35rem;
      padding: 0 0.3rem;
      font-family: var(--erp-fuente-mono, ui-monospace, monospace);
      font-size: 0.78rem;
      background: var(--mat-sys-surface-container-high);
    }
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
      margin: -0.5rem 0 0.5rem;
    }
    mat-hint.error-campo {
      margin: 0;
    }
    .resumen {
      display: flex;
      align-items: center;
      gap: 1rem;
      margin-bottom: 0.75rem;
    }
    .avatar {
      flex: none;
      display: grid;
      place-items: center;
      width: 3rem;
      height: 3rem;
      border-radius: 0;
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .avatar.inactivo {
      background: var(--mat-sys-surface-container-highest);
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen-texto {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      min-width: 0;
    }
    .resumen-texto > span {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.9rem;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
      margin-top: 0.2rem;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.1rem 0.55rem;
      border-radius: 0;
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container-high);
    }
    .chip mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .chip.activo {
      color: var(--erp-exito);
      background: var(--erp-exito-fondo);
    }
    .chip.pos {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip.tienda {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .cifras {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1.75rem;
      padding: 0.6rem 1rem;
      margin-bottom: 0.75rem;
      border-radius: 0;
      background: var(--mat-sys-surface-container-low);
    }
    .cifras > div {
      display: flex;
      flex-direction: column;
    }
    .cifras span {
      font-size: 0.8rem;
    }
    .cifras strong {
      font: var(--mat-sys-title-medium);
      font-variant-numeric: tabular-nums;
    }
    .cifras strong.negativo {
      color: var(--mat-sys-error);
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-bottom: 1rem;
    }
    button.peligro {
      color: var(--mat-sys-error);
    }
    fieldset {
      border: 0;
      margin: 0;
      padding: 0;
      min-width: 0;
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
    /* Espacio para la ayuda del campo antes de la etiqueta del siguiente. */
    .formulario mat-form-field {
      margin-bottom: 0.9rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 12rem;
    }
    .fila .corto {
      flex: 0 1 12rem;
    }
    .tipo {
      margin-bottom: 1rem;
    }
    .tipo mat-icon {
      font-size: 18px;
      width: 18px;
      height: 18px;
      vertical-align: -3px;
    }
    .ancho-total {
      width: 100%;
    }
    .casillas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 1.5rem;
      margin-bottom: 0.5rem;
    }
    .nota {
      display: flex;
      gap: 0.5rem;
      align-items: flex-start;
      margin: 0 0 1rem;
      padding: 0.6rem 0.8rem;
      border-radius: 0;
      font-size: 0.875rem;
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
    .info {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.35rem 1rem;
      margin: 0;
      font-size: 0.9rem;
    }
    .info dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .info dd {
      margin: 0;
    }
    .pie {
      position: sticky;
      bottom: -1.5rem;
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      margin-top: 1.5rem;
      padding: 0.75rem 0;
      background: var(--mat-sys-surface);
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
  `,
})
export class FichaProducto {
  private readonly api = inject(ProductosApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  /** Número del producto o 'nuevo'. */
  readonly id = input.required<number | 'nuevo'>();
  /** Al crear: datos ya llenos (p. ej. desde una línea del XML de compras). */
  readonly inicial = input<InicialProducto | null>(null);
  /** Al crear: IVA de la línea de origen; si una sola plantilla lo tiene, queda elegida. */
  readonly ivaSugerido = input<string | null>(null);
  readonly cambiado = output<ProductoFicha>();
  readonly creado = output<ProductoFicha>();
  readonly eliminado = output<number>();
  /** La ficha se cargó o se guardó (para las pestañas que usan sus datos). */
  readonly cargado = output<ProductoFicha>();

  protected readonly Number = Number;
  protected readonly producto = signal<ProductoFicha | null>(null);
  protected readonly catalogos = signal<CatalogosProducto | null>(null);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errorCodigo = signal<string | null>(null);
  protected readonly esNuevo = computed(() => this.id() === 'nuevo');
  /** Como el ERP clásico: un servicio pide además service.creer / service.supprimer. */
  protected readonly puedeServicios = computed(() => this.sesion.tiene('service.creer'));
  protected readonly puedeEditar = computed(
    () =>
      this.sesion.tiene('produit.creer') &&
      (this.producto()?.tipo !== 1 || this.puedeServicios()),
  );
  protected readonly puedeEliminar = computed(
    () =>
      this.sesion.tiene('produit.supprimer') &&
      (this.producto()?.tipo !== 1 || this.sesion.tiene('service.supprimer')),
  );
  protected readonly unidadesDuracion = UNIDADES_DURACION;

  protected readonly form = new FormGroup(
    {
      tipo: new FormControl<0 | 1>(0, { nonNullable: true }),
      duracionValor: new FormControl('', {
        nonNullable: true,
        validators: [Validators.pattern(VALOR_DURACION)],
      }),
      duracionUnidad: new FormControl('h', { nonNullable: true }),
      ref: new FormControl('', {
        nonNullable: true,
        validators: [Validators.required, Validators.maxLength(128), Validators.pattern(REF)],
      }),
      nombre: new FormControl('', {
        nonNullable: true,
        validators: [Validators.required, Validators.maxLength(255)],
      }),
      descripcion: new FormControl('', { nonNullable: true }),
      enVenta: new FormControl(true, { nonNullable: true }),
      enCompra: new FormControl(true, { nonNullable: true }),
      url: new FormControl('', {
        nonNullable: true,
        validators: [Validators.maxLength(255), Validators.pattern(WEB)],
      }),
      idPlantilla: new FormControl<number | null>(null, Validators.required),
      precioVenta: new FormControl('', {
        nonNullable: true,
        validators: [Validators.pattern(DECIMAL)],
      }),
      precioMinimo: new FormControl('', {
        nonNullable: true,
        validators: [Validators.pattern(DECIMAL)],
      }),
      codigosBarras: new FormControl<string[]>([], { nonNullable: true }),
      idsCategorias: new FormControl<number[]>([], { nonNullable: true }),
      idsCategoriasProveedor: new FormControl<number[]>([], { nonNullable: true }),
      idBodega: new FormControl<number | null>(null),
      stockAlerta: new FormControl('', {
        nonNullable: true,
        validators: [Validators.pattern(DECIMAL)],
      }),
      stockDeseado: new FormControl('', {
        nonNullable: true,
        validators: [Validators.pattern(DECIMAL)],
      }),
      publicado: new FormControl(true, { nonNullable: true }),
      ecommerce: new FormControl(false, { nonNullable: true }),
      ventaGramos: new FormControl(false, { nonNullable: true }),
      ventaPrecio: new FormControl(false, { nonNullable: true }),
      ventaCantidad: new FormControl(false, { nonNullable: true }),
      productoPuntos: new FormControl(false, { nonNullable: true }),
      cantidadPuntos: new FormControl<number | null>(null, Validators.min(0)),
      descuentoGlobal: new FormControl('100', {
        nonNullable: true,
        validators: [Validators.required, Validators.pattern(DECIMAL), Validators.max(100)],
      }),
      aplicaFlete: new FormControl(false, { nonNullable: true }),
      consignacion: new FormControl(false, { nonNullable: true }),
      retiro: new FormControl(false, { nonNullable: true }),
      resumenCierreCaja: new FormControl(false, { nonNullable: true }),
    },
    { validators: minimoValido },
  );

  protected readonly valorTipo = toSignal(this.form.controls.tipo.valueChanges, {
    initialValue: 0 as 0 | 1,
  });
  /** Producto guardado con existencias que se quiere cambiar a servicio (el servidor lo rechaza). */
  protected readonly conExistencias = computed(
    () =>
      this.valorTipo() === 1 &&
      this.producto()?.tipo === 0 &&
      (this.producto()?.stockPorBodega ?? []).some((b) => Number(b.cantidad) !== 0),
  );
  protected readonly valorPuntos = toSignal(this.form.controls.productoPuntos.valueChanges, {
    initialValue: false,
  });
  private readonly valorPlantilla = toSignal(this.form.controls.idPlantilla.valueChanges, {
    initialValue: null as number | null,
  });
  private readonly valorPrecio = toSignal(this.form.controls.precioVenta.valueChanges, {
    initialValue: '',
  });

  private ivaDe(idPlantilla: number | null): string | null {
    return this.catalogos()?.plantillas.find((p) => p.id === idPlantilla)?.iva ?? null;
  }

  /** Vista previa del precio sin IVA al crear (el servidor calcula el definitivo). */
  protected readonly sinIvaNuevo = computed(() => {
    const iva = this.ivaDe(this.valorPlantilla());
    const precio = Number(this.valorPrecio().replace(',', '.'));
    if (iva === null || !this.valorPrecio() || !Number.isFinite(precio)) return null;
    return formatoPesos(String(precio / (1 + Number(iva) / 100)));
  });

  /** Cambio de plantilla con otro IVA en un producto existente (se avisa antes de guardar). */
  protected readonly cambioIva = computed(() => {
    const p = this.producto();
    const iva = this.ivaDe(this.valorPlantilla());
    if (!p || iva === null || this.valorPlantilla() === p.idPlantilla) return null;
    return Number(iva) === Number(p.iva)
      ? null
      : { antes: p.iva, despues: iva, precio: p.precioVenta };
  });

  /** Categorías con su ruta ("Padre › Hija"), ordenadas. */
  protected readonly categorias = computed(() => conRutas(this.catalogos()?.categorias ?? []));
  protected readonly categoriasProveedor = computed(() =>
    conRutas(this.catalogos()?.categoriasProveedor ?? []),
  );

  protected readonly pesos = formatoPesos;

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id));
    });
    effect(() => {
      if (this.puedeEditar()) this.form.enable({ emitEvent: false });
      else this.form.disable({ emitEvent: false });
    });
  }

  /** Vuelve a leer la ficha (p. ej. después de cambiar el precio en su pestaña). */
  recargar(): void {
    void this.cargar(this.id());
  }

  /** Hay cambios sin guardar (para preguntar antes de cerrar el panel). */
  sucio(): boolean {
    return this.form.dirty;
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

  protected agregarCodigo(e: MatChipInputEvent): void {
    const codigo = e.value.trim();
    e.chipInput.clear();
    if (!codigo) return;
    const actual = this.form.controls.codigosBarras.value;
    if (!CODIGO_BARRAS.test(codigo)) {
      this.errorCodigo.set(`"${codigo}": solo letras, números o guion (máximo 20).`);
      return;
    }
    if (actual.includes(codigo)) {
      this.errorCodigo.set(`${codigo} ya está en la lista.`);
      return;
    }
    if (actual.length >= 20) {
      this.errorCodigo.set('Máximo 20 códigos de barras.');
      return;
    }
    this.errorCodigo.set(null);
    this.form.controls.codigosBarras.setValue([...actual, codigo]);
    this.form.markAsDirty();
  }

  protected quitarCodigo(codigo: string): void {
    this.form.controls.codigosBarras.setValue(
      this.form.controls.codigosBarras.value.filter((c) => c !== codigo),
    );
    this.form.markAsDirty();
  }

  private async cargar(id: number | 'nuevo'): Promise<void> {
    this.error.set(null);
    this.cargando.set(true);
    try {
      const [catalogos, ficha] = await Promise.all([
        this.api.catalogos(),
        id === 'nuevo' ? Promise.resolve(null) : this.api.ficha(id),
      ]);
      this.catalogos.set(catalogos);
      this.producto.set(ficha);
      this.llenar(ficha);
      if (ficha) this.cargado.emit(ficha);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  private llenar(p: ProductoFicha | null): void {
    this.errorCodigo.set(null);
    const duracion = partirDuracion(p?.duracion);
    this.form.reset({
      tipo: p?.tipo ?? 0,
      duracionValor: duracion.valor,
      duracionUnidad: duracion.unidad,
      ref: p?.ref ?? '',
      nombre: p?.nombre ?? '',
      descripcion: p?.descripcion ?? '',
      enVenta: p?.enVenta ?? true,
      enCompra: p?.enCompra ?? true,
      url: p?.url ?? '',
      idPlantilla: p?.idPlantilla ?? null,
      precioVenta: '',
      precioMinimo: '',
      codigosBarras: p?.codigosBarras ?? [],
      idsCategorias: p?.idsCategorias ?? [],
      idsCategoriasProveedor: p?.idsCategoriasProveedor ?? [],
      idBodega: p?.idBodega ?? null,
      stockAlerta: p?.stockAlerta ?? '',
      stockDeseado: p?.stockDeseado ?? '',
      publicado: p?.publicado ?? true,
      ecommerce: p?.ecommerce ?? false,
      ventaGramos: p?.ventaGramos ?? false,
      ventaPrecio: p?.ventaPrecio ?? false,
      ventaCantidad: p?.ventaCantidad ?? false,
      productoPuntos: p?.productoPuntos ?? false,
      cantidadPuntos: p?.cantidadPuntos ?? null,
      descuentoGlobal: p?.descuentoGlobal ?? '100',
      aplicaFlete: p?.aplicaFlete ?? false,
      consignacion: p?.consignacion ?? false,
      retiro: p?.retiro ?? false,
      resumenCierreCaja: p?.resumenCierreCaja ?? false,
    });
    if (!p) {
      const inicial = this.inicial();
      if (inicial) this.form.patchValue(inicial);
      const plantilla = plantillaPorIva(this.catalogos()?.plantillas ?? [], this.ivaSugerido());
      if (plantilla !== null && this.form.controls.idPlantilla.value === null) {
        this.form.controls.idPlantilla.setValue(plantilla);
      }
    }
    // El precio solo se escribe al crear; después va en la pestaña Precios.
    const precio = this.form.controls.precioVenta;
    precio.setValidators(
      p ? [Validators.pattern(DECIMAL)] : [Validators.required, Validators.pattern(DECIMAL)],
    );
    precio.updateValueAndValidity({ emitEvent: false });
    if (!this.puedeEditar()) this.form.disable({ emitEvent: false });
  }

  protected descartar(): void {
    this.llenar(this.producto());
  }

  private datos(): DatosProducto {
    const v = this.form.getRawValue();
    const o = (s: string) => (s.trim() ? s.trim() : null);
    const dec = (s: string) => o(s)?.replace(',', '.') ?? null;
    return {
      tipo: v.tipo,
      duracion: v.tipo === 1 ? unirDuracion(v.duracionValor, v.duracionUnidad) : null,
      ref: v.ref.trim(),
      nombre: v.nombre.trim(),
      descripcion: o(v.descripcion),
      enVenta: v.enVenta,
      enCompra: v.enCompra,
      url: o(v.url),
      idPlantilla: v.idPlantilla ?? 0,
      codigosBarras: v.codigosBarras,
      idsCategorias: v.idsCategorias,
      idsCategoriasProveedor: v.idsCategoriasProveedor,
      // Un servicio no maneja inventario.
      idBodega: v.tipo === 0 ? v.idBodega : null,
      stockAlerta: v.tipo === 0 ? dec(v.stockAlerta) : null,
      stockDeseado: v.tipo === 0 ? dec(v.stockDeseado) : null,
      publicado: v.publicado,
      ecommerce: v.ecommerce,
      ventaGramos: v.ventaGramos,
      ventaPrecio: v.ventaPrecio,
      ventaCantidad: v.ventaCantidad,
      productoPuntos: v.productoPuntos,
      cantidadPuntos: v.productoPuntos ? (v.cantidadPuntos ?? 0) : null,
      descuentoGlobal: dec(v.descuentoGlobal) ?? '100',
      aplicaFlete: v.aplicaFlete,
      consignacion: v.consignacion,
      retiro: v.retiro,
      resumenCierreCaja: v.resumenCierreCaja,
    };
  }

  protected async guardar(): Promise<void> {
    if (this.form.invalid) return;
    await this.ejecutar(async () => {
      const id = this.id();
      const v = this.form.getRawValue();
      if (id === 'nuevo') {
        const p = await this.api.crear({
          ...this.datos(),
          precioVenta: v.precioVenta.trim().replace(',', '.'),
          precioMinimo: v.precioMinimo.trim() ? v.precioMinimo.trim().replace(',', '.') : null,
        });
        this.form.markAsPristine();
        this.aviso.open(`Producto ${p.ref} creado.`, 'Cerrar', { duration: 4000 });
        this.creado.emit(p);
      } else {
        const p = await this.api.actualizar(id, this.datos());
        this.producto.set(p);
        this.llenar(p);
        this.aviso.open('Cambios guardados.', 'Cerrar', { duration: 3000 });
        this.cambiado.emit(p);
        this.cargado.emit(p);
      }
    });
  }

  protected async eliminar(p: ProductoFicha): Promise<void> {
    await this.ejecutar(async () => {
      const revision = await this.api.eliminable(p.id);
      if (!revision.eliminable) {
        const puedeRetirar = p.enVenta && this.puedeEditar();
        const retirar = await confirmar(this.dialogo, {
          titulo: 'No se puede eliminar',
          mensaje: `${p.ref} · ${p.nombre} no se puede eliminar porque tiene:`,
          detalles: revision.motivos,
          icono: 'info',
          aceptar: puedeRetirar ? 'Dejar de venderlo' : 'Entendido',
          cancelar: puedeRetirar ? 'Volver' : null,
        });
        if (retirar && puedeRetirar) {
          const nuevo = await this.api.actualizar(p.id, {
            ...this.desdeFicha(p),
            enVenta: false,
            publicado: false,
          });
          this.producto.set(nuevo);
          this.llenar(nuevo);
          this.aviso.open('El producto ya no se vende ni sale en el POS.', 'Cerrar', {
            duration: 4000,
          });
          this.cambiado.emit(nuevo);
          this.cargado.emit(nuevo);
        }
        return;
      }
      const ok = await confirmar(this.dialogo, {
        titulo: `Eliminar ${p.ref}`,
        mensaje:
          'No se ha usado en documentos ni movimientos. Se borrarán el producto, sus códigos de barras, categorías, historial de precios y traducciones. Esta acción no se puede deshacer.',
        aceptar: 'Eliminar',
        icono: 'delete',
        peligro: true,
      });
      if (!ok) return;
      await this.api.eliminar(p.id);
      this.aviso.open(`Producto ${p.ref} eliminado.`, 'Cerrar', { duration: 4000 });
      this.eliminado.emit(p.id);
    });
  }

  /** Datos guardados de la ficha (para retirarlo sin tocar lo que se esté editando). */
  private desdeFicha(p: ProductoFicha): DatosProducto {
    const {
      id: _id,
      plantilla: _pl,
      iva: _iv,
      precioVenta: _pv,
      precioSinIva: _ps,
      precioMinimo: _pm,
      costo: _c,
      stock: _s,
      stockPorBodega: _sb,
      creado: _cr,
      modificado: _m,
      ...datos
    } = p;
    return datos;
  }

  private async ejecutar(trabajo: () => Promise<void>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await trabajo();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
