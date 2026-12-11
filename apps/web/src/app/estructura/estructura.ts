import { BreakpointObserver } from '@angular/cdk/layout';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { AparienciaService, URL_LOGO_CUADRADO } from '../nucleo/apariencia/apariencia.service';
import { AvisoHorario } from '../nucleo/aviso-horario';
import { confirmar } from '../nucleo/confirmacion';
import { type GrupoMenu, MENU, type ModuloMenu } from '../nucleo/menu';
import { SesionService } from '../nucleo/sesion.service';
import { COMMIT_ERP, FECHA_COMPILACION, VERSION_ERP } from '../nucleo/version.generado';

const CLAVE_CONTRAIDO = 'erp.menu.contraido';

function leerContraido(): boolean {
  try {
    return localStorage.getItem(CLAVE_CONTRAIDO) === '1';
  } catch {
    return false;
  }
}

/**
 * Estructura común: barra superior y menú lateral con solo los módulos que el usuario puede ver.
 *  - Los módulos van por grupos plegables; abierto solo el grupo del módulo en uso (al abrir otro,
 *    se cierra el anterior). El módulo y el grupo en uso se resaltan.
 *  - El menú se contrae a una franja de íconos (botón de la barra, se recuerda en este navegador);
 *    contraído, cada grupo abre sus módulos en un menú flotante.
 *  - En pantallas angostas el menú se abre sobre el contenido.
 */
@Component({
  selector: 'erp-estructura',
  imports: [
    AvisoHorario,
    RouterOutlet,
    RouterLink,
    MatButtonModule,
    MatIconModule,
    MatMenuModule,
    MatSidenavModule,
    MatToolbarModule,
    MatTooltipModule,
  ],
  host: {
    // Ancho que ocupa el menú (0 en pantallas angostas, donde se superpone): el panel lateral
    // maximizado empieza donde termina el menú y no queda tapado por él.
    '[style.--ancho-menu]': "angosta() ? '0px' : riel() ? '4.25rem' : '16.5rem'",
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mat-toolbar class="barra">
      <button
        mat-icon-button
        (click)="alternarMenu()"
        [attr.aria-label]="
          angosta() ? 'Abrir menú' : contraido() ? 'Expandir menú' : 'Contraer menú'
        "
        [matTooltip]="angosta() ? '' : contraido() ? 'Expandir menú' : 'Contraer menú'"
      >
        <mat-icon>{{ angosta() ? 'menu' : contraido() ? 'menu_open' : 'menu' }}</mat-icon>
      </button>
      <a routerLink="/" class="marca">
        @if (logo()) {
          <img [src]="logoUrl" alt="" class="logo" />
        } @else {
          <mat-icon>inventory_2</mat-icon>
        }
        Integros ERP
      </a>
      <span class="espacio"></span>
      @if (sesion.usuario(); as u) {
        @if (u.admin) {
          <span class="insignia" [matTooltip]="ayudaRol(u.superadmin ?? false)">{{
            u.superadmin ? 'SuperAdmin' : 'Administrador'
          }}</span>
        }
        <span class="avatar" [matTooltip]="u.login">{{ iniciales() }}</span>
        @if (!angosta()) {
          <span class="nombre">{{ u.nombre }}</span>
        }
      }
      <button mat-button (click)="salir()"><mat-icon>logout</mat-icon> Salir</button>
    </mat-toolbar>

    <mat-sidenav-container class="contenedor" autosize>
      <mat-sidenav
        [mode]="angosta() ? 'over' : 'side'"
        [opened]="!angosta() || menuAbierto()"
        (closedStart)="menuAbierto.set(false)"
        class="lateral"
        [class.riel]="riel()"
      >
        <div class="columna-menu">
          <nav aria-label="Menú principal">
            <a
              class="item inicio"
              routerLink="/"
              [class.activo]="rutaActual() === '/'"
              [attr.aria-current]="rutaActual() === '/' ? 'page' : null"
              [matTooltip]="riel() ? 'Inicio' : ''"
              matTooltipPosition="right"
              (click)="menuAbierto.set(false)"
            >
              <mat-icon>home</mat-icon>
              @if (!riel()) {
                <span>Inicio</span>
              }
            </a>

            @for (g of menu(); track g.titulo) {
              @let enUso = g.titulo === grupoActual();
              @if (riel()) {
                <button
                  class="item grupo"
                  [class.en-uso]="enUso"
                  [matMenuTriggerFor]="submenu"
                  [matTooltip]="g.titulo"
                  matTooltipPosition="right"
                  [attr.aria-label]="g.titulo"
                >
                  <mat-icon>{{ g.icono }}</mat-icon>
                </button>
                <mat-menu #submenu="matMenu" xPosition="after" class="menu-flotante">
                  <div class="titulo-flotante">{{ g.titulo }}</div>
                  @for (m of g.modulos; track $index) {
                    @if (m.seccion && m.seccion !== g.modulos[$index - 1]?.seccion) {
                      <div class="seccion-flotante">{{ m.seccion }}</div>
                    }
                    <a
                      mat-menu-item
                      [routerLink]="['/m', m.clave]"
                      [queryParams]="m.consulta ?? null"
                      [class.activo]="activo(m)"
                    >
                      <mat-icon>{{ m.icono }}</mat-icon>
                      <span>{{ m.titulo }}</span>
                    </a>
                  }
                </mat-menu>
              } @else {
                <button
                  class="item grupo"
                  [class.en-uso]="enUso"
                  [attr.aria-expanded]="abierto() === g.titulo"
                  [attr.aria-controls]="'grupo-' + $index"
                  (click)="alternarGrupo(g.titulo)"
                >
                  <mat-icon>{{ g.icono }}</mat-icon>
                  <span>{{ g.titulo }}</span>
                  <mat-icon class="flecha" [class.girada]="abierto() === g.titulo"
                    >expand_more</mat-icon
                  >
                </button>
                <div
                  class="modulos"
                  [id]="'grupo-' + $index"
                  [class.abierto]="abierto() === g.titulo"
                  role="group"
                  [attr.aria-label]="g.titulo"
                >
                  <div class="modulos-interior">
                    @for (m of g.modulos; track $index) {
                      @if (m.seccion && m.seccion !== g.modulos[$index - 1]?.seccion) {
                        <div class="seccion">{{ m.seccion }}</div>
                      }
                      <a
                        class="item modulo"
                        [class.en-seccion]="!!m.seccion"
                        [routerLink]="['/m', m.clave]"
                        [queryParams]="m.consulta ?? null"
                        [class.activo]="activo(m)"
                        [attr.aria-current]="activo(m) ? 'page' : null"
                        [attr.tabindex]="abierto() === g.titulo ? null : -1"
                        (click)="menuAbierto.set(false)"
                      >
                        <mat-icon>{{ m.icono }}</mat-icon>
                        <span>{{ m.titulo }}</span>
                      </a>
                    }
                  </div>
                </div>
              }
            }
          </nav>
          <footer class="pie-menu" [class.angosto]="riel()">
            @if (!riel()) {
              <small class="powered">Powered by</small>
            }
            <a
              class="logo-integros"
              href="https://www.integros365.com"
              target="_blank"
              rel="noopener"
              matTooltip="Integros 365 · Soluciones Especializadas Empresariales"
              matTooltipPosition="right"
            >
              @if (riel()) {
                <img
                  class="icono"
                  src="integros365-icono.png"
                  alt="Integros 365"
                  width="96"
                  height="90"
                />
              } @else {
                <img src="integros365.png" alt="Integros 365" width="360" height="138" />
              }
            </a>
            <small class="version" [matTooltip]="detalleVersion" matTooltipPosition="right"
              >v{{ version }}</small
            >
          </footer>
        </div>
      </mat-sidenav>
      <mat-sidenav-content class="contenido">
        <router-outlet />
      </mat-sidenav-content>
    </mat-sidenav-container>
    <erp-aviso-horario />
  `,
  styles: `
    :host {
      --alto-barra: 56px;
      display: flex;
      flex-direction: column;
      height: 100dvh;
    }
    /* Barra y menú toman los colores de Administración › Apariencia (--erp-barra-*, --erp-menu-*,
       ver nucleo/apariencia/color.ts); sin elegirlos, los de fábrica. */
    .barra {
      height: var(--alto-barra);
      gap: 0.5rem;
      background: var(--erp-barra-fondo, var(--mat-sys-surface));
      color: var(--erp-barra-texto, var(--mat-sys-on-surface));
      --mat-toolbar-container-text-color: var(--erp-barra-texto, var(--mat-sys-on-surface));
      --mat-icon-button-icon-color: var(--erp-barra-texto, var(--mat-sys-on-surface-variant));
      --mat-button-text-label-text-color: var(--erp-barra-texto, var(--mat-sys-primary));
      border-bottom: 1px solid var(--erp-barra-borde, var(--mat-sys-outline-variant));
      position: relative;
      z-index: 2;
    }
    .logo {
      height: 2rem;
      width: auto;
      max-width: 3rem;
      object-fit: contain;
    }
    .marca {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      font: var(--mat-sys-title-medium);
      color: var(--erp-barra-marca, var(--mat-sys-primary));
      text-decoration: none;
    }
    .insignia {
      padding: 0.2rem 0.6rem;
      font: var(--mat-sys-label-medium);
      font-weight: 700;
      letter-spacing: 0.02em;
      background: var(--erp-insignia-fondo, var(--mat-sys-tertiary-container));
      color: var(--erp-insignia-texto, var(--mat-sys-on-tertiary-container));
    }
    .espacio {
      flex: 1;
    }
    .avatar {
      display: inline-grid;
      place-items: center;
      width: 2rem;
      height: 2rem;
      border-radius: 0;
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
      width: 16.5rem;
      border-right: 1px solid var(--erp-menu-borde, var(--mat-sys-outline-variant));
      background: var(--erp-menu-fondo, var(--mat-sys-surface));
      transition: width 200ms cubic-bezier(0.2, 0, 0, 1);
    }
    .lateral.riel {
      width: 4.25rem;
    }
    /* El menú desplaza solo su lista; el pie con el logo queda siempre visible abajo. */
    .columna-menu {
      display: flex;
      flex-direction: column;
      height: 100%;
      overflow: hidden;
    }
    .columna-menu nav {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
    }
    /* Pie del menú: Powered by Integros 365 (enlace a su sitio) y la versión del software. */
    .pie-menu {
      display: flex;
      flex-direction: column;
      align-items: center;
      flex: none;
      gap: 0.1rem;
      padding: 0.4rem 0.5rem 0.35rem;
      border-top: 1px solid var(--erp-menu-borde, var(--mat-sys-outline-variant));
      color: var(--erp-menu-tenue, var(--mat-sys-on-surface-variant));
    }
    .pie-menu .powered {
      font-size: 0.6rem;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      opacity: 0.8;
    }
    .logo-integros {
      display: block;
      line-height: 0;
      opacity: 0.9;
      transition: opacity 150ms;
    }
    .logo-integros:hover,
    .logo-integros:focus-visible {
      opacity: 1;
    }
    .logo-integros:focus-visible {
      outline: 2px solid var(--erp-menu-acento, var(--mat-sys-primary));
      outline-offset: 2px;
    }
    .logo-integros img {
      width: 4.75rem;
      height: auto;
    }
    .pie-menu.angosto .logo-integros img.icono {
      width: 1.6rem;
    }
    .pie-menu .version {
      font-size: 0.62rem;
      font-variant-numeric: tabular-nums;
      opacity: 0.8;
    }
    nav {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 0.5rem;
    }
    .item {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      width: 100%;
      min-height: 2.6rem;
      padding: 0 0.75rem;
      border: 0;
      border-radius: 0;
      background: none;
      color: var(--erp-menu-texto, var(--mat-sys-on-surface-variant));
      font: var(--mat-sys-label-large);
      text-align: left;
      text-decoration: none;
      cursor: pointer;
      position: relative;
    }
    .item:hover {
      background: var(--erp-menu-hover, var(--mat-sys-surface-container-high));
      color: var(--erp-menu-texto-fuerte, var(--mat-sys-on-surface));
    }
    .item:focus-visible {
      outline: 2px solid var(--erp-menu-acento, var(--mat-sys-primary));
      outline-offset: -2px;
    }
    .item span {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .riel .item {
      justify-content: center;
      padding: 0;
    }
    /* Grupo en uso: ícono y texto en el color principal. */
    .grupo.en-uso {
      color: var(--erp-menu-acento, var(--mat-sys-primary));
    }
    .grupo.en-uso mat-icon:first-child {
      color: var(--erp-menu-acento, var(--mat-sys-primary));
    }
    .riel .grupo.en-uso {
      background: var(--erp-menu-activo, var(--mat-sys-secondary-container));
    }
    .flecha {
      transition: transform 200ms;
    }
    .flecha.girada {
      transform: rotate(180deg);
    }
    /* Plegado con grid-template-rows: anima la altura real del contenido. */
    .modulos {
      display: grid;
      grid-template-rows: 0fr;
      transition: grid-template-rows 200ms cubic-bezier(0.2, 0, 0, 1);
    }
    .modulos.abierto {
      grid-template-rows: 1fr;
    }
    .modulos-interior {
      overflow: hidden;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .modulo {
      min-height: 2.3rem;
      padding-left: 2.6rem;
      font: var(--mat-sys-body-medium);
    }
    /* Entradas de un área (los informes): nombres largos en dos líneas, sin cortarlos. */
    .modulo.en-seccion {
      padding-top: 0.3rem;
      padding-bottom: 0.3rem;
    }
    .modulo.en-seccion span {
      white-space: normal;
      line-height: 1.2;
    }
    /* Subtítulo de un área dentro del grupo (las áreas de los informes). */
    .seccion {
      padding: 0.6rem 0.75rem 0.15rem 2.6rem;
      font-size: 0.7rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--erp-menu-tenue, var(--mat-sys-on-surface-variant));
    }
    ::ng-deep .menu-flotante .seccion-flotante {
      padding: 0.5rem 1rem 0.1rem;
      font-size: 0.7rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--mat-sys-on-surface-variant);
    }
    .modulo mat-icon {
      font-size: 1.2rem;
      width: 1.2rem;
      height: 1.2rem;
    }
    /* Módulo en uso: fondo, texto en negrita y barra a la izquierda. */
    .item.activo {
      background: var(--erp-menu-activo, var(--mat-sys-secondary-container));
      color: var(--erp-menu-texto-fuerte, var(--mat-sys-on-secondary-container));
      font-weight: 600;
    }
    .item.activo::before {
      content: '';
      position: absolute;
      left: 0;
      top: 0.45rem;
      bottom: 0.45rem;
      width: 3px;
      border-radius: 0;
      background: var(--erp-menu-acento, var(--mat-sys-primary));
    }
    .contenido {
      padding: 0.75rem;
      background: var(--mat-sys-surface-container-low);
    }
    @media (max-width: 900px) {
      .contenido {
        padding: 0.5rem;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .lateral,
      .modulos,
      .flecha {
        transition: none;
      }
    }
    ::ng-deep .menu-flotante .titulo-flotante {
      padding: 0.5rem 1rem 0.25rem;
      font: var(--mat-sys-label-medium);
      color: var(--mat-sys-on-surface-variant);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    ::ng-deep .menu-flotante .activo {
      background: var(--mat-sys-secondary-container);
      font-weight: 600;
    }
  `,
})
export class Estructura {
  protected readonly sesion = inject(SesionService);
  /** Versión del software al pie del menú (la genera scripts/version.mjs al compilar). */
  protected readonly version = VERSION_ERP;
  protected readonly detalleVersion = `Versión ${VERSION_ERP}${COMMIT_ERP ? ` (${COMMIT_ERP})` : ''} · compilada el ${FECHA_COMPILACION.split('-').reverse().join('/')}`;
  private readonly router = inject(Router);
  private readonly dialogo = inject(MatDialog);
  private readonly apariencia = inject(AparienciaService);
  protected readonly logo = computed(() => this.apariencia.guardada()?.hayLogoCuadrado ?? false);
  protected readonly logoUrl = `${URL_LOGO_CUADRADO}?tamano=pequeno`;
  protected readonly menuAbierto = signal(false);
  protected readonly contraido = signal(leerContraido());
  protected readonly angosta = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 900px)')
      .pipe(map((r) => r.matches)),
    { initialValue: false },
  );
  /** Franja de íconos: solo en pantallas anchas (en angostas el menú se abre completo encima). */
  protected readonly riel = computed(() => this.contraido() && !this.angosta());

  /** URL completa, con parámetros. */
  private readonly urlActual = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url),
      startWith(this.router.url),
    ),
    { initialValue: '/' },
  );
  /** Ruta sin parámetros (/m/usuarios?ficha=5 → /m/usuarios). */
  protected readonly rutaActual = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url.split(/[?#]/)[0] ?? '/'),
      startWith(this.router.url.split(/[?#]/)[0] ?? '/'),
    ),
    { initialValue: '/' },
  );
  protected readonly moduloActual = computed(
    () => /^\/m\/([^/]+)/.exec(this.rutaActual())?.[1] ?? null,
  );

  /** ¿Es la entrada en uso? El módulo, y si la entrada lleva parámetros (un informe), también ellos. */
  protected activo(m: ModuloMenu): boolean {
    if (m.clave !== this.moduloActual()) return false;
    if (!m.consulta) return true;
    const q = this.router.parseUrl(this.urlActual()).queryParams;
    return Object.entries(m.consulta).every(([k, v]) => q[k] === v);
  }

  /** Solo los grupos y módulos que el usuario puede ver. */
  protected readonly menu = computed<GrupoMenu[]>(() =>
    MENU.map((g) => ({
      ...g,
      modulos: g.modulos.filter((m) => this.sesion.tiene(m.permiso)),
    })).filter((g) => g.modulos.length > 0),
  );
  protected readonly grupoActual = computed(
    () =>
      this.menu().find((g) => g.modulos.some((m) => m.clave === this.moduloActual()))?.titulo ??
      null,
  );
  /** Grupo desplegado: el del módulo en uso, salvo que el usuario abra o cierre otro. */
  private readonly elegido = signal<{ grupo: string | null; ruta: string } | null>(null);
  protected readonly abierto = computed(() => {
    const e = this.elegido();
    // Al navegar a otro módulo, vuelve a abrirse el grupo en uso.
    return e && e.ruta === this.rutaActual() ? e.grupo : this.grupoActual();
  });

  protected readonly iniciales = computed(() =>
    (this.sesion.usuario()?.nombre ?? '?')
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p.charAt(0).toUpperCase())
      .join(''),
  );

  protected alternarGrupo(titulo: string): void {
    this.elegido.set({
      grupo: this.abierto() === titulo ? null : titulo,
      ruta: this.rutaActual(),
    });
  }

  protected alternarMenu(): void {
    if (this.angosta()) {
      this.menuAbierto.update((a) => !a);
      return;
    }
    this.contraido.update((c) => !c);
    try {
      localStorage.setItem(CLAVE_CONTRAIDO, this.contraido() ? '1' : '0');
    } catch {
      // Sin almacenamiento: dura hasta recargar.
    }
  }

  /** Cerrar sesión siempre pide confirmación (un clic por error saca al usuario de lo que hacía). */
  protected ayudaRol(superadmin: boolean): string {
    return superadmin
      ? 'Superadministrador: administra todas las empresas (entidades)'
      : 'Administrador de la empresa: tiene todos los permisos';
  }

  protected async salir(): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Cerrar sesión',
      mensaje: '¿Desea cerrar la sesión? Lo que no haya guardado se pierde.',
      aceptar: 'Cerrar sesión',
      icono: 'logout',
    });
    if (!si) return;
    await this.sesion.cerrar();
    await this.router.navigate(['/login']);
  }
}
