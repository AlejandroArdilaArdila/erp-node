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
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { mensajeDeError } from '../../nucleo/sesion.service';
import type { CriterioPermisos, ModuloPermisos, VistaPermisos } from './usuarios-api';

/** De dónde salen y a dónde van los permisos (un usuario o un grupo). */
export interface FuentePermisos {
  cargar(): Promise<VistaPermisos>;
  cambiar(accion: 'conceder' | 'quitar', c: CriterioPermisos): Promise<VistaPermisos>;
}

/** Texto sin tildes ni mayúsculas, para buscar. */
export function normalizar(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Filtra módulos y permisos por texto y por "solo concedidos" (directos o heredados). */
export function filtrarModulos(
  modulos: ModuloPermisos[],
  texto: string,
  soloConcedidos: boolean,
): ModuloPermisos[] {
  const q = normalizar(texto.trim());
  return modulos
    .map((m) => {
      const coincideModulo = q !== '' && normalizar(m.nombre).includes(q);
      const permisos = m.permisos.filter(
        (p) =>
          (!soloConcedidos || p.concedido || p.heredadoDe.length > 0) &&
          (q === '' || coincideModulo || normalizar(p.nombre).includes(q)),
      );
      return { ...m, permisos };
    })
    .filter((m) => m.permisos.length > 0);
}

/**
 * Pestaña Permisos (de un usuario o de un grupo), como user/perms.php de Dolibarr: los permisos por
 * módulo con su casilla. Al marcar uno, la API agrega también el "leer" del que depende; al
 * desmarcar un "leer", quita lo que depende de él (se refleja al volver la respuesta).
 */
@Component({
  selector: 'erp-editor-permisos',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatExpansionModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSlideToggleModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" class="progreso" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (vista(); as v) {
      @if (v.administrador) {
        <p class="aviso"><mat-icon>admin_panel_settings</mat-icon> {{ v.motivo }}</p>
      } @else if (!v.editable && v.motivo) {
        <p class="aviso"><mat-icon>lock</mat-icon> {{ v.motivo }}</p>
      }
      <div class="controles">
        <mat-form-field subscriptSizing="dynamic" class="buscar">
          <mat-icon matPrefix>search</mat-icon>
          <mat-label>Buscar permiso o módulo</mat-label>
          <input matInput [ngModel]="texto()" (ngModelChange)="texto.set($event)" />
        </mat-form-field>
        <mat-slide-toggle
          [checked]="soloConcedidos()"
          (change)="soloConcedidos.set($event.checked)"
        >
          Solo concedidos
        </mat-slide-toggle>
        <span class="resumen">{{ totalConcedidos() }} de {{ totalPermisos() }} concedidos</span>
      </div>
      <mat-accordion multi>
        @for (m of filtrados(); track m.clave) {
          <mat-expansion-panel
            [expanded]="abiertos().has(m.clave) || texto().trim() !== ''"
            (opened)="abrir(m.clave, true)"
            (closed)="abrir(m.clave, false)"
          >
            <mat-expansion-panel-header>
              <mat-panel-title>{{ m.nombre }}</mat-panel-title>
              <mat-panel-description>
                <span class="cuenta" [class.alguno]="concedidosDe(m.clave) > 0">
                  {{ concedidosDe(m.clave) }} / {{ totalDe(m.clave) }}
                </span>
              </mat-panel-description>
            </mat-expansion-panel-header>
            @if (editable()) {
              <div class="todos">
                <button
                  mat-button
                  (click)="cambiar('conceder', { modulo: m.clave })"
                  [disabled]="ocupado()"
                >
                  <mat-icon>done_all</mat-icon> Conceder todos
                </button>
                <button
                  mat-button
                  (click)="cambiar('quitar', { modulo: m.clave })"
                  [disabled]="ocupado()"
                >
                  <mat-icon>remove_done</mat-icon> Quitar todos
                </button>
              </div>
            }
            <ul>
              @for (p of m.permisos; track p) {
                <li>
                  <mat-checkbox
                    [checked]="v.administrador || p.concedido"
                    [disabled]="!editable() || ocupado()"
                    (change)="cambiar($event.checked ? 'conceder' : 'quitar', { idPermiso: p.id })"
                  >
                    {{ p.nombre }}
                  </mat-checkbox>
                  @if (p.heredadoDe.length > 0) {
                    <span
                      class="heredado"
                      [matTooltip]="
                        'Lo tiene por ' +
                        (p.heredadoDe.length > 1 ? 'los grupos ' : 'el grupo ') +
                        p.heredadoDe.join(', ')
                      "
                    >
                      <mat-icon>groups</mat-icon> {{ p.heredadoDe.join(', ') }}
                    </span>
                  }
                </li>
              }
            </ul>
          </mat-expansion-panel>
        } @empty {
          <p class="vacio">Ningún permiso coincide con la búsqueda.</p>
        }
      </mat-accordion>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .progreso {
      position: sticky;
      top: -1rem;
      z-index: 1;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      padding: 0.6rem 0.9rem;
      border-radius: var(--mat-sys-corner-medium);
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .controles {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem 1.25rem;
      margin: 0.75rem 0;
    }
    .buscar {
      flex: 1 1 16rem;
    }
    .resumen {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .cuenta {
      font-variant-numeric: tabular-nums;
      padding: 0 0.5rem;
      border-radius: 1rem;
      background: var(--mat-sys-surface-container-high);
    }
    .cuenta.alguno {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .todos {
      display: flex;
      gap: 0.5rem;
      margin-bottom: 0.25rem;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0 0.5rem;
    }
    .heredado {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .heredado mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class EditorPermisos {
  private readonly aviso = inject(MatSnackBar);

  readonly fuente = input.required<FuentePermisos>();

  protected readonly vista = signal<VistaPermisos | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly texto = signal('');
  protected readonly soloConcedidos = signal(false);
  protected readonly abiertos = signal(new Set<string>());

  protected readonly editable = computed(() => {
    const v = this.vista();
    return !!v && v.editable && !v.administrador;
  });
  protected readonly filtrados = computed(() =>
    filtrarModulos(this.vista()?.modulos ?? [], this.texto(), this.soloConcedidos()),
  );
  private readonly porModulo = computed(
    () => new Map((this.vista()?.modulos ?? []).map((m) => [m.clave, m])),
  );
  protected readonly totalPermisos = computed(() =>
    (this.vista()?.modulos ?? []).reduce((s, m) => s + m.permisos.length, 0),
  );
  protected readonly totalConcedidos = computed(() =>
    (this.vista()?.modulos ?? []).reduce(
      (s, m) => s + m.permisos.filter((p) => p.concedido || p.heredadoDe.length > 0).length,
      0,
    ),
  );

  constructor() {
    effect(() => {
      const f = this.fuente();
      untracked(() => void this.ejecutar(() => f.cargar()));
    });
  }

  protected totalDe(clave: string): number {
    return this.porModulo().get(clave)?.permisos.length ?? 0;
  }

  protected concedidosDe(clave: string): number {
    if (this.vista()?.administrador) return this.totalDe(clave);
    return (this.porModulo().get(clave)?.permisos ?? []).filter(
      (p) => p.concedido || p.heredadoDe.length > 0,
    ).length;
  }

  protected abrir(clave: string, abierto: boolean): void {
    this.abiertos.update((s) => {
      const n = new Set(s);
      if (abierto) n.add(clave);
      else n.delete(clave);
      return n;
    });
  }

  protected async cambiar(accion: 'conceder' | 'quitar', c: CriterioPermisos): Promise<void> {
    const antes = this.totalConcedidos();
    await this.ejecutar(() => this.fuente().cambiar(accion, c));
    const despues = this.totalConcedidos();
    // Las dependencias pueden cambiar más permisos que el marcado: se avisa cuántos.
    const diferencia = Math.abs(despues - antes);
    if (!this.error() && diferencia > 1) {
      this.aviso.open(
        `${diferencia} permisos ${accion === 'conceder' ? 'concedidos' : 'quitados'} (incluye los que dependen entre sí).`,
        'Cerrar',
        { duration: 4000 },
      );
    }
  }

  private async ejecutar(trabajo: () => Promise<VistaPermisos>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.vista.set(await trabajo());
    } catch (e) {
      this.error.set(mensajeDeError(e));
      // La casilla pudo quedar marcada en pantalla: se vuelve a leer el estado real.
      try {
        this.vista.set(await this.fuente().cargar());
      } catch {
        // Se queda el error ya mostrado.
      }
    } finally {
      this.ocupado.set(false);
    }
  }
}
