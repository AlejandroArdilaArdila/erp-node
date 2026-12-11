import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  MatAutocompleteModule,
  type MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type FichaOrdenFabricacion,
  type LineaOrden,
  type OpcionesOrdenFabricacion,
  OrdenesFabricacionApi,
  type ProductoOrdenElegible,
} from './fabricacion-api';
import { cantidadValida, decimalLimpio as limpio, textoProducto } from './textos-lista-materiales';

export interface DatosDialogoLineaOrden {
  orden: FichaOrdenFabricacion;
  /** A consumir o a producir. */
  rol: 'toconsume' | 'toproduce';
  opciones: OpcionesOrdenFabricacion;
  /** Línea a editar; sin ella, línea nueva (libre). */
  linea?: LineaOrden;
  /** Orden validada o en curso (pestaña Producción): agrega con la ruta de producción. */
  enProduccion?: boolean;
}

/**
 * Agregar o editar una línea de la orden en borrador (formularios de línea de mo_production.php):
 * producto o servicio, cantidad, bodega (solo a producir) y puesto de trabajo (servicios). Un
 * servicio sin cantidad toma su duración. Guarda contra el servidor y se cierra con la ficha.
 */
@Component({
  selector: 'erp-dialogo-linea-orden-fabricacion',
  imports: [
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>
      {{ d.linea ? 'Editar línea' : 'Agregar línea' }}
      {{ d.rol === 'toproduce' ? 'a producir' : 'a consumir' }}
    </h2>
    <mat-dialog-content>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (d.linea; as l) {
        <p class="producto">
          <strong>{{ productoLinea(l) }}</strong>
          @if (l.cantidadCongelada) {
            <small>Cantidad fija: no cambia con la cantidad de la orden</small>
          }
        </p>
      } @else {
        <mat-button-toggle-group
          [ngModel]="tipo()"
          (ngModelChange)="cambiarTipo($event)"
          aria-label="Producto o servicio"
          class="tipo"
        >
          <mat-button-toggle [value]="0">Producto</mat-button-toggle>
          <mat-button-toggle [value]="1">Servicio</mat-button-toggle>
        </mat-button-toggle-group>
        <mat-form-field class="ancho">
          <mat-label>{{ tipo() === 1 ? 'Servicio' : 'Producto' }}</mat-label>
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
        </mat-form-field>
      }

      <mat-form-field class="ancho">
        <mat-label>Cantidad</mat-label>
        <input
          matInput
          inputmode="decimal"
          [ngModel]="cantidad()"
          (ngModelChange)="cantidad.set($event)"
          [required]="!servicio()"
        />
        @if (!d.linea && servicio()) {
          <mat-hint>Vacía: la duración del servicio</mat-hint>
        }
        @if (cantidad().trim() && !cantidadOk()) {
          <mat-error>Número mayor que 0, hasta 8 decimales</mat-error>
        }
      </mat-form-field>
      @if (d.rol === 'toproduce') {
        <mat-form-field class="ancho">
          <mat-label>Bodega</mat-label>
          <mat-select [ngModel]="idBodega()" (ngModelChange)="idBodega.set($event)">
            <mat-option [value]="null">Sin bodega</mat-option>
            @for (b of bodegas(); track b.id) {
              <mat-option [value]="b.id">{{ b.nombre }}{{ b.abierta ? '' : ' (cerrada)' }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      @if (servicio() && d.opciones.puestosActivos) {
        <mat-form-field class="ancho">
          <mat-label>Puesto de trabajo</mat-label>
          <mat-select [ngModel]="idPuesto()" (ngModelChange)="idPuesto.set($event)">
            <mat-option [value]="null">Sin puesto</mat-option>
            @for (p of puestos(); track p.id) {
              <mat-option [value]="p.id">{{ p.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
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
      color: var(--mat-sys-error);
    }
    .ancho {
      width: 100%;
      margin-bottom: 0.75rem;
    }
    .tipo {
      margin-bottom: 1rem;
    }
    .producto {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      margin: 0 0 1rem;
    }
    .producto small {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class DialogoLineaOrdenFabricacion {
  private readonly api = inject(OrdenesFabricacionApi);
  private readonly ref = inject(MatDialogRef<DialogoLineaOrdenFabricacion, FichaOrdenFabricacion>);
  protected readonly d = inject<DatosDialogoLineaOrden>(MAT_DIALOG_DATA);

  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly tipo = signal<0 | 1>(0);
  protected readonly buscar = signal('');
  protected readonly buscando = signal(false);
  protected readonly candidatos = signal<ProductoOrdenElegible[]>([]);
  protected readonly elegido = signal<ProductoOrdenElegible | null>(null);
  protected readonly cantidad = signal(this.d.linea ? limpio(this.d.linea.cantidad) : '');
  protected readonly idBodega = signal<number | null>(
    this.d.linea ? this.d.linea.idBodega : this.d.rol === 'toproduce' ? this.d.orden.idBodega : null,
  );
  protected readonly idPuesto = signal<number | null>(this.d.linea?.idPuesto ?? null);

  protected readonly servicio = computed(() =>
    this.d.linea ? this.d.linea.servicio : this.tipo() === 1,
  );
  protected readonly bodegas = computed(() => {
    const id = this.d.linea?.idBodega;
    const todas = this.d.opciones.bodegas;
    return id && !todas.some((b) => b.id === id)
      ? [...todas, { id, nombre: this.d.linea?.bodega ?? `#${id}`, abierta: false }]
      : todas;
  });
  protected readonly puestos = computed(() => {
    const id = this.d.linea?.idPuesto;
    const todos = this.d.opciones.puestos;
    return id && !todos.some((p) => p.id === id)
      ? [...todos, { id, nombre: this.d.linea?.puesto ?? `#${id}` }]
      : todos;
  });
  protected readonly cantidadOk = computed(() => cantidadValida(this.cantidad()));
  /** Un servicio nuevo puede ir sin cantidad (toma su duración en el servidor). */
  protected readonly valido = computed(() => {
    const vacia = !this.cantidad().trim();
    const cantidadBien = this.cantidadOk() || (vacia && !this.d.linea && this.servicio());
    return (!!this.d.linea || this.elegido() !== null) && cantidadBien;
  });

  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  protected readonly nombreElegido = (p: ProductoOrdenElegible | string | null): string =>
    typeof p === 'string' ? p : p ? `${p.ref} · ${p.nombre ?? ''}` : '';

  protected productoLinea(l: LineaOrden): string {
    return textoProducto(l.refProducto, l.nombreProducto, l.idProducto);
  }

  protected cambiarTipo(t: 0 | 1): void {
    this.tipo.set(t);
    this.elegido.set(null);
    this.candidatos.set([]);
    this.buscar.set('');
  }

  protected buscarProductos(texto: string | ProductoOrdenElegible): void {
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
      const r = await this.api.productos({ texto: texto.trim(), tipo: this.tipo() });
      if (numero === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    } finally {
      if (numero === this.peticion) this.buscando.set(false);
    }
  }

  /** Servicio elegido: su puesto por defecto si está activo (mo_production addline). */
  protected elegir(e: MatAutocompleteSelectedEvent): void {
    const p = e.option.value as ProductoOrdenElegible;
    this.elegido.set(p);
    const activo = this.d.opciones.puestos.some((x) => x.id === p.idPuesto);
    this.idPuesto.set(p.tipo === 1 && activo ? p.idPuesto : null);
  }

  protected async guardar(): Promise<void> {
    if (!this.valido()) return;
    this.ocupado.set(true);
    this.error.set(null);
    const texto = this.cantidad().trim().replace(',', '.');
    const conPuesto = this.servicio() && this.d.opciones.puestosActivos;
    try {
      const l = this.d.linea;
      const nueva = {
        rol: this.d.rol,
        idProducto: this.elegido()!.id,
        ...(texto ? { cantidad: texto } : {}),
        ...(this.d.rol === 'toproduce' ? { idBodega: this.idBodega() } : {}),
        ...(conPuesto ? { idPuesto: this.idPuesto() } : {}),
      };
      const ficha = l
        ? await this.api.editarLinea(this.d.orden.id, l.id, {
            cantidad: texto,
            ...(this.d.rol === 'toproduce' ? { idBodega: this.idBodega() } : {}),
            ...(conPuesto ? { idPuesto: this.idPuesto() } : {}),
          })
        : this.d.enProduccion
          ? await this.api.agregarLineaProduccion(this.d.orden.id, nueva)
          : await this.api.agregarLinea(this.d.orden.id, nueva);
      this.ref.close(ficha);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
