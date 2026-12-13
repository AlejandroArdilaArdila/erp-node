import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { confirmar } from '../../../../nucleo/confirmacion';
import { BarraFiltrosRapidos } from '../../../../nucleo/grilla/barra-filtros-rapidos';
import { BarraGrilla } from '../../../../nucleo/grilla/barra-grilla';
import {
  FiltroColumnaComponente,
  type OpcionFiltro,
} from '../../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../../nucleo/grilla/filtros';
import type { OpcionRapida } from '../../../../nucleo/grilla/filtros-rapidos';
import { VistaGrilla } from '../../../../nucleo/grilla/vista-grilla';
import { mensajeDeError, SesionService } from '../../../../nucleo/sesion.service';
import { Syncfusion } from '../../../../nucleo/syncfusion';
import { type CarpetaMenu, type ConsultaMenu, GeneradorApi } from '../generador-api';

type Fila = ConsultaMenu & { carpeta: string; carpetaTexto: string; autorTexto: string };

/**
 * Organizar menús: las carpetas del menú Informes de Dolibarr y en cuál aparece cada consulta
 * guardada (o si no aparece). Los cambios se ven en el menú de Dolibarr al recargarlo.
 */
@Component({
  selector: 'erp-organizar-menus',
  imports: [
    BarraFiltrosRapidos,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './organizar-menus.html',
  styleUrl: './organizar-menus.scss',
})
export class OrganizarMenus implements OnInit {
  private readonly api = inject(GeneradorApi);
  private readonly sesion = inject(SesionService);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  /** Crear, renombrar y borrar carpetas; mover consultas de otros. */
  protected readonly gestor = computed(() =>
    this.sesion.tiene('informes.informes.actualizar_todas_consultas'),
  );
  protected readonly cargando = signal(true);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly carpetas = signal<CarpetaMenu[]>([]);
  private readonly consultas = signal<ConsultaMenu[]>([]);

  /** Carpeta en edición: null = ninguna; 0 = nueva. */
  protected readonly editando = signal<number | null>(null);
  protected nombreCarpeta = '';
  protected iconoCarpeta = '';

  /** Opciones del selector de carpeta de cada consulta (-1 fuera del menú, 0 predeterminada). */
  protected readonly destinos = computed(() => [
    { valor: -1, texto: '— Fuera del menú —' },
    ...this.carpetas().map((c) => ({ valor: c.predeterminado ? 0 : c.id, texto: c.nombre })),
  ]);
  protected readonly opcionesCarpeta = computed<OpcionFiltro[]>(() =>
    this.destinos().map((d) => ({ valor: String(d.valor), texto: d.texto })),
  );

  protected readonly filtros = new FiltrosGrilla();
  protected readonly rapidas: OpcionRapida[] = [
    { etiqueta: 'Todas', filtros: { carpeta: null, autorTexto: null, enMenu: null } },
    {
      etiqueta: 'En el menú',
      filtros: {
        carpeta: null,
        autorTexto: null,
        enMenu: { tipo: 'lista', valores: ['Sí'] },
      },
    },
    {
      etiqueta: 'Fuera del menú',
      filtros: { carpeta: { tipo: 'lista', valores: ['-1'] }, autorTexto: null, enMenu: null },
    },
    {
      etiqueta: 'Mías',
      filtros: { autorTexto: { tipo: 'texto', operador: 'igual', valor: 'Mía' } },
    },
  ];

  private readonly todas = computed<Array<Fila & { enMenu: string }>>(() => {
    const nombres = new Map(this.destinos().map((d) => [d.valor, d.texto]));
    return this.consultas().map((c) => ({
      ...c,
      carpeta: String(c.grupo),
      carpetaTexto: nombres.get(c.grupo) ?? '',
      autorTexto: c.propia ? 'Mía' : 'Otro usuario',
      enMenu: c.grupo === -1 ? 'No' : 'Sí',
    }));
  });
  protected readonly filas = computed(() => {
    this.filtros.filtros();
    return this.todas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>));
  });

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.menus();
      this.carpetas.set(r.carpetas);
      this.consultas.set(r.consultas);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected puedeMover(f: ConsultaMenu): boolean {
    return f.propia || this.gestor();
  }

  /** Clic en una carpeta: filtra la grilla por ella. */
  protected verCarpeta(c: CarpetaMenu): void {
    this.filtros.poner('carpeta', {
      tipo: 'lista',
      valores: [String(c.predeterminado ? 0 : c.id)],
    });
  }

  protected async mover(f: Fila, grupo: number): Promise<void> {
    if (grupo === f.grupo) return;
    this.ocupado.set(true);
    try {
      const r = await this.api.moverConsulta(f.id, { grupo });
      this.consultas.update((l) => l.map((x) => (x.id === r.id ? { ...r, propia: x.propia } : x)));
      this.actualizarCuentas();
      this.aviso.open(
        grupo === -1 ? `«${f.nombre}» salió del menú.` : `«${f.nombre}» movida.`,
        'Cerrar',
        { duration: 2500 },
      );
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
      this.consultas.update((l) => [...l]);
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async renombrarEnMenu(f: Fila, nombre: string): Promise<void> {
    const limpio = nombre.trim();
    if (!limpio || limpio === f.menuNombre || f.grupo === -1) return;
    this.ocupado.set(true);
    try {
      const r = await this.api.moverConsulta(f.id, { grupo: f.grupo, menuNombre: limpio });
      this.consultas.update((l) => l.map((x) => (x.id === r.id ? { ...r, propia: x.propia } : x)));
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected nueva(): void {
    this.nombreCarpeta = '';
    this.iconoCarpeta = 'fa-folder-open';
    this.editando.set(0);
  }

  protected editar(c: CarpetaMenu): void {
    this.nombreCarpeta = c.nombre;
    this.iconoCarpeta = c.icono;
    this.editando.set(c.id);
  }

  protected async guardarCarpeta(): Promise<void> {
    const id = this.editando();
    const nombre = this.nombreCarpeta.trim();
    if (id === null || !nombre) return;
    this.ocupado.set(true);
    try {
      await this.api.guardarCarpeta(id || null, { nombre, icono: this.iconoCarpeta.trim() });
      this.editando.set(null);
      await this.cargar();
      this.aviso.open('Carpeta guardada.', 'Cerrar', { duration: 2500 });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(c: CarpetaMenu): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar carpeta',
      mensaje: `Se eliminará la carpeta «${c.nombre}» del menú Informes.`,
      aceptar: 'Eliminar',
      peligro: true,
      icono: 'delete',
    });
    if (!ok) return;
    this.ocupado.set(true);
    try {
      await this.api.eliminarCarpeta(c.id);
      this.carpetas.update((l) => l.filter((x) => x.id !== c.id));
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  private actualizarCuentas(): void {
    const cuenta = new Map<number, number>();
    for (const c of this.consultas()) cuenta.set(c.grupo, (cuenta.get(c.grupo) ?? 0) + 1);
    this.carpetas.update((l) =>
      l.map((c) => ({ ...c, consultas: cuenta.get(c.predeterminado ? 0 : c.id) ?? 0 })),
    );
  }
}
