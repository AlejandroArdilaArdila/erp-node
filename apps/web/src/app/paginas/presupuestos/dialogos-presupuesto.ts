import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';
import { aDecimal, decimalValido } from '../compras/numeros-compra';
import type {
  CabeceraPresupuesto,
  LineaPresupuestoEntrada,
  OpcionesPresupuesto,
} from './presupuestos-api';

// ── Cabecera ──

export interface DatosCabeceraPresupuesto {
  ref: string;
  /** false: solo ref. del cliente y notas (presupuesto ya validado). */
  completa: boolean;
  opciones: OpcionesPresupuesto;
  valores: CabeceraPresupuesto;
}

/**
 * Cambiar la cabecera (los lápices de la ficha de integros). Devuelve solo lo que cambió. Cambiar
 * la fecha corre también «Válido hasta» con los días de validez por defecto, como integros.
 * Ctrl+S guarda.
 */
@Component({
  selector: 'erp-dialogo-cabecera-presupuesto',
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
  host: { '(keydown.control.s)': 'guardar($event)' },
  template: `
    <h2 mat-dialog-title>Cabecera de {{ d.ref }}</h2>
    <mat-dialog-content>
      @if (!d.completa) {
        <p class="ayuda">
          El presupuesto ya está validado: solo se cambian la ref. del cliente y las notas.
        </p>
      }
      <div class="rejilla">
        <mat-form-field>
          <mat-label>Ref. del cliente</mat-label>
          <input matInput maxlength="255" [(ngModel)]="v.refCliente" cdkFocusInitial />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fecha</mat-label>
          <input matInput type="date" required [(ngModel)]="v.fecha" [disabled]="!d.completa" />
          @if (d.completa && v.fecha !== d.valores.fecha) {
            <mat-hint>«Válido hasta» pasa a {{ d.opciones.diasValidez }} días después</mat-hint>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Válido hasta</mat-label>
          <input matInput type="date" [(ngModel)]="v.finValidez" [disabled]="!d.completa" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fecha de entrega</mat-label>
          <input matInput type="date" [(ngModel)]="v.entrega" [disabled]="!d.completa" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Condición de pago</mat-label>
          <mat-select [(ngModel)]="v.condicionPago" [disabled]="!d.completa">
            <mat-option [value]="null">—</mat-option>
            @for (c of d.opciones.condiciones; track c.id) {
              <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Modo de pago</mat-label>
          <mat-select [(ngModel)]="v.modoPago" [disabled]="!d.completa">
            <mat-option [value]="null">—</mat-option>
            @for (m of d.opciones.modos; track m.id) {
              <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </div>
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
      <button mat-flat-button erpAtajo="G" (click)="aceptar()" [disabled]="!v.fecha">
        Guardar
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .ayuda {
      margin-top: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .rejilla {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr));
      gap: 0 1rem;
      min-width: min(34rem, 80vw);
    }
    .ancho {
      width: 100%;
    }
  `,
})
export class DialogoCabeceraPresupuesto {
  protected readonly d = inject<DatosCabeceraPresupuesto>(MAT_DIALOG_DATA);
  private readonly ref = inject(
    MatDialogRef<DialogoCabeceraPresupuesto, Partial<CabeceraPresupuesto>>,
  );
  protected readonly v: CabeceraPresupuesto = { ...this.d.valores };

  protected guardar(e: Event): void {
    e.preventDefault();
    this.aceptar();
  }

  protected aceptar(): void {
    if (!this.v.fecha) return;
    const c: Partial<CabeceraPresupuesto> = {};
    const limpio = (t: string | null) => (t ?? '').trim() || null;
    for (const k of ['refCliente', 'notaPublica', 'notaPrivada'] as const) {
      if (limpio(this.v[k]) !== limpio(this.d.valores[k])) c[k] = limpio(this.v[k]);
    }
    if (this.d.completa) {
      if (this.v.fecha !== this.d.valores.fecha) c.fecha = this.v.fecha;
      for (const k of ['finValidez', 'entrega'] as const) {
        if ((this.v[k] || null) !== (this.d.valores[k] || null)) c[k] = this.v[k] || null;
      }
      for (const k of ['condicionPago', 'modoPago'] as const) {
        if (this.v[k] !== this.d.valores[k]) c[k] = this.v[k];
      }
    }
    this.ref.close(c);
  }
}

// ── Línea ──

export interface DatosLineaPresupuesto {
  titulo: string;
  /** true: línea nueva (sin precio = el de venta del producto). */
  nueva: boolean;
  cantidad: string;
  /** Precio actual en la base en que se digitó; vacío en una línea nueva. */
  precio: string;
  conIva: boolean;
  /** Precio de venta del producto, para mostrarlo como sugerencia. */
  precioVenta: string | null;
  descuento: string;
  iva: string;
  descripcion: string;
  /** Descuento actual en pesos sin IVA (tipo_descuento 1 del pedido): abre en pesos. */
  montoDescuento?: string;
  /** El servidor convierte el descuento en pesos con el precio que tenga (pedidos). */
  pesosSinPrecio?: boolean;
}

/**
 * Cantidad, precio (con o sin IVA), descuento (% o en pesos sin IVA), IVA y descripción de una
 * línea, como el formulario de líneas de integros. Ctrl+S guarda.
 */
@Component({
  selector: 'erp-dialogo-linea-presupuesto',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'guardar($event)' },
  template: `
    <h2 mat-dialog-title>{{ d.titulo }}</h2>
    <mat-dialog-content>
      <div class="rejilla">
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
            <mat-hint class="mal">Escriba una cantidad (0 la deja como opción)</mat-hint>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Precio unitario</mat-label>
          <input
            matInput
            inputmode="decimal"
            [ngModel]="precio()"
            (ngModelChange)="precio.set($event)"
          />
          @if (!precioValido()) {
            <mat-hint class="mal">Precio no válido</mat-hint>
          } @else if (!precio().trim()) {
            <mat-hint>{{
              d.nueva ? 'Vacío: el de venta (' + (d.precioVenta ?? '0') + ')' : 'Vacío: el actual'
            }}</mat-hint>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ enPesos() ? 'Descuento en pesos (sin IVA)' : 'Descuento %' }}</mat-label>
          <input
            matInput
            inputmode="decimal"
            [ngModel]="descuento()"
            (ngModelChange)="descuento.set($event)"
          />
          @if (!descuentoValido()) {
            <mat-hint class="mal">{{
              enPesos() ? 'Escriba el precio sin IVA para descontar en pesos' : 'Entre 0 y 100'
            }}</mat-hint>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>IVA %</mat-label>
          <input matInput inputmode="decimal" [ngModel]="iva()" (ngModelChange)="iva.set($event)" />
          @if (!ivaValido()) {
            <mat-hint class="mal">Entre 0 y 100</mat-hint>
          }
        </mat-form-field>
      </div>
      <div class="casillas">
        <mat-checkbox [ngModel]="conIva()" (ngModelChange)="conIva.set($event)"
          >El precio escrito incluye IVA</mat-checkbox
        >
        <mat-checkbox [ngModel]="enPesos()" (ngModelChange)="enPesos.set($event)"
          >Descuento en pesos</mat-checkbox
        >
      </div>
      <mat-form-field class="ancho">
        <mat-label>Descripción</mat-label>
        <textarea
          matInput
          rows="2"
          [ngModel]="descripcion()"
          (ngModelChange)="descripcion.set($event)"
        ></textarea>
        @if (d.nueva) {
          <mat-hint>Se agrega a la descripción del producto</mat-hint>
        }
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button erpAtajo="G" [disabled]="!valida()" (click)="aceptar()">
        Guardar
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .rejilla {
      display: grid;
      grid-template-columns: repeat(2, minmax(10rem, 1fr));
      gap: 0.75rem 1rem;
      min-width: min(26rem, 80vw);
    }
    .casillas {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1.5rem;
    }
    .ancho {
      width: 100%;
      margin-top: 0.5rem;
    }
    .mal {
      color: var(--mat-sys-error);
    }
  `,
})
export class DialogoLineaPresupuesto {
  protected readonly d = inject<DatosLineaPresupuesto>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoLineaPresupuesto, LineaPresupuestoEntrada>);
  protected readonly cantidad = signal(this.d.cantidad);
  protected readonly precio = signal(this.d.precio);
  protected readonly descuento = signal(this.d.montoDescuento ?? this.d.descuento);
  protected readonly iva = signal(this.d.iva);
  protected readonly descripcion = signal(this.d.descripcion);
  protected readonly conIva = signal(this.d.conIva);
  protected readonly enPesos = signal(this.d.montoDescuento !== undefined);
  protected readonly cantidadValida = computed(() => decimalValido(this.cantidad()));
  protected readonly precioValido = computed(
    () => !this.precio().trim() || decimalValido(this.precio()),
  );
  /** En pesos el servidor necesita el precio sin IVA escrito (como integros). */
  protected readonly descuentoValido = computed(() => {
    const t = this.descuento().trim();
    if (!t) return true;
    if (this.enPesos()) {
      return (
        decimalValido(t) && (!!this.d.pesosSinPrecio || (!!this.precio().trim() && !this.conIva()))
      );
    }
    return decimalValido(t, { maximo: 100 });
  });
  protected readonly ivaValido = computed(
    () => !this.iva().trim() || decimalValido(this.iva(), { maximo: 100 }),
  );
  protected readonly valida = computed(
    () =>
      this.cantidadValida() && this.precioValido() && this.descuentoValido() && this.ivaValido(),
  );

  protected guardar(e: Event): void {
    e.preventDefault();
    this.aceptar();
  }

  protected aceptar(): void {
    if (!this.valida()) return;
    const precio = this.precio().trim();
    const descuento = this.descuento().trim();
    const nuevo = (actual: string, inicial: string) =>
      actual.trim() && aDecimal(actual) !== aDecimal(inicial) ? aDecimal(actual) : undefined;
    // Al editar solo va lo que cambió: lo demás lo conserva el servidor.
    const precioCambio =
      !!precio && (this.d.nueva || this.conIva() !== this.d.conIva || nuevo(precio, this.d.precio));
    this.ref.close({
      cantidad: aDecimal(this.cantidad()),
      ...(precioCambio ? { precio: aDecimal(precio), precioIncluyeIva: this.conIva() } : {}),
      ...(this.enPesos() && descuento
        ? this.d.nueva ||
          this.d.montoDescuento === undefined ||
          nuevo(descuento, this.d.montoDescuento) !== undefined
          ? { descuentoMonto: aDecimal(descuento) }
          : {}
        : this.d.nueva
          ? { descuento: descuento ? aDecimal(descuento) : null }
          : this.d.montoDescuento !== undefined ||
              nuevo(descuento || '0', this.d.descuento) !== undefined
            ? { descuento: aDecimal(descuento || '0') }
            : {}),
      ...(this.d.nueva
        ? { iva: this.iva().trim() ? aDecimal(this.iva()) : null }
        : nuevo(this.iva(), this.d.iva) !== undefined
          ? { iva: aDecimal(this.iva()) }
          : {}),
      ...(this.d.nueva
        ? { descripcion: this.descripcion().trim() || null }
        : this.descripcion() !== this.d.descripcion
          ? { descripcion: this.descripcion() }
          : {}),
    });
  }
}

// ── Cerrar ──

export interface DatosCierrePresupuesto {
  ref: string;
}

export interface CierrePresupuesto {
  estado: 'firmado' | 'no_firmado';
  nota: string | null;
}

/**
 * Cerrar el presupuesto validado (action=closeas de integros): firmado o no firmado, con una nota
 * que se suma a la nota privada. Firmado crea el pedido de venta. G o Ctrl+S cierra.
 */
@Component({
  selector: 'erp-dialogo-cierre-presupuesto',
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
  host: { '(keydown.control.s)': 'guardar($event)' },
  template: `
    <h2 mat-dialog-title>Cerrar {{ d.ref }}</h2>
    <mat-dialog-content>
      <div class="rejilla">
        <mat-form-field>
          <mat-label>Cerrar como</mat-label>
          <mat-select required [(ngModel)]="estado" cdkFocusInitial>
            <mat-option value="firmado">Firmado (aceptado por el cliente)</mat-option>
            <mat-option value="no_firmado">No firmado (rechazado)</mat-option>
          </mat-select>
          @if (estado === 'firmado') {
            <mat-hint>Se crea el pedido de venta en borrador si aún no tiene uno.</mat-hint>
          }
        </mat-form-field>
      </div>
      <mat-form-field class="ancho">
        <mat-label>Nota</mat-label>
        <textarea matInput rows="3" maxlength="5000" [(ngModel)]="nota"></textarea>
        <mat-hint>Se agrega a la nota privada.</mat-hint>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button erpAtajo="G" (click)="aceptar()" [disabled]="!estado">Cerrar</button>
    </mat-dialog-actions>
  `,
  styles: `
    .rejilla {
      display: grid;
      grid-template-columns: 1fr;
      gap: 1.25rem;
      min-width: min(30rem, 80vw);
      margin-bottom: 1.25rem;
    }
    .ancho {
      width: 100%;
    }
  `,
})
export class DialogoCierrePresupuesto {
  protected readonly d = inject<DatosCierrePresupuesto>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoCierrePresupuesto, CierrePresupuesto>);
  protected estado: CierrePresupuesto['estado'] | null = null;
  protected nota = '';

  protected guardar(e: Event): void {
    e.preventDefault();
    this.aceptar();
  }

  protected aceptar(): void {
    if (!this.estado) return;
    this.ref.close({ estado: this.estado, nota: this.nota.trim() || null });
  }
}
