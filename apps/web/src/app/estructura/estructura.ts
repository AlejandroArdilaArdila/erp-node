import { BreakpointObserver } from '@angular/cdk/layout';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { map } from 'rxjs';
import { MENU } from '../nucleo/menu';
import { SesionService } from '../nucleo/sesion.service';

/**
 * Estructura común: barra superior (usuario y salir) y menú lateral con solo los módulos que el
 * usuario puede ver. En pantallas angostas el menú se abre sobre el contenido.
 */
@Component({
  selector: 'erp-estructura',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatButtonModule,
    MatIconModule,
    MatListModule,
    MatSidenavModule,
    MatToolbarModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mat-toolbar class="barra">
      @if (angosta()) {
        <button mat-icon-button aria-label="Abrir menú" (click)="menuAbierto.set(!menuAbierto())">
          <mat-icon>menu</mat-icon>
        </button>
      }
      <a routerLink="/" class="marca"><mat-icon>inventory_2</mat-icon> Integros ERP</a>
      <span class="espacio"></span>
      @if (sesion.usuario(); as u) {
        <span class="avatar" [matTooltip]="u.login">{{ iniciales() }}</span>
        @if (!angosta()) {
          <span class="nombre">{{ u.nombre }}</span>
        }
      }
      <button mat-button (click)="salir()"><mat-icon>logout</mat-icon> Salir</button>
    </mat-toolbar>

    <mat-sidenav-container class="contenedor">
      <mat-sidenav
        [mode]="angosta() ? 'over' : 'side'"
        [opened]="!angosta() || menuAbierto()"
        (closedStart)="menuAbierto.set(false)"
        class="lateral"
      >
        <mat-nav-list aria-label="Menú principal">
          <a
            mat-list-item
            routerLink="/"
            routerLinkActive
            #inicio="routerLinkActive"
            [routerLinkActiveOptions]="{ exact: true }"
            [activated]="inicio.isActive"
            (click)="menuAbierto.set(false)"
          >
            <mat-icon matListItemIcon>home</mat-icon>
            <span matListItemTitle>Inicio</span>
          </a>
          @for (grupo of menu(); track grupo.titulo) {
            <h3 matSubheader>{{ grupo.titulo }}</h3>
            @for (m of grupo.modulos; track m.clave) {
              <a
                mat-list-item
                [routerLink]="['/m', m.clave]"
                routerLinkActive
                #activo="routerLinkActive"
                [activated]="activo.isActive"
                (click)="menuAbierto.set(false)"
              >
                <mat-icon matListItemIcon>{{ m.icono }}</mat-icon>
                <span matListItemTitle>{{ m.titulo }}</span>
              </a>
            }
          }
        </mat-nav-list>
      </mat-sidenav>
      <mat-sidenav-content class="contenido">
        <router-outlet />
      </mat-sidenav-content>
    </mat-sidenav-container>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: 100dvh;
    }
    .barra {
      gap: 0.5rem;
      background: var(--mat-sys-surface);
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      position: relative;
      z-index: 2;
    }
    .marca {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      font: var(--mat-sys-title-medium);
      color: var(--mat-sys-primary);
      text-decoration: none;
    }
    .espacio {
      flex: 1;
    }
    .avatar {
      display: inline-grid;
      place-items: center;
      width: 2rem;
      height: 2rem;
      border-radius: 50%;
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
      font: var(--mat-sys-label-large);
    }
    .nombre {
      font: var(--mat-sys-body-medium);
    }
    .contenedor {
      flex: 1;
    }
    .lateral {
      width: 16rem;
      border-right: 1px solid var(--mat-sys-outline-variant);
    }
    .contenido {
      padding: 1.5rem;
      background: var(--mat-sys-surface-container-low);
    }
    @media (max-width: 900px) {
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
  protected readonly angosta = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 900px)')
      .pipe(map((r) => r.matches)),
    { initialValue: false },
  );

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

  protected async salir(): Promise<void> {
    await this.sesion.cerrar();
    await this.router.navigate(['/login']);
  }
}
