import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { CampoBuscar, type OpcionBusqueda } from '../comun/campo-buscar';
import { type CuentasEditadas, EditorCuentasRol } from './editor-cuentas-rol';
import { type EntidadSeguridadSocial, NominaConfiguracionApi, ORDENABLES_SEGURIDAD_SOCIAL, type RolNomina } from './configuracion-api';

type Fila = EntidadSeguridadSocial & { configuradas: string };

/** "2 de 3 roles": cuántos roles tienen débito y crédito (columna Estado de configuracion.js). */
const configuradas = (e: EntidadSeguridadSocial, roles: number): string => {
  const n = Object.values(e.cuentasPorRol).filter((c) => c.cuentaDebito && c.cuentaCredito).length;
  return `${n} de ${roles} roles`;
};

/**
 * Entidades de seguridad social (EPS, ARL, AFP, caja y cesantías; pestaña "Entidades de Seguridad
 * Social" de configuracion.php): el tercero al que se paga y sus cuentas por rol. Clic o Enter en
 * una entidad: panel para editarla.
 */
@Component({
  selector: 'erp-seguridad-social-nomina',
  imports: [
    BarraGrilla,
    CampoBuscar,
    ClicFila,
    EditorCuentasRol,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="nomina-seguridad-social"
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
        [urlFila]="sinVentana"
        (clicFila)="abrir($event)"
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
          <e-column field="code" headerText="Tipo" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="code" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="descripcion" headerText="Entidad" width="280">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="descripcion" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tercero" headerText="Tercero asignado" width="260">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="configuradas"
            headerText="Configuración por roles"
            width="190"
            [allowSorting]="false"
            [allowFiltering]="false"
          />
        </e-columns>
      </ejs-grid>
    </div>
    @if (abierta(); as e) {
      <erp-panel-lateral
        [titulo]="e.descripcion"
        [subtitulo]="'Entidad de seguridad social · ' + e.code"
        (cerrar)="abierta.set(null)"
      >
        @for (x of [e]; track x.id) {
          <section class="tarjeta-tercero">
          <erp-campo-buscar
            etiqueta="Tercero asignado"
            [buscar]="buscarTercero"
            [(texto)]="textoTercero"
            (elegir)="idTercero.set($event ? +$event.valor : null)"
            ayuda="El tercero al que se le paga (y a cuyo nombre se contabiliza)."
          />
          <button
            mat-stroked-button
            type="button"
            [disabled]="guardandoTercero()"
            (click)="guardarTercero(e)"
          >
            <mat-icon>save</mat-icon> Guardar tercero
          </button>
        </section>
        <erp-editor-cuentas-rol
          [roles]="roles()"
          [cuentasPorRol]="x.cuentasPorRol"
          [guardarRol]="guardarRol"
          (guardado)="c.cargar()"
        />
        }
      </erp-panel-lateral>
    }
  `,
  styles:
    ESTILOS_GRILLA +
    `
    .tarjeta-tercero {
      display: flex;
      align-items: flex-start;
      gap: 0.75rem;
      margin-bottom: 1rem;
    }
    .tarjeta-tercero erp-campo-buscar {
      flex: 1;
    }
    .tarjeta-tercero button {
      margin-top: 0.5rem;
    }
  `,
})
export class SeguridadSocialNomina implements OnInit {
  private readonly api = inject(NominaConfiguracionApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  protected readonly roles = signal<RolNomina[]>([]);
  protected readonly abierta = signal<Fila | null>(null);
  protected readonly textoTercero = signal('');
  protected readonly idTercero = signal<number | null>(null);
  protected readonly guardandoTercero = signal(false);

  protected readonly c = new CargadorGrilla<EntidadSeguridadSocial, Fila>(
    async (q) => {
      const r = await this.api.seguridadSocial(q);
      this.roles.set(r.roles);
      return r;
    },
    (e) => ({ ...e, configuradas: configuradas(e, this.roles().length) }),
    ORDENABLES_SEGURIDAD_SOCIAL,
  );

  protected readonly buscarTercero = async (q: string): Promise<OpcionBusqueda[]> =>
    (await this.api.terceros(q)).map((t) => ({ valor: String(t.id), texto: t.label }));

  protected readonly sinVentana = (): string | null => null;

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

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (!f) return;
    this.textoTercero.set(f.tercero ?? '');
    this.idTercero.set(f.idTercero ? Number(f.idTercero) : null);
    this.abierta.set(f);
  }

  /** Guarda las cuentas de un rol de la entidad abierta en el panel. */
  protected readonly guardarRol = (idRol: number, v: CuentasEditadas): Promise<unknown> =>
    this.api.cuentasSeguridadSocial(this.abierta()?.id ?? 0, idRol, {
        cuentaDebito: v.cuentaDebito.trim() || null,
        cuentaCredito: v.cuentaCredito.trim() || null,
      });

  protected async guardarTercero(e: Fila): Promise<void> {
    this.guardandoTercero.set(true);
    try {
      const id = this.textoTercero().trim() === '' ? null : this.idTercero();
      await this.api.asignarTercero(e.id, id);
      this.aviso.open('Tercero asignado', 'Cerrar', { duration: 4000 });
      void this.c.cargar();
    } catch (err) {
      this.aviso.open(mensajeDeError(err), 'Cerrar', { duration: 6000 });
    } finally {
      this.guardandoTercero.set(false);
    }
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'nomina-seguridad-social', (e) => ({
      code: e.code,
      descripcion: e.descripcion,
      tercero: e.tercero,
      configuradas: configuradas(e, this.roles().length),
    }));
  }
}
