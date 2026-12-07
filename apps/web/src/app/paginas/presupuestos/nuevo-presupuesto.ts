import {
  ChangeDetectionStrategy,
  Component,
  computed,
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
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type ClientePresupuesto,
  type OpcionesPresupuesto,
  PresupuestosApi,
  type ResultadoPresupuesto,
} from './presupuestos-api';

const hoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Presupuesto nuevo (comm/propal/card.php?action=create de integros): cliente, fecha, días de
 * validez, entrega, ref. del cliente, condiciones (las del cliente por defecto) y notas. Queda en
 * borrador y se abre su ficha para agregar los productos. Atajos: Shift muestra las letras;
 * B busca el cliente, G (o Ctrl+S) crea.
 */
@Component({
  selector: 'erp-nuevo-presupuesto',
  imports: [
    Atajo,
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'guardar($event)' },
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <mat-form-field class="ancho">
      <mat-label>Cliente</mat-label>
      <mat-icon matIconPrefix>person</mat-icon>
      <input
        matInput
        required
        erpAtajo="B"
        erpAtajoEtiqueta="Buscar el cliente"
        [ngModel]="textoCliente()"
        (ngModelChange)="buscarCliente($event)"
        [matAutocomplete]="autoCliente"
        placeholder="Nombre, alias, NIT o código"
        autocomplete="off"
        autofocus
      />
      <mat-autocomplete
        #autoCliente="matAutocomplete"
        [displayWith]="nombreCliente"
        (optionSelected)="elegirCliente($event)"
      >
        @for (c of clientes(); track c.id) {
          <mat-option [value]="c">
            <span class="opcion">
              <span>{{ c.nombre }}{{ c.alias ? ' (' + c.alias + ')' : '' }}</span>
              @if (c.documento) {
                <small>NIT {{ c.documento }}</small>
              }
            </span>
          </mat-option>
        } @empty {
          @if (textoCliente().trim().length >= 2 && !cliente()) {
            <mat-option disabled>Sin clientes activos con ese texto</mat-option>
          }
        }
      </mat-autocomplete>
    </mat-form-field>

    <div class="rejilla">
      <mat-form-field>
        <mat-label>Fecha</mat-label>
        <input matInput type="date" required [ngModel]="fecha()" (ngModelChange)="fecha.set($event)" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Días de validez</mat-label>
        <input
          matInput
          inputmode="numeric"
          required
          [ngModel]="dias()"
          (ngModelChange)="dias.set($event)"
        />
        @if (!diasValidos()) {
          <mat-hint class="mal">Entre 1 y 3650</mat-hint>
        }
      </mat-form-field>
      <mat-form-field>
        <mat-label>Fecha de entrega</mat-label>
        <input matInput type="date" [ngModel]="entrega()" (ngModelChange)="entrega.set($event)" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Ref. del cliente</mat-label>
        <input
          matInput
          maxlength="255"
          [ngModel]="refCliente()"
          (ngModelChange)="refCliente.set($event)"
        />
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
      <button mat-flat-button erpAtajo="G" (click)="crear()" [disabled]="!listo() || ocupado()">
        <mat-icon>add</mat-icon> Crear borrador
      </button>
      <span class="tenue">Los productos se agregan en la ficha del presupuesto.</span>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-error);
      margin-bottom: 0.5rem;
    }
    .ancho {
      width: 100%;
    }
    .rejilla {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr));
      gap: 0 1rem;
    }
    .opcion {
      display: flex;
      flex-direction: column;
      line-height: 1.2;
    }
    .opcion small,
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
    .acciones {
      display: flex;
      align-items: center;
      gap: 1rem;
    }
    .mal {
      color: var(--mat-sys-error);
    }
  `,
})
export class NuevoPresupuesto implements OnInit {
  private readonly api = inject(PresupuestosApi);
  readonly creado = output<ResultadoPresupuesto>();

  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly opciones = signal<OpcionesPresupuesto | null>(null);
  protected readonly textoCliente = signal('');
  protected readonly clientes = signal<ClientePresupuesto[]>([]);
  protected readonly cliente = signal<ClientePresupuesto | null>(null);
  protected readonly fecha = signal(hoy());
  protected readonly dias = signal('15');
  protected readonly entrega = signal('');
  protected readonly refCliente = signal('');
  protected readonly condicion = signal<number | null>(null);
  protected readonly modo = signal<number | null>(null);
  protected readonly notaPublica = signal('');
  protected readonly notaPrivada = signal('');

  protected readonly diasValidos = computed(() => {
    const n = Number(String(this.dias()).trim());
    return Number.isInteger(n) && n >= 1 && n <= 3650;
  });
  protected readonly listo = computed(() => !!this.cliente() && !!this.fecha() && this.diasValidos());
  /** Algo escrito: el listado pregunta antes de cerrar el panel. */
  readonly sucio = computed(
    () =>
      !!this.cliente() ||
      !!this.refCliente().trim() ||
      !!this.notaPublica().trim() ||
      !!this.notaPrivada().trim(),
  );

  private espera?: ReturnType<typeof setTimeout>;
  private peticion = 0;

  protected readonly nombreCliente = (c: ClientePresupuesto | string | null): string =>
    typeof c === 'string' ? c : (c?.nombre ?? '');

  async ngOnInit(): Promise<void> {
    try {
      const o = await this.api.opciones();
      this.opciones.set(o);
      this.dias.set(String(o.diasValidez));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected buscarCliente(texto: string | ClientePresupuesto): void {
    if (typeof texto !== 'string') return;
    this.textoCliente.set(texto);
    this.cliente.set(null);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedirClientes(texto.trim()), 250);
  }

  private async pedirClientes(texto: string): Promise<void> {
    const n = ++this.peticion;
    if (texto.length < 2) {
      this.clientes.set([]);
      return;
    }
    try {
      const r = await this.api.clientes(texto);
      if (n === this.peticion) this.clientes.set(r);
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected elegirCliente(e: MatAutocompleteSelectedEvent): void {
    const c = e.option.value as ClientePresupuesto;
    this.cliente.set(c);
    this.textoCliente.set(c.nombre);
    this.condicion.set(c.condicionPago);
    this.modo.set(c.modoPago);
  }

  protected guardar(e: Event): void {
    e.preventDefault();
    void this.crear();
  }

  protected async crear(): Promise<void> {
    const c = this.cliente();
    if (!c || !this.listo() || this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.crear({
        idCliente: c.id,
        fecha: this.fecha(),
        diasValidez: Number(this.dias()),
        entrega: this.entrega() || null,
        refCliente: this.refCliente().trim() || null,
        condicionPago: this.condicion(),
        modoPago: this.modo(),
        notaPublica: this.notaPublica().trim() || null,
        notaPrivada: this.notaPrivada().trim() || null,
      });
      this.creado.emit(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
