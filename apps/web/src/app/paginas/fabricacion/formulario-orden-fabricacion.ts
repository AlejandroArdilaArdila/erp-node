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
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type DatosOrdenFabricacion,
  type FichaOrdenFabricacion as Ficha,
  type ListaParaOrden,
  type OpcionesOrdenFabricacion,
  OrdenesFabricacionApi,
} from './fabricacion-api';
import {
  cantidadValida,
  decimalLimpio as limpio,
  textoProducto,
  textoTipo,
} from './textos-lista-materiales';
import { aFechaHoraLocal, deFechaHoraLocal } from './textos-orden-fabricacion';

interface Tercero {
  id: number;
  nombre: string;
}

const cantidad = (c: AbstractControl<string>): ValidationErrors | null =>
  cantidadValida(c.value) ? null : { cantidad: true };
/** El tercero escrito debe ser uno elegido de la lista (o vacío). */
const tercero = (c: AbstractControl<Tercero | string | null>): ValidationErrors | null =>
  c.value === null || typeof c.value === 'object' || !c.value.trim() ? null : { tercero: true };

/**
 * Datos de la orden de fabricación (formulario de creación y edición de mo_card.php): lista de
 * materiales (validada; de ella salen el producto, el tipo y las líneas), cantidad, bodega,
 * etiqueta, tercero, proyecto, fechas previstas y notas. Crea o guarda contra el servidor.
 */
@Component({
  selector: 'erp-formulario-orden-fabricacion',
  imports: [
    ReactiveFormsModule,
    MatAutocompleteModule,
    MatButtonModule,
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
      <mat-form-field class="ancho">
        <mat-label>Lista de materiales</mat-label>
        <mat-select formControlName="idLista" required>
          @for (l of listas(); track l.id) {
            <mat-option [value]="l.id">{{ textoLista(l) }}</mat-option>
          }
        </mat-select>
        @if (listaElegida(); as l) {
          <mat-hint
            >{{ textoTipo(l.tipo) }} de {{ producto(l) }}
            @if (orden() && form.controls.idLista.dirty) {
              · las líneas se generarán de nuevo
            }
          </mat-hint>
        } @else {
          <mat-hint>Solo listas validadas</mat-hint>
        }
        @if (form.controls.idLista.hasError('required')) {
          <mat-error>Elija la lista de materiales</mat-error>
        }
      </mat-form-field>
      <div class="fila">
        <mat-form-field>
          <mat-label>Cantidad</mat-label>
          <input matInput formControlName="cantidad" inputmode="decimal" required />
          @if (orden()) {
            <mat-hint>Al cambiarla se escalan las líneas que no tienen cantidad fija</mat-hint>
          }
          @if (form.controls.cantidad.invalid) {
            <mat-error>Número mayor que 0, hasta 8 decimales</mat-error>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Bodega</mat-label>
          <mat-select formControlName="idBodega">
            <mat-option [value]="null">Sin bodega</mat-option>
            @for (b of bodegas(); track b.id) {
              <mat-option [value]="b.id"
                >{{ b.nombre }}{{ b.abierta ? '' : ' (cerrada)' }}</mat-option
              >
            }
          </mat-select>
          <mat-hint>Donde entra lo producido</mat-hint>
        </mat-form-field>
      </div>
      <mat-form-field class="ancho">
        <mat-label>Etiqueta</mat-label>
        <input matInput formControlName="etiqueta" autocomplete="off" />
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>Tercero (opcional)</mat-label>
        <mat-icon matIconPrefix>search</mat-icon>
        <input
          matInput
          formControlName="tercero"
          [matAutocomplete]="autoTercero"
          (input)="buscarTercero($any($event.target).value)"
          placeholder="Nombre, alias o código de cliente"
          autocomplete="off"
        />
        <mat-autocomplete #autoTercero="matAutocomplete" [displayWith]="nombreTercero">
          @for (t of terceros(); track t.id) {
            <mat-option [value]="t">{{ t.nombre }}</mat-option>
          } @empty {
            @if (textoTercero().trim() && !buscando()) {
              <mat-option disabled>Sin resultados</mat-option>
            }
          }
        </mat-autocomplete>
        @if (form.controls.tercero.hasError('tercero')) {
          <mat-error>Elija el tercero de la lista o deje el campo vacío</mat-error>
        }
      </mat-form-field>
      @if (opciones().proyectosActivos) {
        <mat-form-field class="ancho">
          <mat-label>Proyecto</mat-label>
          <mat-select formControlName="idProyecto">
            <mat-option [value]="null">Sin proyecto</mat-option>
            @for (p of proyectos(); track p.id) {
              <mat-option [value]="p.id">{{ p.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      <div class="fila">
        <mat-form-field>
          <mat-label>Inicio previsto</mat-label>
          <input matInput type="datetime-local" formControlName="inicio" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fin previsto</mat-label>
          <input matInput type="datetime-local" formControlName="fin" />
        </mat-form-field>
      </div>
      @if (fechasInvertidas()) {
        <p class="error-campo">El fin previsto no puede ser antes del inicio.</p>
      }
      <mat-form-field class="ancho">
        <mat-label>Nota pública</mat-label>
        <textarea matInput formControlName="notaPublica" rows="2"></textarea>
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>Nota privada</mat-label>
        <textarea matInput formControlName="notaPrivada" rows="2"></textarea>
      </mat-form-field>
      <div class="pie">
        <button mat-button type="button" (click)="cancelado.emit()" [disabled]="ocupado()">
          Cancelar
        </button>
        <button
          mat-flat-button
          type="submit"
          [disabled]="form.invalid || fechasInvertidas() || (!!orden() && !form.dirty) || ocupado()"
        >
          <mat-icon>save</mat-icon> {{ orden() ? 'Guardar' : 'Crear orden' }}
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
    .pie {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      padding: 0.75rem 0;
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
  `,
})
export class FormularioOrdenFabricacion {
  private readonly api = inject(OrdenesFabricacionApi);

  /** Orden a editar; null para crear. */
  readonly orden = input<Ficha | null>(null);
  readonly opciones = input.required<OpcionesOrdenFabricacion>();
  /** Lista con la que empieza una orden nueva (botón de la ficha de la lista). */
  readonly listaInicial = input<number | null>(null);
  readonly guardado = output<Ficha>();
  readonly cancelado = output();

  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly textoTercero = signal('');
  protected readonly buscando = signal(false);
  protected readonly terceros = signal<Tercero[]>([]);
  private readonly idLista = signal<number | null>(null);
  private readonly fechas = signal({ inicio: '', fin: '' });

  protected readonly form = new FormGroup({
    idLista: new FormControl<number | null>(null, { validators: [Validators.required] }),
    cantidad: new FormControl('1', { nonNullable: true, validators: [cantidad] }),
    idBodega: new FormControl<number | null>(null),
    etiqueta: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(255)] }),
    tercero: new FormControl<Tercero | string | null>(null, { validators: [tercero] }),
    idProyecto: new FormControl<number | null>(null),
    inicio: new FormControl('', { nonNullable: true }),
    fin: new FormControl('', { nonNullable: true }),
    notaPublica: new FormControl('', { nonNullable: true }),
    notaPrivada: new FormControl('', { nonNullable: true }),
  });

  protected readonly textoTipo = textoTipo;
  /** Listas validadas más la de la orden si ya no está validada (se conserva). */
  protected readonly listas = computed(() => {
    const o = this.orden();
    const todas = this.opciones().listas;
    return o?.idLista && !todas.some((l) => l.id === o.idLista)
      ? [
          ...todas,
          {
            id: o.idLista,
            ref: o.refLista ?? `#${o.idLista}`,
            etiqueta: o.etiquetaLista,
            estado: 0,
            tipo: o.tipo,
            idProducto: o.idProducto,
            refProducto: o.refProducto,
            nombreProducto: o.nombreProducto,
            cantidad: null,
            idBodega: null,
          },
        ]
      : todas;
  });
  protected readonly listaElegida = computed(
    () => this.listas().find((l) => l.id === this.idLista()) ?? null,
  );
  protected readonly bodegas = computed(() => {
    const o = this.orden();
    const todas = this.opciones().bodegas;
    return o?.idBodega && !todas.some((b) => b.id === o.idBodega)
      ? [...todas, { id: o.idBodega, nombre: o.bodega ?? `#${o.idBodega}`, abierta: false }]
      : todas;
  });
  protected readonly proyectos = computed(() => {
    const o = this.orden();
    const todos = this.opciones().proyectos;
    return o?.idProyecto && !todos.some((p) => p.id === o.idProyecto)
      ? [...todos, { id: o.idProyecto, nombre: o.proyecto ?? `#${o.idProyecto}` }]
      : todos;
  });
  protected readonly fechasInvertidas = computed(() => {
    const { inicio, fin } = this.fechas();
    return !!inicio && !!fin && fin < inicio;
  });

  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  constructor() {
    effect(() => {
      const o = this.orden();
      const inicial = this.listaInicial();
      untracked(() => this.llenar(o, inicial));
    });
    this.form.valueChanges.subscribe(() => {
      const v = this.form.getRawValue();
      this.idLista.set(v.idLista);
      this.fechas.set({ inicio: v.inicio, fin: v.fin });
    });
    // Orden nueva: la lista elegida propone su cantidad y su bodega (mo_card.php).
    this.form.controls.idLista.valueChanges.subscribe((id) => {
      if (this.orden()) return;
      const l = this.opciones().listas.find((x) => x.id === id);
      if (!l) return;
      if (l.cantidad && cantidadValida(limpio(l.cantidad))) {
        this.form.controls.cantidad.setValue(limpio(l.cantidad));
      }
      if (l.idBodega) this.form.controls.idBodega.setValue(l.idBodega);
    });
  }

  /** Hay cambios sin guardar. */
  sucio(): boolean {
    return this.form.dirty;
  }

  protected textoLista(l: ListaParaOrden): string {
    return `${l.ref}${l.etiqueta ? ' · ' + l.etiqueta : ''}`;
  }

  protected producto(l: ListaParaOrden): string {
    return textoProducto(l.refProducto, l.nombreProducto, l.idProducto) || 'sin producto';
  }

  protected readonly nombreTercero = (t: Tercero | string | null): string =>
    typeof t === 'string' ? t : (t?.nombre ?? '');

  private llenar(o: Ficha | null, inicial: number | null): void {
    this.form.reset({
      idLista: o?.idLista ?? null,
      cantidad: o ? limpio(o.cantidad) : '1',
      idBodega: o?.idBodega ?? null,
      etiqueta: o?.etiqueta ?? '',
      tercero: o?.idTercero ? { id: o.idTercero, nombre: o.tercero ?? `#${o.idTercero}` } : null,
      idProyecto: o?.idProyecto ?? null,
      inicio: aFechaHoraLocal(o?.inicioPrevisto ?? null),
      fin: aFechaHoraLocal(o?.finPrevisto ?? null),
      notaPublica: o?.notaPublica ?? '',
      notaPrivada: o?.notaPrivada ?? '',
    });
    if (!o && inicial && this.opciones().listas.some((l) => l.id === inicial)) {
      this.form.controls.idLista.setValue(inicial);
    }
  }

  protected buscarTercero(texto: string): void {
    this.textoTercero.set(texto);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedirTerceros(texto), 250);
  }

  private async pedirTerceros(texto: string): Promise<void> {
    const numero = ++this.peticion;
    if (!texto.trim()) {
      this.terceros.set([]);
      return;
    }
    this.buscando.set(true);
    try {
      const r = await this.api.terceros(texto.trim());
      if (numero === this.peticion) this.terceros.set(r);
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    } finally {
      if (numero === this.peticion) this.buscando.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    const v = this.form.getRawValue();
    if (this.form.invalid || this.fechasInvertidas() || v.idLista === null) return;
    const datos: DatosOrdenFabricacion = {
      idLista: v.idLista,
      cantidad: v.cantidad.trim().replace(',', '.'),
      idBodega: v.idBodega,
      etiqueta: v.etiqueta.trim() || null,
      idTercero: v.tercero && typeof v.tercero === 'object' ? v.tercero.id : null,
      idProyecto: this.opciones().proyectosActivos ? v.idProyecto : (this.orden()?.idProyecto ?? null),
      inicioPrevisto: deFechaHoraLocal(v.inicio),
      finPrevisto: deFechaHoraLocal(v.fin),
      notaPublica: v.notaPublica.trim() || null,
      notaPrivada: v.notaPrivada.trim() || null,
    };
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const o = this.orden();
      const ficha = o ? await this.api.editar(o.id, datos) : await this.api.crear(datos);
      this.form.markAsPristine();
      this.guardado.emit(ficha);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
