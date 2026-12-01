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
import { MatCheckboxModule } from '@angular/material/checkbox';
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
import {
  type DatosUsuario,
  nombreUsuario,
  type UsuarioFicha,
  type UsuarioFila,
  UsuariosApi,
} from './usuarios-api';

/** Mismos caracteres prohibidos en el login que valida la API. */
const LOGIN = /^[^\s,@<>"'`;\\/]+$/;

/** Clave aleatoria de 14 caracteres (sin caracteres que se confundan: 0/O, 1/l/I). */
export function generarClave(): string {
  const letras = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789-_*#';
  const n = new Uint32Array(14);
  crypto.getRandomValues(n);
  return Array.from(n, (v) => letras[v % letras.length]).join('');
}

/**
 * Ficha de un usuario: datos, estado, clave y eliminación. `id` = número para ver/editar o 'nuevo'.
 * Se usa dentro del panel lateral (listado de usuarios) y sola en /v/usuarios/:id (ventana nueva).
 */
@Component({
  selector: 'erp-ficha-usuario',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    @if (esNuevo() || usuario()) {
      @if (usuario(); as u) {
        <div class="resumen">
          <span class="avatar" [class.inactivo]="!u.activo">{{ iniciales(u) }}</span>
          <div class="resumen-texto">
            <strong>{{ nombre(u) }}</strong>
            <span>{{ u.login }}{{ u.cargo ? ' · ' + u.cargo : '' }}</span>
            <span class="chips">
              <span class="chip" [class.activo]="u.activo">
                <mat-icon>{{ u.activo ? 'check_circle' : 'block' }}</mat-icon>
                {{ u.activo ? 'Activo' : 'Inactivo' }}
              </span>
              @if (u.admin) {
                <span class="chip admin"
                  ><mat-icon>admin_panel_settings</mat-icon> Administrador</span
                >
              }
            </span>
          </div>
        </div>
        <div class="acciones">
          @if (puedeEditar()) {
            <button mat-stroked-button (click)="alternarEstado(u)" [disabled]="ocupado()">
              <mat-icon>{{ u.activo ? 'block' : 'check_circle' }}</mat-icon>
              {{ u.activo ? 'Desactivar' : 'Activar' }}
            </button>
          }
          @if (puedeClave(u)) {
            <button
              mat-stroked-button
              (click)="mostrarClave.set(!mostrarClave())"
              [disabled]="ocupado()"
            >
              <mat-icon>key</mat-icon> Cambiar clave
            </button>
          }
          @if (puedeEliminar()) {
            <button mat-stroked-button class="peligro" (click)="eliminar(u)" [disabled]="ocupado()">
              <mat-icon>delete</mat-icon> Eliminar
            </button>
          }
        </div>
        @if (mostrarClave()) {
          <form class="clave" [formGroup]="formClave" (ngSubmit)="guardarClave(u)">
            <mat-form-field>
              <mat-label>Clave nueva</mat-label>
              <input
                matInput
                formControlName="clave"
                [type]="verClave() ? 'text' : 'password'"
                autocomplete="new-password"
              />
              <button
                mat-icon-button
                matSuffix
                type="button"
                (click)="verClave.set(!verClave())"
                [attr.aria-label]="verClave() ? 'Ocultar clave' : 'Ver clave'"
              >
                <mat-icon>{{ verClave() ? 'visibility_off' : 'visibility' }}</mat-icon>
              </button>
              <mat-hint
                >Mínimo 8 caracteres.
                {{ u.id === idPropio() ? '' : 'Se cerrarán sus sesiones abiertas.' }}</mat-hint
              >
            </mat-form-field>
            <button mat-button type="button" (click)="generar(formClave.controls.clave)">
              <mat-icon>casino</mat-icon> Generar
            </button>
            <button mat-flat-button type="submit" [disabled]="formClave.invalid || ocupado()">
              Guardar clave
            </button>
          </form>
        }
      }

      <form [formGroup]="form" (ngSubmit)="guardar()" class="formulario">
        <fieldset>
          <h3>Identificación</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Usuario (login)</mat-label>
              <input matInput formControlName="login" autocomplete="off" required />
              @if (form.controls.login.hasError('pattern')) {
                <mat-error>Sin espacios ni , &#64; &lt; &gt; " ' ; \\ /</mat-error>
              } @else if (form.controls.login.hasError('required')) {
                <mat-error>Obligatorio</mat-error>
              }
            </mat-form-field>
          </div>
          <div class="fila">
            <mat-form-field>
              <mat-label>Nombre</mat-label>
              <input matInput formControlName="nombre" autocomplete="off" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Apellido</mat-label>
              <input matInput formControlName="apellido" autocomplete="off" />
            </mat-form-field>
          </div>

          <h3>Contacto</h3>
          <div class="fila">
            <mat-form-field class="ancho">
              <mat-label>Correo</mat-label>
              <input matInput type="email" formControlName="correo" autocomplete="off" />
              @if (form.controls.correo.hasError('email')) {
                <mat-error>Correo inválido</mat-error>
              }
            </mat-form-field>
          </div>
          <div class="fila">
            <mat-form-field>
              <mat-label>Teléfono</mat-label>
              <input matInput formControlName="telefono" autocomplete="off" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Móvil</mat-label>
              <input matInput formControlName="movil" autocomplete="off" />
            </mat-form-field>
          </div>

          <h3>Trabajo</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Cargo</mat-label>
              <input matInput formControlName="cargo" autocomplete="off" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Supervisor</mat-label>
              <mat-select formControlName="idSupervisor">
                <mat-option [value]="null">Sin supervisor</mat-option>
                @for (s of supervisores(); track s.id) {
                  <mat-option [value]="s.id">{{ nombre(s) }} ({{ s.login }})</mat-option>
                }
              </mat-select>
            </mat-form-field>
          </div>
          <div class="casillas">
            <mat-checkbox formControlName="empleado">Es empleado</mat-checkbox>
            <mat-checkbox
              formControlName="admin"
              [matTooltip]="soyAdmin() ? '' : 'Solo un administrador puede dar o quitar este rol'"
            >
              Administrador (acceso total)
            </mat-checkbox>
          </div>

          @if (esNuevo()) {
            <h3>Clave</h3>
            <div class="fila clave-nueva">
              <mat-form-field class="ancho">
                <mat-label>Clave</mat-label>
                <input
                  matInput
                  [formControl]="claveNueva"
                  [type]="verClave() ? 'text' : 'password'"
                  autocomplete="new-password"
                  required
                />
                <button
                  mat-icon-button
                  matSuffix
                  type="button"
                  (click)="verClave.set(!verClave())"
                  [attr.aria-label]="verClave() ? 'Ocultar clave' : 'Ver clave'"
                >
                  <mat-icon>{{ verClave() ? 'visibility_off' : 'visibility' }}</mat-icon>
                </button>
                <mat-hint
                  >Mínimo 8 caracteres. Compártala con el usuario por un medio seguro.</mat-hint
                >
              </mat-form-field>
              <button mat-button type="button" (click)="generar(claveNueva)">
                <mat-icon>casino</mat-icon> Generar
              </button>
            </div>
          }
        </fieldset>

        @if (usuario(); as u) {
          <h3>Información</h3>
          <dl class="info">
            <dt>Creado</dt>
            <dd>{{ fecha(u.creado) }}</dd>
            <dt>Modificado</dt>
            <dd>{{ fecha(u.modificado) }}</dd>
            <dt>Último ingreso</dt>
            <dd>{{ fecha(u.ultimoIngreso) }}</dd>
            <dt>Último cambio de clave</dt>
            <dd>{{ fecha(u.ultimoCambioClave) }}</dd>
            <dt>Grupos</dt>
            <dd>{{ u.grupos.length ? u.grupos.join(', ') : 'Ninguno' }}</dd>
          </dl>
        }

        @if (puedeEditar()) {
          <div class="pie">
            @if (!esNuevo()) {
              <button
                mat-button
                type="button"
                (click)="descartar()"
                [disabled]="!form.dirty || ocupado()"
              >
                Descartar cambios
              </button>
            }
            <button
              mat-flat-button
              type="submit"
              [disabled]="
                form.invalid ||
                (!esNuevo() && !form.dirty) ||
                (esNuevo() && claveNueva.invalid) ||
                ocupado()
              "
            >
              <mat-icon>save</mat-icon> {{ esNuevo() ? 'Crear usuario' : 'Guardar' }}
            </button>
          </div>
        }
      </form>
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
    .resumen {
      display: flex;
      align-items: center;
      gap: 1rem;
      margin-bottom: 0.75rem;
    }
    .avatar {
      display: grid;
      place-items: center;
      width: 3.25rem;
      height: 3.25rem;
      border-radius: 50%;
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
      font: var(--mat-sys-title-medium);
      flex: none;
    }
    .avatar.inactivo {
      background: var(--mat-sys-surface-container-highest);
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen-texto {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      min-width: 0;
    }
    .resumen-texto > span {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.9rem;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
      margin-top: 0.2rem;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.1rem 0.55rem;
      border-radius: 1rem;
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container-high);
    }
    .chip mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .chip.activo {
      color: #1b7f3b;
      background: color-mix(in srgb, #1b7f3b 12%, transparent);
    }
    .chip.admin {
      color: #6a4ce2;
      background: color-mix(in srgb, #6a4ce2 12%, transparent);
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-bottom: 1rem;
    }
    button.peligro {
      color: var(--mat-sys-error);
    }
    .clave {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0.5rem;
      padding: 0.75rem 1rem 0.25rem;
      margin-bottom: 1rem;
      border-radius: var(--mat-sys-corner-medium);
      background: var(--mat-sys-surface-container-low);
    }
    .clave mat-form-field {
      flex: 1;
      min-width: 14rem;
    }
    fieldset {
      border: 0;
      margin: 0;
      padding: 0;
      min-width: 0;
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
    .clave-nueva {
      align-items: baseline;
    }
    .clave-nueva .ancho {
      flex: 1 1 16rem;
    }
    .casillas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1.5rem;
    }
    .info {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.35rem 1rem;
      margin: 0;
      font-size: 0.9rem;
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
export class FichaUsuario {
  private readonly api = inject(UsuariosApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  /** Número del usuario o 'nuevo'. */
  readonly id = input.required<number | 'nuevo'>();
  /** Se guardó o cambió de estado (para refrescar el listado). */
  readonly cambiado = output<UsuarioFicha>();
  readonly creado = output<UsuarioFicha>();
  readonly eliminado = output<number>();

  protected readonly usuario = signal<UsuarioFicha | null>(null);
  protected readonly todos = signal<UsuarioFila[]>([]);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly mostrarClave = signal(false);
  protected readonly verClave = signal(false);

  protected readonly esNuevo = computed(() => this.id() === 'nuevo');
  protected readonly soyAdmin = computed(() => this.sesion.usuario()?.admin ?? false);
  protected readonly idPropio = computed(() => this.sesion.usuario()?.id ?? 0);
  protected readonly supervisores = computed(() =>
    this.todos().filter((u) => u.activo && u.id !== this.id()),
  );
  /** Editar: permiso de crear usuarios, y si el usuario es administrador, ser administrador. */
  protected readonly puedeEditar = computed(
    () => this.sesion.tiene('user.user.creer') && (!this.usuario()?.admin || this.soyAdmin()),
  );
  protected readonly puedeEliminar = computed(
    () =>
      this.sesion.tiene('user.user.supprimer') &&
      this.usuario()?.id !== this.idPropio() &&
      (!this.usuario()?.admin || this.soyAdmin()),
  );

  protected readonly form = new FormGroup({
    login: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(50), Validators.pattern(LOGIN)],
    }),
    nombre: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(50)] }),
    apellido: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(50)] }),
    correo: new FormControl('', {
      nonNullable: true,
      validators: [Validators.email, Validators.maxLength(255)],
    }),
    telefono: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(20)] }),
    movil: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(20)] }),
    cargo: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(128)] }),
    idSupervisor: new FormControl<number | null>(null),
    empleado: new FormControl(true, { nonNullable: true }),
    admin: new FormControl(false, { nonNullable: true }),
  });
  protected readonly claveNueva = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.minLength(8)],
  });
  protected readonly formClave = new FormGroup({
    clave: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(8)],
    }),
  });

  protected readonly nombre = nombreUsuario;

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id));
    });
    // Sin permiso, todo de solo lectura; el rol de administrador solo lo da o quita un administrador.
    effect(() => {
      if (this.puedeEditar()) this.form.enable({ emitEvent: false });
      else this.form.disable({ emitEvent: false });
      if (!this.soyAdmin()) this.form.controls.admin.disable({ emitEvent: false });
    });
  }

  /** Hay cambios sin guardar (para preguntar antes de cerrar el panel). */
  sucio(): boolean {
    return this.form.dirty || (this.esNuevo() && this.claveNueva.dirty);
  }

  protected iniciales(u: UsuarioFila): string {
    return nombreUsuario(u)
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p.charAt(0).toUpperCase())
      .join('');
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a}${h ? ` ${h.slice(0, 5)}` : ''}`;
  }

  protected puedeClave(u: UsuarioFicha): boolean {
    if (u.id === this.idPropio()) return true;
    return this.sesion.tiene('user.user.password') && (!u.admin || this.soyAdmin());
  }

  protected generar(control: FormControl<string>): void {
    control.setValue(generarClave());
    control.markAsDirty();
    this.verClave.set(true);
  }

  private async cargar(id: number | 'nuevo'): Promise<void> {
    this.error.set(null);
    this.mostrarClave.set(false);
    this.cargando.set(true);
    try {
      const [todos, ficha] = await Promise.all([
        this.api.listar(),
        id === 'nuevo' ? Promise.resolve(null) : this.api.ficha(id),
      ]);
      this.todos.set(todos);
      this.usuario.set(ficha);
      this.llenar(ficha);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  private llenar(u: UsuarioFicha | null): void {
    this.form.reset({
      login: u?.login ?? '',
      nombre: u?.nombre ?? '',
      apellido: u?.apellido ?? '',
      correo: u?.correo ?? '',
      telefono: u?.telefono ?? '',
      movil: u?.movil ?? '',
      cargo: u?.cargo ?? '',
      idSupervisor: u?.idSupervisor ?? null,
      empleado: u?.empleado ?? true,
      admin: u?.admin ?? false,
    });
    this.claveNueva.reset('');
    this.formClave.reset({ clave: '' });
  }

  protected descartar(): void {
    this.llenar(this.usuario());
  }

  private datos(): DatosUsuario {
    const v = this.form.getRawValue();
    const o = (s: string) => (s.trim() ? s.trim() : null);
    return {
      login: v.login.trim(),
      nombre: o(v.nombre),
      apellido: o(v.apellido),
      correo: o(v.correo),
      telefono: o(v.telefono),
      movil: o(v.movil),
      cargo: o(v.cargo),
      idSupervisor: v.idSupervisor,
      empleado: v.empleado,
      admin: v.admin,
    };
  }

  protected async guardar(): Promise<void> {
    if (this.form.invalid) return;
    await this.ejecutar(async () => {
      const id = this.id();
      if (id === 'nuevo') {
        const u = await this.api.crear({ ...this.datos(), clave: this.claveNueva.value });
        this.form.markAsPristine();
        this.claveNueva.markAsPristine();
        this.aviso.open(`Usuario ${u.login} creado.`, 'Cerrar', { duration: 4000 });
        this.creado.emit(u);
      } else {
        const u = await this.api.actualizar(id, this.datos());
        this.usuario.set(u);
        this.llenar(u);
        this.aviso.open('Cambios guardados.', 'Cerrar', { duration: 3000 });
        this.cambiado.emit(u);
      }
    });
  }

  protected async alternarEstado(u: UsuarioFicha): Promise<void> {
    if (u.activo) {
      const ok = await confirmar(this.dialogo, {
        titulo: `Desactivar a ${nombreUsuario(u)}`,
        mensaje:
          'No podrá entrar al ERP, al POS ni a la aplicación web, y se cerrarán sus sesiones abiertas. Sus registros se conservan y puede volver a activarlo cuando quiera.',
        aceptar: 'Desactivar',
        icono: 'block',
        peligro: true,
      });
      if (!ok) return;
    }
    await this.ejecutar(async () => {
      const nuevo = await this.api.cambiarEstado(u.id, !u.activo);
      this.usuario.set(nuevo);
      this.aviso.open(`Usuario ${nuevo.activo ? 'activado' : 'desactivado'}.`, 'Cerrar', {
        duration: 3000,
      });
      this.cambiado.emit(nuevo);
    });
  }

  protected async guardarClave(u: UsuarioFicha): Promise<void> {
    if (this.formClave.invalid) return;
    await this.ejecutar(async () => {
      await this.api.cambiarClave(u.id, this.formClave.controls.clave.value);
      this.formClave.reset({ clave: '' });
      this.mostrarClave.set(false);
      this.verClave.set(false);
      this.usuario.set(await this.api.ficha(u.id));
      this.aviso.open('Clave cambiada.', 'Cerrar', { duration: 3000 });
    });
  }

  protected async eliminar(u: UsuarioFicha): Promise<void> {
    await this.ejecutar(async () => {
      const revision = await this.api.eliminable(u.id);
      if (!revision.eliminable) {
        const desactivar = await confirmar(this.dialogo, {
          titulo: 'No se puede eliminar',
          mensaje: `${nombreUsuario(u)} no se puede eliminar porque:`,
          detalles: revision.motivos,
          icono: 'info',
          aceptar: u.activo && this.puedeEditar() ? 'Desactivar en su lugar' : 'Entendido',
          cancelar: u.activo && this.puedeEditar() ? 'Cerrar' : null,
        });
        if (desactivar && u.activo && this.puedeEditar()) {
          const nuevo = await this.api.cambiarEstado(u.id, false);
          this.usuario.set(nuevo);
          this.aviso.open('Usuario desactivado.', 'Cerrar', { duration: 3000 });
          this.cambiado.emit(nuevo);
        }
        return;
      }
      const ok = await confirmar(this.dialogo, {
        titulo: `Eliminar a ${nombreUsuario(u)}`,
        mensaje:
          'No tiene registros en el ERP. Se borrarán el usuario, sus permisos, grupos y preferencias. Esta acción no se puede deshacer.',
        aceptar: 'Eliminar',
        icono: 'delete',
        peligro: true,
      });
      if (!ok) return;
      await this.api.eliminar(u.id);
      this.aviso.open(`Usuario ${u.login} eliminado.`, 'Cerrar', { duration: 4000 });
      this.eliminado.emit(u.id);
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
