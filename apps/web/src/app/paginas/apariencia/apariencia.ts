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
import {
  type ColorIndicador,
  completarPaleta,
  esquemaMaterial,
  INDICADORES_FABRICA,
  NEGATIVO_FABRICA,
  type PaletaInterfaz,
  type PaletaSugerida,
  sugerirPaletas,
  UMBRALES_MARGEN_FABRICA,
  ZONAS as CLAVES_ZONAS,
  type ZonaPaleta,
} from '../../nucleo/apariencia/color';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';

type Rol = 'primario' | 'secundario' | 'terciario';
/** Lo que recibe el color de una muestra del logo: uno de los tres roles o una zona. */
type Campo = Rol | ZonaPaleta | ColorIndicador;
type Umbral = 'umbralMargenAlto' | 'umbralMargenBajo';

/** Filas de muestra de la grilla de la vista previa (no son datos: solo enseñan los colores). */
const DEMO = [
  { producto: 'Arroz 500 g', precio: 3500, precioTexto: '$ 3.500' },
  { producto: 'Aceite 900 ml', precio: 9950, precioTexto: '$ 9.950' },
  { producto: 'Café 250 g', precio: 12900, precioTexto: '$ 12.900' },
  { producto: 'Devolución arroz', precio: -3500, precioTexto: '-$ 3.500' },
];

const ZONAS: Array<{ zona: ZonaPaleta; titulo: string; ayuda: string }> = [
  {
    zona: 'menu',
    titulo: 'Menú lateral',
    ayuda: 'Fondo del menú. Oscuro (p. ej. #064e3b o #0f172a): el texto pasa a claro solo.',
  },
  {
    zona: 'barra',
    titulo: 'Barra superior',
    ayuda: 'Fondo de la barra con el logo y el usuario (p. ej. blanca #ffffff).',
  },
  {
    zona: 'seleccion',
    titulo: 'Fila seleccionada',
    ayuda: 'Fondo de la fila activa en todas las grillas.',
  },
  {
    zona: 'insignia',
    titulo: 'Insignia del rol',
    ayuda: 'Etiqueta Administrador / SuperAdmin de la barra superior (p. ej. índigo #eef2ff).',
  },
  {
    zona: 'accion',
    titulo: 'Botón principal',
    ayuda: 'Guardar, crear, confirmar (p. ej. verde #16a34a). Predeterminado: el principal.',
  },
  {
    zona: 'negativo',
    titulo: 'Valores negativos',
    ayuda: 'Montos y cantidades menores que cero en las grillas. Predeterminado: rojo.',
  },
];

/** Indicadores y tipos de documento, por grupo (fila de la tarjeta "Indicadores y documentos"). */
const INDICADORES: Array<{
  grupo: string;
  ayuda: string;
  items: Array<{ clave: ColorIndicador; titulo: string }>;
}> = [
  {
    grupo: 'Semáforo del costo',
    ayuda: 'Fondo de "Compra nueva" en Cambios de precio: si el costo subió, bajó o quedó igual.',
    items: [
      { clave: 'sube', titulo: 'Subió' },
      { clave: 'baja', titulo: 'Bajó' },
      { clave: 'igual', titulo: 'Igual' },
    ],
  },
  {
    grupo: 'Salud del margen',
    ayuda: 'Color de "Venta − compra": alto, estándar (entre los umbrales) y bajo.',
    items: [
      { clave: 'margenAlto', titulo: 'Alto' },
      { clave: 'margenMedio', titulo: 'Estándar' },
      { clave: 'margenBajo', titulo: 'Bajo' },
    ],
  },
  {
    grupo: 'Enlaces',
    ayuda: 'Enlaces a documentos ("Origen") y en las grillas: se ven clicables.',
    items: [{ clave: 'enlace', titulo: 'Enlace' }],
  },
  {
    grupo: 'Tipos de documento',
    ayuda: 'Etiqueta del tipo en los listados y recuadro de la ficha de cada documento.',
    items: [
      { clave: 'docFacturaVenta', titulo: 'Factura de venta' },
      { clave: 'docFacturaCompra', titulo: 'Factura de compra' },
      { clave: 'docNotaCredito', titulo: 'Nota crédito' },
      { clave: 'docSoporte', titulo: 'Documento soporte' },
      { clave: 'docAnticipo', titulo: 'Anticipo' },
    ],
  },
];

/** Lo que una paleta sugerida reemplaza (los indicadores y documentos elegidos se conservan). */
const CLAVES_SUGERIDAS: ReadonlyArray<keyof PaletaInterfaz> = [
  'primario',
  'secundario',
  'terciario',
  ...CLAVES_ZONAS,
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
    Atajo,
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
          }
        } @else {
          <p class="aviso">
            <mat-icon>image_not_supported</mat-icon>
            No hay logo cargado. Súbalo en el ERP clásico (Configuración › Empresa/Organización) para
            sugerir los colores; mientras tanto puede elegirlos a mano.
          </p>
        }
        <button mat-stroked-button erpAtajo="S" (click)="sugerir()" [disabled]="ocupado()">
          <mat-icon>auto_awesome</mat-icon>
          {{
            colores().length
              ? 'Sugerir paletas desde el logo'
              : 'Sugerir paletas desde el principal'
          }}
        </button>
        @if (sugeridas().length) {
          <h3>Paletas sugeridas</h3>
          <p class="tenue">Haga clic en una para verla en toda la aplicación.</p>
          <div class="sugeridas">
            @for (x of sugeridas(); track x.nombre) {
              <button
                class="sugerida"
                [class.elegida]="esElegida(x)"
                (click)="usarPaleta(x)"
                [attr.aria-pressed]="esElegida(x)"
              >
                <span class="mini" aria-hidden="true">
                  <span class="mini-barra" [style.background]="x.paleta.barra ?? '#ffffff'">
                    <span [style.background]="x.paleta.insignia ?? '#e8def8'"></span>
                  </span>
                  <span class="mini-cuerpo">
                    <span class="mini-menu" [style.background]="x.paleta.menu ?? '#f7f9ff'"></span>
                    <span class="mini-contenido">
                      <span class="mini-fila" [style.background]="x.paleta.seleccion"></span>
                      <span
                        class="mini-boton"
                        [style.background]="x.paleta.accion ?? x.paleta.primario"
                      ></span>
                    </span>
                  </span>
                </span>
                <span class="sugerida-texto">
                  <strong>{{ x.nombre }}</strong>
                  <span class="tenue">{{ x.descripcion }}</span>
                </span>
              </button>
            }
          </div>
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

        <h3>Zonas y estados</h3>
        @for (z of zonas; track z.zona) {
          <div class="rol" [class.activo]="rolActivo() === z.zona">
            <div class="rol-titulo">
              <strong>{{ z.titulo }}</strong>
              <span class="tenue">{{ z.ayuda }}</span>
            </div>
            <div class="rol-valor">
              <input
                type="color"
                [value]="valor(z.zona) ?? colorZona(z.zona)"
                (input)="cambiar(z.zona, $any($event.target).value)"
                (focus)="rolActivo.set(z.zona)"
                [attr.aria-label]="'Elegir color ' + z.titulo"
              />
              <code>{{ valor(z.zona) ?? 'predeterminado' }}</code>
              <mat-checkbox
                [checked]="valor(z.zona) === null"
                (change)="cambiar(z.zona, $event.checked ? null : colorZona(z.zona))"
                >Predeterminado</mat-checkbox
              >
            </div>
          </div>
        }
      </section>

      <section class="tarjeta vista">
        <h2>Vista previa</h2>
        <div class="demo-barra">
          <span class="demo-marca">Integros ERP</span>
          <span class="espacio"></span>
          <span class="demo-insignia">Administrador</span>
        </div>
        <div class="demo-menu">
          <span class="demo-item activo">Facturas de compra</span>
          <span class="demo-item">Proveedores</span>
        </div>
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
        <p class="tenue">
          Toda la aplicación (menú, barra, grillas y fichas) ya muestra estos colores. La segunda
          fila de la grilla está seleccionada y la última es un valor negativo.
        </p>
        <div class="demo-indicadores">
          <span class="erp-semaforo" data-tendencia="sube">↑ $ 4.200</span>
          <span class="erp-semaforo" data-tendencia="baja">↓ $ 3.900</span>
          <span class="erp-semaforo" data-tendencia="igual">$ 4.000</span>
        </div>
        <div class="demo-indicadores">
          <span class="erp-margen" data-salud="alto">15 %</span>
          <span class="erp-margen" data-salud="medio">10 %</span>
          <span class="erp-margen" data-salud="bajo">6 %</span>
          <a class="erp-enlace" href="javascript:void(0)" (click)="$event.preventDefault()"
            >Factura SI2612-0026</a
          >
        </div>
        <div class="demo-indicadores">
          <span class="erp-tipo-doc" data-doc="factura-venta">Factura</span>
          <span class="erp-tipo-doc" data-doc="factura-compra">Factura compra</span>
          <span class="erp-tipo-doc" data-doc="nota-credito">Nota crédito</span>
          <span class="erp-tipo-doc" data-doc="documento-soporte">Documento soporte</span>
          <span class="erp-tipo-doc" data-doc="anticipo">Anticipo</span>
        </div>
      </section>

      <section class="tarjeta indicadores">
        <h2>Indicadores y documentos</h2>
        <div class="grupos">
          @for (g of indicadores; track g.grupo) {
            <div class="rol" [class.activo]="enGrupo(g.items)">
              <div class="rol-titulo">
                <strong>{{ g.grupo }}</strong>
                <span class="tenue">{{ g.ayuda }}</span>
              </div>
              @for (i of g.items; track i.clave) {
                <div class="rol-valor">
                  <input
                    type="color"
                    [value]="valor(i.clave) ?? fabrica[i.clave]"
                    (input)="cambiar(i.clave, $any($event.target).value)"
                    (focus)="rolActivo.set(i.clave)"
                    [attr.aria-label]="'Elegir color ' + g.grupo + ': ' + i.titulo"
                  />
                  <span class="nombre-item" [matTooltip]="valor(i.clave) ?? fabrica[i.clave]">{{
                    i.titulo
                  }}</span>
                  <mat-checkbox
                    [checked]="valor(i.clave) === null"
                    (change)="cambiar(i.clave, $event.checked ? null : fabrica[i.clave])"
                    >Predeterminado</mat-checkbox
                  >
                </div>
              }
              @if (g.grupo === 'Salud del margen') {
                <div class="rol-valor umbrales">
                  <label
                    >Alto si supera
                    <input
                      type="number"
                      step="0.5"
                      [value]="umbral('umbralMargenAlto')"
                      (change)="cambiarUmbral('umbralMargenAlto', $any($event.target).value)"
                    />
                    %</label
                  >
                  <label
                    >Bajo si es menor que
                    <input
                      type="number"
                      step="0.5"
                      [value]="umbral('umbralMargenBajo')"
                      (change)="cambiarUmbral('umbralMargenBajo', $any($event.target).value)"
                    />
                    %</label
                  >
                </div>
                @if (umbralesInvalidos()) {
                  <p class="error" role="alert">
                    <mat-icon>error</mat-icon> El margen bajo no puede ser mayor que el alto.
                  </p>
                }
              }
            </div>
          }
          <div class="rol">
            <div class="rol-titulo">
              <strong>Indicadores de los listados</strong>
              <span class="tenue"
                >Tarjetas con totales (pendiente, vencido, notas crédito…) encima de la grilla,
                calculadas con los mismos filtros.</span
              >
            </div>
            @for (l of listadosKpi; track l.clave) {
              <mat-checkbox
                [checked]="kpiEncendido(l.clave)"
                (change)="cambiarKpi(l.clave, $event.checked)"
                >{{ l.titulo }}</mat-checkbox
              >
            }
          </div>
        </div>
      </section>
    </div>

    <footer class="pie">
      @if (guardada()) {
        <button mat-button class="peligro" (click)="restablecer()" [disabled]="ocupado()">
          <mat-icon>restart_alt</mat-icon> Volver a los colores de fábrica
        </button>
      }
      <span class="espacio"></span>
      <button mat-button erpAtajo="D" (click)="descartar()" [disabled]="!sucio() || ocupado()">
        Descartar vista previa
      </button>
      <button mat-flat-button erpAtajo="A" (click)="guardar()"
        [disabled]="!sucio() || ocupado() || umbralesInvalidos()"
      >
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
    .sugeridas {
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
    }
    .sugerida {
      display: flex;
      gap: 0.6rem;
      align-items: center;
      padding: 0.4rem;
      text-align: left;
      background: var(--mat-sys-surface);
      color: var(--mat-sys-on-surface);
      border: 1px solid var(--mat-sys-outline-variant);
      cursor: pointer;
      font: inherit;
    }
    .sugerida:hover,
    .sugerida:focus-visible {
      border-color: var(--mat-sys-primary);
    }
    .sugerida.elegida {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: -2px;
      background: var(--mat-sys-surface-container-low);
    }
    .sugerida-texto {
      display: flex;
      flex-direction: column;
      gap: 0.1rem;
      min-width: 0;
    }
    .mini {
      flex: none;
      display: flex;
      flex-direction: column;
      width: 4.5rem;
      height: 3rem;
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .mini-barra {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      height: 0.7rem;
      padding: 0 0.15rem;
      border-bottom: 1px solid rgb(0 0 0 / 0.08);
    }
    .mini-barra span {
      width: 0.9rem;
      height: 0.35rem;
    }
    .mini-cuerpo {
      flex: 1;
      display: flex;
    }
    .mini-menu {
      width: 1.2rem;
    }
    .mini-contenido {
      flex: 1;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 0.2rem;
      background: #ffffff;
    }
    .mini-fila {
      height: 0.4rem;
    }
    .mini-boton {
      align-self: flex-end;
      width: 1.3rem;
      height: 0.45rem;
    }
    .demo-barra {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.4rem 0.6rem;
      background: var(--erp-barra-fondo, var(--mat-sys-surface));
      color: var(--erp-barra-texto, var(--mat-sys-on-surface));
      border: 1px solid var(--erp-barra-borde, var(--mat-sys-outline-variant));
    }
    .demo-marca {
      font-weight: 600;
      color: var(--erp-barra-marca, var(--mat-sys-primary));
    }
    .demo-insignia {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      font-weight: 700;
      background: var(--erp-insignia-fondo, var(--mat-sys-tertiary-container));
      color: var(--erp-insignia-texto, var(--mat-sys-on-tertiary-container));
    }
    .demo-menu {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 0.3rem;
      background: var(--erp-menu-fondo, var(--mat-sys-surface));
      border: 1px solid var(--erp-menu-borde, var(--mat-sys-outline-variant));
    }
    .demo-item {
      position: relative;
      padding: 0.35rem 0.6rem;
      font-size: 0.875rem;
      color: var(--erp-menu-texto, var(--mat-sys-on-surface-variant));
    }
    .demo-item.activo {
      font-weight: 600;
      background: var(--erp-menu-activo, var(--mat-sys-secondary-container));
      color: var(--erp-menu-texto-fuerte, var(--mat-sys-on-secondary-container));
      box-shadow: inset 3px 0 0 var(--erp-menu-acento, var(--mat-sys-primary));
    }
    .indicadores {
      grid-column: 1 / -1;
    }
    .grupos {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr));
      gap: 0.75rem;
      align-items: start;
    }
    .indicadores .rol-valor {
      flex-wrap: nowrap;
    }
    .indicadores .rol-valor.umbrales {
      flex-wrap: wrap;
    }
    .umbrales label {
      white-space: nowrap;
    }
    .nombre-item {
      flex: 1;
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .umbrales label {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      font-size: 0.875rem;
    }
    .umbrales input {
      width: 4.5rem;
      padding: 0.3rem;
      text-align: right;
      border: 1px solid var(--mat-sys-outline);
      font: inherit;
    }
    .demo-indicadores {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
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
  protected readonly zonas = ZONAS;
  protected readonly indicadores = INDICADORES;
  protected readonly fabrica = INDICADORES_FABRICA;
  protected readonly listadosKpi = [
    { clave: 'facturas-proveedor', titulo: 'Facturas de proveedor' },
    { clave: 'facturas-venta', titulo: 'Facturas de venta' },
    { clave: 'ordenes-compra', titulo: 'Órdenes de compra' },
    { clave: 'pedidos', titulo: 'Pedidos' },
    { clave: 'presupuestos', titulo: 'Presupuestos' },
    { clave: 'recibos', titulo: 'Recibos de caja' },
    { clave: 'egresos', titulo: 'Comprobantes de egreso' },
    { clave: 'viaticos', titulo: 'Gastos y viáticos' },
  ];
  protected readonly sugeridas = signal<PaletaSugerida[]>([]);
  protected readonly urlLogo = `${URL_LOGO}?t=${Date.now()}`;
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly colores = signal<string[]>([]);
  protected readonly rolActivo = signal<Campo>('primario');
  /** Lo que se está viendo (vista previa); null = colores de fábrica. */
  protected readonly borrador = signal<PaletaInterfaz | null>(null);

  protected readonly guardada = computed(() => this.apariencia.guardada()?.paleta ?? null);
  protected readonly hayLogo = computed(() => this.apariencia.guardada()?.hayLogo ?? false);
  protected readonly sucio = computed(
    () => JSON.stringify(this.borrador()) !== JSON.stringify(this.guardada()),
  );
  protected readonly tituloRol = computed(() => {
    const a = this.rolActivo();
    const t =
      ROLES.find((r) => r.rol === a)?.titulo ??
      ZONAS.find((z) => z.zona === a)?.titulo ??
      INDICADORES.flatMap((g) => g.items.map((i) => ({ ...i, grupo: g.grupo })))
        .filter((i) => i.clave === a)
        .map((i) => `${i.grupo}: ${i.titulo}`)[0];
    return t?.toLowerCase() ?? '';
  });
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

  protected valor(campo: Campo): string | null {
    return this.borrador()?.[campo] ?? null;
  }

  protected enGrupo(items: Array<{ clave: ColorIndicador }>): boolean {
    const a = this.rolActivo();
    return items.some((i) => i.clave === a);
  }

  protected umbral(u: Umbral): number {
    const fabrica =
      u === 'umbralMargenAlto' ? UMBRALES_MARGEN_FABRICA.alto : UMBRALES_MARGEN_FABRICA.bajo;
    return this.borrador()?.[u] ?? fabrica;
  }

  protected kpiEncendido(listado: string): boolean {
    return !(this.borrador()?.kpisApagados ?? []).includes(listado);
  }

  protected cambiarKpi(listado: string, encendido: boolean): void {
    const actual = this.borrador() ?? completarPaleta({ primario: this.colorAuto('primario') });
    const apagados = new Set(actual.kpisApagados);
    if (encendido) apagados.delete(listado);
    else apagados.add(listado);
    const nuevo: PaletaInterfaz = { ...actual, kpisApagados: [...apagados].sort() };
    this.borrador.set(nuevo);
    this.apariencia.aplicar(nuevo);
  }

  protected readonly umbralesInvalidos = computed(
    () => this.umbral('umbralMargenBajo') > this.umbral('umbralMargenAlto'),
  );

  /** Umbral de la salud del margen; vacío vuelve al de fábrica. */
  protected cambiarUmbral(u: Umbral, texto: string): void {
    const n = texto.trim() === '' ? null : Number(texto);
    const valor = n === null || !Number.isFinite(n) ? null : n;
    const actual = this.borrador() ?? completarPaleta({ primario: this.colorAuto('primario') });
    const nuevo: PaletaInterfaz = { ...actual, [u]: valor };
    this.borrador.set(nuevo);
    this.apariencia.aplicar(nuevo);
  }

  /** Color con el que arranca una zona al quitarle "Predeterminado". */
  protected colorZona(zona: ZonaPaleta): string {
    const e = this.esquema();
    const primario = this.valor('primario') ?? this.colorAuto('primario');
    switch (zona) {
      case 'menu':
        return '#0f172a';
      case 'barra':
        return '#ffffff';
      case 'seleccion':
        return e?.['primary-container'] ?? '#d8e2ff';
      case 'insignia':
        return '#eef2ff';
      case 'accion':
        return primario;
      case 'negativo':
        return NEGATIVO_FABRICA;
    }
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

  protected cambiar(campo: Campo, valor: string | null): void {
    const hex = valor === null ? null : hexValido(valor);
    const actual = this.borrador() ?? completarPaleta({ primario: this.colorAuto('primario') });
    const nuevo: PaletaInterfaz = {
      ...actual,
      [campo]: campo === 'primario' ? (hex ?? actual.primario) : hex,
    };
    this.borrador.set(nuevo);
    this.apariencia.aplicar(nuevo);
  }

  protected usar(color: string): void {
    this.cambiar(this.rolActivo(), color);
  }

  /** Varias paletas completas desde el logo (sin logo, desde el principal actual). */
  protected sugerir(): void {
    const base = this.colores().length
      ? this.colores()
      : [this.valor('primario') ?? this.colorAuto('primario')];
    const lista = sugerirPaletas(base);
    this.sugeridas.set(lista);
    const primera = lista[0];
    if (primera) this.usarPaleta(primera);
  }

  protected usarPaleta(x: PaletaSugerida): void {
    const actual = this.borrador();
    const p: PaletaInterfaz = actual ? { ...actual } : { ...x.paleta };
    for (const k of CLAVES_SUGERIDAS) Object.assign(p, { [k]: x.paleta[k] });
    this.borrador.set(p);
    this.apariencia.aplicar(p);
    this.aviso.open(`Paleta "${x.nombre}": revísela y guárdela para todos.`, 'Cerrar', {
      duration: 3000,
    });
  }

  protected esElegida(x: PaletaSugerida): boolean {
    const b = this.borrador();
    return !!b && CLAVES_SUGERIDAS.every((k) => b[k] === x.paleta[k]);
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
