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
import { MatIconModule } from '@angular/material/icon';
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
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { type CuentasEditadas, EditorCuentasRol } from './editor-cuentas-rol';
import { type ConceptoNomina, NominaConfiguracionApi, ORDENABLES_CONCEPTOS, type RolNomina } from './configuracion-api';

type Fila = ConceptoNomina & { configuradas: string };

const configuradas = (c: ConceptoNomina, roles: number): string => {
  const n = Object.values(c.cuentasPorRol).filter((r) => r.cuentaDebito || r.cuentaCredito).length;
  return `${n} de ${roles} roles`;
};

/**
 * Conceptos de nómina (pestaña "Conceptos de Nómina" de configuracion.php): sus cuentas contables
 * por rol, también las del 100 %. Clic o Enter en un concepto: panel con las cuentas.
 */
@Component({
  selector: 'erp-conceptos-nomina',
  imports: [
    BarraGrilla,
    ClicFila,
    EditorCuentasRol,
    FiltroColumnaComponente,
    GridModule,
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
        erpVistaGrilla="nomina-conceptos"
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
          <e-column field="codigo" headerText="Código" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="codigo" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="concepto" headerText="Concepto" width="320">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="concepto" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="naturaleza"
            headerText="Tipo"
            width="140"
            [allowSorting]="false"
            [allowFiltering]="false"
          />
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
    @if (abierto(); as k) {
      <erp-panel-lateral
        [titulo]="k.concepto"
        [subtitulo]="'Concepto de nómina · ' + k.codigo"
        (cerrar)="abierto.set(null)"
      >
        @for (x of [k]; track x.id) {
          <erp-editor-cuentas-rol
          [roles]="roles()"
          [cuentasPorRol]="x.cuentasPorRol"
          [con100]="true"
          [guardarRol]="guardarRol"
          (guardado)="c.cargar()"
        />
        }
      </erp-panel-lateral>
    }
  `,
  styles: ESTILOS_GRILLA,
})
export class ConceptosNomina implements OnInit {
  private readonly api = inject(NominaConfiguracionApi);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  protected readonly roles = signal<RolNomina[]>([]);
  protected readonly abierto = signal<Fila | null>(null);

  protected readonly c = new CargadorGrilla<ConceptoNomina, Fila>(
    async (q) => {
      const r = await this.api.conceptos(q);
      this.roles.set(r.roles);
      return r;
    },
    (k) => ({ ...k, configuradas: configuradas(k, this.roles().length) }),
    ORDENABLES_CONCEPTOS,
  );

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
    if (f) this.abierto.set(f);
  }

  /** Guarda las cuentas de un rol de la entidad abierta en el panel. */
  protected readonly guardarRol = (idRol: number, v: CuentasEditadas): Promise<unknown> =>
    this.api.cuentasConcepto(this.abierto()?.id ?? 0, idRol, {
        cuentaDebito: v.cuentaDebito.trim() || null,
        cuentaCredito: v.cuentaCredito.trim() || null,
        cuentaDebito100: v.cuentaDebito100.trim() || null,
        cuentaCredito100: v.cuentaCredito100.trim() || null,
      });

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'nomina-conceptos', (k) => ({
      codigo: k.codigo,
      concepto: k.concepto,
      naturaleza: k.naturaleza,
      configuradas: configuradas(k, this.roles().length),
    }));
  }
}
