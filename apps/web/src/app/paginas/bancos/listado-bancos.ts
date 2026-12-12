import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router } from '@angular/router';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { map } from 'rxjs';
import { Atajo } from '../../nucleo/atajos/atajo';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  BancosApi,
  type CuentaFila,
  ESTADOS_CUENTA,
  ORDENABLES_CUENTA,
  TIPOS_CUENTA,
  USOS_CUENTA,
} from './bancos-api';
import { FichaCuentaComponente } from './ficha-cuenta';
import { FormularioCuenta } from './formulario-cuenta';
import { MatButtonModule } from '@angular/material/button';
import { SesionService } from '../../nucleo/sesion.service';
import { Conteo } from '../../nucleo/conteo';

type Fila = Omit<CuentaFila, 'saldo'> & { saldo: number };
const aFila = (f: CuentaFila): Fila => ({ ...f, saldo: Number(f.saldo) });
const opciones = (m: Record<string | number, string>) =>
  Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/**
 * Bancos y cajas (reemplaza compta/bank/list.php): cuentas con su saldo; clic → ficha en el panel
 * lateral, doble clic → en una pestaña. Crear, editar, cerrar y eliminar siguen en Dolibarr.
 */
@Component({
  selector: 'erp-listado-bancos',
  imports: [
    Conteo,
    Atajo,
    GridModule,
    ClicFila,
    MatIconModule,
    BarraGrilla,
    FiltroColumnaComponente,
    VistaGrilla,
    PanelLateral,
    FichaCuentaComponente,
    FormularioCuenta,
    MatButtonModule,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>account_balance</mat-icon> Bancos y cajas</h1>
      <span class="total">{{ c.datos().count | conteo: 'cuenta' : 'cuentas' }}</span>
      <span class="espacio"></span>
      @if (puedeConfigurar()) {
        <button mat-flat-button erpAtajo="N" (click)="nueva()"><mat-icon>add</mat-icon> Nueva cuenta</button>
      }
    </header>
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="bancos"
        #vista="vistaGrilla"
        [dataSource]="c.datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
        [allowSorting]="true"
        [allowMultiSorting]="false"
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
        (dataStateChange)="c.cargar($event)"
        [urlFila]="urlFila"
        (clicFila)="seleccionar($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="c.filtros.filtros().size"
            [ocupado]="c.exportando()"
            (excel)="exportar('excel')"
            (csv)="exportar('csv')"
            (recargar)="c.cargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="ref" headerText="Ref." width="140">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="etiqueta" headerText="Cuenta" width="230">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="etiqueta" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipo" headerText="Tipo" width="120">
            <ng-template #template let-fila>{{ tipos[fila.tipo] ?? fila.tipo }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="tipo"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesTipo"
              />
            </ng-template>
          </e-column>
          <e-column field="banco" headerText="Banco" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="banco" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="numero" headerText="Número" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="numero" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="cuentaContable" headerText="Cuenta contable" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cuentaContable" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="uso" headerText="Uso" width="110">
            <ng-template #template let-fila>{{ usos[fila.uso] ?? fila.uso }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="uso"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesUso"
              />
            </ng-template>
          </e-column>
          <e-column field="moneda" headerText="Moneda" width="100" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="moneda" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="movimientos" headerText="Movimientos" width="130" textAlign="Right">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="movimientos" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="saldo" headerText="Saldo" width="160" textAlign="Right" format="N2">
            <ng-template #template let-fila>
              <span [class.negativo]="fila.saldo < 0">{{
                fila.saldo.toLocaleString('es-CO', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="saldo" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estado" headerText="Estado" width="120" textAlign="Center">
            <ng-template #template let-fila>
              <span class="estado" [attr.data-estado]="fila.estado">{{
                nombreEstado(fila.estado)
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesEstado"
              />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (nuevaAbierta()) {
      <erp-panel-lateral titulo="Nueva cuenta" subtitulo="Banco o caja" (cerrar)="cerrar()">
        <erp-formulario-cuenta (guardada)="creada($event)" (cancelar)="cerrar()" />
      </erp-panel-lateral>
    }
    @if (ficha(); as f) {
      <erp-panel-lateral
        [titulo]="titulo()"
        subtitulo="Banco o caja"
        [urlVentana]="'/v/bancos/' + f"
        (cerrar)="cerrar()"
      >
        <erp-ficha-cuenta
          [id]="f"
          (cargada)="nombreAbierto.set($event)"
          (cambiada)="c.cargar()"
          (eliminada)="eliminada()"
        />
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 26rem;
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
    .total {
      color: var(--mat-sys-on-surface-variant);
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
    .contenedor-grilla ::ng-deep .e-row {
      cursor: pointer;
    }
    .negativo {
      color: var(--mat-sys-error);
    }
    .estado {
      padding: 0.1rem 0.6rem;
      font-size: 0.8rem;
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado[data-estado='cerrada'] {
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class ListadoBancos implements OnInit {
  private readonly api = inject(BancosApi);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  protected readonly tipos = TIPOS_CUENTA;
  protected readonly usos = USOS_CUENTA;
  protected readonly estados = ESTADOS_CUENTA;
  protected readonly opcionesTipo = opciones(TIPOS_CUENTA);
  protected readonly opcionesUso = opciones(USOS_CUENTA);
  protected readonly opcionesEstado = opciones(ESTADOS_CUENTA);
  protected readonly c = new CargadorGrilla<CuentaFila, Fila>(
    (q) => this.api.consultar(q),
    aFila,
    ORDENABLES_CUENTA,
  );

  protected readonly ficha = toSignal(
    this.ruta.queryParamMap.pipe(
      map((p) => {
        const n = Number(p.get('ficha'));
        return Number.isInteger(n) && n > 0 ? n : null;
      }),
    ),
    { initialValue: null },
  );
  protected readonly nombreAbierto = signal<string | null>(null);
  private readonly sesion = inject(SesionService);
  protected readonly puedeConfigurar = () => this.sesion.tiene('banque.configurer');
  protected readonly nuevaAbierta = toSignal(
    this.ruta.queryParamMap.pipe(map((p) => p.get('ficha') === 'nueva')),
    { initialValue: false },
  );

  protected nueva(): void {
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: 'nueva' } });
  }

  protected creada(id: number): void {
    void this.c.cargar();
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: id } });
  }

  protected eliminada(): void {
    void this.c.cargar();
    this.cerrar();
  }
  protected readonly titulo = computed(() => {
    const id = this.ficha();
    const fila = this.c.datos().result.find((f) => f.id === id);
    return fila ? `${fila.ref} · ${fila.etiqueta}` : (this.nombreAbierto() ?? 'Cuenta');
  });

  constructor() {
    inject(Syncfusion).preparar();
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

  ngOnInit(): void {
    void this.c.cargar();
  }

  protected nombreEstado(e: CuentaFila['estado']): string {
    return ESTADOS_CUENTA[e] ?? e;
  }

  /** Doble clic: la cuenta en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null => '/v/bancos/' + f.id;

  protected seleccionar(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: f.id } });
  }

  protected cerrar(): void {
    this.nombreAbierto.set(null);
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'bancos-y-cajas', (f) => ({
      ...aFila(f),
      tipo: TIPOS_CUENTA[f.tipo] ?? f.tipo,
      uso: USOS_CUENTA[f.uso] ?? f.uso,
      estado: ESTADOS_CUENTA[f.estado],
      conciliable: f.conciliable ? 'Sí' : 'No',
    }));
  }
}
