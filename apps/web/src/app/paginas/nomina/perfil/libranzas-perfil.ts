import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../../nucleo/moneda/input-moneda';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { CampoBuscar, type OpcionBusqueda } from '../comun/campo-buscar';
import { type LibranzaPerfil, NominaPerfilApi } from './perfil-api';

interface Fila {
  id: number;
  descripcion: string;
  tercero: string;
  valor: number;
  cuotas: number;
  pagadas: number;
  resta: number;
}

/**
 * Libranzas del empleado ("Configurar libranzas" del perfil de nómina): cuota, número de cuotas,
 * pagadas y tercero (la entidad que presta). Se anulan, no se borran.
 *
 * Atajos: O descripción de la libranza nueva, I agregarla.
 */
@Component({
  selector: 'erp-libranzas-perfil',
  imports: [
    Atajo,
    BarraGrilla,
    CampoBuscar,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    InputMoneda,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <form class="nueva" (ngSubmit)="agregar()">
      <mat-form-field class="largo">
        <mat-label>Descripción</mat-label>
        <input matInput erpAtajo="O" name="descripcion" [(ngModel)]="descripcion" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Valor de la cuota</mat-label>
        <input matInput erpMoneda name="valor" required [(ngModel)]="valor" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Cuotas</mat-label>
        <input matInput type="number" min="1" name="cuotas" required [(ngModel)]="cuotas" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Ya pagadas</mat-label>
        <input matInput type="number" min="0" name="pagadas" [(ngModel)]="pagadas" />
      </mat-form-field>
      <erp-campo-buscar
        class="largo"
        etiqueta="Tercero (entidad)"
        [buscar]="buscarTercero()"
        [(texto)]="textoTercero"
        (elegir)="idTercero = $event ? +$event.valor : 0"
      />
      <button mat-flat-button type="submit" erpAtajo="I" [disabled]="ocupado()">
        <mat-icon>add</mat-icon> Agregar libranza
      </button>
    </form>
    <ejs-grid
      erpVistaGrilla="nomina-libranzas"
      #vista="vistaGrilla"
      [dataSource]="filas()"
      locale="es"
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
      [urlFila]="sinVentana"
    >
      <ng-template #toolbarTemplate>
        <erp-barra-grilla
          [vista]="vista"
          [filtrosActivos]="filtros.filtros().size"
          (excel)="exportar(vista, 'excel')"
          (csv)="exportar(vista, 'csv')"
          (quitarFiltros)="filtros.limpiar()"
        />
      </ng-template>
      <ng-template #emptyRecordTemplate>
        <span class="vacio">Sin libranzas activas.</span>
      </ng-template>
      <e-columns>
        <e-column field="descripcion" headerText="Descripción" width="220">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="descripcion" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="tercero" headerText="Tercero" width="200">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="valor" headerText="Cuota" width="130" textAlign="Right" format="N2" type="number">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="valor" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="cuotas" headerText="Cuotas" width="100" textAlign="Right" type="number">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="cuotas" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="pagadas" headerText="Pagadas" width="100" textAlign="Right" type="number">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="pagadas" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="resta" headerText="Saldo" width="140" textAlign="Right" format="N2" type="number">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="resta" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column headerText="" width="70" [allowFiltering]="false" [allowSorting]="false">
          <ng-template #template let-f>
            <button mat-icon-button type="button" matTooltip="Anular" (click)="anular(f)">
              <mat-icon>block</mat-icon>
            </button>
          </ng-template>
        </e-column>
      </e-columns>
    </ejs-grid>
  `,
  styles: `
    :host {
      display: block;
      margin-top: 0.75rem;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .nueva {
      display: flex;
      flex-wrap: wrap;
      gap: 0 0.75rem;
      align-items: flex-start;
    }
    .nueva mat-form-field {
      flex: 1;
      min-width: 8rem;
    }
    .nueva .largo {
      flex: 2;
      min-width: 13rem;
    }
    .nueva button {
      margin-top: 0.5rem;
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class LibranzasPerfil {
  private readonly api = inject(NominaPerfilApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  readonly idUsuario = input.required<number>();
  readonly libranzas = input.required<LibranzaPerfil[]>();
  readonly buscarTercero = input.required<(q: string) => Promise<OpcionBusqueda[]>>();
  readonly cambiadas = output<LibranzaPerfil[]>();

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly filas = computed<Fila[]>(() =>
    this.libranzas()
      .map((l) => ({
        id: l.id,
        descripcion: l.descripcion ?? '',
        tercero: l.nombre_tercero ?? '',
        valor: Number(l.valor),
        cuotas: l.cuotas,
        pagadas: l.pagadas,
        resta: Number(l.resta),
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly sinVentana = (): string | null => null;

  protected descripcion = '';
  protected valor = '';
  protected cuotas: number | null = null;
  protected pagadas: number | null = 0;
  protected readonly textoTercero = signal('');
  protected idTercero = 0;

  constructor() {
    inject(Syncfusion).preparar();
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(formato, this.filas(), 'nomina-libranzas');
  }

  protected async agregar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.agregarLibranza(this.idUsuario(), {
        descripcion: this.descripcion,
        valor: this.valor,
        cuotas: Number(this.cuotas ?? 0),
        pagadas: Number(this.pagadas ?? 0),
        fk_tercero: this.textoTercero().trim() === '' ? 0 : this.idTercero,
      });
      this.cambiadas.emit(r.libranzas_list);
      this.aviso.open(r.msg, 'Cerrar', { duration: 3000 });
      this.descripcion = '';
      this.valor = '';
      this.cuotas = null;
      this.pagadas = 0;
      this.textoTercero.set('');
      this.idTercero = 0;
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async anular(f: Fila): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Anular libranza',
      mensaje: `¿Anular la libranza "${f.descripcion || f.tercero}"? Ya no se descontará en la nómina.`,
      aceptar: 'Anular',
      peligro: true,
    });
    if (!si) return;
    try {
      const r = await this.api.anularLibranza(this.idUsuario(), f.id);
      this.cambiadas.emit(r.libranzas_list);
      this.aviso.open(r.msg, 'Cerrar', { duration: 3000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }
}
