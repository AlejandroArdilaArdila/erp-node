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
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../nucleo/confirmacion';
import { fechaHora } from '../../nucleo/pestanas-ficha';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { type GrupoFila, GruposApi } from './grupos-api';
import { PestanasUsuarioApi, type TokenApi } from './usuarios-api';

export { fechaHora, htmlATexto, tamanoLegible, textoAHtml } from '../../nucleo/pestanas-ficha';

const estilosComunes = `
  :host { display: block; }
  .error { display: flex; gap: 0.5rem; align-items: center; color: var(--mat-sys-error); }
  .aviso { display: flex; gap: 0.5rem; align-items: center; padding: 0.6rem 0.9rem;
    border-radius: 0; background: var(--mat-sys-secondary-container);
    color: var(--mat-sys-on-secondary-container); }
  .vacio { color: var(--mat-sys-on-surface-variant); }
  .lista { list-style: none; margin: 0; padding: 0; }
  .lista li { display: flex; align-items: center; gap: 0.75rem; padding: 0.55rem 0;
    border-bottom: 1px solid var(--mat-sys-outline-variant); }
  .lista li:last-child { border-bottom: 0; }
  .lista .texto { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .lista .secundario { font-size: 0.8rem; color: var(--mat-sys-on-surface-variant); }
  .lista .icono { color: var(--mat-sys-on-surface-variant); flex: none; }
  .barra { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; margin: 0.5rem 0 1rem; }
`;

/** Pestaña Grupos: a qué grupos pertenece y agregar/quitar. */
@Component({
  selector: 'erp-grupos-usuario',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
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
    <p class="vacio">Los permisos de cada grupo se suman a los del usuario.</p>
    @if (editable()) {
      <div class="barra">
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Agregar a un grupo</mat-label>
          <mat-select [ngModel]="elegido()" (ngModelChange)="elegido.set($event)">
            @for (g of disponibles(); track g.id) {
              <mat-option [value]="g.id">{{ g.nombre }}</mat-option>
            } @empty {
              <mat-option disabled>No hay más grupos</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <button mat-flat-button (click)="agregar()" [disabled]="!elegido() || ocupado()">
          <mat-icon>group_add</mat-icon> Agregar
        </button>
      </div>
    }
    <ul class="lista">
      @for (g of grupos(); track g.id) {
        <li>
          <mat-icon class="icono">groups</mat-icon>
          <div class="texto">
            <span>{{ g.nombre }}</span>
          </div>
          @if (editable()) {
            <button
              mat-icon-button
              (click)="quitar(g.id, g.nombre)"
              [disabled]="ocupado()"
              [attr.aria-label]="'Quitar del grupo ' + g.nombre"
              matTooltip="Quitar del grupo"
            >
              <mat-icon>close</mat-icon>
            </button>
          }
        </li>
      } @empty {
        <li class="vacio">No pertenece a ningún grupo.</li>
      }
    </ul>
  `,
  styles: estilosComunes,
})
export class GruposUsuario {
  private readonly api = inject(PestanasUsuarioApi);
  private readonly gruposApi = inject(GruposApi);
  private readonly sesion = inject(SesionService);

  readonly idUsuario = input.required<number>();

  protected readonly grupos = signal<Array<{ id: number; nombre: string }>>([]);
  protected readonly todos = signal<GrupoFila[]>([]);
  protected readonly elegido = signal<number | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly editable = computed(() => {
    const yo = this.sesion.usuario();
    if (!this.sesion.tiene('user.user.creer')) return false;
    // Un no administrador no cambia sus propios grupos (lo valida también la API).
    return !!yo && (yo.admin || yo.id !== this.idUsuario());
  });
  protected readonly disponibles = computed(() => {
    const ya = new Set(this.grupos().map((g) => g.id));
    return this.todos().filter((g) => !ya.has(g.id));
  });

  constructor() {
    effect(() => {
      const id = this.idUsuario();
      untracked(() => void this.ejecutar(() => this.cargar(id)));
    });
  }

  private async cargar(id: number): Promise<void> {
    const [grupos, todos] = await Promise.all([this.api.grupos(id), this.gruposApi.listar()]);
    this.grupos.set(grupos);
    this.todos.set(todos);
  }

  protected async agregar(): Promise<void> {
    const g = this.elegido();
    if (!g) return;
    await this.ejecutar(async () => {
      await this.api.agregarAGrupo(this.idUsuario(), g);
      this.elegido.set(null);
      await this.cargar(this.idUsuario());
    });
  }

  protected async quitar(idGrupo: number, _nombre: string): Promise<void> {
    await this.ejecutar(async () => {
      await this.api.quitarDeGrupo(this.idUsuario(), idGrupo);
      await this.cargar(this.idUsuario());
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

/** Pestaña Tokens API: tokens de acceso (sin el token) y si tiene clave API del POS. */
@Component({
  selector: 'erp-tokens-usuario',
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <p class="aviso">
      <mat-icon>key</mat-icon>
      {{
        tieneClaveApi()
          ? 'Tiene clave API (DOLAPIKEY), la que usa el POS. Por seguridad no se muestra.'
          : 'No tiene clave API (DOLAPIKEY).'
      }}
    </p>
    <h3>Tokens de acceso</h3>
    <ul class="lista">
      @for (t of tokens(); track t.id) {
        <li>
          <mat-icon class="icono">vpn_key</mat-icon>
          <div class="texto">
            <span>{{ t.servicio ?? 'Token' }} ···{{ t.terminacion }}</span>
            <span class="secundario">
              Creado {{ fecha(t.creado) }} · último uso {{ fecha(t.ultimoUso) }} ·
              {{ t.usosTotales }} usos{{ t.vence ? ' · vence ' + fecha(t.vence) : ''
              }}{{ t.ipsPermitidas ? ' · IP: ' + t.ipsPermitidas : '' }}
            </span>
          </div>
          @if (editable()) {
            <button
              mat-icon-button
              (click)="revocar(t)"
              [disabled]="ocupado()"
              aria-label="Revocar token"
              matTooltip="Revocar"
            >
              <mat-icon>block</mat-icon>
            </button>
          }
        </li>
      } @empty {
        <li class="vacio">No tiene tokens de acceso.</li>
      }
    </ul>
  `,
  styles: `
    ${estilosComunes}
    h3 {
      margin: 1.25rem 0 0.25rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class TokensUsuario {
  private readonly api = inject(PestanasUsuarioApi);
  private readonly dialogo = inject(MatDialog);

  readonly idUsuario = input.required<number>();

  protected readonly tokens = signal<TokenApi[]>([]);
  protected readonly tieneClaveApi = signal(false);
  protected readonly editable = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly fecha = fechaHora;

  constructor() {
    effect(() => {
      const id = this.idUsuario();
      untracked(() => void this.ejecutar(() => this.api.tokens(id)));
    });
  }

  protected async revocar(t: TokenApi): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Revocar token',
      mensaje: `El token ···${t.terminacion ?? ''} dejará de funcionar de inmediato. Lo que lo use (integraciones, scripts) perderá el acceso.`,
      aceptar: 'Revocar',
      icono: 'block',
      peligro: true,
    });
    if (ok) await this.ejecutar(() => this.api.revocarToken(this.idUsuario(), t.id));
  }

  private async ejecutar(
    trabajo: () => Promise<{ tokens: TokenApi[]; tieneClaveApi: boolean; editable: boolean }>,
  ): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await trabajo();
      this.tokens.set(r.tokens);
      this.tieneClaveApi.set(r.tieneClaveApi);
      this.editable.set(r.editable);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
