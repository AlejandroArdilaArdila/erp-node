import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  type ClienteTiendaFila,
  ClientesTiendaApi,
  ESTADOS_CLIENTE_TIENDA,
  ORDENABLES_CLIENTE_TIENDA,
  type ResumenClientesEnviados,
  type ResumenClientesTienda,
  type TipoClienteTienda,
} from './tienda-api';

type Fila = Omit<ClienteTiendaFila, 'fechaCambio' | 'fechaEnvio' | 'fechaError'> & {
  fechaCambio: Date | null;
  fechaEnvio: Date | null;
  fechaError: Date | null;
  estado: string;
};
const aFila = (f: ClienteTiendaFila): Fila => ({
  ...f,
  estado: f.pendiente
    ? 'pendiente'
    : f.tipoError
      ? 'error'
      : f.ultimaAccion === 'omitido'
        ? 'omitido'
        : 'enviado',
  fechaCambio: aFecha(f.fechaCambio),
  fechaEnvio: aFecha(f.fechaEnvio),
  fechaError: aFecha(f.fechaError),
});

/**
 * Tienda en línea · Clientes (reemplaza custom/integrosecommerce/clientes.php): terceros o
 * contactos con "Sincronizar a Ecommerce", su estado en la cola, marcar pendientes, encolar todos
 * los marcados y enviar ya a la tienda.
 */
@Component({
  selector: 'erp-clientes-tienda',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    DatePipe,
    DecimalPipe,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatIconModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>group</mat-icon> Clientes de la tienda</h1>
      <mat-button-toggle-group
        [value]="tipo()"
        (change)="tipo.set($event.value)"
        hideSingleSelectionIndicator
        aria-label="Tipo"
      >
        <mat-button-toggle value="societe" erpAtajo="R">Terceros</mat-button-toggle>
        <mat-button-toggle value="contact" erpAtajo="C">Contactos</mat-button-toggle>
      </mat-button-toggle-group>
      @if (resumen(); as r) {
        <div class="tarjetas" aria-label="Clientes en la tienda">
          <div class="tarjeta"><span>Marcados</span><strong>{{ r.marcados | number }}</strong></div>
          <div class="tarjeta"><span>En la tienda</span><strong>{{ r.enTienda | number }}</strong></div>
          <div class="tarjeta"><span>Pendientes</span><strong>{{ r.pendientes | number }}</strong></div>
          <div class="tarjeta" [class.alerta]="r.errores > 0">
            <span>Con error</span><strong>{{ r.errores | number }}</strong>
          </div>
        </div>
      }
      @if (puedeSincronizar()) {
        <button
          mat-stroked-button
          erpAtajo="O"
          [disabled]="ocupado()"
          (click)="encolarTodos()"
          matTooltip="Deja pendientes todos los marcados con Sincronizar a Ecommerce"
        >
          <mat-icon>playlist_add</mat-icon> Encolar todos los marcados
        </button>
        <button
          mat-flat-button
          erpAtajo="A"
          [disabled]="ocupado()"
          (click)="enviarPendientes()"
          matTooltip="Envía ya a la tienda los terceros y contactos pendientes"
        >
          <mat-icon>cloud_upload</mat-icon> Enviar pendientes ahora
        </button>
      }
    </header>
    <p class="nota">
      <mat-icon>info</mat-icon>
      Se envían los terceros con "Sincronizar a Ecommerce" y los contactos con "Sincronizar como
      cliente a Ecommerce", con correo válido: los pendientes salen solos cada pocos minutos, o ya con
      «Enviar pendientes ahora» o «Enviar ahora».
    </p>
    @if (resultado(); as r) {
      <div class="resumen" role="status" [class.con-error]="r.errores > 0">
        <mat-icon>{{ r.errores > 0 ? 'warning' : 'cloud_done' }}</mat-icon>
        <div>
          <strong>Enviados {{ r.enviados }}, omitidos {{ r.omitidos }}, con error {{ r.errores }}.</strong>
          @if (r.detalle?.length) {
            <ul>
              @for (d of r.detalle; track $index) {
                <li>{{ d }}</li>
              }
            </ul>
          }
        </div>
        <button mat-icon-button erpAtajo="X" matTooltip="Cerrar el resultado" (click)="resultado.set(null)">
          <mat-icon>close</mat-icon>
        </button>
      </div>
    }
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <!-- Una grilla por tipo: cambian el encabezado de la tercera columna y la vista guardada. -->
    @for (t of [tipo()]; track t) {
      <div class="contenedor-grilla" [class.cargando]="c.cargando()">
        <ejs-grid
          #grilla
          [erpVistaGrilla]="'tienda-clientes-' + t"
          #vista="vistaGrilla"
          [dataSource]="c.datos()"
          locale="es"
          height="100%"
          [allowPaging]="true"
          [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
          [allowSorting]="true"
          [allowMultiSorting]="false"
          [allowFiltering]="true"
          [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          [selectionSettings]="{ type: 'Multiple', checkboxOnly: true, persistSelection: true }"
          gridLines="Both"
          [enableHover]="true"
          (dataStateChange)="c.cargar($event)"
          [urlFila]="urlFila"
          (rowSelected)="contarSeleccion()"
          (rowDeselected)="contarSeleccion()"
          (dataBound)="contarSeleccion()"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="c.filtros.filtros().size"
              [exportable]="false"
              (recargar)="recargar()"
              (quitarFiltros)="c.filtros.limpiar()"
            >
              @if (puedeSincronizar()) {
                <span class="seleccion">{{ seleccionados() }} seleccionados</span>
                <button
                  mat-button
                  erpAtajo="P"
                  [disabled]="seleccionados() === 0 || ocupado()"
                  (click)="marcarPendientes()"
                  matTooltip="Quedan pendientes: salen en el próximo envío automático"
                >
                  <mat-icon>sync</mat-icon> Marcar pendientes
                </button>
                <button
                  mat-button
                  erpAtajo="N"
                  [disabled]="seleccionados() === 0 || ocupado()"
                  (click)="enviar()"
                  matTooltip="Envía ya a la tienda los elegidos (máximo 50)"
                >
                  <mat-icon>send</mat-icon> Enviar ahora
                </button>
              }
            </erp-barra-grilla>
          </ng-template>
          <e-columns>
            <e-column type="checkbox" width="50" [visible]="puedeSincronizar()" />
            <e-column field="id" [isPrimaryKey]="true" headerText="Id" width="90" textAlign="Right" [visible]="false">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="id" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="nombre" [headerText]="t === 'societe' ? 'Tercero' : 'Contacto'" width="260">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="correo" headerText="Correo" width="230">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="correo" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="documento" [headerText]="t === 'societe' ? 'Documento' : 'Empresa'" width="180">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="documento" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="marcado" headerText="Marcado" width="110" textAlign="Center">
              <ng-template #template let-fila>{{ fila.marcado ? 'Sí' : 'No' }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="marcado" tipo="lista" [filtros]="c.filtros" [opciones]="siNo" />
              </ng-template>
            </e-column>
            <e-column field="estado" headerText="Estado" width="170" textAlign="Center" [allowSorting]="false">
              <ng-template #template let-fila>
                <span class="estado" [attr.data-estado]="fila.estado">{{
                  fila.estado === 'enviado' && fila.ultimaAccion ? fila.ultimaAccion : nombreEstado(fila.estado)
                }}</span>
                @if (fila.fechaEnvio) {
                  <small>{{ fila.fechaEnvio | date: 'dd/MM/yy hh:mm a' }}</small>
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="estado" tipo="lista" [filtros]="c.filtros" [opciones]="opcionesEstado" />
              </ng-template>
            </e-column>
            <e-column field="idTienda" headerText="Id en la tienda" width="130" textAlign="Right" [visible]="false">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="idTienda" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="fechaCambio"
              headerText="Último cambio"
              type="date"
              [format]="{ type: 'date', format: 'dd/MM/yyyy hh:mm a' }"
              width="170"
              textAlign="Right"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="fechaCambio" tipo="fecha" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="error" headerText="Último error" width="300" [allowSorting]="false">
              <ng-template #template let-fila>
                @if (fila.tipoError) {
                  <span class="error-fila" [class.red]="fila.tipoError === 'red'">{{ fila.error }}</span>
                  <small>{{ fila.fechaError | date: 'dd/MM/yy hh:mm a' }}</small>
                } @else if (fila.ultimaAccion === 'omitido' && fila.error) {
                  <small>{{ fila.error }}</small>
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="error" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 26rem;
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
    .tarjeta.alerta {
      border-color: var(--mat-sys-error);
    }
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.05rem;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .nota {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .nota mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
      flex: none;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .resumen {
      display: flex;
      gap: 8px;
      align-items: flex-start;
      padding: 8px 12px;
      margin: 0 0 8px;
      border-left: 4px solid var(--mat-sys-primary);
      background: var(--mat-sys-surface-container);
    }
    .resumen.con-error {
      border-left-color: var(--mat-sys-error);
    }
    .resumen > div {
      flex: 1;
    }
    .resumen ul {
      margin: 4px 0 0;
      padding-left: 18px;
      max-height: 140px;
      overflow: auto;
      font-size: 0.85rem;
    }
    .seleccion {
      margin-right: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .estado {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      white-space: nowrap;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .estado[data-estado='enviado'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado[data-estado='pendiente'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .estado[data-estado='error'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    small {
      display: block;
      font-size: 0.72rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .error-fila {
      display: block;
      white-space: normal;
      color: var(--mat-sys-error);
      font-size: 0.8rem;
    }
    .error-fila.red {
      color: #7a4a00;
    }
  `,
})
export class ClientesTienda {
  private readonly api = inject(ClientesTiendaApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly tipo = signal<TipoClienteTienda>('societe');
  protected readonly opcionesEstado = Object.entries(ESTADOS_CLIENTE_TIENDA).map(
    ([valor, texto]) => ({ valor, texto }),
  );
  protected readonly siNo = [
    { valor: 'Sí', texto: 'Sí' },
    { valor: 'No', texto: 'No' },
  ];
  protected readonly c = new CargadorGrilla<ClienteTiendaFila, Fila>(
    (q) => this.api.consultar(this.tipo(), q),
    aFila,
    ORDENABLES_CLIENTE_TIENDA,
  );
  protected readonly resumen = signal<ResumenClientesTienda | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly seleccionados = signal(0);
  protected readonly resultado = signal<ResumenClientesEnviados | null>(null);
  protected readonly puedeSincronizar = computed(() =>
    this.sesion.tiene('integrosecommerce.sync'),
  );

  constructor() {
    inject(Syncfusion).preparar();
    // Cambio de tipo (y al abrir): primera página, sin filtros del otro tipo.
    effect(() => {
      this.tipo();
      untracked(() => {
        this.c.filtros.limpiar();
        this.seleccionados.set(0);
        void this.recargar(0);
      });
    });
    let primera = true;
    effect(() => {
      this.c.filtros.filtros();
      if (primera) {
        primera = false;
        return;
      }
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  protected async recargar(desde?: number): Promise<void> {
    const estado = desde === undefined ? undefined : { ...this.c.ultimoEstado, skip: desde };
    await Promise.all([this.c.cargar(estado), this.cargarResumen()]);
  }

  private async cargarResumen(): Promise<void> {
    try {
      this.resumen.set(await this.api.resumen(this.tipo()));
    } catch (e) {
      this.c.error.set(mensajeDeError(e));
    }
  }

  protected nombreEstado(e: string): string {
    return ESTADOS_CLIENTE_TIENDA[e] ?? e;
  }

  /** Doble clic: el tercero en una pestaña independiente (los contactos no tienen ventana). */
  protected readonly urlFila = (f: Fila): string | null =>
    this.tipo() === 'societe' ? '/v/terceros/' + f.id : null;

  protected contarSeleccion(): void {
    this.seleccionados.set(this.grilla()?.getSelectedRecords().length ?? 0);
  }

  private async ejecutar(accion: () => Promise<{ clientes: number }>, texto: string) {
    this.ocupado.set(true);
    try {
      const r = await accion();
      this.aviso.open(`${r.clientes} ${texto}.`, 'Cerrar', { duration: 4000 });
      this.grilla()?.clearSelection();
      await this.recargar();
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected marcarPendientes(): Promise<void> {
    const ids = ((this.grilla()?.getSelectedRecords() ?? []) as Fila[]).map((f) => f.id);
    const tipo = this.tipo();
    return this.ejecutar(() => this.api.marcarPendientes(tipo, ids), 'marcados como pendientes');
  }

  private async enviarYMostrar(envio: () => Promise<ResumenClientesEnviados>): Promise<void> {
    this.ocupado.set(true);
    this.resultado.set(null);
    try {
      this.resultado.set(await envio());
      this.grilla()?.clearSelection();
      await this.recargar();
    } catch (e) {
      // 409: ya hay un envío a la tienda en curso.
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected enviar(): Promise<void> {
    const ids = ((this.grilla()?.getSelectedRecords() ?? []) as Fila[]).map((f) => f.id);
    if (ids.length > 50) {
      this.aviso.open('Elija máximo 50 clientes para enviar ahora.', 'Cerrar', { duration: 5000 });
      return Promise.resolve();
    }
    const tipo = this.tipo();
    return this.enviarYMostrar(() => this.api.enviar(tipo, ids));
  }

  protected enviarPendientes(): Promise<void> {
    const tipo = this.tipo();
    return this.enviarYMostrar(() => this.api.enviarPendientes(tipo));
  }

  protected async encolarTodos(): Promise<void> {
    const tipo = this.tipo();
    const n = this.resumen()?.marcados ?? 0;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Encolar todos los marcados',
      mensaje: `Quedarán pendientes los ${n} ${tipo === 'societe' ? 'terceros' : 'contactos'} con "Sincronizar a Ecommerce". Salen en el próximo envío automático.`,
      aceptar: 'Encolar todos',
      icono: 'playlist_add',
    });
    if (!ok) return;
    await this.ejecutar(
      () => this.api.encolarTodos(tipo),
      `${tipo === 'societe' ? 'terceros' : 'contactos'} quedaron pendientes`,
    );
  }
}
