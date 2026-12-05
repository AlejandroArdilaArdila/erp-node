import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { ComprasApi, type EgresoRegistrado, type ProveedorCompra } from './compras-api';
import { PagoEgresoProveedor } from './pago-egreso-proveedor';

/**
 * Pagar a un proveedor desde el listado de facturas (egresos_form.php de integros con el tercero
 * por elegir): se busca el proveedor y se abre el formulario de pago con todas sus facturas
 * pendientes, para marcar una o varias.
 *
 * Teclado: P va al proveedor; en el formulario, G registra (también Ctrl+S), M agrega otro medio
 * de pago y Esc cancela.
 */
@Component({
  selector: 'erp-pago-a-proveedor',
  imports: [
    Atajo,
    FormsModule,
    MatAutocompleteModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    PagoEgresoProveedor,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mat-form-field class="proveedor">
      <mat-label>Proveedor</mat-label>
      <mat-icon matIconPrefix>store</mat-icon>
      <input
        matInput
        erpAtajo="P"
        erpAtajoEtiqueta="Proveedor"
        [ngModel]="buscar()"
        (ngModelChange)="buscarProveedor($event)"
        [matAutocomplete]="auto"
        placeholder="Nombre, NIT o código"
        autocomplete="off"
        autofocus
      />
      <mat-autocomplete
        #auto="matAutocomplete"
        [displayWith]="nombre"
        (optionSelected)="proveedor.set($event.option.value)"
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
    @if (proveedor(); as p) {
      <!-- Un proveedor distinto vuelve a crear el formulario (carga sus facturas al iniciar). -->
      @for (id of [p.id]; track id) {
        <erp-pago-egreso-proveedor
          [idProveedor]="id"
          (registrado)="registrado.emit($event)"
          (cancelar)="cancelar.emit()"
        />
      }
    }
  `,
  styles: `
    :host {
      display: block;
      padding: 1rem;
    }
    .proveedor {
      width: 100%;
      max-width: 32rem;
    }
    .mal {
      color: var(--mat-sys-error);
    }
  `,
})
export class PagoAProveedor {
  private readonly api = inject(ComprasApi);
  readonly registrado = output<EgresoRegistrado>();
  readonly cancelar = output<void>();

  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ProveedorCompra[]>([]);
  protected readonly proveedor = signal<ProveedorCompra | null>(null);
  protected readonly error = signal<string | null>(null);
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  protected readonly nombre = (x: ProveedorCompra | string | null): string =>
    typeof x === 'string' ? x : (x?.nombre ?? '');

  protected buscarProveedor(texto: string | ProveedorCompra): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    // Cambiar el texto descarta el proveedor elegido.
    this.proveedor.set(null);
    this.error.set(null);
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
}
