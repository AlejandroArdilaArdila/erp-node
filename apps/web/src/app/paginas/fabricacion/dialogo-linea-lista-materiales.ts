import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  MatAutocompleteModule,
  type MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  FabricacionApi,
  type FichaListaMateriales,
  type LineaListaMateriales,
  type OpcionesListaMateriales,
  type ProductoElegible,
} from './fabricacion-api';
import {
  cantidadValida,
  decimalLimpio as limpio,
  eficienciaValida,
  textoProducto,
} from './textos-lista-materiales';

export interface DatosDialogoLinea {
  lista: FichaListaMateriales;
  /** Pestaña Servicios (unidad y puesto) o Productos (eficiencia y lista hija). */
  servicio: boolean;
  opciones: OpcionesListaMateriales;
  /** Línea a editar; sin ella, línea nueva. */
  linea?: LineaListaMateriales;
}

/**
 * Agregar o editar una línea de la lista de materiales (formulario de línea de bom_card.php y
 * grilla de integros): producto o servicio, lista hija, cantidad, cantidad fija, sin movimiento de
 * stock, eficiencia (productos), unidad y puesto de trabajo (servicios). Guarda contra el servidor
 * y se cierra con la ficha actualizada.
 */
@Component({
  selector: 'erp-dialogo-linea-lista-materiales',
  imports: [
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>
      {{ d.linea ? 'Editar' : 'Agregar' }} {{ d.servicio ? 'servicio' : 'producto' }}
    </h2>
    <mat-dialog-content>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (d.linea; as l) {
        <p class="producto">
          <strong>{{ productoLinea(l) }}</strong>
          @if (l.refSublista) {
            <small>Lista hija: {{ l.refSublista }}</small>
          }
        </p>
      } @else {
        <mat-form-field class="ancho">
          <mat-label>{{ d.servicio ? 'Servicio' : 'Producto' }}</mat-label>
          <mat-icon matIconPrefix>search</mat-icon>
          <input
            matInput
            [ngModel]="buscar()"
            (ngModelChange)="buscarProductos($event)"
            [matAutocomplete]="auto"
            placeholder="Referencia, nombre o código de barras"
            autocomplete="off"
            cdkFocusInitial
          />
          <mat-autocomplete
            #auto="matAutocomplete"
            [displayWith]="nombreElegido"
            (optionSelected)="elegir($event)"
          >
            @for (p of candidatos(); track p.id) {
              <mat-option [value]="p">{{ p.ref }} · {{ p.nombre }}</mat-option>
            } @empty {
              @if (buscar().trim() && !buscando()) {
                <mat-option disabled>Sin resultados</mat-option>
              }
            }
          </mat-autocomplete>
          @if (!d.servicio) {
            <mat-hint>No se ofrece el producto que fabrica la lista</mat-hint>
          }
        </mat-form-field>
        @if (elegido(); as p) {
          @if (p.listas.length > 0) {
            <mat-form-field class="ancho">
              <mat-label>Lista hija (opcional)</mat-label>
              <mat-select [ngModel]="idSublista()" (ngModelChange)="idSublista.set($event)">
                <mat-option [value]="null">Sin lista hija</mat-option>
                @for (s of p.listas; track s.id) {
                  <mat-option [value]="s.id"
                    >{{ s.ref }}{{ s.etiqueta ? ' · ' + s.etiqueta : '' }}</mat-option
                  >
                }
              </mat-select>
              <mat-hint>El costo de la línea sale del costo de esa lista</mat-hint>
            </mat-form-field>
          }
        }
      }

      <div class="fila">
        <mat-form-field>
          <mat-label>Cantidad</mat-label>
          <input
            matInput
            inputmode="decimal"
            [ngModel]="cantidad()"
            (ngModelChange)="cantidad.set($event)"
            required
          />
          @if (cantidad().trim() && !cantidadOk()) {
            <mat-error>Número mayor que 0, hasta 8 decimales</mat-error>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Unidad</mat-label>
          <mat-select [ngModel]="idUnidad()" (ngModelChange)="idUnidad.set($event)">
            <mat-option [value]="null">Sin unidad</mat-option>
            @for (u of unidades(); track u.id) {
              <mat-option [value]="u.id">{{ u.nombre }}</mat-option>
            }
          </mat-select>
          @if (d.servicio) {
            <mat-hint>Las horas del costo salen de una unidad de tiempo</mat-hint>
          }
        </mat-form-field>
        @if (!d.servicio) {
          <mat-form-field>
            <mat-label>Eficiencia</mat-label>
            <input
              matInput
              inputmode="decimal"
              [ngModel]="eficiencia()"
              (ngModelChange)="eficiencia.set($event)"
            />
            <mat-hint>1 = sin merma; 0,8 = se pierde el 20 %</mat-hint>
            @if (!eficienciaOk()) {
              <mat-error>Mayor que 0 y hasta 1</mat-error>
            }
          </mat-form-field>
        }
      </div>

      @if (d.servicio && d.opciones.puestosActivos) {
        <mat-form-field class="ancho">
          <mat-label>Puesto de trabajo</mat-label>
          <mat-select [ngModel]="idPuesto()" (ngModelChange)="idPuesto.set($event)">
            <mat-option [value]="null">Sin puesto</mat-option>
            @for (p of puestos(); track p.id) {
              <mat-option [value]="p.id">{{ p.nombre }}</mat-option>
            }
          </mat-select>
          <mat-hint>Con puesto, el costo es horas × tarifa del puesto</mat-hint>
        </mat-form-field>
      }

      @if (d.linea) {
        <mat-form-field class="corto">
          <mat-label>Posición</mat-label>
          <input
            matInput
            inputmode="numeric"
            [ngModel]="posicion()"
            (ngModelChange)="posicion.set($event)"
          />
          @if (!posicionOk()) {
            <mat-error>Número entero mayor que 0</mat-error>
          }
        </mat-form-field>
      }

      <div class="checks">
        <mat-checkbox [ngModel]="congelada()" (ngModelChange)="congelada.set($event)">
          Cantidad fija
        </mat-checkbox>
        <small>No cambia con la cantidad a fabricar en la orden de fabricación.</small>
        <mat-checkbox [ngModel]="sinStock()" (ngModelChange)="sinStock.set($event)">
          No mueve stock
        </mat-checkbox>
        <small>Al fabricar, esta línea no descuenta existencias.</small>
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close [disabled]="ocupado()">Cancelar</button>
      <button mat-flat-button (click)="guardar()" [disabled]="!valido() || ocupado()">
        <mat-icon>save</mat-icon> {{ d.linea ? 'Guardar' : 'Agregar' }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      margin-top: 0;
      color: var(--mat-sys-error);
    }
    .producto {
      display: flex;
      flex-direction: column;
      margin-top: 0;
    }
    .producto small {
      color: var(--mat-sys-on-surface-variant);
    }
    .ancho {
      width: 100%;
      min-width: min(32rem, 80vw);
      margin-bottom: 0.75rem;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 9rem;
      margin-bottom: 0.75rem;
    }
    .corto {
      width: 9rem;
    }
    .checks {
      display: grid;
      grid-template-columns: 1fr;
    }
    .checks small {
      margin: -0.4rem 0 0.4rem 2.6rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class DialogoLineaListaMateriales {
  private readonly api = inject(FabricacionApi);
  private readonly ref = inject(MatDialogRef<DialogoLineaListaMateriales, FichaListaMateriales>);
  protected readonly d = inject<DatosDialogoLinea>(MAT_DIALOG_DATA);

  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly buscar = signal('');
  protected readonly buscando = signal(false);
  protected readonly candidatos = signal<ProductoElegible[]>([]);
  protected readonly elegido = signal<ProductoElegible | null>(null);
  protected readonly idSublista = signal<number | null>(this.d.linea?.idSublista ?? null);
  protected readonly cantidad = signal(limpio(this.d.linea?.cantidad ?? '1'));
  protected readonly eficiencia = signal(limpio(this.d.linea?.eficiencia ?? '1'));
  protected readonly idUnidad = signal<number | null>(this.d.linea?.idUnidad ?? null);
  protected readonly idPuesto = signal<number | null>(this.d.linea?.idPuesto ?? null);
  protected readonly posicion = signal(String(this.d.linea?.posicion ?? ''));
  protected readonly congelada = signal(this.d.linea?.cantidadCongelada ?? false);
  protected readonly sinStock = signal(this.d.linea?.sinMovimientoStock ?? false);

  /** Unidades del diccionario más la de la línea si ya no está activa. */
  protected readonly unidades = computed(() => {
    const l = this.d.linea;
    const lista = this.d.opciones.unidades;
    return l?.idUnidad && !lista.some((u) => u.id === l.idUnidad)
      ? [...lista, { id: l.idUnidad, nombre: l.unidad ?? `#${l.idUnidad}`, tipo: null }]
      : lista;
  });
  /** Puestos activos más el de la línea si está inactivo (se conserva). */
  protected readonly puestos = computed(() => {
    const l = this.d.linea;
    const lista = this.d.opciones.puestos;
    return l?.idPuesto && !lista.some((p) => p.id === l.idPuesto)
      ? [...lista, { id: l.idPuesto, nombre: l.puesto ?? `#${l.idPuesto} (no existe)` }]
      : lista;
  });
  protected readonly cantidadOk = computed(() => cantidadValida(this.cantidad()));
  protected readonly eficienciaOk = computed(
    () => this.d.servicio || eficienciaValida(this.eficiencia()),
  );
  protected readonly posicionOk = computed(
    () => !this.d.linea || /^[1-9]\d{0,6}$/.test(this.posicion().trim()),
  );
  protected readonly valido = computed(
    () =>
      (!!this.d.linea || this.elegido() !== null) &&
      this.cantidadOk() &&
      this.eficienciaOk() &&
      this.posicionOk(),
  );

  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  protected readonly nombreElegido = (p: ProductoElegible | string | null): string =>
    typeof p === 'string' ? p : p ? `${p.ref} · ${p.nombre ?? ''}` : '';

  protected productoLinea(l: LineaListaMateriales): string {
    return textoProducto(l.refProducto, l.nombreProducto, l.idProducto);
  }

  protected buscarProductos(texto: string | ProductoElegible): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    this.elegido.set(null);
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
      const r = await this.api.productos({
        texto: texto.trim(),
        tipo: this.d.servicio ? 1 : 0,
        idLista: this.d.lista.id,
      });
      if (numero === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    } finally {
      if (numero === this.peticion) this.buscando.set(false);
    }
  }

  /** Producto elegido: su unidad y, en servicios, su puesto por defecto (bom_card addline). */
  protected elegir(e: MatAutocompleteSelectedEvent): void {
    const p = e.option.value as ProductoElegible;
    this.elegido.set(p);
    this.idSublista.set(null);
    this.idUnidad.set(p.idUnidad);
    const puestoActivo = this.d.opciones.puestos.some((x) => x.id === p.idPuesto);
    this.idPuesto.set(this.d.servicio && puestoActivo ? p.idPuesto : null);
  }

  protected async guardar(): Promise<void> {
    if (!this.valido()) return;
    this.ocupado.set(true);
    this.error.set(null);
    const dec = (s: string) => s.trim().replace(',', '.');
    try {
      const l = this.d.linea;
      const servicio = this.d.servicio && this.d.opciones.puestosActivos;
      const ficha = l
        ? await this.api.editarLinea(this.d.lista.id, l.id, {
            cantidad: dec(this.cantidad()),
            cantidadCongelada: this.congelada(),
            sinMovimientoStock: this.sinStock(),
            ...(this.d.servicio ? {} : { eficiencia: dec(this.eficiencia()) }),
            idUnidad: this.idUnidad(),
            ...(servicio ? { idPuesto: this.idPuesto() } : {}),
            posicion: Number(this.posicion().trim()),
          })
        : await this.api.agregarLinea(this.d.lista.id, {
            idProducto: this.elegido()!.id,
            idSublista: this.idSublista(),
            cantidad: dec(this.cantidad()),
            cantidadCongelada: this.congelada(),
            sinMovimientoStock: this.sinStock(),
            eficiencia: this.d.servicio ? null : dec(this.eficiencia()),
            idUnidad: this.idUnidad(),
            ...(servicio ? { idPuesto: this.idPuesto() } : {}),
          });
      this.ref.close(ficha);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
