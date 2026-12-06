import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  type CabeceraFacturaProveedor,
  type CambiosLineaFactura,
  ComprasApi,
  type FacturaDesdeOrden,
  type FacturaSinOrden,
  type LineaNuevaFactura,
  type LineaProveedor,
  type NotaCreditoNueva,
  type PropuestaFacturaSinOrden,
  type PropuestaNotaCredito,
  type ProveedorCompra,
  type OpcionesPagoFactura,
  type PropuestaFacturaOrden,
} from './compras-api';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { aDecimal, decimalCorto, decimalValido } from './numeros-compra';

const hoy = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const ESTILOS = `
  .ayuda {
    margin-top: 0;
    color: var(--mat-sys-on-surface-variant);
  }
  .rejilla {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr));
    gap: 0.75rem 1rem;
    min-width: min(40rem, 80vw);
  }
  .ancho {
    width: 100%;
  }
`;

// ── Crear la factura desde la orden ──

/**
 * Factura de proveedor desde la orden: cabecera y, por línea, la cantidad a facturar (propone lo
 * recibido aún sin facturar). Devuelve lo que se envía al servidor, o nada si se cancela.
 */
@Component({
  selector: 'erp-dialogo-factura-desde-orden',
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Factura de proveedor desde {{ p.ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        {{ p.proveedor }}. La factura queda en borrador.
        {{
          p.sinRecepciones
            ? 'La orden no tiene recepciones: se propone lo pedido aún sin facturar.'
            : 'Se propone lo recibido aún sin facturar.'
        }}
      </p>
      <div class="rejilla">
        <mat-form-field>
          <mat-label>Ref. del proveedor</mat-label>
          <input
            matInput
            required
            maxlength="255"
            cdkFocusInitial
            [ngModel]="refProveedor()"
            (ngModelChange)="refProveedor.set($event)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fecha de la factura</mat-label>
          <input
            matInput
            type="date"
            required
            [max]="maximo"
            [ngModel]="fecha()"
            (ngModelChange)="fecha.set($event)"
          />
          @if (fecha() > maximo) {
            <mat-error>No puede ser futura</mat-error>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Condición de pago</mat-label>
          <mat-select [(ngModel)]="condicionPago">
            <mat-option [value]="null">—</mat-option>
            @for (c of p.condiciones; track c.id) {
              <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Vencimiento</mat-label>
          <input matInput type="date" [(ngModel)]="vencimiento" />
          <mat-hint>Vacío: por la condición</mat-hint>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Forma de pago</mat-label>
          <mat-select [(ngModel)]="modoPago">
            <mat-option [value]="null">—</mat-option>
            @for (m of p.modos; track m.id) {
              <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Cuenta bancaria</mat-label>
          <mat-select [(ngModel)]="cuenta">
            <mat-option [value]="null">—</mat-option>
            @for (c of p.cuentas; track c.id) {
              <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        @if (p.ciius.length > 1) {
          <mat-form-field>
            <mat-label>CIIU aplicado</mat-label>
            <mat-select [(ngModel)]="ciiu">
              @for (c of p.ciius; track c) {
                <mat-option [value]="c">{{ c }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        <mat-form-field>
          <mat-label>Etiqueta</mat-label>
          <input matInput maxlength="255" [(ngModel)]="etiqueta" />
        </mat-form-field>
      </div>

      <table class="lineas">
        <thead>
          <tr>
            <th>Producto</th>
            <th class="num">Pedido</th>
            <th class="num">Recibido</th>
            <th class="num">Facturado</th>
            <th class="num">A facturar</th>
          </tr>
        </thead>
        <tbody>
          @for (l of p.lineas; track l.idLinea; let i = $index) {
            <tr [class.elegida]="+aDecimal(cantidades()[i] || '0') > 0">
              <td>
                @if (l.ref) {
                  <strong>{{ l.ref }}</strong>
                }
                {{ l.producto }}
              </td>
              <td class="num">{{ corto(l.pedido) }}</td>
              <td class="num">{{ corto(l.recibido) }}</td>
              <td class="num">{{ corto(l.facturado) }}</td>
              <td class="num">
                <input
                  class="cantidad"
                  inputmode="decimal"
                  [attr.aria-label]="'A facturar de ' + l.producto"
                  [class.invalida]="!cantidadValida(cantidades()[i])"
                  [ngModel]="cantidades()[i]"
                  (ngModelChange)="cambiar(i, $event)"
                />
              </td>
            </tr>
          }
        </tbody>
      </table>
      @if (elegidas().length === 0) {
        <p class="ayuda">Escriba la cantidad a facturar de al menos una línea.</p>
      }

      <mat-form-field class="ancho">
        <mat-label>Nota pública</mat-label>
        <textarea matInput rows="2" [(ngModel)]="notaPublica"></textarea>
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>Nota privada</mat-label>
        <textarea matInput rows="2" [(ngModel)]="notaPrivada"></textarea>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button (click)="aceptar()" [disabled]="!listo()">Crear factura</button>
    </mat-dialog-actions>
  `,
  styles:
    ESTILOS +
    `
    .lineas {
      width: 100%;
      border-collapse: collapse;
      margin: 0.5rem 0 1rem;
    }
    .lineas th,
    .lineas td {
      padding: 0.35rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .lineas th {
      font: var(--mat-sys-label-medium);
      color: var(--mat-sys-on-surface-variant);
    }
    .lineas .num {
      text-align: right;
      white-space: nowrap;
    }
    .lineas tr.elegida td {
      background: color-mix(in srgb, var(--erp-exito) 15%, var(--mat-sys-surface));
    }
    .cantidad {
      width: 6rem;
      padding: 0.3rem 0.4rem;
      text-align: right;
      font: inherit;
      color: inherit;
      background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline);
    }
    .cantidad.invalida {
      border-color: var(--mat-sys-error);
    }
  `,
})
export class DialogoFacturaDesdeOrden {
  protected readonly p = inject<PropuestaFacturaOrden>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoFacturaDesdeOrden, FacturaDesdeOrden>);
  protected readonly maximo = hoy();
  protected readonly aDecimal = aDecimal;
  protected readonly corto = decimalCorto;

  protected readonly refProveedor = signal(this.p.cabecera.refProveedor);
  protected readonly fecha = signal(this.p.cabecera.fecha);
  protected condicionPago = this.p.cabecera.condicionPago;
  protected modoPago = this.p.cabecera.modoPago;
  protected cuenta = this.p.cabecera.cuenta;
  protected vencimiento = '';
  protected etiqueta = '';
  protected notaPublica = '';
  protected notaPrivada = '';
  protected ciiu: string | null = this.p.ciius[0] ?? null;
  protected readonly cantidades = signal(
    this.p.lineas.map((l) => (Number(l.propuesta) > 0 ? decimalCorto(l.propuesta) : '')),
  );

  protected cantidadValida(t: string | undefined): boolean {
    return !t?.trim() || decimalValido(t);
  }

  protected cambiar(i: number, valor: string): void {
    this.cantidades.update((c) => c.map((v, j) => (j === i ? valor : v)));
  }

  protected readonly elegidas = computed(() =>
    this.p.lineas
      .map((l, i) => ({ idLinea: l.idLinea, cantidad: (this.cantidades()[i] ?? '').trim() }))
      .filter((l) => l.cantidad !== '' && decimalValido(l.cantidad, { positivo: true }))
      .map((l) => ({ ...l, cantidad: aDecimal(l.cantidad) })),
  );

  protected readonly listo = computed(
    () =>
      this.refProveedor().trim() !== '' &&
      !!this.fecha() &&
      this.fecha() <= this.maximo &&
      this.cantidades().every((c) => this.cantidadValida(c)) &&
      this.elegidas().length > 0,
  );

  protected aceptar(): void {
    if (!this.listo()) return;
    this.ref.close({
      refProveedor: this.refProveedor().trim(),
      etiqueta: this.etiqueta.trim(),
      fecha: this.fecha(),
      vencimiento: this.vencimiento || null,
      condicionPago: this.condicionPago,
      modoPago: this.modoPago,
      cuenta: this.cuenta,
      notaPublica: this.notaPublica,
      notaPrivada: this.notaPrivada,
      ciiu: this.ciiu,
      lineas: this.elegidas(),
    });
  }
}

// ── Crear sin orden ──

/**
 * Factura de proveedor sin orden (action=create de integros): el proveedor y la cabecera, con la
 * condición, el modo de pago y la cuenta del proveedor propuestos. Como en la orden de compra, el
 * proveedor se elige por su línea (categoría de proveedor, por nombre o código) o se busca
 * directamente. Los productos se agregan después en la grilla de la ficha (la misma de la orden).
 */
@Component({
  selector: 'erp-dialogo-factura-sin-orden',
  imports: [
    Atajo,
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>
      {{ nota ? 'Nueva nota crédito de proveedor' : 'Nueva factura de proveedor' }}
    </h2>
    <mat-dialog-content>
      @if (nota) {
        <p class="ayuda">
          Sin factura de origen (para corregir una factura use "Nota crédito" en su ficha). La nota
          queda en borrador; los productos se agregan después en su tabla de líneas.
        </p>
      } @else {
        <p class="ayuda">
          Sin orden de compra. La factura queda en borrador; los productos se agregan después en la
          grilla de la ficha.
        </p>
      }
      @if (!nota) {
      <mat-form-field class="ancho">
        <mat-label>Línea (categoría de proveedor)</mat-label>
        <mat-icon matIconPrefix>category</mat-icon>
        <input
          matInput
          cdkFocusInitial
          erpAtajo="L"
          erpAtajoEtiqueta="Línea"
          [ngModel]="textoLinea()"
          (ngModelChange)="buscarLinea($event)"
          [matAutocomplete]="autoLinea"
          placeholder="Nombre o código rápido de la línea"
          autocomplete="off"
        />
        @if (linea()) {
          <button
            mat-icon-button
            matIconSuffix
            (click)="quitarLinea()"
            aria-label="Quitar la línea"
            type="button"
          >
            <mat-icon>close</mat-icon>
          </button>
        }
        <mat-autocomplete
          #autoLinea="matAutocomplete"
          [displayWith]="nombreLinea"
          (optionSelected)="elegirLinea($event.option.value)"
        >
          @for (l of lineasEncontradas(); track l.id) {
            <mat-option [value]="l">
              <span class="opcion">
                <span>{{ l.codigo ? l.codigo + ' · ' : '' }}{{ l.nombre }}</span>
                <small>{{ l.proveedores }} proveedores</small>
              </span>
            </mat-option>
          } @empty {
            @if (textoLinea().trim().length >= 1 && !linea()) {
              <mat-option disabled>Sin líneas con ese nombre o código</mat-option>
            }
          }
        </mat-autocomplete>
        <mat-hint>Opcional: con línea, la grilla de la ficha lista sus productos</mat-hint>
      </mat-form-field>
      }
      @if (linea(); as l) {
        <mat-form-field class="ancho">
          <mat-label>Proveedor de {{ l.nombre }}</mat-label>
          <mat-icon matIconPrefix>store</mat-icon>
          <mat-select
            required
            erpAtajo="P"
            erpAtajoEtiqueta="Proveedor de la línea"
            [ngModel]="idElegido()"
            (ngModelChange)="elegirDeLinea($event)"
          >
            @for (x of proveedoresLinea(); track x.id) {
              <mat-option [value]="x.id">
                {{ x.nombre }}{{ x.alias ? ' (' + x.alias + ')' : ''
                }}{{ x.documento ? ' · NIT ' + x.documento : '' }}
              </mat-option>
            }
          </mat-select>
          @if (error(); as e) {
            <mat-hint class="mal">{{ e }}</mat-hint>
          } @else if (proveedoresLinea().length === 0) {
            <mat-hint>La línea no tiene proveedores activos</mat-hint>
          }
        </mat-form-field>
      } @else {
        <mat-form-field class="ancho">
          <mat-label>Proveedor</mat-label>
          <mat-icon matIconPrefix>store</mat-icon>
          <input
            matInput
            required
            erpAtajo="P"
            erpAtajoEtiqueta="Proveedor"
            [ngModel]="buscar()"
            (ngModelChange)="buscarProveedor($event)"
            [matAutocomplete]="autoProveedor"
            placeholder="Nombre, NIT o código"
            autocomplete="off"
          />
          <mat-autocomplete
            #autoProveedor="matAutocomplete"
            [displayWith]="nombreProveedor"
            (optionSelected)="elegir($event.option.value)"
          >
            @for (x of candidatos(); track x.id) {
              <mat-option [value]="x">
                {{ x.nombre }}{{ x.documento ? ' · ' + x.documento : '' }}
              </mat-option>
            } @empty {
              @if (buscar().trim().length >= 2) {
                <mat-option disabled>Sin proveedores activos con ese texto</mat-option>
              }
            }
          </mat-autocomplete>
          @if (error(); as e) {
            <mat-hint class="mal">{{ e }}</mat-hint>
          }
        </mat-form-field>
      }
      @if (p(); as p) {
        <div class="rejilla">
          <mat-form-field>
            <mat-label>Ref. del proveedor</mat-label>
            <input
              matInput
              required
              maxlength="255"
              [ngModel]="refProveedor()"
              (ngModelChange)="refProveedor.set($event)"
            />
          </mat-form-field>
          <mat-form-field>
            <mat-label>{{ nota ? 'Fecha de la nota' : 'Fecha de la factura' }}</mat-label>
            <input
              matInput
              type="date"
              required
              [max]="maximo"
              [ngModel]="fecha()"
              (ngModelChange)="fecha.set($event)"
            />
            @if (fecha() > maximo) {
              <mat-error>No puede ser futura</mat-error>
            }
          </mat-form-field>
          <mat-form-field>
            <mat-label>Condición de pago</mat-label>
            <mat-select [(ngModel)]="condicionPago">
              <mat-option [value]="null">—</mat-option>
              @for (c of p.condiciones; track c.id) {
                <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          @if (!nota) {
            <mat-form-field>
              <mat-label>Vencimiento</mat-label>
              <input matInput type="date" [(ngModel)]="vencimiento" />
              <mat-hint>Vacío: por la condición</mat-hint>
            </mat-form-field>
          }
          <mat-form-field>
            <mat-label>Forma de pago</mat-label>
            <mat-select [(ngModel)]="modoPago">
              <mat-option [value]="null">—</mat-option>
              @for (m of p.modos; track m.id) {
                <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Cuenta bancaria</mat-label>
            <mat-select [(ngModel)]="cuenta">
              <mat-option [value]="null">—</mat-option>
              @for (c of p.cuentas; track c.id) {
                <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          @if (p.ciius.length > 1) {
            <mat-form-field>
              <mat-label>CIIU aplicado</mat-label>
              <mat-select [(ngModel)]="ciiu">
                @for (c of p.ciius; track c) {
                  <mat-option [value]="c">{{ c }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          }
          <mat-form-field>
            <mat-label>Etiqueta</mat-label>
            <input matInput maxlength="255" [(ngModel)]="etiqueta" />
          </mat-form-field>
        </div>
        <mat-form-field class="ancho">
          <mat-label>Nota pública</mat-label>
          <textarea matInput rows="2" [(ngModel)]="notaPublica"></textarea>
        </mat-form-field>
        <mat-form-field class="ancho">
          <mat-label>Nota privada</mat-label>
          <textarea matInput rows="2" [(ngModel)]="notaPrivada"></textarea>
        </mat-form-field>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button erpAtajo="C" (click)="aceptar()" [disabled]="!listo()">
        {{ nota ? 'Crear nota crédito' : 'Crear factura' }}
      </button>
    </mat-dialog-actions>
  `,
  styles:
    ESTILOS +
    `
    .mal {
      color: var(--mat-sys-error);
    }
    .opcion {
      display: flex;
      flex-direction: column;
      line-height: 1.2;
    }
    .opcion small {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class DialogoFacturaSinOrden {
  private readonly api = inject(ComprasApi);
  /** Nota crédito sin factura de origen (sin línea ni vencimiento). */
  protected readonly nota =
    inject<{ notaCredito?: boolean } | null>(MAT_DIALOG_DATA, { optional: true })?.notaCredito ??
    false;
  private readonly ref = inject(MatDialogRef<DialogoFacturaSinOrden, FacturaSinOrden>);
  protected readonly maximo = hoy();
  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ProveedorCompra[]>([]);
  protected readonly error = signal<string | null>(null);
  protected readonly p = signal<PropuestaFacturaSinOrden | null>(null);
  protected readonly refProveedor = signal('');
  protected readonly fecha = signal(hoy());
  protected condicionPago: number | null = null;
  protected modoPago: number | null = null;
  protected cuenta: number | null = null;
  protected vencimiento = '';
  protected etiqueta = '';
  protected notaPublica = '';
  protected notaPrivada = '';
  protected ciiu: string | null = null;
  protected readonly linea = signal<LineaProveedor | null>(null);
  protected readonly textoLinea = signal('');
  protected readonly lineasEncontradas = signal<LineaProveedor[]>([]);
  protected readonly proveedoresLinea = signal<ProveedorCompra[]>([]);
  protected readonly idElegido = computed(() => this.p()?.idProveedor ?? null);
  private espera: ReturnType<typeof setTimeout> | undefined;
  private esperaLinea: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;
  private peticionLinea = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.espera);
      clearTimeout(this.esperaLinea);
    });
  }

  protected readonly nombreProveedor = (x: ProveedorCompra | string | null): string =>
    typeof x === 'string' ? x : (x?.nombre ?? '');
  protected readonly nombreLinea = (l: LineaProveedor | string | null): string =>
    typeof l === 'string' ? l : l ? (l.codigo ? `${l.codigo} · ${l.nombre}` : l.nombre) : '';

  protected buscarLinea(texto: string | LineaProveedor): void {
    if (typeof texto !== 'string') return;
    this.textoLinea.set(texto);
    clearTimeout(this.esperaLinea);
    this.esperaLinea = setTimeout(() => void this.pedirLineas(texto.trim()), 250);
  }

  private async pedirLineas(texto: string): Promise<void> {
    const n = ++this.peticionLinea;
    if (!texto) {
      this.lineasEncontradas.set([]);
      return;
    }
    try {
      const r = await this.api.lineasProveedor(texto);
      if (n === this.peticionLinea) this.lineasEncontradas.set(r);
    } catch (e) {
      if (n === this.peticionLinea) this.error.set(mensajeDeError(e));
    }
  }

  /** Con línea, el proveedor sale de la lista de la línea (con uno solo, ese). */
  protected async elegirLinea(l: LineaProveedor): Promise<void> {
    this.linea.set(l);
    this.textoLinea.set(this.nombreLinea(l));
    this.proveedoresLinea.set([]);
    this.error.set(null);
    try {
      const lista = await this.api.proveedoresDeLinea(l.id);
      this.proveedoresLinea.set(lista);
      const actual = this.p();
      if (actual && !lista.some((x) => x.id === actual.idProveedor)) this.p.set(null);
      if (!this.p() && lista.length === 1) await this.elegir(lista[0]);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected quitarLinea(): void {
    this.linea.set(null);
    this.textoLinea.set('');
    this.lineasEncontradas.set([]);
    this.proveedoresLinea.set([]);
    this.buscar.set(this.p()?.proveedor ?? '');
  }

  protected async elegirDeLinea(id: number | null): Promise<void> {
    const x = this.proveedoresLinea().find((p) => p.id === id);
    if (x) await this.elegir(x);
  }

  protected buscarProveedor(texto: string | ProveedorCompra): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    // Cambiar el texto descarta el proveedor elegido.
    this.p.set(null);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedir(texto.trim()), 250);
  }

  private async pedir(texto: string): Promise<void> {
    const n = ++this.peticion;
    if (texto.length < 2) {
      this.candidatos.set([]);
      return;
    }
    try {
      const r = await this.api.proveedores(texto);
      if (n === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected async elegir(x: ProveedorCompra): Promise<void> {
    this.error.set(null);
    const n = ++this.peticion;
    try {
      const p = await this.api.nueva(x.id);
      if (n !== this.peticion) return;
      this.condicionPago = p.cabecera.condicionPago;
      this.modoPago = p.cabecera.modoPago;
      this.cuenta = p.cabecera.cuenta;
      this.ciiu = p.ciius[0] ?? null;
      this.fecha.set(p.cabecera.fecha);
      this.p.set(p);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected readonly listo = computed(
    () =>
      this.p() !== null &&
      this.refProveedor().trim() !== '' &&
      !!this.fecha() &&
      this.fecha() <= this.maximo,
  );

  protected aceptar(): void {
    const p = this.p();
    if (!p || !this.listo()) return;
    this.ref.close({
      idProveedor: p.idProveedor,
      idLinea: this.linea()?.id ?? null,
      refProveedor: this.refProveedor().trim(),
      etiqueta: this.etiqueta.trim(),
      fecha: this.fecha(),
      vencimiento: this.vencimiento || null,
      condicionPago: this.condicionPago,
      modoPago: this.modoPago,
      cuenta: this.cuenta,
      notaPublica: this.notaPublica,
      notaPrivada: this.notaPrivada,
      ciiu: this.ciiu,
    });
  }
}

// ── Anular una nota crédito (y abandonar una factura: el mismo diálogo de motivo) ──

export interface DatosMotivoCierre {
  ref: string;
  titulo?: string;
  ayuda?: string;
  boton?: string;
}

/**
 * Anular la nota crédito (diálogo "canceled" de integros): el motivo (mal proveedor u otro) y un
 * comentario. Teclas: C confirma (también Ctrl+S).
 */
@Component({
  selector: 'erp-dialogo-anular-nota',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'teclado($event)' },
  template: `
    <h2 mat-dialog-title>{{ d.titulo ?? 'Anular la nota crédito ' + d.ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        {{
          d.ayuda ??
            'Se registra el asiento contrario con fecha de hoy (la nota y su asiento quedan) y la nota queda anulada; no se puede si algún comprobante de egreso la aplica.'
        }}
      </p>
      <mat-form-field class="ancho">
        <mat-label>Motivo</mat-label>
        <mat-select cdkFocusInitial [(ngModel)]="motivo">
          <mat-option value="badsupplier">Mal proveedor (no se le pagará)</mat-option>
          <mat-option value="abandon">Otro motivo</mat-option>
        </mat-select>
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>Comentario</mat-label>
        <input matInput maxlength="2000" [(ngModel)]="comentario" />
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button
        mat-flat-button
        erpAtajo="C"
        [erpAtajoEtiqueta]="d.boton ?? 'Anular la nota crédito'"
        (click)="aceptar()"
        [disabled]="!motivo"
      >
        {{ d.boton ?? 'Anular' }}
      </button>
    </mat-dialog-actions>
  `,
  styles: ESTILOS,
})
export class DialogoAnularNota {
  protected readonly d = inject<DatosMotivoCierre>(MAT_DIALOG_DATA);
  private readonly ref = inject(
    MatDialogRef<DialogoAnularNota, { motivo: 'badsupplier' | 'abandon'; comentario: string }>,
  );
  protected motivo: 'badsupplier' | 'abandon' | null = null;
  protected comentario = '';

  protected teclado(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      this.aceptar();
    }
  }

  protected aceptar(): void {
    if (!this.motivo) return;
    this.ref.close({ motivo: this.motivo, comentario: this.comentario.trim() });
  }
}

// ── Nota crédito de una factura ──

/**
 * Nota crédito de una factura de proveedor (integros: "Crear nota crédito" con las líneas de la
 * factura): la cabecera y, por línea, cuánto acreditar (propone lo que queda: la factura menos sus
 * otras notas). Con todo en 0 la nota queda vacía y las líneas se agregan en la ficha.
 *
 * Teclas: T todo lo que queda, L limpiar (todo en 0: nota vacía), C crear (también Ctrl+S); Enter pasa a la
 * siguiente cantidad.
 */
@Component({
  selector: 'erp-dialogo-nota-credito',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'teclado($event)' },
  template: `
    <h2 mat-dialog-title>{{ p.soporte ? 'Nota de ajuste' : 'Nota crédito' }} de {{ p.ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        {{ p.proveedor }} · factura del proveedor {{ p.refProveedor }}.
        @if (p.soporte) {
          Es la nota de ajuste del documento soporte ante la DIAN: al validarla se numera con la
          resolución de notas de ajuste.
        }
        La nota queda en borrador
        con lo que escriba en cada línea (lo que queda por acreditar descuenta las otras notas de la
        factura); con todo en 0 queda vacía.
      </p>
      <div class="rejilla">
        <mat-form-field>
          <mat-label>Ref. de la nota del proveedor</mat-label>
          <input
            matInput
            required
            maxlength="255"
            cdkFocusInitial
            [ngModel]="refProveedor()"
            (ngModelChange)="refProveedor.set($event)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fecha de la nota</mat-label>
          <input
            matInput
            type="date"
            required
            [max]="maximo"
            [ngModel]="fecha()"
            (ngModelChange)="fecha.set($event)"
          />
          @if (fecha() > maximo) {
            <mat-error>No puede ser futura</mat-error>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Etiqueta</mat-label>
          <input matInput maxlength="255" [(ngModel)]="etiqueta" />
        </mat-form-field>
      </div>

      <div class="botones-lineas">
        <button mat-stroked-button erpAtajo="T" erpAtajoEtiqueta="Todo lo que queda" (click)="todo()">
          Todo lo que queda
        </button>
        <button mat-stroked-button erpAtajo="L" erpAtajoEtiqueta="Limpiar (nota vacía)" (click)="vacia()">
          Vacía
        </button>
      </div>
      <table class="lineas">
        <thead>
          <tr>
            <th>Producto</th>
            <th class="num">Facturado</th>
            <th class="num">Queda</th>
            <th class="num">Precio</th>
            <th class="num">A acreditar</th>
          </tr>
        </thead>
        <tbody>
          @for (l of p.lineas; track l.idLinea; let i = $index) {
            <tr [class.elegida]="+aDecimal(cantidades()[i] || '0') > 0">
              <td>
                @if (l.ref) {
                  <strong>{{ l.ref }}</strong>
                }
                {{ l.producto }}
              </td>
              <td class="num">{{ corto(l.cantidad) }}</td>
              <td class="num">{{ corto(l.restante) }}</td>
              <td class="num">{{ corto(l.precio) }}</td>
              <td class="num">
                <input
                  class="cantidad"
                  inputmode="decimal"
                  data-cantidad
                  [attr.aria-label]="'A acreditar de ' + l.producto"
                  [class.invalida]="!cantidadValida(i)"
                  [disabled]="+l.restante <= 0"
                  [ngModel]="cantidades()[i]"
                  (ngModelChange)="cambiar(i, $event)"
                />
              </td>
            </tr>
          }
        </tbody>
      </table>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button
        mat-flat-button
        erpAtajo="C"
        [erpAtajoEtiqueta]="p.soporte ? 'Crear la nota de ajuste' : 'Crear la nota crédito'"
        (click)="aceptar()"
        [disabled]="!listo()"
      >
        {{ p.soporte ? 'Crear nota de ajuste' : 'Crear nota crédito' }}
      </button>
    </mat-dialog-actions>
  `,
  styles:
    ESTILOS +
    `
    .botones-lineas {
      display: flex;
      gap: 0.5rem;
      margin: 0.25rem 0;
    }
    .lineas {
      width: 100%;
      border-collapse: collapse;
      margin: 0.5rem 0 1rem;
    }
    .lineas th,
    .lineas td {
      padding: 0.35rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .lineas th {
      font: var(--mat-sys-label-medium);
      color: var(--mat-sys-on-surface-variant);
    }
    .lineas .num {
      text-align: right;
      white-space: nowrap;
    }
    .lineas tr.elegida td {
      background: color-mix(in srgb, var(--erp-exito) 15%, var(--mat-sys-surface));
    }
    .cantidad {
      width: 6rem;
      padding: 0.3rem 0.4rem;
      text-align: right;
      font: inherit;
      color: inherit;
      background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline);
    }
    .cantidad.invalida {
      border-color: var(--mat-sys-error);
    }
  `,
})
export class DialogoNotaCredito {
  protected readonly p = inject<PropuestaNotaCredito>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoNotaCredito, NotaCreditoNueva>);
  protected readonly maximo = hoy();
  protected readonly aDecimal = aDecimal;
  protected readonly corto = decimalCorto;
  protected readonly refProveedor = signal('');
  protected readonly fecha = signal(this.p.cabecera.fecha);
  protected etiqueta = '';
  protected readonly cantidades = signal(this.p.lineas.map(() => ''));

  protected cantidadValida(i: number): boolean {
    const t = (this.cantidades()[i] ?? '').trim();
    if (!t) return true;
    if (!decimalValido(t)) return false;
    return +aDecimal(t) <= +(this.p.lineas[i]?.restante ?? 0);
  }

  protected cambiar(i: number, valor: string): void {
    this.cantidades.update((c) => c.map((v, j) => (j === i ? valor : v)));
  }

  protected todo(): void {
    this.cantidades.set(this.p.lineas.map((l) => (+l.restante > 0 ? decimalCorto(l.restante) : '')));
  }

  protected vacia(): void {
    this.cantidades.set(this.p.lineas.map(() => ''));
  }

  protected readonly elegidas = computed(() =>
    this.p.lineas
      .map((l, i) => ({ idLinea: l.idLinea, cantidad: (this.cantidades()[i] ?? '').trim() }))
      .filter((l) => l.cantidad !== '' && decimalValido(l.cantidad, { positivo: true }))
      .map((l) => ({ ...l, cantidad: aDecimal(l.cantidad) })),
  );

  protected readonly listo = computed(
    () =>
      this.refProveedor().trim() !== '' &&
      !!this.fecha() &&
      this.fecha() <= this.maximo &&
      this.p.lineas.every((_, i) => this.cantidadValida(i)),
  );

  /** Ctrl+S crea; Enter en una cantidad pasa a la siguiente. */
  protected teclado(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      this.aceptar();
      return;
    }
    const el = e.target as HTMLElement | null;
    if (e.key === 'Enter' && el?.hasAttribute('data-cantidad')) {
      e.preventDefault();
      const todas = [
        ...(el.closest('table')?.querySelectorAll<HTMLInputElement>('input[data-cantidad]') ?? []),
      ].filter((x) => !x.disabled);
      todas[todas.indexOf(el as HTMLInputElement) + 1]?.focus();
    }
  }

  protected aceptar(): void {
    if (!this.listo()) return;
    this.ref.close({
      idOrigen: this.p.idOrigen,
      refProveedor: this.refProveedor().trim(),
      etiqueta: this.etiqueta.trim(),
      fecha: this.fecha(),
      condicionPago: this.p.cabecera.condicionPago,
      modoPago: this.p.cabecera.modoPago,
      cuenta: this.p.cabecera.cuenta,
      lineas: this.elegidas(),
    });
  }
}

// ── Cabecera del borrador ──

export interface DatosCabeceraFactura {
  ref: string;
  opciones: OpcionesPagoFactura;
  valores: CabeceraFacturaProveedor;
  /** CIIU del proveedor: con más de uno se elige el aplicado (recalcula las retenciones). */
  ciius: string[];
}

/** Cambiar la cabecera del borrador. Devuelve solo los campos que cambiaron. */
@Component({
  selector: 'erp-dialogo-cabecera-factura',
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Cabecera de {{ d.ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        Al cambiar la fecha o la condición de pago, el vencimiento se recalcula (salvo que lo cambie
        también).
        @if (d.ciius.length > 1) {
          Al cambiar el CIIU aplicado se recalculan las retenciones.
        }
      </p>
      <div class="rejilla">
        <mat-form-field>
          <mat-label>Ref. del proveedor</mat-label>
          <input
            matInput
            required
            maxlength="255"
            [ngModel]="refProveedor()"
            (ngModelChange)="refProveedor.set($event)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fecha de la factura</mat-label>
          <input
            matInput
            type="date"
            required
            [max]="maximo"
            [ngModel]="fecha()"
            (ngModelChange)="fecha.set($event)"
          />
          @if (fecha() > maximo) {
            <mat-error>No puede ser futura</mat-error>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Condición de pago</mat-label>
          <mat-select [(ngModel)]="v.condicionPago">
            <mat-option [value]="null">—</mat-option>
            @for (c of d.opciones.condiciones; track c.id) {
              <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Vencimiento</mat-label>
          <input matInput type="date" [(ngModel)]="v.vencimiento" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Forma de pago</mat-label>
          <mat-select [(ngModel)]="v.modoPago">
            <mat-option [value]="null">—</mat-option>
            @for (m of d.opciones.modos; track m.id) {
              <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Cuenta bancaria</mat-label>
          <mat-select [(ngModel)]="v.cuenta">
            <mat-option [value]="null">—</mat-option>
            @for (c of d.opciones.cuentas; track c.id) {
              <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        @if (d.ciius.length > 1) {
          <mat-form-field>
            <mat-label>CIIU aplicado</mat-label>
            <mat-select [(ngModel)]="v.ciiu">
              <mat-option value="">— (el principal)</mat-option>
              @for (c of d.ciius; track c) {
                <mat-option [value]="c">{{ c }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
      </div>
      <mat-form-field class="ancho">
        <mat-label>Etiqueta</mat-label>
        <input matInput maxlength="255" [(ngModel)]="v.etiqueta" />
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>Nota pública</mat-label>
        <textarea matInput rows="2" [(ngModel)]="v.notaPublica"></textarea>
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>Nota privada</mat-label>
        <textarea matInput rows="2" [(ngModel)]="v.notaPrivada"></textarea>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button (click)="aceptar()" [disabled]="!listo()">Guardar</button>
    </mat-dialog-actions>
  `,
  styles: ESTILOS,
})
export class DialogoCabeceraFactura {
  protected readonly d = inject<DatosCabeceraFactura>(MAT_DIALOG_DATA);
  private readonly ref = inject(
    MatDialogRef<DialogoCabeceraFactura, Partial<CabeceraFacturaProveedor>>,
  );
  protected readonly maximo = hoy();
  protected readonly v: CabeceraFacturaProveedor = { ...this.d.valores };
  protected readonly refProveedor = signal(this.d.valores.refProveedor);
  protected readonly fecha = signal(this.d.valores.fecha ?? '');
  protected readonly listo = computed(
    () => this.refProveedor().trim() !== '' && !!this.fecha() && this.fecha() <= this.maximo,
  );

  protected aceptar(): void {
    if (!this.listo()) return;
    const a = this.d.valores;
    const cambios: Partial<CabeceraFacturaProveedor> = {};
    const ref = this.refProveedor().trim();
    if (ref !== a.refProveedor) cambios.refProveedor = ref;
    if (this.fecha() !== (a.fecha ?? '')) cambios.fecha = this.fecha();
    for (const k of ['etiqueta', 'notaPublica', 'notaPrivada'] as const) {
      if (this.v[k].trim() !== a[k].trim()) cambios[k] = this.v[k].trim();
    }
    for (const k of ['condicionPago', 'modoPago', 'cuenta'] as const) {
      if (this.v[k] !== a[k]) cambios[k] = this.v[k];
    }
    if (this.v.ciiu !== a.ciiu) cambios.ciiu = this.v.ciiu;
    if ((this.v.vencimiento || null) !== (a.vencimiento || null) && this.v.vencimiento) {
      cambios.vencimiento = this.v.vencimiento;
    }
    this.ref.close(cambios);
  }
}

// ── Línea ──

export interface DatosLineaFactura {
  titulo: string;
  /** Línea nueva (todo se manda) o cambio de una existente (solo lo que cambió). */
  nueva: boolean;
  /** Sin producto: pide la descripción y si es producto o servicio. */
  libre: boolean;
  cantidad: string;
  precio: string;
  descuento: string;
  iva: string;
  descripcion: string;
  /** Precio de la lista del proveedor, como referencia. */
  precioLista?: string | null;
}

/** Cantidad, precio sin IVA, descuento, IVA y descripción de una línea de la factura. */
@Component({
  selector: 'erp-dialogo-linea-factura',
  imports: [FormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>{{ d.titulo }}</h2>
    <mat-dialog-content>
      <div class="rejilla">
        @if (d.libre && d.nueva) {
          <mat-form-field>
            <mat-label>Tipo</mat-label>
            <mat-select [ngModel]="tipo()" (ngModelChange)="tipo.set($event)">
              <mat-option [value]="0">Producto</mat-option>
              <mat-option [value]="1">Servicio</mat-option>
            </mat-select>
          </mat-form-field>
        }
        <mat-form-field>
          <mat-label>Cantidad</mat-label>
          <input
            matInput
            inputmode="decimal"
            required
            [ngModel]="cantidad()"
            (ngModelChange)="cantidad.set($event)"
            cdkFocusInitial
          />
          @if (!cantidadValida()) {
            <mat-hint class="mal">Escriba una cantidad mayor que cero</mat-hint>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Precio unitario sin IVA</mat-label>
          <input
            matInput
            inputmode="decimal"
            required
            [ngModel]="precio()"
            (ngModelChange)="precio.set($event)"
          />
          @if (!precioValido()) {
            <mat-hint class="mal">Precio no válido</mat-hint>
          } @else if (d.precioLista) {
            <mat-hint>Lista del proveedor: {{ d.precioLista }}</mat-hint>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Descuento %</mat-label>
          <input
            matInput
            inputmode="decimal"
            [ngModel]="descuento()"
            (ngModelChange)="descuento.set($event)"
          />
          @if (!descuentoValido()) {
            <mat-hint class="mal">Entre 0 y 100</mat-hint>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>IVA %</mat-label>
          <input
            matInput
            inputmode="decimal"
            required
            [ngModel]="iva()"
            (ngModelChange)="iva.set($event)"
          />
          @if (!ivaValido()) {
            <mat-hint class="mal">Entre 0 y 100</mat-hint>
          }
        </mat-form-field>
      </div>
      <mat-form-field class="ancho">
        <mat-label>{{ d.libre ? 'Descripción' : 'Texto adicional' }}</mat-label>
        <textarea
          matInput
          rows="2"
          maxlength="2000"
          [required]="d.libre"
          [ngModel]="descripcion()"
          (ngModelChange)="descripcion.set($event)"
        ></textarea>
        @if (!d.libre && d.nueva) {
          <mat-hint>Se agrega debajo de la descripción del producto</mat-hint>
        }
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button [disabled]="!valida()" (click)="aceptar()">Guardar</button>
    </mat-dialog-actions>
  `,
  styles: `
    ${ESTILOS}
    .rejilla {
      min-width: min(28rem, 80vw);
    }
    .mal {
      color: var(--mat-sys-error);
    }
  `,
})
export class DialogoLineaFactura {
  protected readonly d = inject<DatosLineaFactura>(MAT_DIALOG_DATA);
  private readonly ref = inject(
    MatDialogRef<DialogoLineaFactura, Omit<LineaNuevaFactura, 'idProducto'> | CambiosLineaFactura>,
  );
  protected readonly tipo = signal<0 | 1>(0);
  protected readonly cantidad = signal(this.d.cantidad);
  protected readonly precio = signal(this.d.precio);
  protected readonly descuento = signal(this.d.descuento);
  protected readonly iva = signal(this.d.iva);
  protected readonly descripcion = signal(this.d.descripcion);
  protected readonly cantidadValida = computed(() =>
    decimalValido(this.cantidad(), { positivo: true }),
  );
  protected readonly precioValido = computed(() => decimalValido(this.precio()));
  protected readonly descuentoValido = computed(
    () => !this.descuento().trim() || decimalValido(this.descuento(), { maximo: 100 }),
  );
  protected readonly ivaValido = computed(() => decimalValido(this.iva(), { maximo: 100 }));
  protected readonly valida = computed(
    () =>
      this.cantidadValida() &&
      this.precioValido() &&
      this.descuentoValido() &&
      this.ivaValido() &&
      (!this.d.libre || this.descripcion().trim() !== ''),
  );

  protected aceptar(): void {
    if (!this.valida()) return;
    const descuento = aDecimal(this.descuento().trim() || '0');
    if (this.d.nueva) {
      this.ref.close({
        ...(this.d.libre ? { tipo: this.tipo() } : {}),
        cantidad: aDecimal(this.cantidad()),
        precio: aDecimal(this.precio()),
        descuento,
        iva: aDecimal(this.iva()),
        descripcion: this.descripcion().trim(),
      });
      return;
    }
    // Solo lo que cambió: el precio guardado tiene más decimales de los que se muestran.
    const c: CambiosLineaFactura = {};
    const distinto = (a: string, b: string) => Number(aDecimal(a)) !== Number(aDecimal(b || '0'));
    if (distinto(this.cantidad(), this.d.cantidad)) c.cantidad = aDecimal(this.cantidad());
    if (distinto(this.precio(), this.d.precio)) c.precio = aDecimal(this.precio());
    if (distinto(descuento, this.d.descuento)) c.descuento = descuento;
    if (distinto(this.iva(), this.d.iva)) c.iva = aDecimal(this.iva());
    if (this.descripcion().trim() !== this.d.descripcion.trim()) {
      c.descripcion = this.descripcion().trim();
    }
    this.ref.close(c);
  }
}
