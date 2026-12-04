import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import type {
  CabeceraOrdenCompra,
  LineaNuevaOrden,
  OpcionesOrdenCompra,
} from './compras-api';
import { aDecimal, decimalValido } from './numeros-compra';


// ── Motivo del rechazo ──

/** Motivo del rechazo (opcional). Devuelve el texto ('' sin motivo) o nada si se cancela. */
@Component({
  selector: 'erp-dialogo-motivo-rechazo',
  imports: [FormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Rechazar {{ ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        La orden queda rechazada: no se puede aprobar ni pedir. El motivo queda en los eventos.
      </p>
      <mat-form-field class="ancho">
        <mat-label>Motivo</mat-label>
        <textarea
          matInput
          rows="3"
          maxlength="1000"
          [ngModel]="motivo()"
          (ngModelChange)="motivo.set($event)"
          cdkFocusInitial
        ></textarea>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button class="peligro" (click)="aceptar()">Rechazar</button>
    </mat-dialog-actions>
  `,
  styles: `
    .ayuda {
      margin-top: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .ancho {
      width: 100%;
      min-width: min(28rem, 80vw);
    }
    button.peligro {
      background: var(--mat-sys-error);
      color: var(--mat-sys-on-error);
    }
  `,
})
export class DialogoMotivoRechazo {
  protected readonly ref = inject<{ ref: string }>(MAT_DIALOG_DATA).ref;
  private readonly ref$ = inject(MatDialogRef<DialogoMotivoRechazo, string>);
  protected readonly motivo = signal('');

  protected aceptar(): void {
    this.ref$.close(this.motivo().trim());
  }
}

// ── Cabecera ──

export interface DatosCabeceraOrden {
  ref: string;
  /** false: solo ref. del proveedor, entrega y notas (orden ya validada). */
  completa: boolean;
  opciones: OpcionesOrdenCompra;
  valores: CabeceraOrdenCompra;
}

/** Cambiar la cabecera. Devuelve solo los campos que cambiaron (o nada si se cancela). */
@Component({
  selector: 'erp-dialogo-cabecera-orden',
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
      @if (!d.completa) {
        <p class="ayuda">
          La orden ya está validada: solo se cambian la ref. del proveedor, la entrega y las notas.
        </p>
      }
      <div class="rejilla">
        <mat-form-field>
          <mat-label>Ref. del proveedor</mat-label>
          <input matInput maxlength="255" [(ngModel)]="v.refProveedor" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Entrega prevista</mat-label>
          <input matInput type="date" [(ngModel)]="v.entrega" />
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
        @if (d.opciones.almacenes.length > 0) {
          <mat-form-field>
            <mat-label>Almacén de compra</mat-label>
            <mat-select
              [(ngModel)]="v.idAlmacen"
              [disabled]="!d.completa"
              [required]="d.opciones.almacenObligatorio"
            >
              @if (!d.opciones.almacenObligatorio) {
                <mat-option [value]="null">—</mat-option>
              }
              @for (a of d.opciones.almacenes; track a.id) {
                <mat-option [value]="a.id">{{ a.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        <mat-form-field>
          <mat-label>Descuento global %</mat-label>
          <input
            matInput
            inputmode="decimal"
            placeholder="0"
            [disabled]="!d.completa"
            [ngModel]="descuento()"
            (ngModelChange)="descuento.set($event)"
          />
          <mat-hint>Informativo: se aplica al hacer el egreso</mat-hint>
          @if (!descuentoValido()) {
            <mat-error>Entre 0 y 100</mat-error>
          }
        </mat-form-field>
      </div>
      <mat-form-field class="ancho">
        <mat-label>Observaciones (nota pública)</mat-label>
        <textarea
          matInput
          rows="2"
          [required]="conDescuento()"
          [ngModel]="notaPublica()"
          (ngModelChange)="notaPublica.set($event)"
        ></textarea>
        @if (conDescuento() && !notaPublica().trim()) {
          <mat-hint class="falta">Con descuento global, explique el descuento</mat-hint>
        }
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
  styles: `
    .ayuda {
      margin-top: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .falta {
      color: var(--mat-sys-error);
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
export class DialogoCabeceraOrden {
  protected readonly d = inject<DatosCabeceraOrden>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoCabeceraOrden, Partial<CabeceraOrdenCompra>>);
  protected readonly v: CabeceraOrdenCompra = { ...this.d.valores };
  protected readonly descuento = signal(this.d.valores.descuentoGlobal ?? '');
  protected readonly notaPublica = signal(this.d.valores.notaPublica ?? '');
  protected readonly descuentoValido = computed(
    () => !this.descuento().trim() || decimalValido(this.descuento(), { maximo: 100 }),
  );
  protected readonly conDescuento = computed(
    () => this.descuentoValido() && Number(aDecimal(this.descuento() || '0')) > 0,
  );
  /** Con descuento global las observaciones son obligatorias (el servidor también lo exige). */
  protected readonly listo = computed(
    () => this.descuentoValido() && (!this.conDescuento() || !!this.notaPublica().trim()),
  );

  protected aceptar(): void {
    if (!this.listo()) return;
    this.v.notaPublica = this.notaPublica();
    const cambios: Partial<CabeceraOrdenCompra> = {};
    const limpio = (t: string | null) => (t ?? '').trim() || null;
    const textos = ['refProveedor', 'notaPublica', 'notaPrivada'] as const;
    for (const k of textos) {
      if (limpio(this.v[k]) !== limpio(this.d.valores[k])) cambios[k] = limpio(this.v[k]);
    }
    if ((this.v.entrega || null) !== (this.d.valores.entrega || null)) {
      cambios.entrega = this.v.entrega || null;
    }
    if (this.d.completa) {
      for (const k of ['condicionPago', 'modoPago', 'idAlmacen'] as const) {
        if (this.v[k] !== this.d.valores[k]) cambios[k] = this.v[k];
      }
      const pct = (t: string | null) => (t && Number(aDecimal(t)) > 0 ? Number(aDecimal(t)) : 0);
      if (pct(this.descuento()) !== pct(this.d.valores.descuentoGlobal)) {
        cambios.descuentoGlobal = this.conDescuento() ? aDecimal(this.descuento()) : null;
      }
    }
    this.ref.close(cambios);
  }
}

// ── Línea ──

export interface DatosLineaOrden {
  titulo: string;
  cantidad: string;
  /** Precio actual (sin IVA); vacío en una línea nueva: el de la lista del proveedor. */
  precio: string;
  /** Precio de la lista del proveedor, para mostrarlo como sugerencia. */
  precioLista: string | null;
  descuento: string;
  iva: string;
  descripcion: string;
}

/** Cantidad, precio (con o sin IVA), descuento, IVA y descripción de una línea. */
@Component({
  selector: 'erp-dialogo-linea-orden',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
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
            <mat-hint class="mal">Escriba una cantidad mayor que cero</mat-hint>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Precio unitario</mat-label>
          <input
            matInput
            inputmode="decimal"
            [placeholder]="d.precioLista ?? ''"
            [ngModel]="precio()"
            (ngModelChange)="precio.set($event)"
          />
          @if (!precioValido()) {
            <mat-hint class="mal">Precio no válido</mat-hint>
          } @else if (!precio().trim()) {
            <mat-hint>Vacío: el de la lista del proveedor</mat-hint>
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
          <input matInput inputmode="decimal" [ngModel]="iva()" (ngModelChange)="iva.set($event)" />
          @if (!ivaValido()) {
            <mat-hint class="mal">Entre 0 y 100</mat-hint>
          }
        </mat-form-field>
      </div>
      <mat-checkbox [ngModel]="conIva()" (ngModelChange)="conIva.set($event)"
        >El precio escrito incluye IVA</mat-checkbox
      >
      <mat-form-field class="ancho">
        <mat-label>Descripción</mat-label>
        <textarea
          matInput
          rows="2"
          maxlength="2000"
          [ngModel]="descripcion()"
          (ngModelChange)="descripcion.set($event)"
        ></textarea>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button [disabled]="!valida()" (click)="aceptar()">Guardar</button>
    </mat-dialog-actions>
  `,
  styles: `
    .rejilla {
      display: grid;
      grid-template-columns: repeat(2, minmax(10rem, 1fr));
      gap: 0 1rem;
      min-width: min(26rem, 80vw);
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
export class DialogoLineaOrden {
  protected readonly d = inject<DatosLineaOrden>(MAT_DIALOG_DATA);
  private readonly ref = inject(
    MatDialogRef<DialogoLineaOrden, Omit<LineaNuevaOrden, 'idProducto'>>,
  );
  protected readonly cantidad = signal(this.d.cantidad);
  protected readonly precio = signal(this.d.precio);
  protected readonly descuento = signal(this.d.descuento);
  protected readonly iva = signal(this.d.iva);
  protected readonly descripcion = signal(this.d.descripcion);
  protected readonly conIva = signal(false);
  protected readonly cantidadValida = computed(() =>
    decimalValido(this.cantidad(), { positivo: true }),
  );
  protected readonly precioValido = computed(
    () => !this.precio().trim() || decimalValido(this.precio()),
  );
  protected readonly descuentoValido = computed(
    () => !this.descuento().trim() || decimalValido(this.descuento(), { maximo: 100 }),
  );
  protected readonly ivaValido = computed(
    () => !this.iva().trim() || decimalValido(this.iva(), { maximo: 100 }),
  );
  protected readonly valida = computed(
    () => this.cantidadValida() && this.precioValido() && this.descuentoValido() && this.ivaValido(),
  );

  protected aceptar(): void {
    if (!this.valida()) return;
    const precio = this.precio().trim();
    // Solo se manda lo que cambió: lo demás lo conserva el servidor.
    const cambio = (actual: string, inicial: string) =>
      actual.trim() && aDecimal(actual) !== aDecimal(inicial) ? aDecimal(actual) : null;
    const precioCambio = precio && (this.conIva() || aDecimal(precio) !== aDecimal(this.d.precio));
    this.ref.close({
      cantidad: aDecimal(this.cantidad()),
      precio: precioCambio ? aDecimal(precio) : null,
      precioIncluyeIva: precioCambio ? this.conIva() : undefined,
      descuento: cambio(this.descuento(), this.d.descuento),
      iva: cambio(this.iva(), this.d.iva),
      descripcion: this.descripcion().trim() || null,
    });
  }
}
