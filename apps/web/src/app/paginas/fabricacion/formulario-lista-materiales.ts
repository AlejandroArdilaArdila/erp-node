import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  type AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  type ValidationErrors,
  Validators,
} from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type DatosListaMateriales,
  FabricacionApi,
  type FichaListaMateriales as Ficha,
  type OpcionesListaMateriales,
} from './fabricacion-api';
import {
  cantidadValida,
  decimalLimpio as limpio,
  horasMinutos,
  segundosDe,
  textoProducto,
  TIPOS_LISTA,
} from './textos-lista-materiales';

/** Producto a fabricar del buscador (o el actual de la lista). */
interface ProductoFabricar {
  id: number;
  ref: string | null;
  nombre: string | null;
}

const cantidad = (c: AbstractControl<string>): ValidationErrors | null =>
  cantidadValida(c.value) ? null : { cantidad: true };
const producto = (c: AbstractControl<ProductoFabricar | string | null>): ValidationErrors | null =>
  c.value !== null && typeof c.value === 'object' ? null : { producto: true };

/**
 * Datos de la lista de materiales (formulario de creación y edición de bom_card.php): etiqueta,
 * tipo, producto a fabricar (productos y servicios que se pueden fabricar), cantidad, duración
 * estimada, bodega y descripción. Crea o guarda contra el servidor.
 */
@Component({
  selector: 'erp-formulario-lista-materiales',
  imports: [
    ReactiveFormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <form [formGroup]="form" (ngSubmit)="guardar()">
      <mat-button-toggle-group formControlName="tipo" aria-label="Tipo" class="tipo">
        @for (t of tipos; track t.valor) {
          <mat-button-toggle [value]="+t.valor">{{ t.texto }}</mat-button-toggle>
        }
      </mat-button-toggle-group>
      <mat-form-field class="ancho">
        <mat-label>Etiqueta</mat-label>
        <input matInput formControlName="etiqueta" autocomplete="off" required />
        @if (form.controls.etiqueta.hasError('required')) {
          <mat-error>La etiqueta es obligatoria</mat-error>
        }
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>{{ form.controls.tipo.value === 1 ? 'Producto a desmontar' : 'Producto a fabricar' }}</mat-label>
        <mat-icon matIconPrefix>search</mat-icon>
        <input
          matInput
          formControlName="producto"
          [matAutocomplete]="auto"
          (input)="buscar($any($event.target).value)"
          placeholder="Referencia, nombre o código de barras"
          autocomplete="off"
          required
        />
        <mat-autocomplete #auto="matAutocomplete" [displayWith]="nombre">
          @for (p of candidatos(); track p.id) {
            <mat-option [value]="p">{{ nombre(p) }}</mat-option>
          } @empty {
            @if (texto().trim() && !buscando()) {
              <mat-option disabled>Sin resultados</mat-option>
            }
          }
        </mat-autocomplete>
        <mat-hint>Productos y servicios que se pueden fabricar</mat-hint>
        @if (form.controls.producto.hasError('producto')) {
          <mat-error>Elija el producto de la lista</mat-error>
        }
      </mat-form-field>
      <div class="fila">
        <mat-form-field>
          <mat-label>Cantidad</mat-label>
          <input matInput formControlName="cantidad" inputmode="decimal" required />
          <mat-hint>Cantidad que produce la lista</mat-hint>
          @if (form.controls.cantidad.invalid) {
            <mat-error>Número mayor que 0, hasta 8 decimales</mat-error>
          }
        </mat-form-field>
        <mat-form-field class="corto">
          <mat-label>Duración: horas</mat-label>
          <input matInput formControlName="horas" inputmode="numeric" />
        </mat-form-field>
        <mat-form-field class="corto">
          <mat-label>Minutos</mat-label>
          <input matInput formControlName="minutos" inputmode="numeric" />
        </mat-form-field>
      </div>
      @if (duracionInvalida()) {
        <p class="error-campo">Duración: horas y minutos en números enteros.</p>
      }
      <mat-form-field class="ancho">
        <mat-label>Bodega</mat-label>
        <mat-select formControlName="idBodega">
          <mat-option [value]="null">Sin bodega</mat-option>
          @for (b of bodegas(); track b.id) {
            <mat-option [value]="b.id">{{ b.nombre }}{{ b.abierta ? '' : ' (cerrada)' }}</mat-option>
          }
        </mat-select>
        <mat-hint>Bodega por defecto de las órdenes de fabricación</mat-hint>
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>Descripción</mat-label>
        <textarea matInput formControlName="descripcion" rows="3"></textarea>
      </mat-form-field>
      <div class="pie">
        <button mat-button type="button" (click)="cancelado.emit()" [disabled]="ocupado()">
          Cancelar
        </button>
        <button
          mat-flat-button
          type="submit"
          [disabled]="form.invalid || duracionInvalida() || (!!lista() && !form.dirty) || ocupado()"
        >
          <mat-icon>save</mat-icon> {{ lista() ? 'Guardar' : 'Crear lista' }}
        </button>
      </div>
    </form>
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .error-campo {
      margin: -0.5rem 0 0.75rem;
      font-size: 0.8rem;
      color: var(--mat-sys-error);
    }
    .tipo {
      margin-bottom: 1rem;
    }
    mat-form-field {
      margin-bottom: 0.9rem;
    }
    .ancho {
      width: 100%;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 12rem;
    }
    .fila .corto {
      flex: 0 1 9rem;
      min-width: 7rem;
    }
    .pie {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      padding: 0.75rem 0;
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
  `,
})
export class FormularioListaMateriales {
  private readonly api = inject(FabricacionApi);

  /** Lista a editar; null para crear. */
  readonly lista = input<Ficha | null>(null);
  readonly opciones = input.required<OpcionesListaMateriales>();
  readonly guardado = output<Ficha>();
  readonly cancelado = output();

  protected readonly tipos = TIPOS_LISTA;
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly texto = signal('');
  protected readonly buscando = signal(false);
  protected readonly candidatos = signal<ProductoFabricar[]>([]);
  private readonly horasMin = signal({ horas: '', minutos: '' });

  protected readonly form = new FormGroup({
    tipo: new FormControl<0 | 1>(0, { nonNullable: true }),
    etiqueta: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(255)],
    }),
    producto: new FormControl<ProductoFabricar | string | null>(null, { validators: [producto] }),
    cantidad: new FormControl('1', { nonNullable: true, validators: [cantidad] }),
    horas: new FormControl('', { nonNullable: true }),
    minutos: new FormControl('', { nonNullable: true }),
    idBodega: new FormControl<number | null>(null),
    descripcion: new FormControl('', { nonNullable: true }),
  });

  protected readonly duracionInvalida = computed(() => {
    const { horas, minutos } = this.horasMin();
    return Number.isNaN(segundosDe(horas, minutos));
  });
  /** Bodegas más la de la lista si ya no está entre las elegibles. */
  protected readonly bodegas = computed(() => {
    const l = this.lista();
    const todas = this.opciones().bodegas;
    return l?.idBodega && !todas.some((b) => b.id === l.idBodega)
      ? [...todas, { id: l.idBodega, nombre: l.bodega ?? `#${l.idBodega}`, abierta: false }]
      : todas;
  });

  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  constructor() {
    effect(() => {
      const l = this.lista();
      untracked(() => this.llenar(l));
    });
    this.form.valueChanges.subscribe(() => {
      const v = this.form.getRawValue();
      this.horasMin.set({ horas: v.horas, minutos: v.minutos });
    });
  }

  /** Hay cambios sin guardar. */
  sucio(): boolean {
    return this.form.dirty;
  }

  protected readonly nombre = (p: ProductoFabricar | string | null): string =>
    typeof p === 'string' ? p : p ? textoProducto(p.ref, p.nombre, p.id) : '';

  private llenar(l: Ficha | null): void {
    const d = horasMinutos(l?.duracion ?? null);
    this.form.reset({
      tipo: l?.tipo === 1 ? 1 : 0,
      etiqueta: l?.etiqueta ?? '',
      producto:
        l?.idProducto != null
          ? { id: l.idProducto, ref: l.refProducto, nombre: l.nombreProducto }
          : null,
      cantidad: l ? limpio(l.cantidad) : '1',
      horas: d.horas,
      minutos: d.minutos,
      idBodega: l?.idBodega ?? null,
      descripcion: l?.descripcion ?? '',
    });
    this.horasMin.set(d);
  }

  protected buscar(texto: string): void {
    this.texto.set(texto);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedir(texto), 250);
  }

  private async pedir(texto: string): Promise<void> {
    const numero = ++this.peticion;
    if (!texto.trim()) {
      this.candidatos.set([]);
      return;
    }
    this.buscando.set(true);
    try {
      const r = await this.api.productos({ texto: texto.trim(), fabricables: true });
      if (numero === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    } finally {
      if (numero === this.peticion) this.buscando.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    const v = this.form.getRawValue();
    const duracion = segundosDe(v.horas, v.minutos);
    if (this.form.invalid || Number.isNaN(duracion) || typeof v.producto !== 'object' || !v.producto)
      return;
    const datos: DatosListaMateriales = {
      etiqueta: v.etiqueta.trim(),
      tipo: v.tipo,
      idProducto: v.producto.id,
      cantidad: v.cantidad.trim().replace(',', '.'),
      descripcion: v.descripcion.trim() || null,
      duracion,
      idBodega: v.idBodega,
    };
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const l = this.lista();
      const ficha = l ? await this.api.editar(l.id, datos) : await this.api.crear(datos);
      this.form.markAsPristine();
      this.guardado.emit(ficha);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
