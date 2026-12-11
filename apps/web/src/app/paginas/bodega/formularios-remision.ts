import {
  ChangeDetectionStrategy,
  Component,
  computed,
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
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  type FichaRemision,
  type LineaRemision,
  type LoteRemision,
  type OpcionesRemision,
  type ProductoRemision,
  RemisionesBodegaApi,
  type TerceroRemision,
  type TipoRemision,
} from './bodega-api';

const hoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const NUMERO = /^\d+(\.\d+)?$/;
const limpio = (v: string) => String(v ?? '').trim().replace(',', '.');

const ESTILOS = `
  :host { display: block; }
  .error { display: flex; align-items: center; gap: 0.5rem; color: var(--mat-sys-error); margin-bottom: 0.5rem; }
  .ancho { width: 100%; }
  .rejilla { display: grid; grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr)); gap: 0 1rem; }
  .opcion { display: flex; flex-direction: column; line-height: 1.2; }
  .opcion small, .tenue { color: var(--mat-sys-on-surface-variant); }
  .acciones { display: flex; align-items: center; flex-wrap: wrap; gap: 0.75rem; margin-top: 0.5rem; }
  .lotes { width: 100%; border-collapse: collapse; margin: 0.25rem 0 0.75rem; }
  .lotes th, .lotes td { border: 1px solid var(--mat-sys-outline-variant); padding: 0.2rem 0.5rem; text-align: left; }
  .lotes td.num, .lotes th.num { text-align: right; }
  .lotes input { width: 7rem; text-align: right; font: inherit; padding: 0.2rem; border: 1px solid var(--mat-sys-outline); background: transparent; color: inherit; }
  .mal { color: var(--mat-sys-error); }
  .resumen { display: flex; gap: 1rem; justify-content: flex-end; }
`;

const IMPORTS = [
  Atajo,
  FormsModule,
  MatAutocompleteModule,
  MatButtonModule,
  MatCheckboxModule,
  MatFormFieldModule,
  MatIconModule,
  MatInputModule,
  MatSelectModule,
];

/**
 * Cabecera de la remisión (card.php?action=create y la edición del borrador de integrosewm):
 * cliente o proveedor, fecha (no futura), ref. del tercero, condición y modo de pago (los del
 * tercero por defecto) y notas. Sin `ficha` crea el borrador; con `ficha`, lo cambia.
 * Atajos: B busca el tercero, G (o Ctrl+S) guarda.
 */
@Component({
  selector: 'erp-form-cabecera-remision',
  imports: IMPORTS,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'guardar($event)' },
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <mat-form-field class="ancho">
      <mat-label>{{ tipo() === 'salida' ? 'Cliente' : 'Proveedor' }}</mat-label>
      <mat-icon matIconPrefix>{{ tipo() === 'salida' ? 'person' : 'local_shipping' }}</mat-icon>
      <input
        matInput
        required
        erpAtajo="B"
        [erpAtajoEtiqueta]="tipo() === 'salida' ? 'Buscar el cliente' : 'Buscar el proveedor'"
        [ngModel]="textoTercero()"
        (ngModelChange)="buscarTercero($event)"
        [matAutocomplete]="autoTercero"
        placeholder="Nombre, alias o documento"
        autocomplete="off"
      />
      <mat-autocomplete
        #autoTercero="matAutocomplete"
        [displayWith]="nombreTercero"
        (optionSelected)="elegirTercero($event)"
      >
        @for (t of terceros(); track t.id) {
          <mat-option [value]="t">
            <span class="opcion">
              <span>{{ t.nombre }}</span>
              @if (t.documento) {
                <small>NIT {{ t.documento }}</small>
              }
            </span>
          </mat-option>
        } @empty {
          @if (textoTercero().trim().length >= 2 && !idTercero()) {
            <mat-option disabled>Sin terceros activos con ese texto</mat-option>
          }
        }
      </mat-autocomplete>
    </mat-form-field>
    <div class="rejilla">
      <mat-form-field>
        <mat-label>Fecha</mat-label>
        <input
          matInput
          type="date"
          required
          [max]="maximo"
          [ngModel]="fecha()"
          (ngModelChange)="fecha.set($event)"
        />
      </mat-form-field>
      <mat-form-field>
        <mat-label>{{ tipo() === 'salida' ? 'Ref. del cliente' : 'Ref. del proveedor' }}</mat-label>
        <input
          matInput
          maxlength="255"
          [ngModel]="refTercero()"
          (ngModelChange)="refTercero.set($event)"
        />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Condición de pago</mat-label>
        <mat-select
          [required]="tipo() === 'salida'"
          [ngModel]="idCondicion()"
          (ngModelChange)="idCondicion.set($event)"
        >
          <mat-option [value]="null">—</mat-option>
          @for (c of opciones()?.condiciones ?? []; track c.id) {
            <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field>
        <mat-label>Modo de pago</mat-label>
        <mat-select
          [required]="tipo() === 'entrada'"
          [ngModel]="idModo()"
          (ngModelChange)="idModo.set($event)"
        >
          <mat-option [value]="null">—</mat-option>
          @for (m of opciones()?.modos ?? []; track m.id) {
            <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
    </div>
    <mat-form-field class="ancho">
      <mat-label>Nota pública</mat-label>
      <textarea
        matInput
        rows="2"
        [ngModel]="notaPublica()"
        (ngModelChange)="notaPublica.set($event)"
      ></textarea>
    </mat-form-field>
    <mat-form-field class="ancho">
      <mat-label>Nota privada</mat-label>
      <textarea
        matInput
        rows="2"
        [ngModel]="notaPrivada()"
        (ngModelChange)="notaPrivada.set($event)"
      ></textarea>
    </mat-form-field>
    <div class="acciones">
      <button mat-flat-button erpAtajo="G" (click)="enviar()" [disabled]="!listo() || ocupado()">
        <mat-icon>{{ ficha() ? 'save' : 'add' }}</mat-icon>
        {{ ficha() ? 'Guardar cambios' : 'Crear borrador' }}
      </button>
      @if (ficha()) {
        <button mat-stroked-button (click)="cancelada.emit()" [disabled]="ocupado()">
          Cancelar
        </button>
      } @else {
        <span class="tenue">Los productos se agregan después, desde la ficha.</span>
      }
    </div>
  `,
  styles: ESTILOS,
})
export class FormCabeceraRemision implements OnInit {
  private readonly api = inject(RemisionesBodegaApi);

  readonly tipo = input.required<TipoRemision>();
  /** La remisión a cambiar; sin ella, se crea una nueva. */
  readonly ficha = input<FichaRemision | null>(null);
  readonly guardada = output<{ id: number; ref: string }>();
  readonly cancelada = output<void>();

  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly opciones = signal<OpcionesRemision | null>(null);
  protected readonly terceros = signal<TerceroRemision[]>([]);
  protected readonly textoTercero = signal('');
  protected readonly idTercero = signal<number | null>(null);
  protected readonly fecha = signal(hoy());
  protected readonly refTercero = signal('');
  protected readonly idCondicion = signal<number | null>(null);
  protected readonly idModo = signal<number | null>(null);
  protected readonly notaPublica = signal('');
  protected readonly notaPrivada = signal('');
  protected readonly maximo = hoy();

  protected readonly listo = computed(
    () =>
      !!this.idTercero() &&
      !!this.fecha() &&
      (this.tipo() === 'salida' ? !!this.idCondicion() : !!this.idModo()),
  );
  /** Algo escrito: el listado pregunta antes de cerrar el panel. */
  readonly sucio = computed(
    () => !this.ficha() && (!!this.idTercero() || !!this.refTercero().trim()),
  );

  private espera?: ReturnType<typeof setTimeout>;
  private peticion = 0;

  protected readonly nombreTercero = (t: TerceroRemision | string | null): string =>
    typeof t === 'string' ? t : (t?.nombre ?? '');

  async ngOnInit(): Promise<void> {
    const f = this.ficha();
    if (f) {
      this.idTercero.set(f.idTercero);
      this.textoTercero.set(f.tercero);
      this.fecha.set(f.fecha);
      this.refTercero.set(f.refTercero);
      this.idCondicion.set(f.idCondicion);
      this.idModo.set(f.idModo);
      this.notaPublica.set(f.notaPublica);
      this.notaPrivada.set(f.notaPrivada);
    }
    try {
      this.opciones.set(await this.api.opciones(this.tipo()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected buscarTercero(texto: string | TerceroRemision): void {
    if (typeof texto !== 'string') return;
    this.textoTercero.set(texto);
    this.idTercero.set(null);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedirTerceros(texto.trim()), 250);
  }

  private async pedirTerceros(texto: string): Promise<void> {
    const n = ++this.peticion;
    if (texto.length < 2) {
      this.terceros.set([]);
      return;
    }
    try {
      const r = await this.api.terceros(this.tipo(), texto);
      if (n === this.peticion) this.terceros.set(r);
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected elegirTercero(e: MatAutocompleteSelectedEvent): void {
    const t = e.option.value as TerceroRemision;
    this.idTercero.set(t.id);
    this.textoTercero.set(t.nombre);
    if (t.idCondicion) this.idCondicion.set(t.idCondicion);
    if (t.idModo) this.idModo.set(t.idModo);
  }

  protected guardar(e: Event): void {
    e.preventDefault();
    void this.enviar();
  }

  protected async enviar(): Promise<void> {
    const idTercero = this.idTercero();
    if (!idTercero || !this.listo() || this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    const datos = {
      idTercero,
      fecha: this.fecha(),
      refTercero: this.refTercero().trim(),
      idCondicion: this.idCondicion(),
      idModo: this.idModo(),
      notaPublica: this.notaPublica().trim(),
      notaPrivada: this.notaPrivada().trim(),
    };
    try {
      const f = this.ficha();
      if (f) {
        await this.api.cambiar(this.tipo(), f.id, datos);
        this.guardada.emit({ id: f.id, ref: f.ref });
      } else {
        this.guardada.emit(await this.api.crear(this.tipo(), datos));
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}

/**
 * Línea de la remisión (saveNewLine de integrosewm): el producto (al agregar), cantidad, precio
 * con o sin IVA, IVA, descuento por unidad en % o en pesos, descripción, la ref. del proveedor
 * (entrada) y, si el producto va por lotes y tiene lotes con existencia, cuánto sale de cada lote
 * (deben sumar la cantidad). Atajos: B busca el producto, G (o Ctrl+S) guarda.
 */
@Component({
  selector: 'erp-form-linea-remision',
  imports: IMPORTS,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'guardar($event)' },
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (linea(); as l) {
      <p><strong>{{ l.ref }}</strong> {{ l.producto }}</p>
    } @else {
      <mat-form-field class="ancho">
        <mat-label>Producto</mat-label>
        <mat-icon matIconPrefix>inventory_2</mat-icon>
        <input
          matInput
          required
          erpAtajo="B"
          erpAtajoEtiqueta="Buscar el producto"
          [ngModel]="textoProducto()"
          (ngModelChange)="buscarProducto($event)"
          [matAutocomplete]="autoProducto"
          placeholder="Ref., nombre o código de barras"
          autocomplete="off"
        />
        <mat-autocomplete
          #autoProducto="matAutocomplete"
          [displayWith]="nombreProducto"
          (optionSelected)="elegirProducto($event)"
        >
          @for (p of productos(); track p.id) {
            <mat-option [value]="p">
              <span class="opcion">
                <span>{{ p.ref }} · {{ p.nombre }}</span>
                <small>
                  {{ pesos(p.precio) }} · IVA {{ p.iva }} %
                  @if (!p.servicio) {
                    · Existencia {{ p.stock }}
                  }
                </small>
              </span>
            </mat-option>
          } @empty {
            @if (textoProducto().trim().length >= 2 && !producto()) {
              <mat-option disabled>Sin productos con ese texto</mat-option>
            }
          }
        </mat-autocomplete>
      </mat-form-field>
    }
    <div class="rejilla">
      <mat-form-field>
        <mat-label>Cantidad</mat-label>
        <input
          matInput
          required
          inputmode="decimal"
          [ngModel]="cantidad()"
          (ngModelChange)="cantidad.set($event)"
        />
      </mat-form-field>
      <mat-form-field>
        <mat-label>{{ precioIncluyeIva() ? 'Precio con IVA' : 'Precio sin IVA' }}</mat-label>
        <input
          matInput
          required
          inputmode="decimal"
          [ngModel]="precio()"
          (ngModelChange)="precio.set($event)"
        />
      </mat-form-field>
      <mat-form-field>
        <mat-label>% IVA</mat-label>
        <input matInput required inputmode="decimal" [ngModel]="iva()" (ngModelChange)="iva.set($event)" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>{{ descuentoEnPesos() ? 'Descuento por unidad ($)' : '% Descuento' }}</mat-label>
        <input
          matInput
          inputmode="decimal"
          [ngModel]="descuento()"
          (ngModelChange)="descuento.set($event)"
        />
      </mat-form-field>
      @if (tipo() === 'entrada') {
        <mat-form-field>
          <mat-label>Ref. del proveedor</mat-label>
          <input
            matInput
            maxlength="255"
            [ngModel]="refProveedor()"
            (ngModelChange)="refProveedor.set($event)"
          />
        </mat-form-field>
      }
    </div>
    <div class="acciones">
      <mat-checkbox [ngModel]="precioIncluyeIva()" (ngModelChange)="precioIncluyeIva.set($event)">
        El precio incluye IVA
      </mat-checkbox>
      <mat-checkbox [ngModel]="descuentoEnPesos()" (ngModelChange)="descuentoEnPesos.set($event)">
        Descuento en pesos
      </mat-checkbox>
    </div>
    <mat-form-field class="ancho">
      <mat-label>Descripción</mat-label>
      <textarea
        matInput
        rows="2"
        [ngModel]="descripcion()"
        (ngModelChange)="descripcion.set($event)"
      ></textarea>
    </mat-form-field>

    @if (lotes().length > 0) {
      <table class="lotes" aria-label="Lotes del producto">
        <thead>
          <tr>
            <th>Lote</th>
            <th>Vence</th>
            <th>Almacén</th>
            <th class="num">Existencia</th>
            <th class="num">Cantidad</th>
          </tr>
        </thead>
        <tbody>
          @for (x of lotes(); track x.id) {
            <tr>
              <td>{{ x.lote }}</td>
              <td>{{ x.vence || '—' }}</td>
              <td>{{ x.almacen }}</td>
              <td class="num">{{ x.cantidad }}</td>
              <td class="num">
                <input
                  inputmode="decimal"
                  [attr.aria-label]="'Cantidad del lote ' + x.lote"
                  [ngModel]="reparto()[x.id] ?? ''"
                  (ngModelChange)="repartir(x.id, $event)"
                />
              </td>
            </tr>
          }
        </tbody>
      </table>
      <p class="resumen" [class.mal]="!lotesCuadran()">
        Repartido {{ sumaLotes() }} de {{ cantidad() || 0 }}
      </p>
    }

    <div class="acciones">
      <button mat-flat-button erpAtajo="G" (click)="enviar()" [disabled]="!listo() || ocupado()">
        <mat-icon>{{ linea() ? 'save' : 'add' }}</mat-icon>
        {{ linea() ? 'Guardar línea' : 'Agregar a la remisión' }}
      </button>
      <button mat-stroked-button (click)="cancelada.emit()" [disabled]="ocupado()">Cancelar</button>
    </div>
  `,
  styles: ESTILOS,
})
export class FormLineaRemision implements OnInit {
  private readonly api = inject(RemisionesBodegaApi);

  readonly tipo = input.required<TipoRemision>();
  readonly idRemision = input.required<number>();
  /** La línea a cambiar; sin ella, se agrega una nueva. */
  readonly linea = input<LineaRemision | null>(null);
  readonly guardada = output<void>();
  readonly cancelada = output<void>();

  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly productos = signal<ProductoRemision[]>([]);
  protected readonly textoProducto = signal('');
  protected readonly producto = signal<ProductoRemision | null>(null);
  protected readonly cantidad = signal('1');
  protected readonly precio = signal('');
  protected readonly precioIncluyeIva = signal(false);
  protected readonly iva = signal('0');
  protected readonly descuento = signal('');
  protected readonly descuentoEnPesos = signal(false);
  protected readonly descripcion = signal('');
  protected readonly refProveedor = signal('');
  protected readonly lotes = signal<LoteRemision[]>([]);
  protected readonly reparto = signal<Record<number, string>>({});
  protected readonly pesos = (v: string) => formatoPesos(v);

  protected readonly sumaLotes = computed(() => {
    // Suma en milésimas para no arrastrar errores de float en la vista.
    const s = Object.values(this.reparto())
      .map(limpio)
      .filter((v) => NUMERO.test(v))
      .reduce((a, v) => a + Math.round(Number(v) * 1000), 0);
    return s / 1000;
  });
  protected readonly lotesCuadran = computed(
    () =>
      this.lotes().length === 0 ||
      Math.round(this.sumaLotes() * 1000) === Math.round(Number(limpio(this.cantidad())) * 1000),
  );
  protected readonly listo = computed(
    () =>
      (!!this.linea() || !!this.producto()) &&
      NUMERO.test(limpio(this.cantidad())) &&
      Number(limpio(this.cantidad())) > 0 &&
      NUMERO.test(limpio(this.precio())) &&
      NUMERO.test(limpio(this.iva())) &&
      (limpio(this.descuento()) === '' || NUMERO.test(limpio(this.descuento()))) &&
      this.lotesCuadran(),
  );

  private espera?: ReturnType<typeof setTimeout>;
  private peticion = 0;

  protected readonly nombreProducto = (p: ProductoRemision | string | null): string =>
    typeof p === 'string' ? p : p ? `${p.ref} · ${p.nombre}` : '';

  async ngOnInit(): Promise<void> {
    const l = this.linea();
    if (!l) return;
    this.cantidad.set(l.cantidad);
    this.precio.set(l.precio);
    this.iva.set(l.iva);
    this.descuento.set(l.descuento === '0' ? '' : l.descuento);
    this.descripcion.set(l.descripcion);
    this.refProveedor.set(l.refProveedor);
    this.reparto.set(Object.fromEntries(l.lotes.map((x) => [x.idLote, x.cantidad])));
    if (l.idProducto) await this.cargarLotes(l.idProducto);
  }

  protected buscarProducto(texto: string | ProductoRemision): void {
    if (typeof texto !== 'string') return;
    this.textoProducto.set(texto);
    this.producto.set(null);
    this.lotes.set([]);
    this.reparto.set({});
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedirProductos(texto.trim()), 250);
  }

  private async pedirProductos(texto: string): Promise<void> {
    const n = ++this.peticion;
    if (texto.length < 2) {
      this.productos.set([]);
      return;
    }
    try {
      const r = await this.api.productos(this.tipo(), texto);
      if (n === this.peticion) this.productos.set(r);
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected elegirProducto(e: MatAutocompleteSelectedEvent): void {
    const p = e.option.value as ProductoRemision;
    this.producto.set(p);
    this.textoProducto.set(this.nombreProducto(p));
    this.iva.set(p.iva.replace(/\.?0+$/, '') || '0');
    this.precioIncluyeIva.set(p.base === 'TTC');
    this.precio.set(p.base === 'TTC' ? p.precioConIva : p.precio);
    void this.cargarLotes(p.porLotes === 1 ? p.id : 0);
  }

  private async cargarLotes(idProducto: number): Promise<void> {
    if (!idProducto) {
      this.lotes.set([]);
      return;
    }
    try {
      this.lotes.set(await this.api.lotes(this.tipo(), idProducto));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected repartir(idLote: number, valor: string): void {
    this.reparto.update((r) => ({ ...r, [idLote]: valor }));
  }

  protected guardar(e: Event): void {
    e.preventDefault();
    void this.enviar();
  }

  protected async enviar(): Promise<void> {
    if (!this.listo() || this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    const lotes = Object.entries(this.reparto())
      .map(([id, c]) => ({ idLote: Number(id), cantidad: limpio(c) }))
      .filter((x) => NUMERO.test(x.cantidad) && Number(x.cantidad) > 0);
    const datos = {
      cantidad: limpio(this.cantidad()),
      precio: limpio(this.precio()),
      precioIncluyeIva: this.precioIncluyeIva(),
      iva: limpio(this.iva()),
      descuento: limpio(this.descuento()) || '0',
      descuentoEnPesos: this.descuentoEnPesos(),
      descripcion: this.descripcion().trim(),
      lotes,
      ...(this.tipo() === 'entrada' ? { refProveedor: this.refProveedor().trim() } : {}),
    };
    try {
      const l = this.linea();
      if (l) {
        await this.api.cambiarLinea(this.tipo(), this.idRemision(), l.id, datos);
      } else {
        const p = this.producto();
        if (!p) return;
        await this.api.agregarLinea(this.tipo(), this.idRemision(), { ...datos, idProducto: p.id });
      }
      this.guardada.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
