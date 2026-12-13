import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { confirmar } from '../../../../nucleo/confirmacion';
import { BarraGrilla } from '../../../../nucleo/grilla/barra-grilla';
import { BarraFiltrosRapidos } from '../../../../nucleo/grilla/barra-filtros-rapidos';
import { ClicFila } from '../../../../nucleo/grilla/clic-fila';
import {
  FiltroColumnaComponente,
  type OpcionFiltro,
} from '../../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../../nucleo/grilla/filtros';
import type { OpcionRapida } from '../../../../nucleo/grilla/filtros-rapidos';
import { VistaGrilla } from '../../../../nucleo/grilla/vista-grilla';
import { mensajeDeError, SesionService } from '../../../../nucleo/sesion.service';
import { Syncfusion } from '../../../../nucleo/syncfusion';
import { fechaCorta } from '../../formato-informe';
import { type ConsultaListada, GeneradorApi, type TipoConsulta } from '../generador-api';

const TIPOS: Record<TipoConsulta, string> = {
  dinamica: 'Constructor',
  sql: 'SQL',
};

type Fila = ConsultaListada & {
  tipoTexto: string;
  autorTexto: string;
  modificadaTexto: string;
  menuTexto: string;
};

/**
 * Las consultas guardadas (las mismas de Dolibarr) en la grilla del sistema: filtrar por columna,
 * ordenar, abrir con clic en la fila y eliminar las propias. Devuelve el id de la elegida.
 */
@Component({
  selector: 'erp-abrir-consulta',
  imports: [
    BarraFiltrosRapidos,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatDialogModule,
    MatIconModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './abrir-consulta.html',
  styleUrl: './abrir-consulta.scss',
})
export class AbrirConsulta implements OnInit {
  private readonly ref = inject<MatDialogRef<AbrirConsulta, number>>(MatDialogRef);
  private readonly api = inject(GeneradorApi);
  private readonly dialogo = inject(MatDialog);
  private readonly sesion = inject(SesionService);

  protected readonly cargando = signal(true);
  protected readonly error = signal<string | null>(null);
  private readonly consultas = signal<ConsultaListada[]>([]);
  protected readonly admin = computed(() => !!this.sesion.usuario()?.admin);

  /** Los mismos filtros de los listados del sistema (p. ej. facturas), aplicados en el navegador. */
  protected readonly filtros = new FiltrosGrilla();
  protected readonly opcionesTipo: OpcionFiltro[] = Object.entries(TIPOS).map(([valor, texto]) => ({
    valor,
    texto,
  }));
  protected readonly opcionesMenu: OpcionFiltro[] = [
    { valor: 'Sí', texto: 'Sí' },
    { valor: 'No', texto: 'No' },
  ];
  protected readonly rapidas: OpcionRapida[] = [
    { etiqueta: 'Todas', filtros: { autorTexto: null, menuTexto: null } },
    {
      etiqueta: 'Mías',
      filtros: { autorTexto: { tipo: 'texto', operador: 'igual', valor: 'Mía' }, menuTexto: null },
    },
    {
      etiqueta: 'En el menú',
      filtros: { autorTexto: null, menuTexto: { tipo: 'lista', valores: ['Sí'] } },
    },
  ];

  private readonly todas = computed<Fila[]>(() =>
    this.consultas().map((c) => ({
      ...c,
      tipoTexto: TIPOS[c.tipo],
      autorTexto: c.propia ? 'Mía' : c.autor || 'Otro usuario',
      modificadaTexto: c.modificada
        ? `${fechaCorta(c.modificada)} ${c.modificada.slice(11, 16)}`
        : '',
      menuTexto: c.conMenu ? 'Sí' : 'No',
    })),
  );

  protected readonly filas = computed<Fila[]>(() => {
    this.filtros.filtros();
    return this.todas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>));
  });

  /** Las consultas no tienen ventana propia: el doble clic también las abre aquí. */
  protected readonly sinVentana = (): string | null => null;

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected abrirFila(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) this.ref.close(f.id);
  }

  protected async eliminar(c: Fila): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar consulta',
      mensaje: `Se eliminará «${c.nombre}» para todos los usuarios. No se puede deshacer.`,
      aceptar: 'Eliminar',
      peligro: true,
      icono: 'delete',
    });
    if (!ok) return;
    try {
      await this.api.eliminar(c.id);
      this.consultas.update((l) => l.filter((x) => x.id !== c.id));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.consultas.set(await this.api.consultas());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }
}
