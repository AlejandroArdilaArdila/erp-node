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
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { ESTADOS_BODEGA } from './grilla-bodegas';
import { type BodegaCorta, type DatosBodega, type FichaBodega, StockApi } from './stock-api';

/**
 * Ficha de bodega (reemplaza product/stock/card.php y almacen_card.php de integros): referencia,
 * ubicación, bodega padre, estado y dirección. No se elimina: se cierra (Dolibarr borraba sus
 * movimientos y existencias). `id` = número o 'nueva'.
 */
@Component({
  selector: 'erp-ficha-bodega',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (aviso(); as a) {
      <p class="aviso" role="status"><mat-icon>info</mat-icon> {{ a }}</p>
    }
    @if (bodega(); as b) {
      <div class="acciones">
        <button mat-stroked-button (click)="verExistencias.emit(b.ref)">
          <mat-icon>inventory_2</mat-icon> Ver existencias
        </button>
      </div>
    }

    <form [formGroup]="form" (ngSubmit)="guardar()" class="formulario">
      <div class="fila">
        <mat-form-field>
          <mat-label>Referencia</mat-label>
          <input matInput formControlName="ref" autocomplete="off" required />
          @if (form.controls.ref.hasError('required')) {
            <mat-error>La referencia es obligatoria</mat-error>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Nombre corto de la ubicación</mat-label>
          <input matInput formControlName="lugar" autocomplete="off" />
        </mat-form-field>
      </div>
      <div class="fila">
        <mat-form-field>
          <mat-label>Bodega padre</mat-label>
          <mat-select formControlName="idPadre">
            <mat-option [value]="null">— Ninguna —</mat-option>
            @for (p of padres(); track p.id) {
              <mat-option [value]="p.id">{{ p.ref }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Estado</mat-label>
          <mat-select formControlName="estado">
            @for (e of estados; track e.valor) {
              <mat-option [value]="e.valor">{{ e.texto }}</mat-option>
            }
          </mat-select>
          <mat-hint>Cerrada: no recibe ventas ni traslados</mat-hint>
        </mat-form-field>
      </div>
      <mat-form-field class="ancho-total">
        <mat-label>Descripción</mat-label>
        <textarea matInput formControlName="descripcion" rows="2"></textarea>
      </mat-form-field>
      <div class="fila">
        <mat-form-field>
          <mat-label>Dirección</mat-label>
          <input matInput formControlName="direccion" autocomplete="off" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Ciudad</mat-label>
          <input matInput formControlName="ciudad" autocomplete="off" />
        </mat-form-field>
      </div>
      <div class="fila">
        <mat-form-field>
          <mat-label>Código postal</mat-label>
          <input matInput formControlName="codigoPostal" autocomplete="off" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Teléfono</mat-label>
          <input matInput formControlName="telefono" autocomplete="off" />
        </mat-form-field>
      </div>
      @if (bodega(); as b) {
        <dl class="info">
          @if (b.centroCostos) {
            <dt>Centro de costos</dt>
            <dd>{{ b.centroCostos }}</dd>
          }
          <dt>Creada</dt>
          <dd>{{ fecha(b.creada) }}</dd>
          <dt>Modificada</dt>
          <dd>{{ fecha(b.modificada) }}</dd>
        </dl>
      }
      @if (puedeEditar()) {
        <div class="pie">
          @if (!esNueva()) {
            <button
              mat-button
              type="button"
              (click)="llenar(bodega())"
              [disabled]="!form.dirty || ocupado()"
            >
              Descartar cambios
            </button>
          }
          <button
            mat-flat-button
            type="submit"
            [disabled]="form.invalid || (!esNueva() && !form.dirty) || ocupado()"
          >
            <mat-icon>save</mat-icon> {{ esNueva() ? 'Crear bodega' : 'Guardar' }}
          </button>
        </div>
      }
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
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      padding: 0.6rem 0.9rem;
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 12%, transparent);
    }
    .acciones {
      margin-bottom: 1rem;
    }
    .formulario mat-form-field {
      margin-bottom: 0.9rem;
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
    .ancho-total {
      width: 100%;
    }
    .info {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.25rem 1rem;
      margin: 0.5rem 0 0;
      font-size: 0.875rem;
    }
    .info dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .info dd {
      margin: 0;
    }
    .pie {
      position: sticky;
      bottom: -1.5rem;
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      margin-top: 1.5rem;
      padding: 0.75rem 0;
      background: var(--mat-sys-surface);
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
  `,
})
export class FichaBodegaComponente {
  private readonly api = inject(StockApi);
  private readonly sesion = inject(SesionService);
  private readonly aviso$ = inject(MatSnackBar);

  readonly id = input.required<number | 'nueva'>();
  readonly guardada = output<FichaBodega>();
  readonly verExistencias = output<string>();

  protected readonly bodega = signal<FichaBodega | null>(null);
  private readonly todas = signal<BodegaCorta[]>([]);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly aviso = signal<string | null>(null);
  protected readonly esNueva = computed(() => this.id() === 'nueva');
  protected readonly puedeEditar = computed(() => this.sesion.tiene('stock.creer'));
  protected readonly estados = [1, 2, 0].map((v) => ({ valor: v, texto: ESTADOS_BODEGA[v] ?? '' }));

  /** Posibles padres: todas menos ella misma y sus hijas (el servidor también lo revisa). */
  protected readonly padres = computed(() => {
    const id = this.id();
    const lista = this.todas();
    if (id === 'nueva') return lista;
    const excluir = new Set<number>([id]);
    for (let cambio = true; cambio;) {
      cambio = false;
      for (const b of lista) {
        if (b.idPadre !== null && excluir.has(b.idPadre) && !excluir.has(b.id)) {
          excluir.add(b.id);
          cambio = true;
        }
      }
    }
    return lista.filter((b) => !excluir.has(b.id));
  });

  protected readonly form = new FormGroup({
    ref: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(255)],
    }),
    lugar: new FormControl('', { nonNullable: true }),
    descripcion: new FormControl('', { nonNullable: true }),
    idPadre: new FormControl<number | null>(null),
    estado: new FormControl<0 | 1 | 2>(1, { nonNullable: true }),
    direccion: new FormControl('', { nonNullable: true }),
    codigoPostal: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(10)],
    }),
    ciudad: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(50)] }),
    telefono: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(30)] }),
  });

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id));
    });
    effect(() => {
      if (this.puedeEditar()) this.form.enable({ emitEvent: false });
      else this.form.disable({ emitEvent: false });
    });
  }

  sucio(): boolean {
    return this.form.dirty;
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a} ${h?.slice(0, 5) ?? ''}`;
  }

  private async cargar(id: number | 'nueva'): Promise<void> {
    this.error.set(null);
    this.aviso.set(null);
    this.cargando.set(true);
    try {
      const [todas, b] = await Promise.all([
        this.api.listaBodegas(),
        id === 'nueva' ? Promise.resolve(null) : this.api.bodega(id),
      ]);
      this.todas.set(todas);
      this.bodega.set(b);
      this.llenar(b);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected llenar(b: FichaBodega | null): void {
    this.form.reset({
      ref: b?.ref ?? '',
      lugar: b?.lugar ?? '',
      descripcion: b?.descripcion ?? '',
      idPadre: b?.idPadre ?? null,
      estado: b?.estado ?? 1,
      direccion: b?.direccion ?? '',
      codigoPostal: b?.codigoPostal ?? '',
      ciudad: b?.ciudad ?? '',
      telefono: b?.telefono ?? '',
    });
    if (!this.puedeEditar()) this.form.disable({ emitEvent: false });
  }

  private datos(): DatosBodega {
    const v = this.form.getRawValue();
    const o = (s: string) => s.trim() || null;
    return {
      ref: v.ref.trim(),
      lugar: o(v.lugar),
      descripcion: o(v.descripcion),
      idPadre: v.idPadre,
      estado: v.estado,
      direccion: o(v.direccion),
      codigoPostal: o(v.codigoPostal),
      ciudad: o(v.ciudad),
      telefono: o(v.telefono),
    };
  }

  protected async guardar(): Promise<void> {
    if (this.form.invalid) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const id = this.id();
      const b =
        id === 'nueva'
          ? await this.api.crearBodega(this.datos())
          : await this.api.actualizarBodega(id, this.datos());
      this.bodega.set(b);
      this.llenar(b);
      this.aviso.set(b.aviso ?? null);
      this.aviso$.open(
        id === 'nueva' ? `Bodega ${b.ref} creada.` : 'Cambios guardados.',
        'Cerrar',
        {
          duration: 3000,
        },
      );
      this.guardada.emit(b);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
