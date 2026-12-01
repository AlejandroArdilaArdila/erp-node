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
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { type CuentaTercero, type DatosCuenta, TercerosApi } from './terceros-api';

/**
 * Pestaña Métodos de pago del tercero (societe/paymentmodes.php + la grilla de integros): cuentas
 * bancarias con banco ACH y tipo de cuenta. La principal es la que usan los lotes de pago a
 * proveedores. Cambiar exige societe.thirdparty_paymentinformation.write.
 */
@Component({
  selector: 'erp-cuentas-tercero',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatButtonToggleModule,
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

    @if (editando(); as ed) {
      <form [formGroup]="form" (ngSubmit)="guardar()">
        <h3>{{ ed === 'nueva' ? 'Nueva cuenta' : 'Cuenta' }}</h3>
        <div class="fila">
          <mat-form-field>
            <mat-label>Etiqueta</mat-label>
            <input matInput formControlName="etiqueta" maxlength="180" autocomplete="off" />
            <mat-hint>Ej.: Cuenta de pagos</mat-hint>
            @if (form.controls.etiqueta.hasError('required')) {
              <mat-error>Obligatoria</mat-error>
            }
          </mat-form-field>
          <mat-form-field>
            <mat-label>Banco (ACH)</mat-label>
            <mat-select formControlName="idBancoAch">
              <mat-option [value]="null">—</mat-option>
              @for (b of bancos(); track b.id) {
                <mat-option [value]="b.id">{{ b.texto }}</mat-option>
              }
            </mat-select>
            <mat-hint>Necesario para pagarle por lote ACH.</mat-hint>
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-form-field>
            <mat-label>Número de cuenta</mat-label>
            <input matInput formControlName="numero" autocomplete="off" inputmode="numeric" />
            @if (form.controls.numero.invalid) {
              <mat-error>De 4 a 34 dígitos</mat-error>
            }
          </mat-form-field>
          <div class="tipo">
            <mat-button-toggle-group formControlName="tipoCuenta" hideSingleSelectionIndicator>
              <mat-button-toggle value="S">Ahorros</mat-button-toggle>
              <mat-button-toggle value="D">Corriente</mat-button-toggle>
            </mat-button-toggle-group>
          </div>
        </div>
        <div class="fila">
          <mat-form-field>
            <mat-label>Titular</mat-label>
            <input matInput formControlName="titular" maxlength="60" autocomplete="off" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Nombre del banco</mat-label>
            <input matInput formControlName="banco" maxlength="255" autocomplete="off" />
            <mat-hint>Vacío: el del banco ACH.</mat-hint>
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-form-field>
            <mat-label>IBAN</mat-label>
            <input matInput formControlName="iban" maxlength="100" autocomplete="off" />
            <mat-hint>Solo cuentas del exterior.</mat-hint>
          </mat-form-field>
          <mat-form-field>
            <mat-label>BIC / SWIFT</mat-label>
            <input matInput formControlName="bic" maxlength="20" autocomplete="off" />
          </mat-form-field>
        </div>
        <div class="pie">
          <button mat-button type="button" (click)="cerrar()" [disabled]="ocupado()">
            Cancelar
          </button>
          <button
            mat-flat-button
            type="submit"
            [disabled]="form.invalid || (ed !== 'nueva' && !form.dirty) || ocupado()"
          >
            <mat-icon>save</mat-icon> {{ ed === 'nueva' ? 'Agregar cuenta' : 'Guardar' }}
          </button>
        </div>
      </form>
    } @else {
      <div class="barra">
        <span class="tenue">La cuenta principal es la que usan los lotes de pago (ACH).</span>
        <span class="espacio"></span>
        @if (puedeEditar()) {
          <button mat-flat-button (click)="abrir('nueva')">
            <mat-icon>add_card</mat-icon> Agregar cuenta
          </button>
        }
      </div>
      <ul class="lista">
        @for (c of cuentas(); track c.id) {
          <li>
            <mat-icon class="icono">account_balance</mat-icon>
            <div class="texto">
              <strong
                >{{ c.etiqueta }}
                @if (c.principal) {
                  <span class="chip principal">Principal</span>
                }
              </strong>
              <span class="secundario"
                >{{ c.banco ?? 'Sin banco' }} ·
                {{ c.tipoCuenta === 'D' ? 'Corriente' : 'Ahorros' }} · {{ c.numero
                }}{{ c.titular ? ' · ' + c.titular : '' }}</span
              >
              @if (!c.idBancoAch) {
                <span class="alerta"
                  ><mat-icon>warning</mat-icon> Sin banco ACH: no sirve para pagos por lote</span
                >
              }
            </div>
            @if (puedeEditar()) {
              @if (!c.principal) {
                <button
                  mat-icon-button
                  (click)="marcarPrincipal(c)"
                  [disabled]="ocupado()"
                  matTooltip="Marcar como principal"
                  [attr.aria-label]="'Marcar ' + c.etiqueta + ' como principal'"
                >
                  <mat-icon>star_outline</mat-icon>
                </button>
              }
              <button
                mat-icon-button
                (click)="abrir(c)"
                [disabled]="ocupado()"
                matTooltip="Editar"
                [attr.aria-label]="'Editar ' + c.etiqueta"
              >
                <mat-icon>edit</mat-icon>
              </button>
              <button
                mat-icon-button
                (click)="eliminar(c)"
                [disabled]="ocupado()"
                matTooltip="Eliminar"
                [attr.aria-label]="'Eliminar ' + c.etiqueta"
              >
                <mat-icon>delete</mat-icon>
              </button>
            }
          </li>
        } @empty {
          <li class="vacio">Este tercero no tiene cuentas bancarias.</li>
        }
      </ul>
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
    .barra {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
      margin: 0.25rem 0 1rem;
    }
    .espacio {
      flex: 1;
    }
    .tenue,
    .vacio {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.88rem;
    }
    .lista {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .lista li {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.6rem 0;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .lista li:last-child {
      border-bottom: 0;
    }
    .texto {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
    }
    .texto strong {
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
    .secundario {
      font-size: 0.82rem;
      color: var(--mat-sys-on-surface-variant);
      font-variant-numeric: tabular-nums;
    }
    .icono {
      color: var(--mat-sys-on-surface-variant);
      flex: none;
    }
    .chip {
      padding: 0.05rem 0.5rem;
      border-radius: 0;
      font-size: 0.72rem;
      font-weight: 600;
    }
    .chip.principal {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .alerta {
      display: flex;
      align-items: center;
      gap: 0.25rem;
      color: var(--mat-sys-error);
      font-size: 0.78rem;
    }
    .alerta mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    h3 {
      margin: 0.5rem 0 0.5rem;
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
    .tipo {
      flex: 1;
      min-width: 12rem;
      display: flex;
      align-items: flex-start;
      padding-top: 0.5rem;
    }
    .pie {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      margin-top: 1rem;
    }
  `,
})
export class CuentasTercero {
  private readonly api = inject(TercerosApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  readonly idTercero = input.required<number>();

  protected readonly cuentas = signal<CuentaTercero[]>([]);
  protected readonly bancos = signal<Array<{ id: number; codigo: string; texto: string }>>([]);
  protected readonly editando = signal<CuentaTercero | 'nueva' | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly puedeEditar = computed(
    () =>
      this.sesion.usuario()?.admin === true ||
      this.sesion.tiene('societe.thirdparty_paymentinformation.write'),
  );

  protected readonly form = new FormGroup({
    etiqueta: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(180)],
    }),
    banco: new FormControl('', { nonNullable: true }),
    numero: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/^[0-9A-Za-z\s.-]{4,40}$/)],
    }),
    titular: new FormControl('', { nonNullable: true }),
    idBancoAch: new FormControl<number | null>(null),
    tipoCuenta: new FormControl<'S' | 'D'>('S', { nonNullable: true }),
    iban: new FormControl('', { nonNullable: true }),
    bic: new FormControl('', { nonNullable: true }),
  });

  constructor() {
    effect(() => {
      const id = this.idTercero();
      untracked(() => void this.cargar(id));
    });
  }

  /** Hay cambios sin guardar. */
  sucio(): boolean {
    return this.editando() !== null && this.form.dirty;
  }

  protected abrir(c: CuentaTercero | 'nueva'): void {
    const d = c === 'nueva' ? null : c;
    this.form.reset({
      etiqueta: d?.etiqueta ?? '',
      banco: d?.banco ?? '',
      numero: d?.numero ?? '',
      titular: d?.titular ?? '',
      idBancoAch: d?.idBancoAch ?? null,
      tipoCuenta: d?.tipoCuenta ?? 'S',
      iban: d?.iban ?? '',
      bic: d?.bic ?? '',
    });
    this.error.set(null);
    this.editando.set(c);
  }

  protected cerrar(): void {
    this.form.markAsPristine();
    this.editando.set(null);
  }

  private datos(): DatosCuenta {
    const v = this.form.getRawValue();
    const o = (s: string) => (s.trim() ? s.trim() : null);
    return {
      ...v,
      etiqueta: v.etiqueta.trim(),
      banco: o(v.banco),
      numero: v.numero.trim(),
      titular: o(v.titular),
      iban: o(v.iban),
      bic: o(v.bic),
    };
  }

  protected async guardar(): Promise<void> {
    const ed = this.editando();
    if (!ed || this.form.invalid) return;
    await this.ejecutar(async () => {
      const id = this.idTercero();
      this.cuentas.set(
        ed === 'nueva'
          ? await this.api.crearCuenta(id, this.datos())
          : await this.api.actualizarCuenta(id, ed.id, this.datos()),
      );
      this.aviso.open(ed === 'nueva' ? 'Cuenta agregada.' : 'Cambios guardados.', 'Cerrar', {
        duration: 3000,
      });
      this.cerrar();
    });
  }

  protected async marcarPrincipal(c: CuentaTercero): Promise<void> {
    await this.ejecutar(async () => {
      this.cuentas.set(await this.api.marcarCuentaPrincipal(this.idTercero(), c.id));
      this.aviso.open(`${c.etiqueta} es ahora la cuenta principal.`, 'Cerrar', {
        duration: 3000,
      });
    });
  }

  protected async eliminar(c: CuentaTercero): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: `Eliminar la cuenta ${c.etiqueta}`,
      mensaje: c.principal
        ? 'Es la cuenta principal: la siguiente pasará a serlo. Esta acción no se puede deshacer.'
        : 'Esta acción no se puede deshacer.',
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      this.cuentas.set(await this.api.eliminarCuenta(this.idTercero(), c.id));
      this.aviso.open('Cuenta eliminada.', 'Cerrar', { duration: 3000 });
    });
  }

  private async cargar(id: number): Promise<void> {
    await this.ejecutar(async () => {
      const [cuentas, bancos] = await Promise.all([this.api.cuentas(id), this.api.bancosAch()]);
      this.cuentas.set(cuentas);
      this.bancos.set(bancos);
    });
  }

  private async ejecutar(trabajo: () => Promise<void>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await trabajo();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
