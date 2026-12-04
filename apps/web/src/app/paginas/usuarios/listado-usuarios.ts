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
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import {
  GridModule,
  FilterService,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { map } from 'rxjs';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { FichaUsuarioPestanas } from './ficha-usuario-pestanas';
import { nombreUsuario, type UsuarioFicha, type UsuarioFila, UsuariosApi } from './usuarios-api';

type FiltroEstado = 'activos' | 'inactivos' | 'todos';

/** Fila de la grilla con el texto que se busca y se muestra. */
interface FilaGrilla extends UsuarioFila {
  nombreCompleto: string;
  /** Administrador, Empleado o Externo (para filtrar y ordenar). */
  rol: string;
}

/**
 * Usuarios (reemplaza user/list.php y user/card.php de Dolibarr). El listado se carga completo
 * (pocos registros) y se busca y ordena en el navegador; la ficha se abre en el panel lateral y su
 * id queda en la dirección (?ficha=5 o ?ficha=nuevo) para volver atrás, recargar o compartir.
 */
@Component({
  selector: 'erp-listado-usuarios',
  imports: [
    Atajo,
    FormsModule,
    GridModule,
    ClicFila,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTooltipModule,
    PanelLateral,
    FichaUsuarioPestanas,
    FiltroColumnaComponente,
    BarraGrilla,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>manage_accounts</mat-icon> Usuarios</h1>
      <span class="total">{{ filtrados().length }} de {{ usuarios().length }}</span>
      <span class="espacio"></span>
      @if (puedeCrear()) {
        <button mat-flat-button erpAtajo="N" (click)="abrir('nuevo')">
          <mat-icon>person_add</mat-icon> Nuevo usuario
        </button>
      }
    </header>

    <div class="controles">
      <mat-form-field class="buscar" subscriptSizing="dynamic">
        <mat-icon matPrefix>search</mat-icon>
        <mat-label>Buscar</mat-label>
        <input
          matInput
          [ngModel]="busqueda()"
          (ngModelChange)="busqueda.set($event)"
          placeholder="Usuario, nombre, correo o cargo"
        />
      </mat-form-field>
      <mat-button-toggle-group
        [value]="estado()"
        (change)="estado.set($event.value)"
        aria-label="Estado"
        hideSingleSelectionIndicator
      >
        <mat-button-toggle value="activos">Activos</mat-button-toggle>
        <mat-button-toggle value="inactivos">Inactivos</mat-button-toggle>
        <mat-button-toggle value="todos">Todos</mat-button-toggle>
      </mat-button-toggle-group>
      <span class="espacio"></span>
    </div>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    <div class="contenedor-grilla">
      <ejs-grid
        erpVistaGrilla="usuarios"
        #vista="vistaGrilla"
        [dataSource]="filtrados()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100] }"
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
        [urlFila]="urlFila"
        (clicFila)="seleccionar($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="filtros.filtros().size"
            [exportable]="sesion.tiene('user.user.export')"
            [ocupado]="false"
            (excel)="exportar('excel')"
            (csv)="exportar('csv')"
            (recargar)="cargar()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="login" headerText="Usuario" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="login" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="nombreCompleto" headerText="Nombre" width="220">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nombreCompleto" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="correo" headerText="Correo" width="220">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="correo" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="cargo" headerText="Cargo" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cargo" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="rol" headerText="Rol" width="150" textAlign="Center">
            <ng-template #template let-fila>
              @if (fila.admin) {
                <span class="etiqueta admin"
                  ><mat-icon>admin_panel_settings</mat-icon> Administrador</span
                >
              } @else {
                <span class="etiqueta">{{ fila.rol }}</span>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="rol"
                tipo="lista"
                [filtros]="filtros"
                [opciones]="opcionesRol"
              />
            </ng-template>
          </e-column>
          <e-column
            field="activo"
            headerText="Estado"
            width="130"
            textAlign="Center"
            [allowFiltering]="false"
          >
            <ng-template #template let-fila>
              <span class="etiqueta" [class.activo]="fila.activo">
                <mat-icon>{{ fila.activo ? 'check_circle' : 'block' }}</mat-icon>
                {{ fila.activo ? 'Activo' : 'Inactivo' }}
              </span>
            </ng-template>
          </e-column>
          <e-column field="ultimoIngreso" headerText="Último ingreso" width="175" textAlign="Right">
            <ng-template #template let-fila>{{ fecha(fila.ultimoIngreso) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ultimoIngreso" tipo="fecha" [filtros]="filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (ficha(); as f) {
      <erp-panel-lateral
        [titulo]="tituloFicha()"
        subtitulo="Usuario"
        [urlVentana]="f === 'nuevo' ? null : '/v/usuarios/' + f"
        (cerrar)="cerrar()"
      >
        <erp-ficha-usuario-pestanas
          [id]="f"
          (cambiado)="actualizarFila($event)"
          (creado)="creado($event)"
          (eliminado)="eliminado($event)"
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
    .cabecera,
    .controles {
      display: flex;
      align-items: center;
      gap: 1rem;
      flex-wrap: wrap;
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
    .total {
      color: var(--mat-sys-on-surface-variant);
    }
    .espacio {
      flex: 1;
    }
    .buscar {
      width: min(22rem, 100%);
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
    }
    ejs-grid ::ng-deep .e-row {
      cursor: pointer;
    }
    .etiqueta {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.1rem 0.55rem;
      border-radius: 0;
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container-high);
    }
    .etiqueta mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .etiqueta.activo {
      color: var(--erp-exito);
      background: var(--erp-exito-fondo);
    }
    .etiqueta.admin {
      color: #6a4ce2;
      background: color-mix(in srgb, #6a4ce2 12%, transparent);
    }
  `,
})
export class ListadoUsuarios implements OnInit {
  private readonly api = inject(UsuariosApi);
  protected readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);
  private readonly dialogo = inject(MatDialog);

  protected readonly usuarios = signal<FilaGrilla[]>([]);
  protected readonly busqueda = signal('');
  protected readonly estado = signal<FiltroEstado>('activos');
  /** Filtros de las columnas (se aplican en el navegador). */
  protected readonly filtros = new FiltrosGrilla();
  private readonly vistaGrilla = viewChild(VistaGrilla);
  protected readonly opcionesRol = ['Administrador', 'Empleado', 'Externo'].map((r) => ({
    valor: r,
    texto: r,
  }));
  protected readonly error = signal<string | null>(null);
  protected readonly puedeCrear = computed(() => this.sesion.tiene('user.user.creer'));
  private readonly fichaComp = viewChild(FichaUsuarioPestanas);

  /** Ficha abierta: id, 'nuevo' o null (de ?ficha=). */
  protected readonly ficha = toSignal(
    this.ruta.queryParamMap.pipe(
      map((p): number | 'nuevo' | null => {
        const v = p.get('ficha');
        if (v === 'nuevo') return 'nuevo';
        const n = Number(v);
        return v && Number.isInteger(n) && n > 0 ? n : null;
      }),
    ),
    { initialValue: null },
  );

  protected readonly filtrados = computed(() => {
    const q = this.busqueda().trim().toLowerCase();
    const estado = this.estado();
    return this.usuarios().filter(
      (u) =>
        (estado === 'todos' || u.activo === (estado === 'activos')) &&
        (!q ||
          [u.login, u.nombreCompleto, u.correo, u.cargo].some((x) =>
            (x ?? '').toLowerCase().includes(q),
          )) &&
        this.filtros.cumple(u as unknown as Record<string, unknown>),
    );
  });

  protected readonly tituloFicha = computed(() => {
    const f = this.ficha();
    if (f === 'nuevo') return 'Nuevo usuario';
    const u = this.usuarios().find((x) => x.id === f);
    return u ? u.nombreCompleto : 'Usuario';
  });

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.error.set(null);
    try {
      this.usuarios.set((await this.api.listar()).map(aFila));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a} ${h?.slice(0, 5) ?? ''}`;
  }

  /** Exporta las filas filtradas (búsqueda, estado y filtros de columnas). */
  protected exportar(formato: 'excel' | 'csv'): void {
    void this.vistaGrilla()?.exportar(
      formato,
      this.filtrados().map((u) => ({ ...u, activo: u.activo ? 'Activo' : 'Inactivo' })),
      'usuarios',
    );
  }

  /** Doble clic: el elemento en una pestaña independiente. */
  protected readonly urlFila = (f: FilaGrilla): string | null => '/v/usuarios/' + f.id;

  protected seleccionar(e: RecordClickEventArgs): void {
    const fila = e.rowData as FilaGrilla | undefined;
    if (fila) this.abrir(fila.id);
  }

  protected abrir(id: number | 'nuevo'): void {
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: id } });
  }

  protected async cerrar(): Promise<void> {
    if (this.fichaComp()?.sucio()) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Cambios sin guardar',
        mensaje: 'Si cierra la ficha se perderán los cambios.',
        aceptar: 'Cerrar sin guardar',
        cancelar: 'Seguir editando',
      });
      if (!ok) return;
    }
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }

  protected actualizarFila(u: UsuarioFicha): void {
    this.usuarios.update((lista) => lista.map((x) => (x.id === u.id ? aFila(u) : x)));
  }

  protected creado(u: UsuarioFicha): void {
    this.usuarios.update((lista) => [aFila(u), ...lista]);
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { ficha: u.id },
      replaceUrl: true,
    });
  }

  protected eliminado(id: number): void {
    this.usuarios.update((lista) => lista.filter((x) => x.id !== id));
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }
}

function aFila(u: UsuarioFila): FilaGrilla {
  return {
    ...u,
    nombreCompleto: nombreUsuario(u),
    rol: u.admin ? 'Administrador' : u.empleado ? 'Empleado' : 'Externo',
  };
}
