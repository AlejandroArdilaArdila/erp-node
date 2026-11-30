import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AvatarModule } from 'primeng/avatar';
import { ButtonModule } from 'primeng/button';
import { DrawerModule } from 'primeng/drawer';
import { MENU } from '../nucleo/menu';
import { SesionService } from '../nucleo/sesion.service';

/**
 * Estructura común: barra superior (usuario y salir) y menú lateral con solo los módulos que el
 * usuario puede ver. En pantallas angostas el menú se abre como panel.
 */
@Component({
  selector: 'erp-estructura',
  imports: [
    NgTemplateOutlet,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    AvatarModule,
    ButtonModule,
    DrawerModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #navegacion>
      <nav aria-label="Menú principal">
        <a
          routerLink="/"
          routerLinkActive="activo"
          [routerLinkActiveOptions]="{ exact: true }"
          (click)="menuAbierto.set(false)"
        >
          <i class="pi pi-home"></i><span>Inicio</span>
        </a>
        @for (grupo of menu(); track grupo.titulo) {
          <p class="grupo">{{ grupo.titulo }}</p>
          @for (m of grupo.modulos; track m.clave) {
            <a
              [routerLink]="['/m', m.clave]"
              routerLinkActive="activo"
              (click)="menuAbierto.set(false)"
            >
              <i [class]="m.icono"></i><span>{{ m.titulo }}</span>
            </a>
          }
        }
      </nav>
    </ng-template>

    <div class="marco">
      <header class="barra">
        <p-button
          class="solo-movil"
          icon="pi pi-bars"
          [text]="true"
          ariaLabel="Abrir menú"
          (onClick)="menuAbierto.set(true)"
        />
        <a routerLink="/" class="marca"><i class="pi pi-box"></i> Integros ERP</a>
        <span class="espacio"></span>
        @if (sesion.usuario(); as u) {
          <p-avatar [label]="iniciales()" shape="circle" />
          <span class="nombre">{{ u.nombre }}</span>
        }
        <p-button icon="pi pi-sign-out" [text]="true" label="Salir" (onClick)="salir()" />
      </header>

      <aside class="lateral solo-escritorio">
        <ng-container [ngTemplateOutlet]="navegacion" />
      </aside>
      <p-drawer [(visible)]="abierto" header="Menú" styleClass="cajon">
        <ng-container [ngTemplateOutlet]="navegacion" />
      </p-drawer>

      <main class="contenido">
        <router-outlet />
      </main>
    </div>
  `,
  styles: `
    .marco {
      min-height: 100dvh;
      display: grid;
      grid-template-columns: 16rem 1fr;
      grid-template-rows: auto 1fr;
      background: var(--p-surface-50);
    }
    .barra {
      grid-column: 1 / -1;
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.5rem 1rem;
      background: var(--p-surface-0);
      border-bottom: 1px solid var(--p-surface-200);
      position: sticky;
      top: 0;
      z-index: 2;
    }
    .marca {
      font-weight: 700;
      color: var(--p-primary-color);
      text-decoration: none;
      display: flex;
      gap: 0.5rem;
      align-items: center;
    }
    .espacio {
      flex: 1;
    }
    .lateral {
      background: var(--p-surface-0);
      border-right: 1px solid var(--p-surface-200);
      overflow-y: auto;
      padding: 0.75rem 0.5rem;
    }
    nav {
      display: grid;
      gap: 0.125rem;
    }
    nav a {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      padding: 0.5rem 0.75rem;
      border-radius: 0.5rem;
      color: var(--p-text-color);
      text-decoration: none;
    }
    nav a:hover {
      background: var(--p-surface-100);
    }
    nav a.activo {
      background: var(--p-primary-50);
      color: var(--p-primary-700);
      font-weight: 600;
    }
    .grupo {
      margin: 0.9rem 0.75rem 0.25rem;
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--p-text-muted-color);
    }
    .contenido {
      padding: 1.5rem;
      min-width: 0;
    }
    .solo-movil {
      display: none;
    }
    @media (max-width: 900px) {
      .marco {
        grid-template-columns: 1fr;
      }
      .solo-escritorio,
      .nombre {
        display: none;
      }
      .solo-movil {
        display: inline-flex;
      }
      .contenido {
        padding: 1rem;
      }
    }
  `,
})
export class Estructura {
  protected readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  protected readonly menuAbierto = signal(false);

  /** Solo los grupos y módulos que el usuario puede ver. */
  protected readonly menu = computed(() =>
    MENU.map((g) => ({
      ...g,
      modulos: g.modulos.filter((m) => this.sesion.tiene(m.permiso)),
    })).filter((g) => g.modulos.length > 0),
  );
  protected readonly iniciales = computed(() =>
    (this.sesion.usuario()?.nombre ?? '?')
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p.charAt(0).toUpperCase())
      .join(''),
  );

  /** [(visible)] del panel del menú en pantallas angostas. */
  protected get abierto(): boolean {
    return this.menuAbierto();
  }
  protected set abierto(valor: boolean) {
    this.menuAbierto.set(valor);
  }

  protected async salir(): Promise<void> {
    await this.sesion.cerrar();
    await this.router.navigate(['/login']);
  }
}
