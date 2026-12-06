import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { type PagoRegistrado } from '../facturas/facturas-api';
import { RegistrarPago } from '../facturas/registrar-pago';
import { type ClienteRecibo, RecibosApi } from './recibos-api';

/**
 * Cobrar a un cliente desde Recibos de caja (recibosCaja_form.php de integros con el tercero por
 * elegir): se busca el cliente y se abre "Registrar pago" de las facturas de venta con todas sus
 * facturas pendientes, para marcar una o varias. Deja el pago, su recibo de caja y su asiento.
 *
 * Teclado: L va al cliente; Esc cancela.
 */
@Component({
  selector: 'erp-cobro-a-cliente',
  imports: [
    Atajo,
    FormsModule,
    MatAutocompleteModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    RegistrarPago,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mat-form-field class="cliente">
      <mat-label>Cliente</mat-label>
      <mat-icon matIconPrefix>person</mat-icon>
      <input
        matInput
        erpAtajo="L"
        erpAtajoEtiqueta="Cliente"
        [ngModel]="buscar()"
        (ngModelChange)="buscarCliente($event)"
        [matAutocomplete]="auto"
        placeholder="Nombre, NIT o código"
        autocomplete="off"
        autofocus
      />
      <mat-autocomplete
        #auto="matAutocomplete"
        [displayWith]="nombre"
        (optionSelected)="cliente.set($event.option.value)"
      >
        @for (x of candidatos(); track x.id) {
          <mat-option [value]="x">
            {{ x.nombre }}{{ x.documento ? ' · ' + x.documento : '' }}
          </mat-option>
        } @empty {
          @if (buscar().trim().length >= 2) {
            <mat-option disabled>Sin clientes activos con ese texto</mat-option>
          }
        }
      </mat-autocomplete>
      @if (error(); as e) {
        <mat-hint class="mal">{{ e }}</mat-hint>
      }
    </mat-form-field>
    @if (cliente(); as p) {
      <!-- Un cliente distinto vuelve a crear el formulario (carga sus facturas al iniciar). -->
      @for (id of [p.id]; track id) {
        <erp-registrar-pago
          [idTercero]="id"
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
    .cliente {
      width: 100%;
      max-width: 32rem;
    }
    .mal {
      color: var(--mat-sys-error);
    }
  `,
})
export class CobroACliente {
  private readonly api = inject(RecibosApi);
  readonly registrado = output<PagoRegistrado>();
  readonly cancelar = output<void>();

  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ClienteRecibo[]>([]);
  protected readonly cliente = signal<ClienteRecibo | null>(null);
  protected readonly error = signal<string | null>(null);
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  protected readonly nombre = (x: ClienteRecibo | string | null): string =>
    typeof x === 'string' ? x : (x?.nombre ?? '');

  protected buscarCliente(texto: string | ClienteRecibo): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    // Cambiar el texto descarta el cliente elegido.
    this.cliente.set(null);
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
      const r = await this.api.clientes(texto);
      if (n === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    }
  }
}
