import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { fechaHora } from './pestanas-usuario';
import { type DatosTerminal, TerminalApi, type VistaTerminal } from './usuarios-api';

/**
 * Pestaña Terminal POS (integrospos/backend/terminal/fiche.php): la caja del usuario en el POS
 * (nombre, bodega, resoluciones DIAN y datáfono). Crear, guardar, marcar en uso o liberar y
 * eliminar. Cada cambio llega a los POS por el WSS (lo hace la API).
 */
@Component({
  selector: 'erp-terminal-usuario',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (vista(); as v) {
      @if (v.modo !== 'simple') {
        <p class="aviso">
          <mat-icon>info</mat-icon>
          Con {{ v.modo === 'sucursales' ? 'sucursales' : 'selección de caja' }} activas, la
          terminal se configura en el ERP actual.
        </p>
      } @else {
        <div class="encabezado">
          <span class="codigo">{{ v.terminal?.codigo ?? v.codigoSugerido }}</span>
          @if (v.terminal; as t) {
            <span class="estado" [class.en-uso]="t.enUso">
              <mat-icon>{{ t.enUso ? 'lock' : 'check_circle' }}</mat-icon>
              {{ t.enUso ? 'En uso' : 'Disponible' }}
            </span>
            <span class="fechas">Modificada {{ fecha(t.modificada) }}</span>
          } @else {
            <span class="fechas">Sin terminal: se creará con este código.</span>
          }
        </div>
        @if (v.terminal?.enUso) {
          <p class="aviso">
            <mat-icon>lock</mat-icon> La terminal está en uso. Desbloquéela para modificarla o
            eliminarla.
          </p>
        }

        <form [formGroup]="form" (ngSubmit)="guardar()">
          <h3>Terminal</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Nombre</mat-label>
              <input matInput formControlName="nombre" maxlength="30" required />
              <mat-hint align="end">{{ form.controls.nombre.value.length }}/30</mat-hint>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Bodega por defecto</mat-label>
              <mat-select formControlName="idBodega" [required]="v.bodegaObligatoria">
                @if (!v.bodegaObligatoria) {
                  <mat-option [value]="null">Ninguna</mat-option>
                }
                @for (b of v.catalogo.bodegas; track b.id) {
                  <mat-option [value]="b.id">{{ b.texto }}</mat-option>
                }
              </mat-select>
              @if (form.controls.idBodega.hasError('required')) {
                <mat-error>Obligatoria</mat-error>
              }
            </mat-form-field>
          </div>

          <h3>Resoluciones de facturación electrónica</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Resolución factura</mat-label>
              <mat-select formControlName="idResolucionFactura">
                <mat-option [value]="null">Sin resolución</mat-option>
                @for (r of v.catalogo.resolucionesFactura; track r.id) {
                  <mat-option [value]="r.id">{{ r.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Resolución POS</mat-label>
              <mat-select formControlName="idResolucionPos">
                <mat-option [value]="null">Sin resolución</mat-option>
                @for (r of v.catalogo.resolucionesPos; track r.id) {
                  <mat-option [value]="r.id">{{ r.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Resolución borrador</mat-label>
              <mat-select formControlName="idResolucionBorrador">
                <mat-option [value]="null">Sin resolución</mat-option>
                @for (r of v.catalogo.resolucionesBorrador; track r.id) {
                  <mat-option [value]="r.id">{{ r.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          </div>

          <h3>Datáfono</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Código de terminal</mat-label>
              <input matInput formControlName="datafonoCodigoTerminal" maxlength="30" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>ID cajero</mat-label>
              <input matInput formControlName="datafonoIdCajero" maxlength="30" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Número de caja</mat-label>
              <input matInput formControlName="datafonoNumeroCaja" maxlength="10" />
            </mat-form-field>
          </div>

          <div class="pie">
            @if (v.terminal; as t) {
              @if (t.enUso) {
                <button
                  mat-stroked-button
                  type="button"
                  (click)="cambiarUso(false)"
                  [disabled]="ocupado()"
                >
                  <mat-icon>lock_open</mat-icon> Desbloquear
                </button>
              } @else {
                <button
                  mat-button
                  type="button"
                  class="peligro"
                  (click)="eliminar()"
                  [disabled]="ocupado()"
                >
                  <mat-icon>delete</mat-icon> Eliminar
                </button>
                <button
                  mat-stroked-button
                  type="button"
                  (click)="cambiarUso(true)"
                  [disabled]="ocupado()"
                  matTooltip="Marcarla en uso: nadie más puede modificarla"
                >
                  <mat-icon>lock</mat-icon> Bloquear
                </button>
              }
            }
            <span class="espacio"></span>
            @if (!v.terminal?.enUso) {
              <button
                mat-flat-button
                type="submit"
                [disabled]="form.invalid || (!!v.terminal && !form.dirty) || ocupado()"
              >
                <mat-icon>{{ v.terminal ? 'save' : 'add' }}</mat-icon>
                {{ v.terminal ? 'Guardar' : 'Crear terminal' }}
              </button>
            }
          </div>
        </form>
      }
    }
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
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      padding: 0.6rem 0.9rem;
      border-radius: var(--mat-sys-corner-medium);
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .encabezado {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
      margin-bottom: 0.75rem;
    }
    .codigo {
      font-family: ui-monospace, 'SFMono-Regular', Consolas, monospace;
      font-weight: 700;
      padding: 0.25rem 0.6rem;
      border-radius: 6px;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .estado {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.1rem 0.55rem;
      border-radius: 1rem;
      font-size: 0.8rem;
      font-weight: 600;
      color: #1b7f3b;
      background: color-mix(in srgb, #1b7f3b 12%, transparent);
    }
    .estado.en-uso {
      color: #9a6200;
      background: color-mix(in srgb, #9a6200 13%, transparent);
    }
    .estado mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .fechas {
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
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
      flex: 1 1 13rem;
    }
    .pie {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
      margin-top: 1rem;
      padding-top: 0.75rem;
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    .espacio {
      flex: 1;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
  `,
})
export class TerminalUsuarioComponente {
  private readonly api = inject(TerminalApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  readonly idUsuario = input.required<number>();

  protected readonly vista = signal<VistaTerminal | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly fecha = fechaHora;
  private readonly enUso = computed(() => !!this.vista()?.terminal?.enUso);

  protected readonly form = new FormGroup({
    nombre: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(30)],
    }),
    idBodega: new FormControl<number | null>(null),
    idResolucionFactura: new FormControl<number | null>(null),
    idResolucionPos: new FormControl<number | null>(null),
    idResolucionBorrador: new FormControl<number | null>(null),
    datafonoCodigoTerminal: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(30)],
    }),
    datafonoIdCajero: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(30)],
    }),
    datafonoNumeroCaja: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(10)],
    }),
  });

  constructor() {
    effect(() => {
      const id = this.idUsuario();
      untracked(() => void this.ejecutar(() => this.api.consultar(id)));
    });
    // En uso: solo lectura (integrospos deshabilita el formulario).
    effect(() => {
      if (this.enUso()) this.form.disable({ emitEvent: false });
      else this.form.enable({ emitEvent: false });
    });
  }

  private llenar(v: VistaTerminal): void {
    const t = v.terminal;
    const bodega =
      v.bodegaObligatoria && !t ? (v.catalogo.bodegas[0]?.id ?? null) : (t?.idBodega ?? null);
    this.form.reset({
      nombre: t?.nombre ?? v.nombreSugerido,
      idBodega: bodega,
      idResolucionFactura: t?.idResolucionFactura ?? null,
      idResolucionPos: t?.idResolucionPos ?? null,
      idResolucionBorrador: t?.idResolucionBorrador ?? null,
      datafonoCodigoTerminal: t?.datafonoCodigoTerminal ?? '',
      datafonoIdCajero: t?.datafonoIdCajero ?? '',
      datafonoNumeroCaja: t?.datafonoNumeroCaja ?? '',
    });
    const c = this.form.controls.idBodega;
    c.setValidators(v.bodegaObligatoria ? [Validators.required] : []);
    c.updateValueAndValidity({ emitEvent: false });
  }

  protected async guardar(): Promise<void> {
    if (this.form.invalid) return;
    const v = this.form.getRawValue();
    const o = (s: string) => (s.trim() ? s.trim() : null);
    const datos: DatosTerminal = {
      nombre: v.nombre.trim(),
      idBodega: v.idBodega,
      idResolucionFactura: v.idResolucionFactura,
      idResolucionPos: v.idResolucionPos,
      idResolucionBorrador: v.idResolucionBorrador,
      datafonoCodigoTerminal: o(v.datafonoCodigoTerminal),
      datafonoIdCajero: o(v.datafonoIdCajero),
      datafonoNumeroCaja: o(v.datafonoNumeroCaja),
    };
    const nueva = !this.vista()?.terminal;
    await this.ejecutar(() => this.api.guardar(this.idUsuario(), datos));
    if (!this.error()) {
      this.aviso.open(nueva ? 'Terminal creada.' : 'Terminal guardada.', 'Cerrar', {
        duration: 3000,
      });
    }
  }

  protected async cambiarUso(enUso: boolean): Promise<void> {
    await this.ejecutar(() => this.api.cambiarUso(this.idUsuario(), enUso));
  }

  protected async eliminar(): Promise<void> {
    const t = this.vista()?.terminal;
    if (!t) return;
    const ok = await confirmar(this.dialogo, {
      titulo: `Eliminar la terminal ${t.codigo}`,
      mensaje:
        'El usuario no podrá vender en el POS hasta que se le cree otra terminal. Solo se puede eliminar si no tiene tickets, facturas, cierres ni movimientos.',
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutar(() => this.api.eliminar(this.idUsuario()));
    if (!this.error()) this.aviso.open('Terminal eliminada.', 'Cerrar', { duration: 3000 });
  }

  private async ejecutar(trabajo: () => Promise<VistaTerminal>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const v = await trabajo();
      this.vista.set(v);
      this.llenar(v);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
