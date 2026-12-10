import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { GridModule } from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import { PedidosApi, type FormularioFacturaPedido } from './pedidos-api';

export interface DatosFacturaPedido {
  id: number;
  formulario: FormularioFacturaPedido;
}

/**
 * Crear la factura desde el pedido (el «Crear factura» de la ficha de pedidos de integros, que
 * lleva a confirmProducts.php): factura electrónica en borrador con la condición y el modo de pago
 * del pedido (o del cliente), su contacto «Cliente» y las líneas elegidas; las ya facturadas no se
 * pueden elegir. La validación (DIAN) se hace en Dolibarr.
 *
 * Atajos: T marca o desmarca todas las pendientes, G (o Ctrl+S) crea la factura.
 */
@Component({
  selector: 'erp-factura-pedido',
  imports: [
    Atajo,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'guardar($event)' },
  template: `
    <h2 mat-dialog-title>
      <mat-icon>receipt_long</mat-icon> Factura desde {{ f.ref }} · {{ f.cliente }}
    </h2>
    <mat-dialog-content>
      @if (error(); as e) {
        <p class="mal" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      <div class="fila">
        <mat-form-field>
          <mat-label>Fecha de facturación</mat-label>
          <input
            matInput
            type="date"
            required
            cdkFocusInitial
            [max]="f.fecha"
            [ngModel]="fecha()"
            (ngModelChange)="fecha.set($event)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Términos de pago</mat-label>
          <input matInput readonly [value]="f.condicionPago" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Método de pago</mat-label>
          <input matInput readonly [value]="f.modoPago" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Contacto de facturación</mat-label>
          <input matInput readonly [value]="f.contacto ?? '—'" />
        </mat-form-field>
      </div>
      <div class="cabeza">
        <span>Líneas a facturar ({{ elegidas().size }} de {{ pendientes.length }} pendientes)</span>
        <button
          mat-button
          erpAtajo="T"
          erpAtajoEtiqueta="Marcar o desmarcar todas"
          (click)="todas()"
        >
          <mat-icon>checklist</mat-icon> Todas
        </button>
      </div>
      <ejs-grid [dataSource]="f.lineas" locale="es" gridLines="Both" [enableHover]="true">
        <e-columns>
          <e-column headerText="Facturar" width="90" textAlign="Center">
            <ng-template #template let-l>
              <input
                type="checkbox"
                [attr.aria-label]="'Facturar ' + l.descripcion"
                [disabled]="l.facturada"
                [checked]="elegidas().has(l.id)"
                (change)="alternar(l.id)"
              />
            </ng-template>
          </e-column>
          <e-column field="descripcion" headerText="Producto / descripción" width="320" />
          <e-column field="cantidad" headerText="Cant." width="90" textAlign="Right" />
          <e-column headerText="Total sin IVA" width="140" textAlign="Right">
            <ng-template #template let-l>{{ pesos(l.totalSinIva) }}</ng-template>
          </e-column>
          <e-column headerText="Estado" width="120">
            <ng-template #template let-l>{{ l.facturada ? 'Facturada' : 'Pendiente' }}</ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
      <p class="total">Total sin IVA elegido: {{ pesos(total()) }}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button
        mat-flat-button
        erpAtajo="G"
        erpAtajoEtiqueta="Crear la factura"
        (click)="crear()"
        [disabled]="!valido() || ocupado()"
      >
        <mat-icon>receipt_long</mat-icon> Crear factura
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    h2 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    mat-dialog-content {
      display: flex;
      flex-direction: column;
    }
    .fila {
      display: flex;
      gap: 1rem;
    }
    .fila > * {
      flex: 1;
    }
    .cabeza {
      display: flex;
      align-items: center;
      justify-content: space-between;
      color: var(--mat-sys-on-surface-variant);
    }
    .total {
      text-align: right;
      font-weight: 600;
    }
    .mal {
      color: var(--mat-sys-error);
      display: flex;
      align-items: center;
      gap: 0.25rem;
    }
  `,
})
export class FacturaPedido {
  private readonly d = inject<DatosFacturaPedido>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<FacturaPedido, { id: number; ref: string }>);
  private readonly api = inject(PedidosApi);
  protected readonly f = this.d.formulario;
  protected readonly pendientes = this.f.lineas.filter((l) => !l.facturada);

  protected readonly fecha = signal(this.f.fecha);
  protected readonly elegidas = signal(new Set(this.pendientes.map((l) => l.id)));
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly pesos = (v: string | number) => formatoPesos(String(v));

  /** Solo para mostrar: la suma exacta la hace el servidor. */
  protected readonly total = computed(() =>
    this.f.lineas
      .filter((l) => this.elegidas().has(l.id))
      .reduce((s, l) => s + Number(l.totalSinIva), 0)
      .toFixed(2),
  );

  protected readonly valido = computed(
    () =>
      /^\d{4}-\d{2}-\d{2}$/.test(this.fecha()) &&
      this.fecha() <= this.f.fecha &&
      this.elegidas().size > 0,
  );

  protected alternar(id: number): void {
    const s = new Set(this.elegidas());
    if (s.has(id)) s.delete(id);
    else s.add(id);
    this.elegidas.set(s);
  }

  protected todas(): void {
    this.elegidas.set(
      this.elegidas().size === this.pendientes.length
        ? new Set()
        : new Set(this.pendientes.map((l) => l.id)),
    );
  }

  protected guardar(e: Event): void {
    e.preventDefault();
    void this.crear();
  }

  protected async crear(): Promise<void> {
    if (!this.valido() || this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.crearFactura(this.d.id, {
        fecha: this.fecha(),
        lineas: this.pendientes.filter((l) => this.elegidas().has(l.id)).map((l) => l.id),
      });
      this.ref.close(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
