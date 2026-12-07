import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { GridModule } from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import { PresupuestosApi, type FormularioFacturaPresupuesto } from './presupuestos-api';

export interface DatosFacturaPresupuesto {
  id: number;
  formulario: FormularioFacturaPresupuesto;
}

/**
 * Crear la factura desde el presupuesto firmado (el «Crear factura» de la ficha de cotizaciones de
 * integros): factura estándar en borrador con la fecha, la condición de pago, la cuenta (fija si
 * viene del presupuesto o del cliente), el tipo de factura, el CIIU, el contacto, las notas y las
 * líneas elegidas. La validación (DIAN) se hace en Dolibarr.
 *
 * Atajos: T marca o desmarca todas las líneas, G (o Ctrl+S) crea la factura.
 */
@Component({
  selector: 'erp-factura-presupuesto',
  imports: [
    Atajo,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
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
          <mat-label>Condiciones de pago</mat-label>
          <mat-select required [ngModel]="condicion()" (ngModelChange)="condicion.set($event)">
            @for (c of f.condiciones; track c.id) {
              <mat-option [value]="c.id">{{ c.etiqueta }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Cuenta bancaria</mat-label>
          <mat-select
            [disabled]="f.cuentaFija"
            [ngModel]="cuenta()"
            (ngModelChange)="cuenta.set($event)"
          >
            <mat-option [value]="null">—</mat-option>
            @for (c of f.cuentas; track c.id) {
              <mat-option [value]="c.id">{{ c.etiqueta }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </div>
      <div class="fila">
        <mat-form-field>
          <mat-label>Tipo de factura</mat-label>
          <mat-select [ngModel]="tipo()" (ngModelChange)="tipo.set($event)">
            @for (t of f.tipos; track t.clave) {
              <mat-option [value]="t.clave">{{ t.etiqueta }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>CIIU aplicado</mat-label>
          <mat-select [ngModel]="ciiu()" (ngModelChange)="ciiu.set($event)">
            @for (c of f.ciius; track c.codigo) {
              <mat-option [value]="c.codigo">{{ c.etiqueta }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Contacto</mat-label>
          <mat-select [ngModel]="contacto()" (ngModelChange)="contacto.set($event)">
            <mat-option [value]="null">—</mat-option>
            @for (c of f.contactos; track c.id) {
              <mat-option [value]="c.id">{{ c.etiqueta }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </div>
      <div class="fila">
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
      <div class="cabeza">
        <span>Líneas a facturar ({{ elegidas().size }} de {{ f.lineas.length }})</span>
        <button mat-button erpAtajo="T" erpAtajoEtiqueta="Marcar o desmarcar todas" (click)="todas()">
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
export class FacturaPresupuesto {
  private readonly d = inject<DatosFacturaPresupuesto>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<FacturaPresupuesto, { id: number; ref: string }>);
  private readonly api = inject(PresupuestosApi);
  protected readonly f = this.d.formulario;

  protected readonly fecha = signal(this.f.fecha);
  protected readonly condicion = signal(this.f.condicionPago);
  protected readonly cuenta = signal(this.f.cuenta);
  protected readonly tipo = signal(this.f.tipo);
  protected readonly ciiu = signal(this.f.ciiu);
  protected readonly contacto = signal<number | null>(null);
  protected readonly notaPublica = signal('');
  protected readonly notaPrivada = signal('');
  protected readonly elegidas = signal(new Set(this.f.lineas.map((l) => l.id)));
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
      this.condicion() !== null &&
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
      this.elegidas().size === this.f.lineas.length
        ? new Set()
        : new Set(this.f.lineas.map((l) => l.id)),
    );
  }

  protected guardar(e: Event): void {
    e.preventDefault();
    void this.crear();
  }

  protected async crear(): Promise<void> {
    const condicion = this.condicion();
    if (!this.valido() || this.ocupado() || condicion === null) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.crearFactura(this.d.id, {
        fecha: this.fecha(),
        condicionPago: condicion,
        cuenta: this.f.cuentaFija ? null : this.cuenta(),
        contacto: this.contacto(),
        lineas: this.f.lineas.filter((l) => this.elegidas().has(l.id)).map((l) => l.id),
        notaPublica: this.notaPublica(),
        notaPrivada: this.notaPrivada(),
        ciiu: this.ciiu(),
        tipoFactura: this.tipo(),
      });
      this.ref.close(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
