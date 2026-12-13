import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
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
import { BarraFiltrosRapidos } from '../../../../nucleo/grilla/barra-filtros-rapidos';
import { BarraGrilla } from '../../../../nucleo/grilla/barra-grilla';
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
import { DatosTabla, type DatosTablaEntrada, type ValoresTabla } from '../datos-tabla/datos-tabla';
import {
  type CampoDiccionario,
  GeneradorApi,
  type SugerenciaDiccionario,
  type TablaDiccionario,
} from '../generador-api';

/** Formatos de columna del diccionario (los mismos de Dolibarr). */
const FORMATOS: OpcionFiltro[] = [
  { valor: '', texto: 'Automático' },
  { valor: 'texto', texto: 'Texto' },
  { valor: 'entero', texto: 'Entero' },
  { valor: 'decimales', texto: 'Decimales' },
  { valor: 'moneda', texto: 'Moneda' },
  { valor: 'moneda_2dec', texto: 'Moneda (2 decimales)' },
  { valor: 'fecha', texto: 'Fecha' },
  { valor: 'fecha_hora', texto: 'Fecha y hora' },
  { valor: 'fecha_hora_seg', texto: 'Fecha y hora (seg.)' },
  { valor: 'hora', texto: 'Hora' },
  { valor: 'hora_seg', texto: 'Hora (seg.)' },
];

const FIJAS: OpcionFiltro[] = [
  { valor: '', texto: 'No' },
  { valor: 'izquierda', texto: 'Izquierda' },
  { valor: 'derecha', texto: 'Derecha' },
];

/** Para filtrar por el texto que se ve (la grilla filtra en el navegador). */
const comoFiltro = (l: OpcionFiltro[]): OpcionFiltro[] =>
  l.map((o) => ({ valor: o.texto, texto: o.texto }));
const textoDe = (l: OpcionFiltro[], valor: string) =>
  l.find((o) => o.valor === valor)?.texto ?? valor;

/**
 * Columna de la grilla de la derecha. Se edita en el mismo objeto (sin reemplazarlo), para que la
 * grilla no se vuelva a dibujar con cada tecla y el campo no pierda el foco.
 */
type FilaCampo = CampoDiccionario & {
  formatoTexto: string;
  fijaTexto: string;
  visibleTexto: string;
  /** 'Sí' si tiene nombre para mostrar: para el filtro rápido «Sin nombre». */
  conNombre: string;
};

function aFilaCampo(c: CampoDiccionario): FilaCampo {
  const f = { ...c, alias: c.alias === c.nombre ? '' : c.alias } as FilaCampo;
  actualizarTextos(f);
  return f;
}

function actualizarTextos(f: FilaCampo): void {
  f.formatoTexto = textoDe(FORMATOS, f.formato);
  f.fijaTexto = textoDe(FIJAS, f.fija);
  f.visibleTexto = f.visible ? 'Sí' : 'No';
  f.conNombre = f.alias.trim() ? 'Sí' : 'No';
}

type Fila = TablaDiccionario & { aliasTexto: string; enDiccionario: string; visibleTexto: string };

const SI_NO: OpcionFiltro[] = [
  { valor: 'Sí', texto: 'Sí' },
  { valor: 'No', texto: 'No' },
];

/**
 * Diccionario de datos (F4): el nombre, la descripción y la visibilidad con que el generador y
 * la Consulta Inteligente muestran cada tabla y columna. Lo cambia un administrador o quien
 * pueda actualizar todas las consultas; los demás lo consultan.
 */
@Component({
  selector: 'erp-diccionario',
  imports: [
    BarraFiltrosRapidos,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './diccionario.html',
  styleUrl: './diccionario.scss',
})
export class Diccionario implements OnInit {
  private readonly api = inject(GeneradorApi);
  private readonly sesion = inject(SesionService);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly formatos = FORMATOS;
  protected readonly fijas = FIJAS;
  protected readonly formatosFiltro = comoFiltro(FORMATOS);
  protected readonly fijasFiltro = comoFiltro(FIJAS);
  protected readonly siNo = SI_NO;
  protected readonly puedeEditar = computed(() =>
    this.sesion.tiene('informes.informes.actualizar_todas_consultas'),
  );

  protected readonly cargando = signal(true);
  protected readonly error = signal<string | null>(null);
  private readonly tablas = signal<TablaDiccionario[]>([]);

  protected readonly filtros = new FiltrosGrilla();
  protected readonly rapidas: OpcionRapida[] = [
    { etiqueta: 'Todas', filtros: { enDiccionario: null } },
    {
      etiqueta: 'En el diccionario',
      filtros: { enDiccionario: { tipo: 'lista', valores: ['Sí'] } },
    },
    { etiqueta: 'Sin registrar', filtros: { enDiccionario: { tipo: 'lista', valores: ['No'] } } },
  ];
  private readonly todas = computed<Fila[]>(() =>
    this.tablas().map((t) => ({
      ...t,
      aliasTexto: t.alias ?? '',
      enDiccionario: t.id === null ? 'No' : 'Sí',
      visibleTexto: t.id === null ? '' : t.visible ? 'Sí' : 'No',
    })),
  );
  protected readonly filas = computed(() => {
    this.filtros.filtros();
    return this.todas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>));
  });

  // ── Tabla elegida ──
  protected readonly elegida = signal<string | null>(null);
  protected readonly cargandoTabla = signal(false);
  protected readonly guardando = signal(false);
  protected readonly modificada = signal(false);
  protected alias = '';
  protected descripcion = '';
  protected palabrasClaveIa = '';
  protected visible = true;
  protected readonly completando = signal(false);
  protected readonly campos = signal<FilaCampo[]>([]);
  protected readonly filtrosCampos = new FiltrosGrilla();
  protected readonly rapidasCampos: OpcionRapida[] = [
    { etiqueta: 'Todas', filtros: { visibleTexto: null, conNombre: null } },
    {
      etiqueta: 'Visibles',
      filtros: { visibleTexto: { tipo: 'lista', valores: ['Sí'] }, conNombre: null },
    },
    {
      etiqueta: 'Ocultas',
      filtros: { visibleTexto: { tipo: 'lista', valores: ['No'] }, conNombre: null },
    },
    {
      etiqueta: 'Sin nombre',
      filtros: { visibleTexto: null, conNombre: { tipo: 'lista', valores: ['No'] } },
    },
  ];
  protected readonly filasCampos = computed(() => {
    this.filtrosCampos.filtros();
    return this.campos().filter((c) =>
      this.filtrosCampos.cumple(c as unknown as Record<string, unknown>),
    );
  });

  /** Las tablas no tienen ventana propia: el clic abre su detalle aquí. */
  protected readonly sinVentana = (): string | null => null;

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
      this.tablas.set(await this.api.tablasDiccionario());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected abrirFila(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) void this.abrir(f.nombre);
  }

  protected async abrir(nombre: string): Promise<void> {
    if (
      this.modificada() &&
      !(await confirmar(this.dialogo, {
        titulo: 'Cambios sin guardar',
        mensaje: `Hay cambios sin guardar en ${this.elegida() ?? 'la tabla abierta'}. ¿Descartarlos?`,
        aceptar: 'Descartar',
        icono: 'warning',
      }))
    )
      return;
    this.elegida.set(nombre);
    this.cargandoTabla.set(true);
    this.filtrosCampos.limpiar();
    try {
      const d = await this.api.diccionario(nombre);
      this.alias = d.tabla.alias ?? '';
      this.descripcion = d.tabla.descripcion ?? '';
      this.palabrasClaveIa = d.tabla.palabrasClaveIa ?? '';
      this.visible = d.tabla.id === null ? true : d.tabla.visible;
      this.campos.set(d.campos.map(aFilaCampo));
      this.modificada.set(false);
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
      this.elegida.set(null);
    } finally {
      this.cargandoTabla.set(false);
    }
  }

  protected cambiarCampo<K extends keyof CampoDiccionario>(
    c: FilaCampo,
    clave: K,
    valor: CampoDiccionario[K],
  ): void {
    c[clave] = valor as FilaCampo[K];
    actualizarTextos(c);
    this.modificada.set(true);
  }

  /** Ventana con el nombre, la descripción, las palabras clave y la visibilidad de la tabla. */
  protected async datosTabla(): Promise<void> {
    const tabla = this.elegida();
    if (!tabla) return;
    const valores = await firstValueFrom(
      this.dialogo
        .open<DatosTabla, DatosTablaEntrada, ValoresTabla>(DatosTabla, {
          data: {
            tabla,
            editable: this.puedeEditar(),
            alias: this.alias,
            descripcion: this.descripcion,
            palabrasClaveIa: this.palabrasClaveIa,
            visible: this.visible,
          },
          autoFocus: 'first-tabbable',
        })
        .afterClosed(),
    );
    if (!valores || !this.puedeEditar()) return;
    const cambio =
      valores.alias !== this.alias ||
      valores.descripcion !== this.descripcion ||
      valores.palabrasClaveIa !== this.palabrasClaveIa ||
      valores.visible !== this.visible;
    ({
      alias: this.alias,
      descripcion: this.descripcion,
      palabrasClaveIa: this.palabrasClaveIa,
      visible: this.visible,
    } = valores);
    if (cambio) this.modificada.set(true);
  }

  /**
   * Pide a la IA nombres y descripciones y llena solo lo que está vacío. Si ya estaba todo lleno,
   * pregunta antes de reemplazar. No guarda: el usuario revisa y guarda.
   */
  protected async completarConIa(): Promise<void> {
    const tabla = this.elegida();
    if (!tabla || !this.puedeEditar()) return;
    this.completando.set(true);
    let s: SugerenciaDiccionario;
    try {
      s = await this.api.sugerirDiccionario(tabla);
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
      return;
    } finally {
      this.completando.set(false);
    }
    if (this.elegida() !== tabla) return;
    let n = this.aplicarSugerencia(s, false);
    if (
      n === 0 &&
      (await confirmar(this.dialogo, {
        titulo: 'Completar con IA',
        mensaje:
          'La tabla y sus columnas ya tienen nombre y descripción. ¿Reemplazarlos por lo que propone la IA?',
        aceptar: 'Reemplazar',
        icono: 'auto_awesome',
      }))
    ) {
      n = this.aplicarSugerencia(s, true);
    }
    if (n === 0) return;
    this.campos.set([...this.campos()]);
    this.modificada.set(true);
    this.aviso.open(
      `La IA completó ${n} ${n === 1 ? 'dato' : 'datos'}. Revíselos y guarde.`,
      'Cerrar',
      { duration: 6000 },
    );
  }

  /** Cuántos datos cambió. Sin `reemplazar`, solo llena los vacíos. */
  private aplicarSugerencia(s: SugerenciaDiccionario, reemplazar: boolean): number {
    let n = 0;
    const poner = (actual: string, nuevo: string, asignar: (v: string) => void) => {
      if (!nuevo || nuevo === actual || (!reemplazar && actual.trim() !== '')) return;
      asignar(nuevo);
      n++;
    };
    poner(this.alias, s.tabla.alias, (v) => (this.alias = v));
    poner(this.descripcion, s.tabla.descripcion, (v) => (this.descripcion = v));
    poner(this.palabrasClaveIa, s.tabla.palabrasClaveIa, (v) => (this.palabrasClaveIa = v));
    const porNombre = new Map(this.campos().map((c) => [c.nombre, c]));
    for (const sc of s.campos) {
      const c = porNombre.get(sc.nombre);
      if (!c) continue;
      poner(c.alias, sc.alias === c.nombre ? '' : sc.alias, (v) => (c.alias = v));
      poner(c.descripcion, sc.descripcion, (v) => (c.descripcion = v));
      actualizarTextos(c);
    }
    return n;
  }

  protected async guardar(): Promise<void> {
    const tabla = this.elegida();
    if (!tabla || !this.puedeEditar()) return;
    this.guardando.set(true);
    try {
      const d = await this.api.guardarDiccionario(tabla, {
        alias: this.alias.trim(),
        descripcion: this.descripcion.trim(),
        palabrasClaveIa: this.palabrasClaveIa.trim(),
        visible: this.visible,
        campos: this.campos().map((c, i) => ({
          nombre: c.nombre,
          alias: c.alias.trim(),
          descripcion: c.descripcion.trim(),
          visible: c.visible,
          orden: Number.isFinite(c.orden) ? c.orden : i,
          formato: c.formato,
          fija: c.fija,
          ancho: Math.min(100, Math.max(0, Math.trunc(Number(c.ancho) || 0))),
        })),
      });
      this.tablas.update((l) => l.map((t) => (t.nombre === tabla ? d.tabla : t)));
      this.campos.set(d.campos.map(aFilaCampo));
      this.modificada.set(false);
      this.aviso.open('Diccionario guardado.', 'Cerrar', { duration: 3000 });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.guardando.set(false);
    }
  }
}
