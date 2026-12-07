import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnDestroy,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { confirmar } from '../../nucleo/confirmacion';
import { AparienciaService, hexValido, URL_LOGO } from '../../nucleo/apariencia/apariencia.service';
import { esquemaMaterial, type PaletaInterfaz, sugerirPaleta } from '../../nucleo/apariencia/color';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';

type Rol = 'primario' | 'secundario' | 'terciario';

/** Filas de muestra de la grilla de la vista previa (no son datos: solo enseñan los colores). */
const DEMO = [
  { producto: 'Arroz 500 g', precio: 3500, precioTexto: '$ 3.500' },
  { producto: 'Aceite 900 ml', precio: 9950, precioTexto: '$ 9.950' },
  { producto: 'Café 250 g', precio: 12900, precioTexto: '$ 12.900' },
];

const ROLES: Array<{ rol: Rol; titulo: string; ayuda: string }> = [
  {
    rol: 'primario',
    titulo: 'Principal',
    ayuda: 'Botones principales, pestañas activas, enlaces y la selección del menú.',
  },
  {
    rol: 'secundario',
    titulo: 'Secundario',
    ayuda:
      'Fondos de selección, chips y elementos de apoyo. Automático: un tono suave del principal.',
  },
  {
    rol: 'terciario',
    titulo: 'Terciario',
    ayuda: 'Acentos y etiquetas que deben distinguirse. Automático: un color vecino del principal.',
  },
];

/**
 * Apariencia (solo administradores): sugiere una paleta desde los colores del logo de la empresa
 * (Configuración > Empresa de Dolibarr) y deja elegir cada color. Los cambios se ven en vivo en
 * toda la aplicación; "Guardar para todos" los deja para todos los usuarios.
 *
 * La vista previa muestra una grilla de Syncfusion real (`apariencia-vista-previa`, con su barra,
 * filtros, selección y hover) en lugar de una tabla de maqueta: así se ve exactamente cómo quedan
 * las grillas de la aplicación con la paleta elegida. Sus filas son de muestra.
 */
@Component({
  selector: 'erp-apariencia',
  imports: [
    BarraGrilla,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatChipsModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>palette</mat-icon> Apariencia</h1>
      <span class="espacio"></span>
      @if (sucio()) {
        <span class="sin-guardar"><mat-icon>edit</mat-icon> Vista previa sin guardar</span>
      }
    </header>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    <div class="columnas">
      <section class="tarjeta">
        <h2>Logo de la empresa</h2>
        @if (hayLogo()) {
          <div class="logo"><img [src]="urlLogo" alt="Logo de la empresa" /></div>
          <h3>Colores del logo</h3>
          @if (colores().length === 0) {
            <p class="tenue">
              No se encontraron colores en el logo (¿es todo blanco o transparente?). Elija los
              colores a mano.
            </p>
          } @else {
            <p class="tenue">Haga clic en un color para usarlo como {{ tituloRol() }}.</p>
            <div class="muestras">
              @for (c of colores(); track c) {
                <button
                  class="muestra"
                  [style.background]="c"
                  (click)="usar(c)"
                  [matTooltip]="c + ' → ' + tituloRol()"
                  [attr.aria-label]="'Usar ' + c + ' como ' + tituloRol()"
                ></button>
              }
            </div>
            <button mat-stroked-button (click)="sugerir()" [disabled]="ocupado()">
              <mat-icon>auto_awesome</mat-icon> Sugerir paleta desde el logo
            </button>
          }
        } @else {
          <p class="aviso">
            <mat-icon>image_not_supported</mat-icon>
            No hay logo cargado. Súbalo en Dolibarr (Configuración › Empresa/Organización) para
            sugerir los colores; mientras tanto puede elegirlos a mano.
          </p>
        }
      </section>

      <section class="tarjeta">
        <h2>Colores de la interfaz</h2>
        <mat-button-toggle-group
          [value]="rolActivo()"
          (change)="rolActivo.set($event.value)"
          aria-label="Color a cambiar"
          class="roles"
        >
          @for (r of roles; track r.rol) {
            <mat-button-toggle [value]="r.rol">
              <span class="punto" [style.background]="valor(r.rol) ?? 'transparent'"></span>
              {{ r.titulo }}
            </mat-button-toggle>
          }
        </mat-button-toggle-group>

        @for (r of roles; track r.rol) {
          <div class="rol" [class.activo]="rolActivo() === r.rol">
            <div class="rol-titulo">
              <strong>{{ r.titulo }}</strong>
              <span class="tenue">{{ r.ayuda }}</span>
            </div>
            <div class="rol-valor">
              <input
                type="color"
                [value]="valor(r.rol) ?? colorAuto(r.rol)"
                (input)="cambiar(r.rol, $any($event.target).value)"
                (focus)="rolActivo.set(r.rol)"
                [attr.aria-label]="'Elegir color ' + r.titulo"
              />
              <code>{{ valor(r.rol) ?? 'automático' }}</code>
              @if (r.rol !== 'primario') {
                <mat-checkbox
                  [checked]="valor(r.rol) === null"
                  (change)="cambiar(r.rol, $event.checked ? null : colorAuto(r.rol))"
                  >Automático</mat-checkbox
                >
              }
            </div>
            @if (escala(r.rol); as e) {
              <div class="escala" aria-hidden="true">
                @for (t of e; track $index) {
                  <span [style.background]="t"></span>
                }
              </div>
            }
          </div>
        }
        <p class="tenue nota">
          Los tonos se ajustan para que el texto siempre se lea (contraste AA): el botón principal
          usa un tono medio del color elegido.
        </p>
      </section>

      <section class="tarjeta vista">
        <h2>Vista previa</h2>
        <div class="demo-botones">
          <button mat-flat-button><mat-icon>save</mat-icon> Guardar</button>
          <button mat-stroked-button>Cancelar</button>
          <button mat-button>Enlace</button>
        </div>
        <mat-chip-set>
          <mat-chip highlighted>Seleccionado</mat-chip>
          <mat-chip>Chip</mat-chip>
        </mat-chip-set>
        <div class="demo-chips">
          <span class="chip principal">Principal</span>
          <span class="chip secundario">Secundario</span>
          <span class="chip terciario">Terciario</span>
        </div>
        <ejs-grid
          class="demo-grilla"
          erpVistaGrilla="apariencia-vista-previa"
          #vista="vistaGrilla"
          [dataSource]="demoVista()"
          locale="es"
          [selectedRowIndex]="1"
          [allowSorting]="true"
          [allowFiltering]="true"
          [filterSettings]="{
            type: 'FilterBar',
            showFilterBarOperator: false,
            showFilterBarStatus: false,
          }"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="filtrosDemo.filtros().size"
              (excel)="exportarDemo(vista, 'excel')"
              (csv)="exportarDemo(vista, 'csv')"
              (recargar)="filtrosDemo.limpiar()"
              (quitarFiltros)="filtrosDemo.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="producto" headerText="Producto" width="200">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="producto" tipo="texto" [filtros]="filtrosDemo" />
              </ng-template>
            </e-column>
            <e-column
              field="precio"
              headerText="Precio"
              width="130"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-f>{{ f.precioTexto }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="precio" tipo="numero" [filtros]="filtrosDemo" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
        <p class="tenue">Toda la aplicación (menú, grillas y fichas) ya muestra estos colores.</p>
      </section>
    </div>

    <footer class="pie">
      @if (guardada()) {
        <button mat-button class="peligro" (click)="restablecer()" [disabled]="ocupado()">
          <mat-icon>restart_alt</mat-icon> Volver a los colores de fábrica
        </button>
      }
      <span class="espacio"></span>
      <button mat-button (click)="descartar()" [disabled]="!sucio() || ocupado()">
        Descartar vista previa
      </button>
      <button mat-flat-button (click)="guardar()" [disabled]="!sucio() || ocupado()">
        <mat-icon>groups</mat-icon> Guardar para todos
      </button>
    </footer>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      gap: 1rem;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .espacio {
      flex: 1;
    }
    .sin-guardar {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-tertiary-container);
      background: var(--mat-sys-tertiary-container);
      padding: 0.25rem 0.6rem;
    }
    .sin-guardar mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .columnas {
      display: grid;
      grid-template-columns: minmax(16rem, 1fr) minmax(22rem, 1.4fr) minmax(16rem, 1fr);
      gap: 0.75rem;
      align-items: start;
    }
    @media (max-width: 1200px) {
      .columnas {
        grid-template-columns: 1fr 1fr;
      }
      .vista {
        grid-column: 1 / -1;
      }
    }
    @media (max-width: 760px) {
      .columnas {
        grid-template-columns: 1fr;
      }
    }
    .tarjeta {
      background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline-variant);
      padding: 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      min-width: 0;
    }
    h2 {
      margin: 0;
      font: var(--mat-sys-title-medium);
    }
    h3 {
      margin: 0.25rem 0 0;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .logo {
      display: grid;
      place-items: center;
      min-height: 8rem;
      padding: 1rem;
      background: repeating-conic-gradient(#f2f2f2 0% 25%, #ffffff 0% 50%) 50% / 16px 16px;
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .logo img {
      max-width: 100%;
      max-height: 10rem;
      object-fit: contain;
    }
    .tenue {
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .aviso {
      display: flex;
      gap: 0.5rem;
      margin: 0;
      padding: 0.75rem;
      font-size: 0.875rem;
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .muestras {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .muestra {
      width: 2.75rem;
      height: 2.75rem;
      border: 1px solid var(--mat-sys-outline);
      cursor: pointer;
      padding: 0;
    }
    .muestra:hover,
    .muestra:focus-visible {
      outline: 3px solid var(--mat-sys-primary);
      outline-offset: 2px;
    }
    .roles {
      flex-wrap: wrap;
    }
    .punto {
      display: inline-block;
      width: 0.9rem;
      height: 0.9rem;
      margin-right: 0.35rem;
      vertical-align: -2px;
      border: 1px solid var(--mat-sys-outline);
    }
    .rol {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.75rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-left-width: 4px;
    }
    .rol.activo {
      border-left-color: var(--mat-sys-primary);
      background: var(--mat-sys-surface-container-low);
    }
    .rol-titulo {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
    }
    .rol-valor {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      flex-wrap: wrap;
    }
    input[type='color'] {
      width: 3rem;
      height: 2.25rem;
      padding: 0;
      border: 1px solid var(--mat-sys-outline);
      background: none;
      cursor: pointer;
    }
    code {
      font-size: 0.9rem;
    }
    .escala {
      display: flex;
      height: 1.25rem;
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .escala span {
      flex: 1;
    }
    .nota {
      margin-top: 0.25rem;
    }
    .demo-botones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .demo-chips {
      display: flex;
      gap: 0.4rem;
      flex-wrap: wrap;
    }
    .chip {
      padding: 0.15rem 0.6rem;
      font-size: 0.8rem;
      font-weight: 600;
    }
    .chip.principal {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip.secundario {
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .chip.terciario {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .pie {
      position: sticky;
      bottom: -0.75rem;
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline-variant);
    }
    button.peligro {
      color: var(--mat-sys-error);
    }
  `,
})
export class AparienciaPagina implements OnDestroy {
  private readonly apariencia = inject(AparienciaService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  protected readonly roles = ROLES;
  protected readonly urlLogo = `${URL_LOGO}?t=${Date.now()}`;
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly colores = signal<string[]>([]);
  protected readonly rolActivo = signal<Rol>('primario');
  /** Lo que se está viendo (vista previa); null = colores de fábrica. */
  protected readonly borrador = signal<PaletaInterfaz | null>(null);

  protected readonly guardada = computed(() => this.apariencia.guardada()?.paleta ?? null);
  protected readonly hayLogo = computed(() => this.apariencia.guardada()?.hayLogo ?? false);
  protected readonly sucio = computed(
    () => JSON.stringify(this.borrador()) !== JSON.stringify(this.guardada()),
  );
  protected readonly tituloRol = computed(
    () => ROLES.find((r) => r.rol === this.rolActivo())?.titulo.toLowerCase() ?? '',
  );
  /** Esquema de la vista previa (para la escala de cada color). */
  private readonly esquema = computed(() => {
    const b = this.borrador();
    return b ? esquemaMaterial(b) : null;
  });

  protected readonly filtrosDemo = new FiltrosGrilla();
  protected readonly demoVista = computed(() =>
    DEMO.filter((f) => this.filtrosDemo.cumple(f as unknown as Record<string, unknown>)),
  );

  constructor() {
    inject(Syncfusion).preparar();
    void this.iniciar();
  }

  protected exportarDemo(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.demoVista().map(({ producto, precio }) => ({ producto, precio })),
      'apariencia-vista-previa',
    );
  }

  ngOnDestroy(): void {
    // Al salir sin guardar, la aplicación vuelve a la paleta guardada.
    if (this.sucio()) this.apariencia.aplicar(this.guardada());
  }

  private async iniciar(): Promise<void> {
    this.ocupado.set(true);
    try {
      await this.apariencia.cargar();
      this.borrador.set(this.guardada());
      if (this.hayLogo()) this.colores.set(await this.apariencia.coloresDelLogo());
    } catch (e) {
      this.error.set(`No se pudo leer el logo: ${mensajeDeError(e)}`);
    } finally {
      this.ocupado.set(false);
    }
  }

  protected valor(rol: Rol): string | null {
    return this.borrador()?.[rol] ?? null;
  }

  /** Color que se usa cuando el rol está en automático (o el principal de fábrica). */
  protected colorAuto(rol: Rol): string {
    const e = this.esquema();
    const rolMaterial = { primario: 'primary', secundario: 'secondary', terciario: 'tertiary' }[
      rol
    ];
    return e?.[rolMaterial] ?? this.resueltoDeFabrica(rolMaterial);
  }

  private resueltoDeFabrica(rol: string): string {
    const prueba = document.createElement('span');
    prueba.style.color = `var(--mat-sys-${rol})`;
    document.body.appendChild(prueba);
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(prueba).color);
    prueba.remove();
    if (!m) return '#005cbb';
    return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`;
  }

  /** Escala de tonos del rol (claro → oscuro) para ver qué produce el color. */
  protected escala(rol: Rol): string[] | null {
    const e = this.esquema();
    if (!e) return null;
    const n = { primario: 'primary', secundario: 'secondary', terciario: 'tertiary' }[rol];
    return [
      e[`${n}-fixed`],
      e[`${n}-container`],
      e[`${n}-fixed-dim`],
      e[n],
      e[`on-${n}-container`],
      e[`on-${n}-fixed`],
    ].filter((x): x is string => !!x);
  }

  protected cambiar(rol: Rol, valor: string | null): void {
    const hex = valor === null ? null : hexValido(valor);
    const actual = this.borrador() ?? {
      primario: this.colorAuto('primario'),
      secundario: null,
      terciario: null,
    };
    const nuevo: PaletaInterfaz = {
      ...actual,
      [rol]: rol === 'primario' ? (hex ?? actual.primario) : hex,
    };
    this.borrador.set(nuevo);
    this.apariencia.aplicar(nuevo);
  }

  protected usar(color: string): void {
    this.cambiar(this.rolActivo(), color);
  }

  protected sugerir(): void {
    const p = sugerirPaleta(this.colores());
    if (!p) return;
    this.borrador.set(p);
    this.apariencia.aplicar(p);
    this.aviso.open('Paleta sugerida desde el logo. Revísela y guárdela para todos.', 'Cerrar', {
      duration: 4000,
    });
  }

  protected descartar(): void {
    this.borrador.set(this.guardada());
    this.apariencia.aplicar(this.guardada());
  }

  protected async guardar(): Promise<void> {
    const b = this.borrador();
    if (!b) return this.restablecer();
    await this.ejecutar(async () => {
      await this.apariencia.guardar(b);
      this.borrador.set(this.guardada());
      this.aviso.open('Colores guardados para todos los usuarios.', 'Cerrar', { duration: 4000 });
    });
  }

  protected async restablecer(): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Volver a los colores de fábrica',
      mensaje: 'Todos los usuarios verán de nuevo los colores originales de la aplicación.',
      aceptar: 'Volver a fábrica',
      icono: 'restart_alt',
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      await this.apariencia.restablecer();
      this.borrador.set(null);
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
