import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router } from '@angular/router';
import { confirmar } from '../../nucleo/confirmacion';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { FichaProductoPestanas } from '../productos/ficha-producto-pestanas';
import { formatoPesos } from '../terceros/formato-tercero';
import { DetalleTrasladoComponente } from './detalle-traslado';
import { FichaBodegaComponente } from './ficha-bodega';
import { GrillaBodegas } from './grilla-bodegas';
import { GrillaExistencias } from './grilla-existencias';
import { GrillaMovimientos } from './grilla-movimientos';
import { GrillaTraslados } from './grilla-traslados';
import { KardexComponente } from './kardex';
import { DetalleTomaComponente } from './detalle-toma';
import { GrillaTomas } from './grilla-tomas';
import { TomaFisicaComponente } from './toma-fisica';
import { NuevoTraslado } from './nuevo-traslado';
import { type ResumenStock, StockApi } from './stock-api';

type Vista = 'bodegas' | 'existencias' | 'movimientos' | 'kardex' | 'traslados' | 'toma' | 'tomas';
/** Panel lateral abierto (?panel=): ficha de bodega, traslado nuevo o un traslado. */
type Panel =
  | { tipo: 'bodega'; id: number | 'nueva' }
  | { tipo: 'traslado'; id: number | 'nuevo' }
  | { tipo: 'toma'; id: number }
  | null;

/**
 * Stock y almacenes (reemplaza product/stock/list.php, movement_list.php y las grillas de
 * almacenes y movimientos de integros): resumen, bodegas, existencias por bodega y movimientos.
 * La URL guarda la vista (?vista=), la bodega elegida (?bodega=) y el producto abierto
 * (?producto=), y el panel abierto (?panel=bodega:5, traslado:nuevo…): ficha de bodega y traslados
 * internos. La toma física sigue en Dolibarr por ahora.
 */
@Component({
  selector: 'erp-stock',
  imports: [
    MatButtonModule,
    MatButtonToggleModule,
    DetalleTrasladoComponente,
    FichaBodegaComponente,
    GrillaTraslados,
    KardexComponente,
    DetalleTomaComponente,
    GrillaTomas,
    TomaFisicaComponente,
    NuevoTraslado,
    MatIconModule,
    PanelLateral,
    FichaProductoPestanas,
    GrillaBodegas,
    GrillaExistencias,
    GrillaMovimientos,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>warehouse</mat-icon> Stock y almacenes</h1>
      <span class="espacio"></span>
      @if (puedeCrearBodega()) {
        <button mat-stroked-button (click)="abrirPanel('bodega', 'nueva')">
          <mat-icon>add</mat-icon> Nueva bodega
        </button>
      }
      @if (puedeTrasladar()) {
        <button mat-flat-button (click)="abrirPanel('traslado', 'nuevo')">
          <mat-icon>local_shipping</mat-icon> Nuevo traslado
        </button>
      }
    </header>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @if (resumen(); as r) {
      <div class="tarjetas">
        <button class="tarjeta" (click)="ir('bodegas')">
          <span>Bodegas</span><strong>{{ r.bodegas }}</strong>
        </button>
        <button class="tarjeta" (click)="ir('existencias')">
          <span>Productos con existencias</span><strong>{{ numero(r.productos) }}</strong>
        </button>
        <button
          class="tarjeta"
          [class.peligro]="r.negativos > 0"
          (click)="ir('existencias', null, 'negativo')"
        >
          <span>Existencias negativas</span><strong>{{ numero(r.negativos) }}</strong>
        </button>
        <div class="tarjeta">
          <span>Valor al costo</span><strong class="moneda">{{ pesos(r.valorCosto) }}</strong>
        </div>
      </div>
    }

    <mat-button-toggle-group [value]="vista()" (change)="ir($event.value)" aria-label="Vista">
      <mat-button-toggle value="bodegas"><mat-icon>warehouse</mat-icon> Bodegas</mat-button-toggle>
      <mat-button-toggle value="existencias"
        ><mat-icon>inventory_2</mat-icon> Existencias</mat-button-toggle
      >
      @if (verMovimientos()) {
        <mat-button-toggle value="movimientos"
          ><mat-icon>swap_vert</mat-icon> Movimientos</mat-button-toggle
        >
      }
    </mat-button-toggle-group>

    <div class="vista">
      @switch (vista()) {
        @case ('bodegas') {
          <erp-grilla-bodegas (bodega)="abrirPanel('bodega', $event.id, $event.ref)" />
        }
        @case ('existencias') {
          <erp-grilla-existencias
            [bodega]="bodega()"
            [estado]="estado()"
            (producto)="abrirProducto($event)"
          />
        }
        @case ('kardex') {
          <erp-kardex [idProducto]="kardexProducto()" (producto)="fijarKardex($event)" />
        }
        @case ('toma') {
          <erp-toma-fisica (cerrada)="tomaCerrada($event)" />
        }
        @case ('tomas') {
          <erp-grilla-tomas (toma)="abrirPanel('toma', $event.id, $event.ref)" />
        }
        @case ('traslados') {
          <erp-grilla-traslados (traslado)="abrirPanel('traslado', $event.id, $event.ref)" />
        }
        @case ('movimientos') {
          <erp-grilla-movimientos
            [causas]="resumen()?.causas ?? []"
            (producto)="abrirProducto($event)"
          />
        }
      }
    </div>

    @if (panel(); as pa) {
      <erp-panel-lateral
        [titulo]="tituloPanel()"
        [subtitulo]="
          pa.tipo === 'bodega' ? 'Bodega' : pa.tipo === 'toma' ? 'Toma física' : 'Traslado interno'
        "
        [urlVentana]="urlPanel(pa)"
        (cerrar)="cerrarPanel()"
      >
        @if (pa.tipo === 'toma') {
          <erp-detalle-toma [id]="pa.id" (anulada)="tomaAnulada()" />
        } @else if (pa.tipo === 'bodega') {
          <erp-ficha-bodega
            [id]="pa.id"
            (guardada)="bodegaGuardada($event)"
            (verExistencias)="ir('existencias', $event)"
          />
        } @else if (pa.id === 'nuevo') {
          <erp-nuevo-traslado (hecho)="trasladoHecho($event)" />
        } @else {
          <erp-detalle-traslado [id]="pa.id" (anulado)="trasladoAnulado()" />
        }
      </erp-panel-lateral>
    }

    @if (producto(); as p) {
      <erp-panel-lateral
        [titulo]="tituloProducto() ?? 'Producto'"
        subtitulo="Producto"
        [urlVentana]="'/v/productos/' + p"
        (cerrar)="cerrarProducto()"
      >
        <erp-ficha-producto-pestanas [id]="p" (eliminado)="cerrarProducto()" />
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 32rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      flex-wrap: wrap;
    }
    .espacio {
      flex: 1;
    }
    .cabecera h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .tarjetas {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
      gap: 0.75rem;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      padding: 0.75rem 1rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
      color: inherit;
      font: inherit;
      text-align: left;
    }
    button.tarjeta {
      cursor: pointer;
    }
    button.tarjeta:hover {
      background: var(--mat-sys-surface-container);
    }
    .tarjeta span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font: var(--mat-sys-title-large);
      font-variant-numeric: tabular-nums;
    }
    .tarjeta.peligro strong {
      color: var(--mat-sys-error);
    }
    mat-button-toggle-group {
      align-self: flex-start;
    }
    mat-button-toggle mat-icon {
      font-size: 18px;
      width: 18px;
      height: 18px;
      vertical-align: -3px;
    }
    .vista {
      flex: 1;
      min-height: 0;
    }
  `,
})
export class StockPagina implements OnInit {
  private readonly api = inject(StockApi);
  private readonly sesion = inject(SesionService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialogo = inject(MatDialog);
  private readonly ficha = viewChild(FichaProductoPestanas);
  private readonly fichaBodega = viewChild(FichaBodegaComponente);
  private readonly nuevoTraslado = viewChild(NuevoTraslado);
  private readonly grillaBodegas = viewChild(GrillaBodegas);
  private readonly grillaTraslados = viewChild(GrillaTraslados);

  protected readonly resumen = signal<ResumenStock | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly tituloProducto = signal<string | null>(null);
  protected readonly verMovimientos = computed(() => this.sesion.tiene('stock.mouvement.lire'));
  protected readonly verTraslados = computed(() =>
    this.sesion.tiene('integros.traslados.historial'),
  );
  protected readonly puedeTrasladar = computed(() =>
    this.sesion.tiene('integros.traslados.generar'),
  );
  protected readonly verToma = computed(() => this.sesion.tiene('integros.tomafisica.generar'));
  protected readonly verTomas = computed(() => this.sesion.tiene('integros.tomafisica.historial'));
  private readonly grillaTomas = viewChild(GrillaTomas);
  protected readonly puedeCrearBodega = computed(() => this.sesion.tiene('stock.creer'));
  private readonly nombrePanel = signal<string | null>(null);
  protected readonly pesos = formatoPesos;

  private readonly parametros = toSignal(this.ruta.queryParamMap, {
    initialValue: this.ruta.snapshot.queryParamMap,
  });
  protected readonly vista = computed((): Vista => {
    const v = this.parametros().get('vista');
    if (v === 'movimientos' && this.verMovimientos()) return 'movimientos';
    if (v === 'traslados' && this.verTraslados()) return 'traslados';
    if (v === 'kardex' && this.verMovimientos()) return 'kardex';
    if (v === 'toma' && this.verToma()) return 'toma';
    if (v === 'tomas' && this.verTomas()) return 'tomas';
    return v === 'existencias' ? 'existencias' : 'bodegas';
  });
  protected readonly bodega = computed(() => this.parametros().get('bodega'));
  protected readonly estado = computed(() =>
    this.parametros().get('estado') === 'negativo' ? ('negativo' as const) : null,
  );
  protected readonly producto = computed(() => {
    const n = Number(this.parametros().get('producto'));
    return Number.isInteger(n) && n > 0 ? n : null;
  });

  protected readonly kardexProducto = computed(() => {
    const n = Number(this.parametros().get('kproducto'));
    return Number.isInteger(n) && n > 0 ? n : null;
  });

  protected readonly panel = computed((): Panel => {
    const [tipo, valor] = (this.parametros().get('panel') ?? '').split(':');
    const n = Number(valor);
    const id = Number.isInteger(n) && n > 0 ? n : null;
    if (tipo === 'bodega')
      return valor === 'nueva' ? { tipo, id: 'nueva' } : id ? { tipo, id } : null;
    if (tipo === 'traslado')
      return valor === 'nuevo' ? { tipo, id: 'nuevo' } : id ? { tipo, id } : null;
    return null;
  });
  protected readonly tituloPanel = computed(() => {
    const p = this.panel();
    if (p?.id === 'nueva') return 'Nueva bodega';
    if (p?.id === 'nuevo') return 'Nuevo traslado';
    return (
      this.nombrePanel() ??
      (p?.tipo === 'bodega' ? 'Bodega' : p?.tipo === 'toma' ? 'Toma' : 'Traslado')
    );
  });

  ngOnInit(): void {
    void this.cargarResumen();
  }

  private async cargarResumen(): Promise<void> {
    try {
      this.resumen.set(await this.api.resumen());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected numero(n: number): string {
    return n.toLocaleString('es-CO');
  }

  protected ir(vista: Vista, bodega: string | null = null, estado: string | null = null): void {
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { vista, bodega, estado, producto: null, panel: null },
    });
  }

  protected abrirProducto(p: { id: number; titulo: string }): void {
    this.tituloProducto.set(p.titulo);
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { producto: p.id },
      queryParamsHandling: 'merge',
    });
  }

  protected async cerrarProducto(): Promise<void> {
    if (this.ficha()?.sucio()) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Cambios sin guardar',
        mensaje: 'Si cierra la ficha se perderán los cambios.',
        aceptar: 'Cerrar sin guardar',
        cancelar: 'Seguir editando',
      });
      if (!ok) return;
    }
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { producto: null },
      queryParamsHandling: 'merge',
    });
  }

  /** "Abrir en una ventana nueva" del panel (nada para lo que se está creando). */
  protected urlPanel(pa: { tipo: string; id: number | string }): string | null {
    if (typeof pa.id !== 'number') return null;
    const ruta = { bodega: 'bodegas', toma: 'tomas', traslado: 'traslados' }[pa.tipo];
    return ruta ? `/v/${ruta}/${pa.id}` : null;
  }

  protected abrirPanel(
    tipo: 'bodega' | 'traslado' | 'toma',
    id: number | string,
    nombre?: string,
  ): void {
    this.nombrePanel.set(nombre ?? null);
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { panel: `${tipo}:${id}`, producto: null },
      queryParamsHandling: 'merge',
    });
  }

  protected async cerrarPanel(): Promise<void> {
    if (this.fichaBodega()?.sucio() || this.nuevoTraslado()?.sucio()) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Cambios sin guardar',
        mensaje: 'Si cierra el panel se perderá lo que escribió.',
        aceptar: 'Cerrar sin guardar',
        cancelar: 'Seguir editando',
      });
      if (!ok) return;
    }
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { panel: null },
      queryParamsHandling: 'merge',
    });
  }

  protected bodegaGuardada(b: { id: number; ref: string }): void {
    this.nombrePanel.set(b.ref);
    this.grillaBodegas()?.recargar();
    void this.cargarResumen();
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { panel: `bodega:${b.id}` },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Traslado hecho: se muestra su detalle en el historial. */
  protected trasladoHecho(id: number): void {
    this.nombrePanel.set(null);
    this.grillaTraslados()?.recargar();
    void this.cargarResumen();
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: {
        panel: `traslado:${id}`,
        vista: this.verTraslados() ? 'traslados' : this.vista(),
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Producto del kárdex en la URL (para compartirlo o volver con Atrás). */
  protected fijarKardex(id: number | null): void {
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { kproducto: id },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected trasladoAnulado(): void {
    this.grillaTraslados()?.recargar();
    void this.cargarResumen();
  }

  /** Se cerró una toma: resumen al día. */
  protected tomaCerrada(_id: number): void {
    void this.cargarResumen();
  }

  protected tomaAnulada(): void {
    this.grillaTomas()?.recargar();
    void this.cargarResumen();
  }
}
