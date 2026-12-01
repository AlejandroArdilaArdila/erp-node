import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { MODULOS } from '../../nucleo/menu';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { TableroApi, type WidgetCatalogo } from './tablero-api';
import { TarjetaWidget } from './tarjeta-widget';

/** Cada cuánto se actualizan solos los widgets (solo con la pestaña visible). */
const ACTUALIZAR_CADA_MS = 5 * 60_000;

/**
 * Inicio: tablero con la versión nueva de los widgets de la página de inicio de Dolibarr (cada
 * uno según los permisos del usuario, ver GET /api/web/tablero) y accesos a los módulos.
 */
@Component({
  selector: 'erp-inicio',
  imports: [RouterLink, MatButtonModule, MatIconModule, MatTooltipModule, TarjetaWidget],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <div>
        <h1>Hola, {{ sesion.usuario()?.nombre }}</h1>
        <p class="sub">{{ hoy }} · actualizado {{ actualizado() }}</p>
      </div>
      <button mat-stroked-button (click)="actualizar()" matTooltip="Actualizar todos los widgets">
        <mat-icon>refresh</mat-icon> Actualizar
      </button>
    </header>

    @if (error(); as e) {
      <p class="aviso" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    <section class="tablero" aria-label="Tablero">
      @for (w of widgets(); track w.clave) {
        <erp-tarjeta-widget [widget]="w" [version]="version()" [class]="'ancho-' + w.ancho" />
      }
    </section>

    @if (cargado() && widgets().length === 0 && !error()) {
      <p class="sub">Su usuario no tiene permisos sobre los indicadores del tablero.</p>
    }

    @if (modulos().length > 0) {
      <h2>Módulos</h2>
      <section class="accesos">
        @for (m of modulos(); track m.clave) {
          <a class="acceso" [routerLink]="['/m', m.clave]">
            <mat-icon>{{ m.icono }}</mat-icon>
            <span>{{ m.titulo }}</span>
          </a>
        }
      </section>
    }
  `,
  styles: `
    .cabecera {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 1rem;
      margin-bottom: 1rem;
    }
    h1 {
      margin: 0 0 0.25rem;
      font-size: 1.5rem;
    }
    h2 {
      margin: 2rem 0 0.75rem;
      font-size: 1.05rem;
    }
    .sub {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .tablero {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 1rem;
      align-items: start;
    }
    .ancho-1 {
      grid-column: span 1;
    }
    .ancho-2 {
      grid-column: span 2;
    }
    .ancho-3 {
      grid-column: 1 / -1;
    }
    @media (max-width: 1100px) {
      .tablero {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .ancho-2 {
        grid-column: 1 / -1;
      }
    }
    @media (max-width: 700px) {
      .tablero {
        grid-template-columns: minmax(0, 1fr);
      }
      .ancho-1 {
        grid-column: 1 / -1;
      }
    }
    .accesos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
      gap: 0.75rem;
    }
    .acceso {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      padding: 0.75rem 1rem;
      border-radius: 0.75rem;
      background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline-variant);
      color: var(--mat-sys-on-surface);
      text-decoration: none;
    }
    .acceso:hover {
      border-color: var(--mat-sys-primary);
    }
    .acceso mat-icon {
      color: var(--mat-sys-primary);
    }
  `,
})
export class Inicio implements OnInit {
  protected readonly sesion = inject(SesionService);
  private readonly api = inject(TableroApi);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly modulos = computed(() => MODULOS.filter((m) => this.sesion.tiene(m.permiso)));
  protected readonly widgets = signal<WidgetCatalogo[]>([]);
  protected readonly cargado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly version = signal(0);
  private readonly ultimaActualizacion = signal(new Date());
  protected readonly actualizado = computed(() =>
    this.ultimaActualizacion().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
  );
  protected readonly hoy = new Date().toLocaleDateString('es-CO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  async ngOnInit(): Promise<void> {
    const temporizador = setInterval(() => {
      if (document.visibilityState === 'visible') this.actualizar();
    }, ACTUALIZAR_CADA_MS);
    this.destroyRef.onDestroy(() => clearInterval(temporizador));
    try {
      this.widgets.set((await this.api.catalogo()).widgets);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargado.set(true);
    }
  }

  protected actualizar(): void {
    this.version.update((v) => v + 1);
    this.ultimaActualizacion.set(new Date());
  }
}
