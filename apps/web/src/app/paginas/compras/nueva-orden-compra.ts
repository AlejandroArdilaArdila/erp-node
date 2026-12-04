import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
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
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  type OpcionesOrdenCompra,
  OrdenesCompraApi,
  type ProductoCompra,
  type ProveedorCompra,
} from './compras-api';
import { aDecimal, decimalValido } from './numeros-compra';

interface Linea extends ProductoCompra {
  cantidad: string;
  /** Vacío: el de la lista del proveedor. */
  precio: string;
  descuento: string;
}

/**
 * Orden de compra nueva (custom/integros/fourn/commande/card.php?action=create): proveedor,
 * condiciones (las del proveedor por defecto), entrega, almacén y productos con la tarifa del
 * proveedor. Queda en borrador; se valida y aprueba desde la ficha.
 */
@Component({
  selector: 'erp-nueva-orden-compra',
  imports: [
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    <mat-form-field class="ancho-total">
      <mat-label>Proveedor</mat-label>
      <mat-icon matIconPrefix>store</mat-icon>
      <input
        matInput
        required
        [ngModel]="textoProveedor()"
        (ngModelChange)="buscarProveedor($event)"
        [matAutocomplete]="autoProveedor"
        placeholder="Nombre, alias o NIT"
        autocomplete="off"
      />
      <mat-autocomplete
        #autoProveedor="matAutocomplete"
        [displayWith]="nombreProveedor"
        (optionSelected)="elegirProveedor($event)"
      >
        @for (p of proveedores(); track p.id) {
          <mat-option [value]="p">
            <span class="opcion">
              <span>{{ p.nombre }}{{ p.alias ? ' (' + p.alias + ')' : '' }}</span>
              @if (p.documento) {
                <small>NIT {{ p.documento }}</small>
              }
            </span>
          </mat-option>
        } @empty {
          @if (textoProveedor().trim().length >= 2) {
            <mat-option disabled>Sin proveedores activos con ese nombre</mat-option>
          }
        }
      </mat-autocomplete>
    </mat-form-field>

    <div class="rejilla">
      <mat-form-field>
        <mat-label>Ref. del proveedor</mat-label>
        <input
          matInput
          maxlength="255"
          [ngModel]="refProveedor()"
          (ngModelChange)="refProveedor.set($event)"
          placeholder="Cotización o pedido"
        />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Entrega prevista</mat-label>
        <input matInput type="date" [ngModel]="entrega()" (ngModelChange)="entrega.set($event)" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Condición de pago</mat-label>
        <mat-select [ngModel]="condicion()" (ngModelChange)="condicion.set($event)">
          <mat-option [value]="null">—</mat-option>
          @for (c of opciones()?.condiciones ?? []; track c.id) {
            <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field>
        <mat-label>Modo de pago</mat-label>
        <mat-select [ngModel]="modo()" (ngModelChange)="modo.set($event)">
          <mat-option [value]="null">—</mat-option>
          @for (m of opciones()?.modos ?? []; track m.id) {
            <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      @if ((opciones()?.almacenes ?? []).length > 0) {
        <mat-form-field>
          <mat-label>Almacén de compra</mat-label>
          <mat-select
            [ngModel]="almacen()"
            (ngModelChange)="almacen.set($event)"
            [required]="!!opciones()?.almacenObligatorio"
          >
            @if (!opciones()?.almacenObligatorio) {
              <mat-option [value]="null">—</mat-option>
            }
            @for (a of opciones()?.almacenes ?? []; track a.id) {
              <mat-option [value]="a.id">{{ a.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
    </div>

    <mat-form-field class="ancho-total">
      <mat-label>Agregar producto</mat-label>
      <mat-icon matIconPrefix>add</mat-icon>
      <input
        matInput
        [ngModel]="buscar()"
        (ngModelChange)="buscarProductos($event)"
        [matAutocomplete]="autoProducto"
        [disabled]="!proveedor()"
        placeholder="Referencia, nombre, código de barras o ref. del proveedor"
        autocomplete="off"
      />
      <mat-autocomplete
        #autoProducto="matAutocomplete"
        [displayWith]="sinTexto"
        (optionSelected)="agregar($event)"
      >
        @for (p of candidatos(); track p.id) {
          <mat-option [value]="p" [disabled]="enLista().has(p.id)">
            <span class="opcion">
              <span>{{ p.ref }} · {{ p.nombre }}</span>
              <small>
                @if (p.tarifa; as t) {
                  Lista del proveedor: {{ pesos(t.precio) }}{{
                    +t.descuento ? ' − ' + numero(t.descuento) + ' %' : ''
                  }}{{ +t.cantidadMinima > 1 ? ' desde ' + numero(t.cantidadMinima) : '' }}
                } @else {
                  Sin precio del proveedor
                }
              </small>
            </span>
          </mat-option>
        } @empty {
          @if (buscar().trim().length >= 2) {
            <mat-option disabled>Sin productos para comprar con ese texto</mat-option>
          }
        }
      </mat-autocomplete>
      @if (!proveedor()) {
        <mat-hint>Elija primero el proveedor</mat-hint>
      }
    </mat-form-field>

    @if (lineas().length > 0) {
      <table class="tabla">
        <thead>
          <tr>
            <th>Producto</th>
            <th class="num">Cantidad</th>
            <th class="num">Precio sin IVA</th>
            <th class="num">Desc. %</th>
            <th class="num">IVA %</th>
            <th class="num">Subtotal aprox.</th>
            <th class="quitar"><span class="oculto">Quitar</span></th>
          </tr>
        </thead>
        <tbody>
          @for (l of lineas(); track l.id; let i = $index) {
            <tr>
              <td>
                <strong>{{ l.ref }}</strong> {{ l.nombre }}
                @if (l.tarifa?.refProveedor) {
                  <small class="pista">Ref. proveedor {{ l.tarifa?.refProveedor }}</small>
                }
              </td>
              <td class="num">
                <input
                  class="celda"
                  [class.mal]="!decimalValido(l.cantidad, { positivo: true })"
                  inputmode="decimal"
                  [ngModel]="l.cantidad"
                  (ngModelChange)="cambiar(i, { cantidad: $event })"
                  [attr.aria-label]="'Cantidad de ' + l.ref"
                />
              </td>
              <td class="num">
                <input
                  class="celda"
                  [class.mal]="l.precio.trim() ? !decimalValido(l.precio) : !conTarifa(l)"
                  inputmode="decimal"
                  [placeholder]="l.tarifa ? numero(l.tarifa.precio) : 'Precio'"
                  [ngModel]="l.precio"
                  (ngModelChange)="cambiar(i, { precio: $event })"
                  [attr.aria-label]="'Precio de ' + l.ref"
                />
              </td>
              <td class="num">
                <input
                  class="celda corta"
                  [class.mal]="!!l.descuento.trim() && !decimalValido(l.descuento, { maximo: 100 })"
                  inputmode="decimal"
                  [placeholder]="l.tarifa ? numero(l.tarifa.descuento) : '0'"
                  [ngModel]="l.descuento"
                  (ngModelChange)="cambiar(i, { descuento: $event })"
                  [attr.aria-label]="'Descuento de ' + l.ref"
                />
              </td>
              <td class="num">{{ numero(l.iva) }}</td>
              <td class="num">{{ subtotal(l) }}</td>
              <td class="quitar">
                <button mat-icon-button (click)="quitar(i)" [attr.aria-label]="'Quitar ' + l.ref">
                  <mat-icon>close</mat-icon>
                </button>
              </td>
            </tr>
          }
        </tbody>
      </table>
      @if (sinPrecio().length > 0) {
        <p class="aviso">
          <mat-icon>info</mat-icon> El proveedor no tiene precio para esa cantidad de
          {{ sinPrecio().join(', ') }}: escriba el precio.
        </p>
      }
    }

    <div class="rejilla notas">
      <mat-form-field>
        <mat-label>Nota pública</mat-label>
        <textarea
          matInput
          rows="2"
          [ngModel]="notaPublica()"
          (ngModelChange)="notaPublica.set($event)"
        ></textarea>
      </mat-form-field>
      <mat-form-field>
        <mat-label>Nota privada</mat-label>
        <textarea
          matInput
          rows="2"
          [ngModel]="notaPrivada()"
          (ngModelChange)="notaPrivada.set($event)"
        ></textarea>
      </mat-form-field>
    </div>

    <div class="pie">
      <span class="resumen">{{ lineas().length }} productos</span>
      <button mat-flat-button (click)="crear()" [disabled]="!listo() || ocupado()">
        <mat-icon>save</mat-icon> Crear borrador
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
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-on-surface-variant);
    }
    .rejilla {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr));
      gap: 0 1rem;
    }
    .notas {
      margin-top: 1rem;
    }
    .ancho-total {
      width: 100%;
    }
    .opcion {
      display: flex;
      flex-direction: column;
      line-height: 1.2;
    }
    .opcion small,
    .pista {
      color: var(--mat-sys-on-surface-variant);
    }
    .pista {
      display: block;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.9rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.3rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .tabla thead th {
      background: var(--mat-sys-surface-container-high);
      font-weight: 600;
    }
    .tabla .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .tabla .quitar {
      width: 1%;
      padding: 0;
      text-align: center;
    }
    .celda {
      width: 7rem;
      padding: 0.3rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      text-align: right;
    }
    .celda.corta {
      width: 4.5rem;
    }
    .celda.mal {
      border-color: var(--mat-sys-error);
    }
    .oculto {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
    }
    .pie {
      position: sticky;
      bottom: -1.5rem;
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 1rem;
      padding: 0.75rem 0;
      background: var(--mat-sys-surface);
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    .resumen {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class NuevaOrdenCompra implements OnInit {
  private readonly api = inject(OrdenesCompraApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly creada = output<number>();

  protected readonly pesos = formatoPesos;
  protected readonly decimalValido = decimalValido;
  protected readonly sinTexto = () => '';
  protected readonly nombreProveedor = (p: ProveedorCompra | string | null) =>
    typeof p === 'string' ? p : (p?.nombre ?? '');

  protected readonly opciones = signal<OpcionesOrdenCompra | null>(null);
  protected readonly proveedor = signal<ProveedorCompra | null>(null);
  protected readonly textoProveedor = signal('');
  protected readonly proveedores = signal<ProveedorCompra[]>([]);
  protected readonly refProveedor = signal('');
  protected readonly entrega = signal('');
  protected readonly condicion = signal<number | null>(null);
  protected readonly modo = signal<number | null>(null);
  protected readonly almacen = signal<number | null>(null);
  protected readonly notaPublica = signal('');
  protected readonly notaPrivada = signal('');
  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ProductoCompra[]>([]);
  protected readonly lineas = signal<Linea[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly enLista = computed(() => new Set(this.lineas().map((l) => l.id)));
  protected readonly sinPrecio = computed(() =>
    this.lineas()
      .filter((l) => !l.precio.trim() && !this.conTarifa(l))
      .map((l) => l.ref),
  );
  protected readonly listo = computed(
    () =>
      this.proveedor() !== null &&
      (!this.opciones()?.almacenObligatorio ||
        (this.opciones()?.almacenes.length ?? 0) === 0 ||
        this.almacen() !== null) &&
      this.lineas().every(
        (l) =>
          decimalValido(l.cantidad, { positivo: true }) &&
          (l.precio.trim() ? decimalValido(l.precio) : this.conTarifa(l)) &&
          (!l.descuento.trim() || decimalValido(l.descuento, { maximo: 100 })),
      ),
  );
  private esperaProveedor: ReturnType<typeof setTimeout> | undefined;
  private esperaProducto: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.esperaProveedor);
      clearTimeout(this.esperaProducto);
    });
  }

  async ngOnInit(): Promise<void> {
    try {
      const o = await this.api.opciones();
      this.opciones.set(o);
      this.almacen.set(o.almacenPorDefecto);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  /** Hay algo escrito (para preguntar antes de cerrar el panel). */
  sucio(): boolean {
    return this.proveedor() !== null || this.lineas().length > 0;
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  /** La tarifa del proveedor sirve para la cantidad escrita (si no, hay que escribir el precio). */
  protected conTarifa(l: Linea): boolean {
    if (!l.tarifa) return false;
    const cant = Number(aDecimal(l.cantidad));
    return !Number.isFinite(cant) || cant >= Number(l.tarifa.cantidadMinima);
  }

  /** Subtotal sin IVA aproximado (el exacto lo calcula el servidor). */
  protected subtotal(l: Linea): string {
    const precio = Number(aDecimal(l.precio || l.tarifa?.precio || '0'));
    const desc = Number(aDecimal(l.descuento || l.tarifa?.descuento || '0'));
    const cant = Number(aDecimal(l.cantidad));
    const v = cant * precio * (1 - desc / 100);
    return Number.isFinite(v) ? formatoPesos(String(Math.round(v * 100) / 100)) : '';
  }

  protected buscarProveedor(texto: string | ProveedorCompra): void {
    if (typeof texto !== 'string') return;
    this.textoProveedor.set(texto);
    clearTimeout(this.esperaProveedor);
    this.esperaProveedor = setTimeout(() => void this.pedirProveedores(texto.trim()), 250);
  }

  private async pedirProveedores(texto: string): Promise<void> {
    if (texto.length < 2) {
      this.proveedores.set([]);
      return;
    }
    try {
      this.proveedores.set(await this.api.proveedores(texto));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async elegirProveedor(e: MatAutocompleteSelectedEvent): Promise<void> {
    const p = e.option.value as ProveedorCompra;
    const anterior = this.proveedor();
    if (anterior && anterior.id !== p.id && this.lineas().length > 0) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Cambiar el proveedor',
        mensaje: 'Los precios son del proveedor anterior: se quitan los productos agregados.',
        aceptar: 'Cambiar',
        cancelar: 'Dejar como está',
      });
      if (!ok) {
        this.textoProveedor.set(anterior.nombre);
        return;
      }
      this.lineas.set([]);
    }
    this.proveedor.set(p);
    this.textoProveedor.set(p.nombre);
    // Como Dolibarr: las condiciones del proveedor.
    this.condicion.set(p.condicionPago);
    this.modo.set(p.modoPago);
    this.candidatos.set([]);
  }

  protected buscarProductos(texto: string | ProductoCompra): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    clearTimeout(this.esperaProducto);
    this.esperaProducto = setTimeout(() => void this.pedirProductos(texto.trim()), 250);
  }

  private async pedirProductos(texto: string): Promise<void> {
    const numero = ++this.peticion;
    const p = this.proveedor();
    if (texto.length < 2 || !p) {
      this.candidatos.set([]);
      return;
    }
    try {
      const r = await this.api.productos(texto, p.id);
      if (numero === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected agregar(e: MatAutocompleteSelectedEvent): void {
    const p = e.option.value as ProductoCompra;
    if (!this.enLista().has(p.id)) {
      const minimo = Number(p.tarifa?.cantidadMinima ?? '1');
      this.lineas.update((l) => [
        ...l,
        {
          ...p,
          cantidad: minimo > 1 ? String(minimo) : '1',
          precio: '',
          descuento: '',
        },
      ]);
    }
    this.buscar.set('');
    this.candidatos.set([]);
  }

  protected cambiar(i: number, cambio: Partial<Linea>): void {
    this.lineas.update((l) => l.map((x, j) => (j === i ? { ...x, ...cambio } : x)));
  }

  protected quitar(i: number): void {
    this.lineas.update((l) => l.filter((_, j) => j !== i));
  }

  protected async crear(): Promise<void> {
    const p = this.proveedor();
    if (!this.listo() || !p) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.crear({
        idProveedor: p.id,
        refProveedor: this.refProveedor().trim() || null,
        entrega: this.entrega() || null,
        condicionPago: this.condicion(),
        modoPago: this.modo(),
        idAlmacen: this.almacen(),
        notaPublica: this.notaPublica().trim() || null,
        notaPrivada: this.notaPrivada().trim() || null,
        lineas: this.lineas().map((l) => ({
          idProducto: l.id,
          cantidad: aDecimal(l.cantidad),
          precio: l.precio.trim() ? aDecimal(l.precio) : null,
          descuento: l.descuento.trim() ? aDecimal(l.descuento) : null,
        })),
      });
      this.lineas.set([]);
      this.proveedor.set(null);
      this.aviso.open(`Orden ${r.ref} creada en borrador.`, 'Cerrar', { duration: 5000 });
      this.creada.emit(r.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
