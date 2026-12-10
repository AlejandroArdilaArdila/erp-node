import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDialog } from '@angular/material/dialog';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type DatosPromocion,
  type FichaPromocion,
  type OpcionesFormularioPromocion,
  PromocionesApi,
  TIPOS_PROMOCION,
} from './promociones-api';

/** 'YYYY-MM-DD HH:mm' ↔ valor de <input type="datetime-local">. */
const aLocal = (f: string | null) => (f ? f.slice(0, 16).replace(' ', 'T') : '');
const deLocal = (f: string) => f.replace('T', ' ').slice(0, 16);
const texto = (v: string | null | undefined) => (v ?? '').trim();
/** Decimal escrito con coma o punto → texto con punto (null si vacío). */
const decimal = (v: string | null | undefined) => {
  const t = texto(v).replace(/\s/g, '');
  if (!t) return null;
  // "30.000,5" (es-CO) → "30000.5"; "12.5" o "12,5" → "12.5".
  return t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
};
const enteroONull = (v: string | number | null | undefined) => {
  const t = texto(v === null || v === undefined ? '' : String(v));
  return t === '' ? null : Number(t);
};

/**
 * Paso 1 del asistente de integros (parámetros): crear una promoción nueva o editar la de `promocion`
 * (si no está activa). Las reglas y los mensajes los pone la API (savePromotion de integros); aquí
 * se muestran solo los campos que aplican al tipo elegido.
 */
@Component({
  selector: 'erp-formulario-promocion',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <form [formGroup]="form" (ngSubmit)="guardar()">
      @if (!promocion() && opciones()?.siguienteCodigo; as codigo) {
        <p class="nota">
          Código: <strong>{{ codigo }}</strong> (se asigna al crear). La promoción queda en edición:
          después agregue clientes y productos en el ERP clásico y lánce­la desde aquí.
        </p>
      }
      <h3>Promoción</h3>
      <div class="fila">
        <mat-form-field class="ancho">
          <mat-label>Descripción</mat-label>
          <input matInput formControlName="descripcion" maxlength="255" required />
        </mat-form-field>
      </div>
      <div class="fila">
        <mat-form-field>
          <mat-label>Tipo de promoción</mat-label>
          <mat-select formControlName="tipo">
            @for (t of tipos; track t.valor) {
              <mat-option [value]="t.valor">{{ t.texto }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Prioridad</mat-label>
          <mat-select formControlName="prioridad">
            @for (n of [1, 2, 3, 4, 5]; track n) {
              <mat-option [value]="n">{{ n }}{{ n === 1 ? ' (la más alta)' : '' }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </div>
      <div class="fila">
        <mat-form-field>
          <mat-label>Inicio</mat-label>
          <input matInput type="datetime-local" formControlName="inicio" required />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fin</mat-label>
          <input matInput type="datetime-local" formControlName="fin" required />
        </mat-form-field>
      </div>

      <h3>Descuento</h3>
      @switch (tipo()) {
        @case (1) {
          <mat-button-toggle-group formControlName="tipoDescuento" aria-label="Tipo de descuento">
            <mat-button-toggle [value]="1">Porcentaje</mat-button-toggle>
            <mat-button-toggle [value]="3">Monto fijo</mat-button-toggle>
            <mat-button-toggle [value]="4">Monto variable</mat-button-toggle>
          </mat-button-toggle-group>
          @if (tipoDescuento() === 4) {
            <p class="nota">El descuento se escribe por producto (paso 4).</p>
          } @else {
            <div class="fila">
              <mat-form-field>
                <mat-label>{{ tipoDescuento() === 3 ? 'Monto ($)' : 'Porcentaje (%)' }}</mat-label>
                <input matInput formControlName="descuento" inputmode="decimal" />
              </mat-form-field>
            </div>
          }
        }
        @case (2) {
          <p class="nota">Siguiente unidad: el beneficio es la unidad gratis (en especie).</p>
          <div class="fila">
            <mat-form-field>
              <mat-label>Cantidad a comprar</mat-label>
              <input matInput type="number" min="1" step="1" formControlName="cantidadCompra" />
            </mat-form-field>
          </div>
        }
        @case (3) {
          <p class="nota">Las cantidades y los regalos se configuran por producto (paso 4).</p>
        }
        @case (4) {
          <mat-button-toggle-group
            formControlName="tipoDescuento"
            aria-label="Tipo de descuento de los productos"
          >
            <mat-button-toggle [value]="1">Porcentaje</mat-button-toggle>
            <mat-button-toggle [value]="3">Monto</mat-button-toggle>
          </mat-button-toggle-group>
          @if (promocion()?.tipo === 4 && cambiaTipoDescuento()) {
            <p class="aviso" role="status">
              <mat-icon>warning</mat-icon> Al guardar se borran los descuentos ya escritos en el
              paso 5 (se conservan los productos y su cantidad máxima).
            </p>
          }
          <p class="nota">Condición mínima: el valor de la compra o la cantidad de productos.</p>
          <div class="fila">
            <mat-form-field>
              <mat-label>Valor mínimo de compra ($)</mat-label>
              <input
                class="moneda"
                matInput
                formControlName="valorMinimoCompra"
                inputmode="decimal"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Cantidad mínima de productos</mat-label>
              <input
                matInput
                type="number"
                min="1"
                step="1"
                formControlName="cantidadMinimaProductos"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Cantidad máxima con descuento</mat-label>
              <input
                matInput
                type="number"
                min="1"
                step="1"
                formControlName="cantidadMaximaProductos"
              />
              <mat-hint>Vacío: sin límite</mat-hint>
            </mat-form-field>
          </div>
          <div class="casillas">
            <mat-checkbox formControlName="soloPromocion">Solo promoción</mat-checkbox>
            <mat-checkbox formControlName="descuentoNoSumaMinimo">
              Productos con descuento no suman al mínimo
            </mat-checkbox>
          </div>
          <div class="fila">
            <mat-form-field class="ancho">
              <mat-label>Mensaje para la tirilla</mat-label>
              <textarea
                matInput
                rows="2"
                maxlength="300"
                formControlName="mensajeTirilla"
              ></textarea>
              <mat-hint>Variables: $_descuento, $_n_productos, $_promocion</mat-hint>
            </mat-form-field>
          </div>
        }
      }
      <div class="casillas">
        <mat-checkbox formControlName="validarCosto">Validar costo</mat-checkbox>
        @if (tipo() !== 3) {
          <mat-checkbox formControlName="descuentoConIva">Descuento con IVA</mat-checkbox>
        }
      </div>

      <h3>Aplica a</h3>
      <div class="fila">
        <mat-form-field>
          <mat-label>Clientes</mat-label>
          <mat-select formControlName="aplicaA">
            <mat-option [value]="1">Todos los clientes</mat-option>
            <mat-option [value]="2">Categoría de clientes</mat-option>
            <mat-option [value]="3">Clientes seleccionados</mat-option>
            <mat-option [value]="4">Clientes con fidelización</mat-option>
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Proveedores</mat-label>
          <mat-select formControlName="proveedores">
            <mat-option [value]="1">Todos los proveedores</mat-option>
            <mat-option [value]="2">Categoría de proveedores</mat-option>
            <mat-option [value]="3">Proveedores seleccionados</mat-option>
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Precios</mat-label>
          <mat-select formControlName="nivelesPrecio" multiple>
            @for (n of opciones()?.nivelesPrecio ?? [1]; track n) {
              <mat-option [value]="n">Precio {{ n }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </div>
      @if (opciones()?.almacenes; as a) {
        @if (a.activo) {
          @if (a.puedeElegir) {
            <div class="fila">
              <mat-form-field class="ancho">
                <mat-label>Almacenes</mat-label>
                <mat-select formControlName="almacenes" multiple>
                  @for (s of a.sucursales; track s.id) {
                    <mat-option [value]="s.id">{{ s.nombre }}</mat-option>
                  }
                </mat-select>
                <mat-hint>Ninguno: todos los almacenes</mat-hint>
              </mat-form-field>
            </div>
          } @else {
            <p class="nota">
              Almacén:
              <strong>{{ a.propia?.nombre ?? 'sin almacén asignado (no puede crear)' }}</strong>
            </p>
          }
        }
      }

      <div class="pie">
        <button mat-button type="button" (click)="cancelar.emit()" [disabled]="ocupado()">
          Cancelar
        </button>
        <button mat-flat-button type="submit" [disabled]="form.invalid || ocupado()">
          <mat-icon>save</mat-icon> {{ promocion() ? 'Guardar' : 'Crear promoción' }}
        </button>
      </div>
    </form>
  `,
  styles: `
    :host {
      display: block;
    }
    .error,
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .nota {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.9rem;
    }
    h3 {
      margin: 1rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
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
    .fila .ancho {
      flex-basis: 100%;
    }
    mat-button-toggle-group {
      margin-bottom: 0.75rem;
    }
    .casillas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1.5rem;
      margin-bottom: 0.5rem;
    }
    .pie {
      position: sticky;
      bottom: 0;
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      padding: 0.75rem 0;
      background: var(--mat-sys-surface);
      border-top: 1px solid var(--mat-sys-outline-variant);
      margin-top: 1rem;
    }
  `,
})
export class FormularioPromocionComponente implements OnInit {
  private readonly api = inject(PromocionesApi);
  private readonly avisos = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  /** La promoción a editar; null = nueva. */
  readonly promocion = input<FichaPromocion | null>(null);
  readonly guardada = output<number>();
  readonly cancelar = output();

  protected readonly tipos = Object.entries(TIPOS_PROMOCION).map(([v, texto]) => ({
    valor: Number(v),
    texto,
  }));
  protected readonly opciones = signal<OpcionesFormularioPromocion | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly form = new FormGroup({
    descripcion: new FormControl('', { nonNullable: true, validators: Validators.required }),
    tipo: new FormControl(1, { nonNullable: true }),
    prioridad: new FormControl(1, { nonNullable: true }),
    inicio: new FormControl('', { nonNullable: true, validators: Validators.required }),
    fin: new FormControl('', { nonNullable: true, validators: Validators.required }),
    tipoDescuento: new FormControl<number>(1, { nonNullable: true }),
    descuento: new FormControl<string>('', { nonNullable: true }),
    cantidadCompra: new FormControl<number | null>(null),
    valorMinimoCompra: new FormControl<string>('', { nonNullable: true }),
    cantidadMinimaProductos: new FormControl<number | null>(null),
    cantidadMaximaProductos: new FormControl<number | null>(null),
    soloPromocion: new FormControl(false, { nonNullable: true }),
    descuentoNoSumaMinimo: new FormControl(false, { nonNullable: true }),
    validarCosto: new FormControl(true, { nonNullable: true }),
    descuentoConIva: new FormControl(true, { nonNullable: true }),
    mensajeTirilla: new FormControl<string>('', { nonNullable: true }),
    aplicaA: new FormControl(1, { nonNullable: true }),
    proveedores: new FormControl(1, { nonNullable: true }),
    nivelesPrecio: new FormControl<number[]>([1], { nonNullable: true }),
    almacenes: new FormControl<number[]>([], { nonNullable: true }),
  });
  private readonly valores = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });
  protected readonly tipo = computed(() => this.valores().tipo ?? 1);
  protected readonly tipoDescuento = computed(() => this.valores().tipoDescuento ?? 1);
  /** Tipo 4 que pasa de porcentaje a monto (o al revés). */
  protected readonly cambiaTipoDescuento = computed(() => {
    const p = this.promocion();
    return !!p && (p.tipoDescuento ?? 1) !== this.tipoDescuento();
  });

  ngOnInit(): void {
    const p = this.promocion();
    if (p) {
      this.form.reset({
        descripcion: p.descripcion ?? '',
        tipo: p.tipo,
        prioridad: p.prioridad,
        inicio: aLocal(p.inicio),
        fin: aLocal(p.fin),
        tipoDescuento: p.tipoDescuento === 3 || p.tipoDescuento === 4 ? p.tipoDescuento : 1,
        descuento: p.descuento && Number(p.descuento) ? String(Number(p.descuento)) : '',
        cantidadCompra: p.cantidadCompra,
        valorMinimoCompra:
          p.valorMinimoCompra && Number(p.valorMinimoCompra)
            ? String(Number(p.valorMinimoCompra))
            : '',
        cantidadMinimaProductos: p.cantidadMinimaProductos,
        cantidadMaximaProductos: p.cantidadMaximaProductos,
        soloPromocion: p.soloPromocion,
        descuentoNoSumaMinimo: p.descuentoNoSumaMinimo,
        validarCosto: p.validarCosto,
        descuentoConIva: p.descuentoConIva,
        mensajeTirilla: p.mensajeTirilla ?? '',
        aplicaA: p.clientes || 1,
        proveedores: p.proveedores || 1,
        nivelesPrecio: p.nivelesPrecio.length ? p.nivelesPrecio : [1],
        almacenes: p.almacenesElegidos.map((a) => a.id),
      });
    }
    this.ocupado.set(true);
    this.api
      .opciones()
      .then((o) => {
        this.opciones.set(o);
        // Nueva: todos los niveles de precio por defecto (como integros).
        if (!p) this.form.controls.nivelesPrecio.setValue(o.nivelesPrecio);
      })
      .catch((e: unknown) => this.error.set(mensajeDeError(e)))
      .finally(() => this.ocupado.set(false));
  }

  private datos(): DatosPromocion {
    const v = this.form.getRawValue();
    return {
      descripcion: v.descripcion,
      tipo: v.tipo,
      prioridad: v.prioridad,
      inicio: deLocal(v.inicio),
      fin: deLocal(v.fin),
      aplicaA: v.aplicaA,
      proveedores: v.proveedores,
      tipoDescuento: v.tipo === 1 || v.tipo === 4 ? v.tipoDescuento : null,
      descuento: v.tipo === 1 && v.tipoDescuento !== 4 ? decimal(v.descuento) : null,
      cantidadCompra: v.tipo === 2 ? enteroONull(v.cantidadCompra) : null,
      valorMinimoCompra: v.tipo === 4 ? decimal(v.valorMinimoCompra) : null,
      cantidadMinimaProductos: v.tipo === 4 ? enteroONull(v.cantidadMinimaProductos) : null,
      cantidadMaximaProductos: v.tipo === 4 ? enteroONull(v.cantidadMaximaProductos) : null,
      soloPromocion: v.tipo === 4 && v.soloPromocion,
      descuentoNoSumaMinimo: v.tipo === 4 && v.descuentoNoSumaMinimo,
      validarCosto: v.validarCosto,
      descuentoConIva: v.descuentoConIva,
      nivelesPrecio: v.nivelesPrecio,
      mensajeTirilla: v.tipo === 4 ? texto(v.mensajeTirilla) || null : null,
      almacenes: v.almacenes,
    };
  }

  protected async guardar(): Promise<void> {
    const p = this.promocion();
    if (p && p.tipo === 4 && this.tipo() === 4 && this.cambiaTipoDescuento()) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Cambio de tipo de descuento',
        mensaje:
          'Se borrarán los descuentos ya escritos en el paso 5 para escribirlos de nuevo. Los productos y su cantidad máxima se conservan.',
        aceptar: 'Guardar',
      });
      if (!ok) return;
    }
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = p ? await this.api.editar(p.id, this.datos()) : await this.api.crear(this.datos());
      this.avisos.open(
        r.sinCambios
          ? 'No hay cambios para guardar.'
          : p
            ? 'Promoción actualizada. Los cambios quedaron en la auditoría.'
            : 'Promoción creada en edición.',
        'Cerrar',
        { duration: 4000 },
      );
      this.guardada.emit(r.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
