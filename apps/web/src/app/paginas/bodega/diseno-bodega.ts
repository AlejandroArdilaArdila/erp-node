import {
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  type GridComponent,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { firstValueFrom } from 'rxjs';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  BodegaApi,
  colorOcupacion,
  leerPosicion,
  ocupacionRack,
  type PasilloBodega,
  type RackBodega,
  tamanoPasillo,
  type VistaBodega,
} from './bodega-api';
import { DialogoCategoriasRack } from './dialogo-categorias-rack';
import { DialogoPasillo } from './dialogo-pasillo';
import { DialogoRacksPasillo } from './dialogo-racks-pasillo';

/** Fila de la grilla: el pasillo con sus totales. */
interface FilaPasillo {
  id: number;
  codigo: string;
  tipo: string;
  racks: string;
  izquierdo: string;
  derecho: string;
  posiciones: number;
  posicionesTotales: number;
  unidades: number;
  ocupacion: number;
  capacidad: number | null;
}

/** El pasillo dibujado en el plano. */
interface Dibujo {
  p: PasilloBodega;
  left: number;
  top: number;
  angle: number;
  ancho: number;
  alto: number;
  color: string;
  racks: Array<{
    x: number;
    ancho: number;
    alto: number;
    rack: RackBodega | null;
    color: string;
    titulo: string;
  }>;
  camino: { x: number; ancho: number };
}

const ANCHO_RACK = 50;
const CAMINO = 40;
const MARGEN = 6;
const PADDING = 10;

const numero = (v: unknown, defecto: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : defecto;
};

/**
 * Bodega (EWM) · Diseño de la bodega (reemplaza custom/integrosewm/src/pasillos/pasillosform.php):
 * el plano de cada almacén con sus pasillos (arrastrar para mover, girar de a 90°) y la grilla de
 * pasillos con sus racks y lo ubicado. El color de cada rack es su ocupación (posiciones con
 * producto sobre niveles × estibas).
 *
 * Atajos: A almacén, N nuevo pasillo, M editar, R racks, O girar, C categorías de rack.
 */
@Component({
  selector: 'erp-diseno-bodega',
  imports: [
    Atajo,
    BarraGrilla,
    DecimalPipe,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>shelves</mat-icon> Diseño de la bodega</h1>
      <mat-form-field class="almacen" subscriptSizing="dynamic">
        <mat-label>Almacén</mat-label>
        <mat-select erpAtajo="A" [ngModel]="idAlmacen()" (ngModelChange)="cambiarAlmacen($event)">
          @for (a of datos()?.almacenes ?? []; track a.id) {
            <mat-option [value]="a.id"
              >{{ a.nombre }}{{ a.abierto ? '' : ' (cerrado)' }}</mat-option
            >
          }
        </mat-select>
      </mat-form-field>
      <div class="tarjetas" aria-label="Resumen del almacén">
        <div class="tarjeta">
          <span>Pasillos</span><strong>{{ pasillos().length | number }}</strong>
        </div>
        <div class="tarjeta">
          <span>Racks</span><strong>{{ totales().racks | number }}</strong>
        </div>
        <div class="tarjeta">
          <span>Posiciones con producto</span>
          <strong
            >{{ totales().posiciones | number }} /
            {{ totales().posicionesTotales | number }}</strong
          >
        </div>
        <div class="tarjeta">
          <span>Unidades ubicadas</span><strong>{{ totales().unidades | number }}</strong>
        </div>
      </div>
    </header>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="acciones">
      @if (puedeEditar()) {
        <button
          mat-flat-button
          type="button"
          erpAtajo="N"
          [disabled]="ocupado() || !idAlmacen()"
          (click)="editarPasillo(null)"
        >
          <mat-icon>add</mat-icon> Nuevo pasillo
        </button>
        <button
          mat-stroked-button
          type="button"
          erpAtajo="M"
          [disabled]="ocupado() || !elegido()"
          (click)="editarPasillo(elegido())"
        >
          <mat-icon>edit</mat-icon> Editar
        </button>
        <button
          mat-stroked-button
          type="button"
          erpAtajo="R"
          [disabled]="ocupado() || !elegido()"
          (click)="editarRacks()"
        >
          <mat-icon>view_column</mat-icon> Racks
        </button>
        <button
          mat-stroked-button
          type="button"
          erpAtajo="O"
          [disabled]="ocupado() || !elegido()"
          (click)="girar()"
        >
          <mat-icon>rotate_right</mat-icon> Girar
        </button>
        <button mat-button type="button" [disabled]="ocupado() || !elegido()" (click)="eliminar()">
          <mat-icon>delete</mat-icon> Eliminar
        </button>
      }
      <button
        mat-button
        type="button"
        erpAtajo="C"
        [disabled]="ocupado() || !datos()"
        (click)="categorias()"
      >
        <mat-icon>category</mat-icon> Categorías de rack
      </button>
      @if (puedeEditar()) {
        <span class="ayuda"
          >Arrastre un pasillo en el plano para moverlo; doble clic para sus racks.</span
        >
      }
    </div>
    <div class="cuerpo">
      <section class="plano" aria-label="Plano del almacén">
        <div class="leyenda">
          <span><i style="background:#cfd8dc"></i>Vacío</span>
          <span><i style="background:#0d6efd"></i>Hasta 25 %</span>
          <span><i style="background:#f2c200"></i>Hasta 50 %</span>
          <span><i style="background:#2e9d4f"></i>Hasta 85 %</span>
          <span><i style="background:#d32f2f"></i>Más de 85 %</span>
        </div>
        @if (dibujos().length === 0) {
          <p class="vacio">
            <mat-icon>info</mat-icon>
            Este almacén no tiene pasillos.
            @if (puedeEditar()) {
              Cree el primero con «Nuevo pasillo».
            }
          </p>
        }
        <svg
          #svg
          [attr.viewBox]="caja()"
          preserveAspectRatio="xMidYMid meet"
          (pointermove)="mover($event)"
          (pointerup)="soltar()"
          (pointerleave)="soltar()"
        >
          @for (d of dibujos(); track d.p.id) {
            <g
              class="pasillo"
              [class.elegido]="d.p.id === seleccionado()"
              [class.movible]="puedeEditar()"
              [attr.transform]="'translate(' + d.left + ' ' + d.top + ') rotate(' + d.angle + ')'"
              (pointerdown)="agarrar($event, d)"
              (dblclick)="editarRacks()"
            >
              <title>Pasillo {{ d.p.codigo }}{{ d.p.tipo ? ' · ' + d.p.tipo : '' }}</title>
              <rect
                class="fondo"
                [attr.width]="d.ancho"
                [attr.height]="d.alto"
                [attr.stroke]="d.color"
              />
              <rect
                class="camino"
                [attr.x]="d.camino.x"
                y="10"
                [attr.width]="d.camino.ancho"
                [attr.height]="d.alto - 20"
              />
              @for (r of d.racks; track r.x) {
                <rect
                  class="rack"
                  [attr.x]="r.x"
                  y="10"
                  [attr.width]="r.ancho"
                  [attr.height]="r.alto"
                  [attr.fill]="r.color"
                >
                  <title>{{ r.titulo }}</title>
                </rect>
              }
              <text
                class="codigo"
                [attr.x]="d.camino.x + d.camino.ancho / 2"
                [attr.y]="d.alto / 2"
                [attr.transform]="
                  'rotate(' +
                  -d.angle +
                  ' ' +
                  (d.camino.x + d.camino.ancho / 2) +
                  ' ' +
                  d.alto / 2 +
                  ')'
                "
              >
                {{ d.p.codigo }}
              </text>
            </g>
          }
        </svg>
      </section>
      <div class="contenedor-grilla" [class.cargando]="ocupado()">
        <ejs-grid
          #grilla
          erpVistaGrilla="bodega-pasillos"
          #vista="vistaGrilla"
          [dataSource]="filas()"
          locale="es"
          height="100%"
          [allowSorting]="true"
          [allowFiltering]="true"
          [filterSettings]="{
            type: 'FilterBar',
            showFilterBarOperator: false,
            showFilterBarStatus: false,
          }"
          [allowResizing]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
          (rowSelected)="seleccionado.set($any($event).data?.id ?? null)"
          (recordDoubleClick)="editarRacks()"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="0"
              [exportable]="true"
              [ocupado]="ocupado()"
              (recargar)="cargar()"
              (quitarFiltros)="grilla.clearFiltering()"
            >
            </erp-barra-grilla>
          </ng-template>
          <e-columns>
            <e-column field="codigo" headerText="Pasillo" width="90" />
            <e-column field="tipo" headerText="Tipo" width="140" />
            <e-column field="racks" headerText="Racks" width="130" />
            <e-column field="izquierdo" headerText="Izquierdo" width="150" />
            <e-column field="derecho" headerText="Derecho" width="150" />
            <e-column
              field="posiciones"
              headerText="Posiciones ocupadas"
              width="120"
              textAlign="Right"
              format="N0"
            />
            <e-column
              field="posicionesTotales"
              headerText="Posiciones"
              width="110"
              textAlign="Right"
              format="N0"
            />
            <e-column
              field="ocupacion"
              headerText="Ocupación %"
              width="110"
              textAlign="Right"
              format="N0"
            />
            <e-column
              field="unidades"
              headerText="Unidades"
              width="110"
              textAlign="Right"
              format="N0"
            />
            <e-column
              field="capacidad"
              headerText="Capacidad"
              width="110"
              textAlign="Right"
              format="N0"
            />
          </e-columns>
        </ejs-grid>
      </div>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 30rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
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
    .almacen {
      width: 16rem;
    }
    .tarjetas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-left: auto;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.35rem 0.75rem;
      min-width: 6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.1rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      color: var(--mat-sys-error);
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
    }
    .ayuda {
      margin-left: auto;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .cuerpo {
      flex: 1;
      min-height: 0;
      display: grid;
      grid-template-columns: minmax(22rem, 1fr) minmax(0, 1fr);
      gap: 0.75rem;
    }
    @media (max-width: 1100px) {
      .cuerpo {
        grid-template-columns: 1fr;
        grid-template-rows: 22rem 1fr;
      }
    }
    .plano {
      display: flex;
      flex-direction: column;
      min-height: 0;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-lowest);
    }
    .leyenda {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
      padding: 0.35rem 0.5rem;
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .leyenda i {
      display: inline-block;
      width: 0.7rem;
      height: 0.7rem;
      margin-right: 0.25rem;
      vertical-align: middle;
    }
    .vacio {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    svg {
      flex: 1;
      width: 100%;
      min-height: 0;
      touch-action: none;
      background-image:
        linear-gradient(var(--mat-sys-outline-variant) 1px, transparent 1px),
        linear-gradient(90deg, var(--mat-sys-outline-variant) 1px, transparent 1px);
      background-size: 25px 25px;
      background-color: var(--mat-sys-surface);
    }
    .pasillo .fondo {
      fill: #eaeaea;
      stroke-width: 3;
    }
    .pasillo .camino {
      fill: #f7f7f7;
    }
    .pasillo .rack {
      stroke: #555;
      stroke-width: 1;
    }
    .pasillo .codigo {
      font: 700 18px sans-serif;
      text-anchor: middle;
      dominant-baseline: middle;
      fill: #333;
      pointer-events: none;
    }
    .pasillo.movible {
      cursor: grab;
    }
    .pasillo.elegido .fondo {
      stroke: var(--mat-sys-primary) !important;
      stroke-width: 5;
      stroke-dasharray: 8 4;
    }
    .contenedor-grilla {
      min-height: 0;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
  `,
})
export class DisenoBodega implements OnInit {
  private readonly api = inject(BodegaApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly svg = viewChild<ElementRef<SVGSVGElement>>('svg');

  protected readonly datos = signal<VistaBodega | null>(null);
  protected readonly idAlmacen = signal<number | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly seleccionado = signal<number | null>(null);
  /** Posición provisional mientras se arrastra (id → left/top). */
  private readonly arrastre = signal<{ id: number; left: number; top: number } | null>(null);
  private agarre: { id: number; dx: number; dy: number; x0: number; y0: number } | null = null;

  protected readonly puedeEditar = computed(() => this.datos()?.puedeEditar ?? false);
  protected readonly pasillos = computed(() =>
    (this.datos()?.pasillos ?? []).filter((p) => p.idAlmacen === this.idAlmacen()),
  );
  protected readonly elegido = computed(
    () => this.pasillos().find((p) => p.id === this.seleccionado()) ?? null,
  );

  protected readonly filas = computed<FilaPasillo[]>(() =>
    this.pasillos().map((p) => {
      const lado = (l: 'izquierdo' | 'derecho') => {
        const tiene = l === 'izquierdo' ? p.rackIzquierdo : p.rackDerecho;
        if (!tiene) return '';
        const r = p.racks.find((x) => x.lado === l);
        return r ? `${r.niveles} niveles × ${r.estibas} estibas` : 'Sin configurar';
      };
      const posiciones = p.racks.reduce((s, r) => s + r.posiciones, 0);
      const totales = p.racks.reduce((s, r) => s + r.niveles * r.estibas, 0);
      return {
        id: p.id,
        codigo: p.codigo,
        tipo: p.tipo,
        racks:
          [p.rackIzquierdo ? 'Izquierdo' : '', p.rackDerecho ? 'Derecho' : '']
            .filter(Boolean)
            .join(' y ') || 'Sin racks',
        izquierdo: lado('izquierdo'),
        derecho: lado('derecho'),
        posiciones,
        posicionesTotales: totales,
        unidades: p.racks.reduce((s, r) => s + r.unidades, 0),
        ocupacion: totales > 0 ? Math.round((posiciones / totales) * 100) : 0,
        capacidad: p.capacidad,
      };
    }),
  );

  protected readonly totales = computed(() => {
    const racks = this.pasillos().flatMap((p) => p.racks);
    return {
      racks: racks.length,
      posiciones: racks.reduce((s, r) => s + r.posiciones, 0),
      posicionesTotales: racks.reduce((s, r) => s + r.niveles * r.estibas, 0),
      unidades: racks.reduce((s, r) => s + r.unidades, 0),
    };
  });

  /** El plano según lo guardado (sin el arrastre en curso). */
  private readonly dibujosBase = computed<Dibujo[]>(() =>
    this.pasillos().map((p) => {
      const pos = leerPosicion(p.posicion);
      const { ancho, alto } = tamanoPasillo(p);
      const sx = numero(pos['scaleX'], 1) || 1;
      const sy = numero(pos['scaleY'], 1) || 1;
      const racks: Dibujo['racks'] = [];
      let x = PADDING * sx;
      const altoRack = alto - 20 * sy;
      const rack = (l: 'izquierdo' | 'derecho') => {
        const r = p.racks.find((k) => k.lado === l) ?? null;
        const oc = r ? ocupacionRack(r) : 0;
        racks.push({
          x,
          ancho: ANCHO_RACK * sx,
          alto: altoRack,
          rack: r,
          color: r ? colorOcupacion(oc) : '#ffffff',
          titulo: r
            ? `Rack ${l}: ${r.niveles} niveles × ${r.estibas} estibas · ${oc} % ocupado · ${r.unidades} unidades`
            : `Rack ${l}: sin configurar`,
        });
        x += (ANCHO_RACK + MARGEN) * sx;
      };
      if (p.rackIzquierdo) rack('izquierdo');
      const camino = { x, ancho: CAMINO * sx };
      x += (CAMINO + MARGEN) * sx;
      if (p.rackDerecho) rack('derecho');
      return {
        p,
        left: numero(pos['left'], 100),
        top: numero(pos['top'], 100),
        angle: numero(pos['angle'], 0),
        ancho,
        alto,
        color: /^#[0-9a-fA-F]{6}$/.test(p.color) ? p.color : '#999999',
        racks,
        camino,
      };
    }),
  );

  protected readonly dibujos = computed<Dibujo[]>(() => {
    const a = this.arrastre();
    return this.dibujosBase().map((d) =>
      a && a.id === d.p.id ? { ...d, left: a.left, top: a.top } : d,
    );
  });

  /**
   * viewBox centrado en los pasillos (esquinas giradas alrededor de su origen, como el ERP clásico)
   * con margen. Se calcula con lo guardado para que no cambie la escala mientras se arrastra.
   */
  protected readonly caja = computed(() => {
    const ds = this.dibujosBase();
    if (ds.length === 0) return '0 0 480 360';
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const d of ds) {
      const rad = (d.angle * Math.PI) / 180;
      const [c, s] = [Math.cos(rad), Math.sin(rad)];
      for (const [x, y] of [
        [0, 0],
        [d.ancho, 0],
        [0, d.alto],
        [d.ancho, d.alto],
      ] as const) {
        const px = d.left + x * c - y * s;
        const py = d.top + x * s + y * c;
        minX = Math.min(minX, px);
        minY = Math.min(minY, py);
        maxX = Math.max(maxX, px);
        maxY = Math.max(maxY, py);
      }
    }
    // Margen para arrastrar alrededor; mínimo 480 × 360 para que un pasillo solo no se vea enorme.
    const ancho = Math.max(480, maxX - minX + 160);
    const alto = Math.max(360, maxY - minY + 160);
    const x = Math.floor((minX + maxX) / 2 - ancho / 2);
    const y = Math.floor((minY + maxY) / 2 - alto / 2);
    return `${x} ${y} ${Math.ceil(ancho)} ${Math.ceil(alto)}`;
  });

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const d = await this.api.vista(null);
      this.datos.set(d);
      const actual = this.idAlmacen();
      if (actual === null || !d.almacenes.some((a) => a.id === actual)) {
        const conPasillos = d.almacenes.find((a) => d.pasillos.some((p) => p.idAlmacen === a.id));
        this.idAlmacen.set((conPasillos ?? d.almacenes.find((a) => a.abierto))?.id ?? null);
      }
      if (!this.pasillos().some((p) => p.id === this.seleccionado())) this.seleccionado.set(null);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected cambiarAlmacen(id: number): void {
    this.idAlmacen.set(id);
    this.seleccionado.set(null);
  }

  private elegirEnGrilla(id: number): void {
    this.seleccionado.set(id);
    const i = this.filas().findIndex((f) => f.id === id);
    if (i >= 0) this.grilla()?.selectRow(i);
  }

  private punto(e: PointerEvent): { x: number; y: number } | null {
    const svg = this.svg()?.nativeElement;
    const m = svg?.getScreenCTM();
    if (!svg || !m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }

  protected agarrar(e: PointerEvent, d: Dibujo): void {
    this.elegirEnGrilla(d.p.id);
    if (!this.puedeEditar() || e.button !== 0) return;
    const p = this.punto(e);
    if (!p) return;
    this.agarre = { id: d.p.id, dx: p.x - d.left, dy: p.y - d.top, x0: d.left, y0: d.top };
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      // Sin captura (p. ej. evento sintético): igual se sigue el arrastre sobre el plano.
    }
  }

  protected mover(e: PointerEvent): void {
    if (!this.agarre) return;
    const p = this.punto(e);
    if (!p) return;
    // Ajusta a la cuadrícula de 5 para alinear pasillos con facilidad.
    const left = Math.round((p.x - this.agarre.dx) / 5) * 5;
    const top = Math.round((p.y - this.agarre.dy) / 5) * 5;
    this.arrastre.set({ id: this.agarre.id, left, top });
  }

  protected soltar(): void {
    const g = this.agarre;
    this.agarre = null;
    const a = this.arrastre();
    if (!g || !a || (a.left === g.x0 && a.top === g.y0)) {
      this.arrastre.set(null);
      return;
    }
    const d = this.dibujosBase().find((x) => x.p.id === g.id);
    void this.guardarPosicion(g.id, a.left, a.top, d?.angle ?? 0);
  }

  private async guardarPosicion(id: number, left: number, top: number, angle: number) {
    try {
      await this.api.moverPasillo(id, left, top, angle);
      this.datos.update((d) =>
        d
          ? {
              ...d,
              pasillos: d.pasillos.map((p) =>
                p.id === id
                  ? {
                      ...p,
                      posicion: JSON.stringify({
                        ...leerPosicion(p.posicion),
                        id,
                        left,
                        top,
                        angle,
                      }),
                    }
                  : p,
              ),
            }
          : d,
      );
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.arrastre.set(null);
    }
  }

  protected girar(): void {
    const d = this.dibujos().find((x) => x.p.id === this.seleccionado());
    if (!d) return;
    void this.guardarPosicion(d.p.id, d.left, d.top, (d.angle + 90) % 360);
  }

  protected async editarPasillo(p: PasilloBodega | null): Promise<void> {
    const d = this.datos();
    if (!d) return;
    const ref = this.dialogo.open(DialogoPasillo, {
      data: {
        pasillo: p,
        idAlmacen: this.idAlmacen(),
        almacenes: d.almacenes,
        usados: d.pasillos.map((x) => ({ idAlmacen: x.idAlmacen, codigo: x.codigo, id: x.id })),
      },
      width: '40rem',
    });
    const mensaje = (await firstValueFrom(ref.afterClosed())) as string | undefined;
    if (mensaje) await this.recargar(mensaje);
  }

  protected async editarRacks(): Promise<void> {
    const p = this.elegido();
    const d = this.datos();
    if (!p || !d || !d.puedeEditar) return;
    const ref = this.dialogo.open(DialogoRacksPasillo, {
      data: { pasillo: p, categorias: d.categorias },
      width: '44rem',
    });
    const mensaje = (await firstValueFrom(ref.afterClosed())) as string | undefined;
    if (mensaje) await this.recargar(mensaje);
  }

  protected async categorias(): Promise<void> {
    const d = this.datos();
    if (!d) return;
    const ref = this.dialogo.open(DialogoCategoriasRack, {
      data: { categorias: d.categorias, puedeEditar: d.puedeEditar },
      width: '32rem',
    });
    if ((await firstValueFrom(ref.afterClosed())) === true) await this.cargar();
  }

  protected async eliminar(): Promise<void> {
    const p = this.elegido();
    if (!p) return;
    const ok = await confirmar(this.dialogo, {
      titulo: `Eliminar el pasillo ${p.codigo}`,
      mensaje: 'Se eliminan el pasillo y sus racks. Solo se puede si no tiene producto ubicado.',
      aceptar: 'Eliminar',
      icono: 'delete',
    });
    if (!ok) return;
    this.ocupado.set(true);
    try {
      const r = await this.api.eliminarPasillo(p.id);
      this.seleccionado.set(null);
      await this.recargar(r.mensaje);
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  private async recargar(mensaje: string): Promise<void> {
    this.aviso.open(mensaje, 'Cerrar', { duration: 5000 });
    await this.cargar();
  }
}
