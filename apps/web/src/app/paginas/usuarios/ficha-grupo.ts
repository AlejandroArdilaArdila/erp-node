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
  FormControl,
  FormGroup,
  FormsModule,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { EditorPermisos, type FuentePermisos } from './editor-permisos';
import { type FichaGrupo, GruposApi } from './grupos-api';
import { nombreUsuario, type UsuarioFila, UsuariosApi } from './usuarios-api';

/**
 * Ficha de un grupo (user/group/card.php y perms.php de Dolibarr): pestaña Grupo (nombre, nota y
 * miembros) y pestaña Permisos. `id` = número o 'nuevo'.
 */
@Component({
  selector: 'erp-ficha-grupo',
  imports: [
    FormsModule,
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTabsModule,
    MatTooltipModule,
    EditorPermisos,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <mat-tab-group mat-stretch-tabs="false" animationDuration="150ms">
      <mat-tab label="Grupo">
        <form [formGroup]="form" (ngSubmit)="guardar()" class="formulario">
          <mat-form-field class="ancho">
            <mat-label>Nombre</mat-label>
            <input matInput formControlName="nombre" required />
            @if (form.controls.nombre.hasError('required')) {
              <mat-error>Obligatorio</mat-error>
            }
          </mat-form-field>
          <mat-form-field class="ancho">
            <mat-label>Nota</mat-label>
            <textarea matInput rows="3" formControlName="nota"></textarea>
          </mat-form-field>
          @if (puedeEditar()) {
            <div class="pie">
              @if (grupo() && puedeEliminar()) {
                <button
                  mat-button
                  type="button"
                  class="peligro"
                  (click)="eliminar()"
                  [disabled]="ocupado()"
                >
                  <mat-icon>delete</mat-icon> Eliminar grupo
                </button>
              }
              <span class="espacio"></span>
              <button
                mat-flat-button
                type="submit"
                [disabled]="form.invalid || !form.dirty || ocupado()"
              >
                <mat-icon>save</mat-icon> {{ esNuevo() ? 'Crear grupo' : 'Guardar' }}
              </button>
            </div>
          }
        </form>

        @if (grupo(); as g) {
          <h3>Miembros ({{ g.miembrosLista.length }})</h3>
          @if (puedeEditar()) {
            <div class="barra">
              <mat-form-field subscriptSizing="dynamic" class="ancho-select">
                <mat-label>Agregar usuario</mat-label>
                <mat-select [ngModel]="elegido()" (ngModelChange)="elegido.set($event)">
                  @for (u of disponibles(); track u.id) {
                    <mat-option [value]="u.id">{{ nombre(u) }} ({{ u.login }})</mat-option>
                  } @empty {
                    <mat-option disabled>No hay más usuarios</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              <button mat-flat-button (click)="agregar()" [disabled]="!elegido() || ocupado()">
                <mat-icon>person_add</mat-icon> Agregar
              </button>
            </div>
          }
          <ul class="lista">
            @for (m of g.miembrosLista; track m.id) {
              <li>
                <mat-icon class="icono">{{ m.admin ? 'admin_panel_settings' : 'person' }}</mat-icon>
                <div class="texto">
                  <span>{{ m.nombre }}</span>
                  <span class="secundario">{{ m.login }}{{ m.activo ? '' : ' · inactivo' }}</span>
                </div>
                @if (puedeEditar()) {
                  <button
                    mat-icon-button
                    (click)="quitar(m.id)"
                    [disabled]="ocupado()"
                    [attr.aria-label]="'Quitar a ' + m.nombre"
                    matTooltip="Quitar del grupo"
                  >
                    <mat-icon>close</mat-icon>
                  </button>
                }
              </li>
            } @empty {
              <li class="vacio">El grupo no tiene miembros.</li>
            }
          </ul>
        }
      </mat-tab>
      @if (grupo(); as g) {
        <mat-tab label="Permisos">
          <ng-template matTabContent>
            <erp-editor-permisos [fuente]="fuente()" />
          </ng-template>
        </mat-tab>
      }
    </mat-tab-group>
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
    .formulario {
      padding-top: 1rem;
    }
    .ancho {
      width: 100%;
    }
    .pie {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .espacio {
      flex: 1;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    h3 {
      margin: 1.5rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .barra {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
      margin-bottom: 0.5rem;
    }
    .ancho-select {
      flex: 1 1 16rem;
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
      padding: 0.5rem 0;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .lista .texto {
      flex: 1;
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .lista .secundario {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .icono {
      color: var(--mat-sys-on-surface-variant);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class FichaGrupoComponente {
  private readonly api = inject(GruposApi);
  private readonly usuariosApi = inject(UsuariosApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  readonly id = input.required<number | 'nuevo'>();
  readonly guardado = output<FichaGrupo>();
  readonly eliminado = output<number>();

  protected readonly grupo = signal<FichaGrupo | null>(null);
  protected readonly usuarios = signal<UsuarioFila[]>([]);
  protected readonly elegido = signal<number | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly esNuevo = computed(() => this.id() === 'nuevo');
  protected readonly puedeEditar = computed(() => this.sesion.tiene('user.user.creer'));
  protected readonly puedeEliminar = computed(() => this.sesion.tiene('user.user.supprimer'));
  protected readonly nombre = nombreUsuario;
  protected readonly disponibles = computed(() => {
    const ya = new Set((this.grupo()?.miembrosLista ?? []).map((m) => m.id));
    return this.usuarios().filter((u) => u.activo && !ya.has(u.id));
  });
  protected readonly fuente = computed<FuentePermisos>(() => {
    const id = this.grupo()?.id ?? 0;
    return {
      cargar: () => this.api.permisos(id),
      cambiar: (accion, c) => this.api.cambiarPermisos(id, accion, c),
    };
  });

  protected readonly form = new FormGroup({
    nombre: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(180)],
    }),
    nota: new FormControl('', { nonNullable: true }),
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

  private async cargar(id: number | 'nuevo'): Promise<void> {
    await this.ejecutar(async () => {
      const [g, usuarios] = await Promise.all([
        id === 'nuevo' ? Promise.resolve(null) : this.api.ficha(id),
        this.usuariosApi.listar(),
      ]);
      this.grupo.set(g);
      this.usuarios.set(usuarios);
      this.form.reset({ nombre: g?.nombre ?? '', nota: g?.nota ?? '' });
    });
  }

  protected async guardar(): Promise<void> {
    if (this.form.invalid) return;
    const { nombre, nota } = this.form.getRawValue();
    await this.ejecutar(async () => {
      const g = this.grupo();
      const r = g
        ? await this.api.actualizar(g.id, nombre.trim(), nota.trim() || null)
        : await this.api.crear(nombre.trim(), nota.trim() || null);
      this.grupo.set(r);
      this.form.reset({ nombre: r.nombre, nota: r.nota ?? '' });
      this.aviso.open(g ? 'Cambios guardados.' : `Grupo ${r.nombre} creado.`, 'Cerrar', {
        duration: 3000,
      });
      this.guardado.emit(r);
    });
  }

  protected async agregar(): Promise<void> {
    const g = this.grupo();
    const u = this.elegido();
    if (!g || !u) return;
    await this.ejecutar(async () => {
      await this.api.agregarMiembro(g.id, u);
      this.elegido.set(null);
      const r = await this.api.ficha(g.id);
      this.grupo.set(r);
      this.guardado.emit(r);
    });
  }

  protected async quitar(idUsuario: number): Promise<void> {
    const g = this.grupo();
    if (!g) return;
    await this.ejecutar(async () => {
      await this.api.quitarMiembro(g.id, idUsuario);
      const r = await this.api.ficha(g.id);
      this.grupo.set(r);
      this.guardado.emit(r);
    });
  }

  protected async eliminar(): Promise<void> {
    const g = this.grupo();
    if (!g) return;
    const ok = await confirmar(this.dialogo, {
      titulo: `Eliminar el grupo ${g.nombre}`,
      mensaje: `Sus ${g.miembros} miembros dejarán de tener los ${g.permisos} permisos que reciben por este grupo (los usuarios no se eliminan). No se puede deshacer.`,
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      await this.api.eliminar(g.id);
      this.aviso.open(`Grupo ${g.nombre} eliminado.`, 'Cerrar', { duration: 3000 });
      this.eliminado.emit(g.id);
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
