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
  type DetalleSalida,
  type RemisionSalida,
  type RenglonSalida,
  SalidasBodegaApi,
  type TomaSalida,
  type UbicacionSalida,
} from './bodega-api';

interface FilaRenglon extends RenglonSalida {
  tomado: number;
  falta: number;
}

interface FilaUbicacion extends UbicacionSalida {
  posicion: string;
  tomado: number;
  disponible: number;
}

/**
 * Bodega (EWM) · Salidas (reemplaza custom/integrosewm/src/bodega/listado_salidas.php): se elige la
 * remisión de salida y, para cada producto (o lote), de qué posiciones sale. «Tomar de las
 * posiciones» lo reparte solo, empezando por la posición con menos unidades. Despachar exige todo
 * lo de la remisión. Solo cambia la ubicación, no el stock del almacén (lo mueve la venta).
 *
 * Atajos: R remisión, C cantidad, T tomar de la posición elegida, U tomar automático,
 * Q quitar lo tomado, G (o Ctrl+S) despachar.
 */
@Component({
  selector: 'erp-salidas-bodega',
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
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <header class="cabecera">
      <h1><mat-icon>outbox</mat-icon> Salidas de la bodega</h1>
      <mat-form-field class="remision" subscriptSizing="dynamic">
        <mat-label>Remisión por despachar</mat-label>
        <mat-select erpAtajo="R" [ngModel]="idRemision()" (ngModelChange)="elegirRemision($event)">
          @for (r of remisiones(); track r.id) {
            <mat-option [value]="r.id"
              >{{ r.ref }} · {{ r.cliente }} · {{ r.unidades | number }} und.</mat-option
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
      <div class="tarjetas" aria-label="Resumen de la remisión">
        <div class="tarjeta">
          <span>Remisiones por despachar</span><strong>{{ remisiones().length | number }}</strong>
        </div>
        <div class="tarjeta">
          <span>Unidades a despachar</span><strong>{{ totales().pedidas | number }}</strong>
        </div>
        <div class="tarjeta" [class.completa]="totales().falta === 0 && totales().pedidas > 0">
          <span>Faltan por tomar</span><strong>{{ totales().falta | number }}</strong>
        </div>
      </div>
    </header>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="acciones">
      <button
        mat-flat-button
        type="button"
        erpAtajo="G"
        [disabled]="ocupado() || !listo()"
        (click)="guardar()"
      >
        <mat-icon>local_shipping</mat-icon> Despachar remisión
      </button>
      <button
        mat-stroked-button
        type="button"
        erpAtajo="U"
        [disabled]="ocupado() || !detalle()"
        (click)="tomarAutomatico()"
      >
        <mat-icon>auto_fix_high</mat-icon> Tomar de las posiciones
      </button>
      <button
        mat-stroked-button
        type="button"
        erpAtajo="T"
        [disabled]="ocupado() || !ubicacionElegida()"
        (click)="tomar()"
      >
        <mat-icon>add</mat-icon> Tomar de la posición
      </button>
      <button
        mat-button
        type="button"
        erpAtajo="Q"
        [disabled]="ocupado() || tomas().length === 0"
        (click)="quitarTodo()"
      >
        <mat-icon>undo</mat-icon> Quitar lo tomado
      </button>
      <span class="ayuda">
        @if (renglonElegido(); as r) {
          <strong>{{ r.ref }} {{ r.etiqueta }}</strong>
          {{ r.lote ? '· lote ' + r.lote : '' }}:
          @if (r.falta > 0) {
            faltan {{ r.falta | number }}. Elija la posición abajo y pulse «Tomar de la posición».
          } @else {
            completo.
          }
        } @else if (detalle()) {
          Elija un producto de la remisión.
        } @else {
          Elija la remisión que va a despachar.
        }
      </span>
    </div>
    <div class="cuerpo">
      <div class="contenedor-grilla" [class.cargando]="ocupado()">
        <ejs-grid
          #grilla
          erpVistaGrilla="bodega-salidas-productos"
          #vista="vistaGrilla"
          [dataSource]="renglones()"
          locale="es"
          height="100%"
          [allowSorting]="true"
          [allowResizing]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
          (rowSelected)="elegirRenglon($any($event).data)"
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
              <span class="titulo-grilla">Productos de la remisión</span>
            </erp-barra-grilla>
          </ng-template>
          <e-columns>
            <e-column field="ref" headerText="Ref." width="110" />
            <e-column field="etiqueta" headerText="Producto" width="240" />
            <e-column field="lote" headerText="Lote" width="110" />
            <e-column
              field="cantidad"
              headerText="Pedido"
              width="90"
              textAlign="Right"
              format="N0"
            />
            <e-column
              field="tomado"
              headerText="Tomado"
              width="90"
              textAlign="Right"
              format="N0"
            />
            <e-column field="falta" headerText="Falta" width="90" textAlign="Right" format="N0" />
          </e-columns>
        </ejs-grid>
      </div>
      <div class="contenedor-grilla" [class.cargando]="ocupado()">
        <ejs-grid
          #grillaU
          erpVistaGrilla="bodega-salidas-posiciones"
          #vistaU="vistaGrilla"
          [dataSource]="ubicacionesDelRenglon()"
          locale="es"
          height="100%"
          [allowSorting]="true"
          [allowResizing]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
          (rowSelected)="idUbicacion.set($any($event).data?.id ?? null)"
          (rowDoubleClick)="tomar()"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaU"
              [filtrosActivos]="0"
              [exportable]="false"
              [ocupado]="ocupado()"
              (recargar)="recargar()"
              (quitarFiltros)="grillaU.clearFiltering()"
            >
              <span class="titulo-grilla">Dónde está</span>
            </erp-barra-grilla>
          </ng-template>
          <e-columns>
            <e-column field="almacen" headerText="Almacén" width="140" />
            <e-column field="posicion" headerText="Posición" width="220" />
            <e-column field="lote" headerText="Lote" width="110" />
            <e-column field="cantidad" headerText="Hay" width="80" textAlign="Right" format="N0" />
            <e-column
              field="tomado"
              headerText="Tomado"
              width="90"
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
    .remision {
      width: 26rem;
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
    .tarjeta.completa strong {
      color: var(--erp-exito, #2e7d32);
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
    .titulo-grilla {
      font-weight: 500;
    }
    .cuerpo {
      flex: 1;
      min-height: 0;
      display: grid;
      grid-template-rows: minmax(10rem, 1fr) minmax(10rem, 1fr);
      gap: 0.75rem;
    }
    .contenedor-grilla {
      min-height: 0;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
  `,
})
export class SalidasBodega implements OnInit {
  private readonly api = inject(SalidasBodegaApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly remisiones = signal<RemisionSalida[]>([]);
  protected readonly idRemision = signal<number | null>(null);
  protected readonly detalle = signal<DetalleSalida | null>(null);
  protected readonly clave = signal<string | null>(null);
  protected readonly idUbicacion = signal<number | null>(null);
  protected readonly cantidad = signal<number | null>(null);
  protected readonly tomas = signal<TomaSalida[]>([]);

  private readonly tomadoPorClave = computed(() => {
    const m = new Map<string, number>();
    for (const t of this.tomas()) m.set(t.clave, (m.get(t.clave) ?? 0) + t.cantidad);
    return m;
  });

  private readonly tomadoPorUbicacion = computed(() => {
    const m = new Map<number, number>();
    for (const t of this.tomas()) m.set(t.idUbicacion, (m.get(t.idUbicacion) ?? 0) + t.cantidad);
    return m;
  });

  protected readonly renglones = computed<FilaRenglon[]>(() =>
    (this.detalle()?.renglones ?? []).map((r) => {
      const tomado = this.tomadoPorClave().get(r.clave) ?? 0;
      return { ...r, tomado, falta: Math.max(0, r.cantidad - tomado) };
    }),
  );

  protected readonly renglonElegido = computed(
    () => this.renglones().find((r) => r.clave === this.clave()) ?? null,
  );

  /** Lo tomado de cada posición para el renglón elegido. */
  private readonly tomadoDelRenglon = computed(() => {
    const m = new Map<number, number>();
    for (const t of this.tomas()) {
      if (t.clave === this.clave()) m.set(t.idUbicacion, (m.get(t.idUbicacion) ?? 0) + t.cantidad);
    }
    return m;
  });

  protected readonly ubicacionesDelRenglon = computed<FilaUbicacion[]>(() => {
    const r = this.renglonElegido();
    if (!r) return [];
    return (this.detalle()?.ubicaciones ?? [])
      .filter((u) => sirve(u, r))
      .map((u) => this.fila(u, this.tomadoDelRenglon().get(u.id) ?? 0));
  });

  protected readonly ubicacionElegida = computed(
    () => this.ubicacionesDelRenglon().find((u) => u.id === this.idUbicacion()) ?? null,
  );

  protected readonly totales = computed(() => ({
    pedidas: this.renglones().reduce((s, r) => s + r.cantidad, 0),
    falta: this.renglones().reduce((s, r) => s + r.falta, 0),
  }));

  protected readonly listo = computed(
    () => this.renglones().length > 0 && this.renglones().every((r) => r.falta === 0),
  );

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargarRemisiones();
  }

  private fila(u: UbicacionSalida, tomado: number): FilaUbicacion {
    const usado = this.tomadoPorUbicacion().get(u.id) ?? 0;
    return {
      ...u,
      posicion: `Pasillo ${u.pasillo} · ${u.lado} · N${u.nivel} E${u.estiba}`,
      tomado,
      disponible: Math.max(0, u.cantidad - usado),
    };
  }

  private async cargarRemisiones(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.remisiones.set(await this.api.remisiones());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async elegirRemision(id: number): Promise<void> {
    if (this.tomas().length && !(await this.descartar())) return;
    this.idRemision.set(id);
    this.tomas.set([]);
    this.clave.set(null);
    this.idUbicacion.set(null);
    await this.recargar();
  }

  protected async recargar(): Promise<void> {
    const id = this.idRemision();
    this.error.set(null);
    try {
      if (!id) {
        this.remisiones.set(await this.api.remisiones());
        return;
      }
      const d = await this.api.detalle(id);
      this.detalle.set(d);
      if (!d.renglones.some((r) => r.clave === this.clave())) {
        this.clave.set(d.renglones[0]?.clave ?? null);
      }
    } catch (e) {
      this.detalle.set(null);
      this.error.set(mensajeDeError(e));
    }
  }

  protected elegirRenglon(r: FilaRenglon | undefined): void {
    this.clave.set(r?.clave ?? null);
    this.idUbicacion.set(null);
  }

  protected tomar(): void {
    const r = this.renglonElegido();
    const u = this.ubicacionElegida();
    if (!r || !u) return;
    const posible = Math.min(r.falta, u.disponible);
    if (posible <= 0) {
      this.aviso.open(
        r.falta <= 0 ? 'Ya tomó todo lo de ese producto.' : 'En esa posición no queda más.',
        'Cerrar',
        { duration: 4000 },
      );
      return;
    }
    const pedida = Math.trunc(Number(this.cantidad()) || 0);
    const cantidad = pedida > 0 ? Math.min(pedida, posible) : posible;
    this.tomas.update((xs) => [...xs, { clave: r.clave, idUbicacion: u.id, cantidad }]);
  }

  /** Reparte lo que falta de cada producto empezando por la posición con menos unidades. */
  protected tomarAutomatico(): void {
    const d = this.detalle();
    if (!d) return;
    const usado = new Map(this.tomadoPorUbicacion());
    const nuevas: TomaSalida[] = [];
    let incompletos = 0;
    for (const r of this.renglones()) {
      let falta = r.falta;
      const candidatas = d.ubicaciones
        .filter((u) => sirve(u, r))
        .sort((a, b) => a.cantidad - b.cantidad || a.id - b.id);
      for (const u of candidatas) {
        if (falta <= 0) break;
        const libre = u.cantidad - (usado.get(u.id) ?? 0);
        const c = Math.min(falta, libre);
        if (c <= 0) continue;
        nuevas.push({ clave: r.clave, idUbicacion: u.id, cantidad: c });
        usado.set(u.id, (usado.get(u.id) ?? 0) + c);
        falta -= c;
      }
      if (falta > 0) incompletos++;
    }
    this.tomas.update((xs) => [...xs, ...nuevas]);
    if (incompletos) {
      this.aviso.open(
        `${incompletos} ${incompletos === 1 ? 'producto no tiene' : 'productos no tienen'} suficiente ubicado en la bodega.`,
        'Cerrar',
        { duration: 6000 },
      );
    }
  }

  protected async quitarTodo(): Promise<void> {
    if (await this.descartar()) this.tomas.set([]);
  }

  private descartar(): Promise<boolean> {
    return confirmar(this.dialogo, {
      titulo: 'Quitar lo tomado',
      mensaje: 'Lo tomado de las posiciones sin despachar se perderá.',
      aceptar: 'Quitar',
    });
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (!this.ocupado() && this.listo()) void this.guardar();
  }

  protected async guardar(): Promise<void> {
    const id = this.idRemision();
    if (!id || !this.listo()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.despachar(id, this.tomas());
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 4000 });
      this.tomas.set([]);
      this.detalle.set(null);
      this.idRemision.set(null);
      this.clave.set(null);
      this.remisiones.set(await this.api.remisiones());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}

/** La posición tiene el producto del renglón (y su lote, si lo pide). */
function sirve(u: UbicacionSalida, r: RenglonSalida): boolean {
  return u.idProducto === r.idProducto && (r.idLote === null || u.idLote === r.idLote);
}
