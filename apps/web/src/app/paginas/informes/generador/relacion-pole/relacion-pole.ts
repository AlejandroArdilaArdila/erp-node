import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { mensajeDeError } from '../../../../nucleo/sesion.service';
import { DiagramaConsulta } from '../diagrama-consulta/diagrama-consulta';
import { type ColumnaTabla, GeneradorApi, type TablaGenerador } from '../generador-api';
import { type JoinConsulta, nombreTabla } from '../generador-modelo';

export interface DatosRelacionPole {
  tablas: TablaGenerador[];
  /** Tabla con la que abre (la primera de la consulta, si hay). */
  inicial: string | null;
  /** Tablas que ya están en la consulta. */
  enConsulta: string[];
}

/**
 * Relación Pole: elige una tabla y muestra en un diagrama todas las tablas con las que se
 * relaciona (claves foráneas y relaciones del diccionario). Devuelve las tablas elegidas para
 * agregarlas a la consulta (la central incluida, si no estaba).
 */
@Component({
  selector: 'erp-relacion-pole',
  imports: [
    DiagramaConsulta,
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './relacion-pole.html',
  styleUrl: './relacion-pole.scss',
})
export class RelacionPole {
  protected readonly d = inject<DatosRelacionPole>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<RelacionPole, string[]>>(MatDialogRef);
  private readonly api = inject(GeneradorApi);

  protected readonly texto = signal('');
  protected readonly central = signal<string | null>(null);
  protected readonly joins = signal<JoinConsulta[]>([]);
  protected readonly columnas = signal<Record<string, ColumnaTabla[]>>({});
  protected readonly elegidas = signal(new Set<string>());
  private readonly ocultas = signal(new Set<string>());
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);

  private readonly alias = new Map(this.d.tablas.map((t) => [t.nombre, t.alias]));
  protected readonly titulo = (t: string): string => nombreTabla(t, this.alias.get(t) ?? null);

  protected readonly opciones = computed(() => {
    const t = this.texto().trim().toLowerCase();
    return this.d.tablas
      .filter(
        (x) =>
          !t || x.nombre.toLowerCase().includes(t) || (x.alias ?? '').toLowerCase().includes(t),
      )
      .slice(0, 50);
  });

  protected readonly vecinas = computed(() => {
    const c = this.central();
    const set = new Set<string>();
    for (const j of this.joins()) {
      if (j.tabla_a !== c) set.add(j.tabla_a);
      if (j.tabla_b !== c) set.add(j.tabla_b);
    }
    return [...set];
  });

  /** La central primero (queda arriba a la izquierda) y luego las vecinas visibles. */
  protected readonly tablasDiagrama = computed(() => {
    const c = this.central();
    if (!c) return [];
    return [c, ...this.vecinas().filter((t) => !this.ocultas().has(t))];
  });

  protected readonly puedeAgregar = computed(() => {
    const c = this.central();
    return !!c && (this.elegidas().size > 0 || !this.d.enConsulta.includes(c));
  });

  constructor() {
    if (this.d.inicial) void this.elegir(this.d.inicial);
  }

  protected async elegir(tabla: string): Promise<void> {
    this.texto.set(this.titulo(tabla));
    this.central.set(tabla);
    this.elegidas.set(new Set());
    this.ocultas.set(new Set());
    this.cargando.set(true);
    this.error.set(null);
    try {
      const relaciones = await this.api.relacionesDe(tabla);
      this.joins.set(
        relaciones.map((r) => ({
          tabla_a: r.tablaA,
          campo_a: r.campoA,
          tabla_b: r.tablaB,
          campo_b: r.campoB,
        })),
      );
      const tablas = [tabla, ...this.vecinas()];
      const cols = await Promise.all(
        tablas.map(async (t) => [t, await this.api.columnas(t).catch(() => [])] as const),
      );
      this.columnas.set(Object.fromEntries(cols));
    } catch (e) {
      this.joins.set([]);
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected alternar(t: string): void {
    this.elegidas.update((s) => {
      const n = new Set(s);
      if (n.has(t)) n.delete(t);
      else n.add(t);
      return n;
    });
  }

  protected quitarVecina(t: string): void {
    if (t === this.central()) return;
    this.ocultas.update((s) => new Set(s).add(t));
  }

  protected agregar(): void {
    const c = this.central();
    if (!c) return;
    this.ref.close([c, ...this.elegidas()]);
  }
}
