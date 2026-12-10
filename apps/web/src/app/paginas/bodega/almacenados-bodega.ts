import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  AlmacenadosBodegaApi,
  BodegaApi,
  type MovimientoPosicion,
  type ProductoAlmacenado,
  type RackConPosiciones,
  RecepcionesBodegaApi,
  type VistaBodega,
} from './bodega-api';
import { type MarcaPosicion, type PosicionElegida, RacksPosiciones } from './racks-posiciones';

interface FilaAlmacenado extends ProductoAlmacenado {
  posicion: string;
  marcado: number;
  disponible: number;
}

/**
 * Bodega (EWM) · Productos almacenados (reemplaza custom/integrosewm/src/bodega/listado_almacenados.php):
 * lo ubicado en los racks del almacén y moverlo de posición. Se elige la fila de origen en la
 * grilla, la cantidad y la casilla de destino; un segundo clic en la casilla lo quita. Guardar
 * mueve todo lo marcado. Solo cambia la ubicación, no el stock del almacén.
 *
 * Atajos: A almacén, P pasillo de destino, C cantidad, G (o Ctrl+S) guardar, Q quitar lo marcado.
 */
@Component({
  selector: 'erp-almacenados-bodega',
  imports: [
    Atajo,
    BarraGrilla,
    DecimalPipe,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    RacksPosiciones,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <header class="cabecera">
      <h1><mat-icon>inventory_2</mat-icon> Productos almacenados</h1>
      <mat-form-field class="corto" subscriptSizing="dynamic">
        <mat-label>Almacén</mat-label>
        <mat-select erpAtajo="A" [ngModel]="idAlmacen()" (ngModelChange)="elegirAlmacen($event)">
          @for (a of almacenes(); track a.id) {
            <mat-option [value]="a.id">{{ a.nombre }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      @if (puedeMover()) {
        <mat-form-field class="pasillo" subscriptSizing="dynamic">
          <mat-label>Pasillo de destino</mat-label>
          <mat-select erpAtajo="P" [ngModel]="idPasillo()" (ngModelChange)="elegirPasillo($event)">
            @for (p of pasillos(); track p.id) {
              <mat-option [value]="p.id"
                >{{ p.codigo }}{{ p.tipo ? ' · ' + p.tipo : '' }}</mat-option
              >
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field class="cantidad" subscriptSizing="dynamic">
          <mat-label>Cantidad</mat-label>
          <input
            matInput
            erpAtajo="C"
            type="number"
            min="1"
            step="1"
            [ngModel]="cantidad()"
            (ngModelChange)="cantidad.set($event)"
          />
        </mat-form-field>
      }
      <div class="tarjetas" aria-label="Resumen del almacén">
        <div class="tarjeta">
          <span>Posiciones con producto</span><strong>{{ totales().posiciones | number }}</strong>
        </div>
        <div class="tarjeta">
          <span>Unidades ubicadas</span><strong>{{ totales().unidades | number }}</strong>
        </div>
        @if (puedeMover()) {
          <div class="tarjeta">
            <span>Por mover</span><strong>{{ totales().marcado | number }}</strong>
          </div>
        }
      </div>
    </header>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (puedeMover()) {
      <div class="acciones">
        <button
          mat-flat-button
          type="button"
          erpAtajo="G"
          [disabled]="ocupado() || movimientos().length === 0"
          (click)="guardar()"
        >
          <mat-icon>save</mat-icon> Guardar movimientos
        </button>
        <button
          mat-button
          type="button"
          erpAtajo="Q"
          [disabled]="ocupado() || movimientos().length === 0"
          (click)="quitarTodo()"
        >
          <mat-icon>undo</mat-icon> Quitar lo marcado
        </button>
        <span class="ayuda">
          @if (origen(); as o) {
            Moviendo <strong>{{ o.ref }} {{ o.etiqueta }}</strong> desde {{ o.posicion }}:
            quedan {{ o.disponible | number }}. Clic en la casilla de destino; otro clic la quita.
          } @else {
            Elija en la grilla lo que va a mover.
          }
        </span>
      </div>
    }
    <div class="cuerpo" [class.solo-grilla]="!puedeMover()">
      <div class="contenedor-grilla" [class.cargando]="ocupado()">
        <ejs-grid
          #grilla
          erpVistaGrilla="bodega-almacenados"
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
          (rowSelected)="elegirOrigen($any($event).data)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="0"
              [exportable]="true"
              [ocupado]="ocupado()"
              (recargar)="recargar()"
              (quitarFiltros)="grilla.clearFiltering()"
            >
            </erp-barra-grilla>
          </ng-template>
          <e-columns>
            <e-column field="ref" headerText="Ref." width="110" />
            <e-column field="etiqueta" headerText="Producto" width="240" />
            <e-column field="lote" headerText="Lote" width="110" />
            <e-column field="posicion" headerText="Posición" width="200" />
            <e-column
              field="cantidad"
              headerText="Cantidad"
              width="100"
              textAlign="Right"
              format="N0"
            />
            @if (puedeMover()) {
              <e-column
                field="marcado"
                headerText="Por mover"
                width="100"
                textAlign="Right"
                format="N0"
              />
            }
          </e-columns>
        </ejs-grid>
      </div>
      @if (puedeMover()) {
        <section class="posiciones" aria-label="Posiciones del pasillo de destino">
          @if (idPasillo()) {
            <erp-racks-posiciones [racks]="racks()" [marcas]="marcas()" (elegir)="marcar($event)" />
          } @else {
            <p class="vacio"><mat-icon>info</mat-icon> Este almacén no tiene pasillos.</p>
          }
        </section>
      }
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
    .corto {
      width: 14rem;
    }
    .pasillo {
      width: 13rem;
    }
    .cantidad {
      width: 7rem;
    }
    .tarjetas {
      display: flex;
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
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .cuerpo {
      flex: 1;
      min-height: 0;
      display: grid;
      grid-template-rows: minmax(10rem, 2fr) minmax(12rem, 3fr);
      gap: 0.75rem;
    }
    .cuerpo.solo-grilla {
      grid-template-rows: 1fr;
    }
    .contenedor-grilla {
      min-height: 0;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .posiciones {
      display: flex;
      flex-direction: column;
      min-height: 0;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-lowest);
    }
    .vacio {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class AlmacenadosBodega implements OnInit {
  private readonly api = inject(AlmacenadosBodegaApi);
  private readonly posicionesApi = inject(RecepcionesBodegaApi);
  private readonly bodega = inject(BodegaApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly diseno = signal<VistaBodega | null>(null);
  protected readonly idAlmacen = signal<number | null>(null);
  protected readonly productos = signal<ProductoAlmacenado[]>([]);
  protected readonly puedeMover = signal(false);
  protected readonly idPasillo = signal<number | null>(null);
  protected readonly racks = signal<RackConPosiciones[]>([]);
  protected readonly idOrigen = signal<number | null>(null);
  protected readonly cantidad = signal<number | null>(null);
  protected readonly movimientos = signal<MovimientoPosicion[]>([]);

  protected readonly almacenes = computed(() => {
    const d = this.diseno();
    if (!d) return [];
    const conPasillos = new Set(d.pasillos.map((p) => p.idAlmacen));
    return d.almacenes.filter((a) => conPasillos.has(a.id));
  });

  protected readonly pasillos = computed(() =>
    (this.diseno()?.pasillos ?? [])
      .filter((p) => p.idAlmacen === this.idAlmacen())
      .sort((a, b) => a.codigo.localeCompare(b.codigo)),
  );

  protected readonly filas = computed<FilaAlmacenado[]>(() => {
    const marcado = new Map<number, number>();
    for (const m of this.movimientos()) {
      marcado.set(m.idUbicacion, (marcado.get(m.idUbicacion) ?? 0) + m.cantidad);
    }
    return this.productos().map((p) => {
      const m = marcado.get(p.id) ?? 0;
      return {
        ...p,
        posicion: `Pasillo ${p.pasillo} · ${p.lado} · N${p.nivel} E${p.estiba}`,
        marcado: m,
        disponible: Math.max(0, p.cantidad - m),
      };
    });
  });

  protected readonly origen = computed(
    () => this.filas().find((f) => f.id === this.idOrigen()) ?? null,
  );

  /** Destinos en verde y lo que sale del origen en rojo. */
  protected readonly marcas = computed<MarcaPosicion[]>(() => {
    const porId = new Map(this.productos().map((p) => [p.id, p]));
    return this.movimientos().flatMap((m) => {
      const o = porId.get(m.idUbicacion);
      const destino = { idRack: m.idRack, nivel: m.nivel, estiba: m.estiba, cantidad: m.cantidad };
      return o
        ? [destino, { idRack: o.idRack, nivel: o.nivel, estiba: o.estiba, cantidad: -m.cantidad }]
        : [destino];
    });
  });

  protected readonly totales = computed(() => ({
    posiciones: new Set(this.productos().map((p) => `${p.idRack}-${p.nivel}-${p.estiba}`)).size,
    unidades: this.productos().reduce((s, p) => s + p.cantidad, 0),
    marcado: this.movimientos().reduce((s, m) => s + m.cantidad, 0),
  }));

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargarInicio();
  }

  private async cargarInicio(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.diseno.set(await this.bodega.vista(null));
      const almacen = this.almacenes()[0]?.id ?? null;
      if (almacen) await this.elegirAlmacen(almacen);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async elegirAlmacen(id: number): Promise<void> {
    if (this.movimientos().length && !(await this.descartar())) return;
    this.idAlmacen.set(id);
    this.movimientos.set([]);
    this.idOrigen.set(null);
    await this.recargar();
    const pasillo = this.pasillos()[0]?.id ?? null;
    if (pasillo) await this.elegirPasillo(pasillo);
    else {
      this.idPasillo.set(null);
      this.racks.set([]);
    }
  }

  protected async recargar(): Promise<void> {
    const id = this.idAlmacen();
    if (!id) return;
    this.error.set(null);
    try {
      const r = await this.api.almacenados(id);
      this.productos.set(r.productos);
      this.puedeMover.set(r.puedeMover);
      const pasillo = this.idPasillo();
      if (pasillo) this.racks.set(await this.posicionesApi.posiciones(pasillo));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async elegirPasillo(id: number): Promise<void> {
    this.idPasillo.set(id);
    try {
      this.racks.set(await this.posicionesApi.posiciones(id));
    } catch (e) {
      this.racks.set([]);
      this.error.set(mensajeDeError(e));
    }
  }

  protected elegirOrigen(fila: FilaAlmacenado | undefined): void {
    this.idOrigen.set(fila?.id ?? null);
    // El destino empieza en el mismo pasillo del origen.
    if (fila && fila.idPasillo !== this.idPasillo() && this.puedeMover()) {
      void this.elegirPasillo(fila.idPasillo);
    }
  }

  protected marcar(p: PosicionElegida): void {
    const o = this.origen();
    if (!o) {
      this.aviso.open('Elija primero en la grilla lo que va a mover.', 'Cerrar', {
        duration: 4000,
      });
      return;
    }
    const igual = (m: MovimientoPosicion) =>
      m.idUbicacion === o.id && m.idRack === p.rack.id && m.nivel === p.nivel && m.estiba === p.estiba;
    if (this.movimientos().some(igual)) {
      this.movimientos.update((xs) => xs.filter((m) => !igual(m)));
      return;
    }
    if (p.rack.id === o.idRack && p.nivel === o.nivel && p.estiba === o.estiba) {
      this.aviso.open('Esa es la posición de origen.', 'Cerrar', { duration: 4000 });
      return;
    }
    if (o.disponible <= 0) {
      this.aviso.open('Ya marcó todo lo de esa posición.', 'Cerrar', { duration: 4000 });
      return;
    }
    const pedida = Math.trunc(Number(this.cantidad()) || 0);
    const cantidad = pedida > 0 ? Math.min(pedida, o.disponible) : o.disponible;
    this.movimientos.update((xs) => [
      ...xs,
      { idUbicacion: o.id, idRack: p.rack.id, nivel: p.nivel, estiba: p.estiba, cantidad },
    ]);
  }

  protected async quitarTodo(): Promise<void> {
    if (await this.descartar()) this.movimientos.set([]);
  }

  private descartar(): Promise<boolean> {
    return confirmar(this.dialogo, {
      titulo: 'Quitar lo marcado',
      mensaje: 'Los movimientos marcados sin guardar se perderán.',
      aceptar: 'Quitar',
    });
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (!this.ocupado() && this.movimientos().length) void this.guardar();
  }

  protected async guardar(): Promise<void> {
    if (this.movimientos().length === 0) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.mover(this.movimientos());
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 4000 });
      this.movimientos.set([]);
      this.idOrigen.set(null);
      await this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
