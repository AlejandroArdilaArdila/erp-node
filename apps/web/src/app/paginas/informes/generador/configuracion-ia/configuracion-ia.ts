import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../../../nucleo/confirmacion';
import { mensajeDeError } from '../../../../nucleo/sesion.service';
import { type EjemploIa, GeneradorApi, type ReglaIa, type RelacionIa } from '../generador-api';

type Pestana = 'reglas' | 'ejemplos' | 'relaciones';

const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const EJEMPLO_VACIO: Omit<EjemploIa, 'id'> = {
  pedido: '',
  sql: '',
  descripcion: '',
  etiquetas: '',
  activo: true,
  orden: 0,
};
const RELACION_VACIA: Omit<RelacionIa, 'id'> = {
  tablaA: '',
  campoA: '',
  tablaB: '',
  campoB: '',
  descripcion: '',
  activo: true,
  orden: 0,
};

/**
 * Lo que la Consulta Inteligente le cuenta al modelo además del diccionario: reglas que respeta
 * siempre, ejemplos de consultas correctas (few-shot) y relaciones (JOIN) conocidas. Son de todos
 * los usuarios: las cambia un administrador o quien pueda actualizar todas las consultas.
 */
@Component({
  selector: 'erp-configuracion-ia',
  imports: [
    FormsModule,
    NgTemplateOutlet,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTabsModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './configuracion-ia.html',
  styleUrl: './configuracion-ia.scss',
})
export class ConfiguracionIa {
  private readonly api = inject(GeneradorApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  /** Puede cambiar la configuración (los demás la consultan). */
  readonly gestor = input(false);
  /** Cambia cuando se agrega un ejemplo desde fuera (marcar como ejemplo). */
  readonly versionEjemplos = input(0);

  protected readonly cargando = signal<Pestana | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly buscar = signal('');

  // ── Reglas ──
  protected readonly reglas = signal<ReglaIa[]>([]);
  protected nuevaRegla = '';
  protected readonly editandoRegla = signal<number | null>(null);
  protected textoRegla = '';
  protected readonly reglasVisibles = computed(() => {
    const b = normalizar(this.buscar().trim());
    return b ? this.reglas().filter((r) => normalizar(r.texto).includes(b)) : this.reglas();
  });

  // ── Ejemplos ──
  protected readonly ejemplos = signal<EjemploIa[]>([]);
  /** null = sin formulario; 0 = nuevo. */
  protected readonly editandoEjemplo = signal<number | null>(null);
  protected ejemplo: Omit<EjemploIa, 'id'> = { ...EJEMPLO_VACIO };
  protected readonly ejemplosVisibles = computed(() => {
    const b = normalizar(this.buscar().trim());
    return b
      ? this.ejemplos().filter((e) =>
          normalizar(`${e.pedido} ${e.descripcion} ${e.etiquetas}`).includes(b),
        )
      : this.ejemplos();
  });

  // ── Relaciones ──
  protected readonly relaciones = signal<RelacionIa[]>([]);
  protected readonly editandoRelacion = signal<number | null>(null);
  protected relacion: Omit<RelacionIa, 'id'> = { ...RELACION_VACIA };
  protected readonly tablas = signal<string[]>([]);
  protected readonly relacionesVisibles = computed(() => {
    const b = normalizar(this.buscar().trim());
    return b
      ? this.relaciones().filter((r) =>
          normalizar(`${r.tablaA} ${r.campoA} ${r.tablaB} ${r.campoB} ${r.descripcion}`).includes(
            b,
          ),
        )
      : this.relaciones();
  });

  private readonly cargadas = new Set<Pestana>();

  constructor() {
    void this.cargar('reglas');
    effect(() => {
      if (this.versionEjemplos() > 0) untracked(() => void this.cargar('ejemplos', true));
    });
  }

  /** La pestaña 0 es el historial (lo pone la consulta IA con ng-content). */
  protected cambiarPestana(i: number): void {
    const p = ([null, 'reglas', 'ejemplos', 'relaciones'] as const)[i] ?? null;
    this.buscar.set('');
    if (p) void this.cargar(p);
  }

  protected async cargar(p: Pestana, forzar = false): Promise<void> {
    if (this.cargadas.has(p) && !forzar) return;
    this.cargando.set(p);
    try {
      if (p === 'reglas') this.reglas.set(await this.api.reglasIa());
      if (p === 'ejemplos') this.ejemplos.set(await this.api.ejemplosIa());
      if (p === 'relaciones') {
        const [r, t] = await Promise.all([this.api.relacionesIa(), this.api.tablas()]);
        this.relaciones.set(r);
        this.tablas.set(t.map((x) => x.nombre));
      }
      this.cargadas.add(p);
    } catch (e) {
      this.error(e);
    } finally {
      this.cargando.set(null);
    }
  }

  // ── Reglas ──

  protected async agregarRegla(): Promise<void> {
    const texto = this.nuevaRegla.trim();
    if (!texto) return;
    await this.hacer(async () => {
      await this.api.guardarReglaIa(null, { texto, activo: true });
      this.nuevaRegla = '';
      await this.cargar('reglas', true);
    }, 'Regla agregada.');
  }

  protected editarRegla(r: ReglaIa): void {
    this.textoRegla = r.texto;
    this.editandoRegla.set(r.id);
  }

  protected async guardarRegla(r: ReglaIa, cambios: Partial<ReglaIa>): Promise<void> {
    const texto = (cambios.texto ?? r.texto).trim();
    if (!texto) return;
    const activo = cambios.activo ?? r.activo;
    await this.hacer(async () => {
      await this.api.guardarReglaIa(r.id, { texto, activo });
      this.reglas.update((l) => l.map((x) => (x.id === r.id ? { ...x, texto, activo } : x)));
      this.editandoRegla.set(null);
    });
  }

  protected async eliminarRegla(r: ReglaIa): Promise<void> {
    if (!(await this.confirmarBorrado('la regla'))) return;
    await this.hacer(async () => {
      await this.api.eliminarReglaIa(r.id);
      this.reglas.update((l) => l.filter((x) => x.id !== r.id));
    });
  }

  // ── Ejemplos ──

  protected nuevoEjemplo(): void {
    this.ejemplo = { ...EJEMPLO_VACIO };
    this.editandoEjemplo.set(0);
  }

  protected editarEjemplo(e: EjemploIa): void {
    const { id: _id, ...resto } = e;
    this.ejemplo = { ...resto };
    this.editandoEjemplo.set(e.id);
  }

  protected async guardarEjemplo(): Promise<void> {
    const id = this.editandoEjemplo();
    if (id === null || !this.ejemplo.pedido.trim() || !this.ejemplo.sql.trim()) return;
    await this.hacer(async () => {
      await this.api.guardarEjemploIa(id || null, { ...this.ejemplo });
      this.editandoEjemplo.set(null);
      await this.cargar('ejemplos', true);
    }, 'Ejemplo guardado.');
  }

  protected async activarEjemplo(e: EjemploIa, activo: boolean): Promise<void> {
    await this.hacer(async () => {
      const { id, ...resto } = e;
      await this.api.guardarEjemploIa(id, { ...resto, activo });
      this.ejemplos.update((l) => l.map((x) => (x.id === id ? { ...x, activo } : x)));
    });
  }

  protected async eliminarEjemplo(e: EjemploIa): Promise<void> {
    if (!(await this.confirmarBorrado('el ejemplo'))) return;
    await this.hacer(async () => {
      await this.api.eliminarEjemploIa(e.id);
      this.ejemplos.update((l) => l.filter((x) => x.id !== e.id));
    });
  }

  // ── Relaciones ──

  protected nuevaRelacion(): void {
    this.relacion = { ...RELACION_VACIA };
    this.editandoRelacion.set(0);
  }

  protected editarRelacion(r: RelacionIa): void {
    const { id: _id, ...resto } = r;
    this.relacion = { ...resto };
    this.editandoRelacion.set(r.id);
  }

  protected async guardarRelacion(): Promise<void> {
    const id = this.editandoRelacion();
    const r = this.relacion;
    if (id === null || !r.tablaA || !r.campoA || !r.tablaB || !r.campoB) return;
    await this.hacer(async () => {
      await this.api.guardarRelacionIa(id || null, {
        ...r,
        tablaA: r.tablaA.trim(),
        campoA: r.campoA.trim(),
        tablaB: r.tablaB.trim(),
        campoB: r.campoB.trim(),
      });
      this.editandoRelacion.set(null);
      await this.cargar('relaciones', true);
    }, 'Relación guardada.');
  }

  protected async activarRelacion(r: RelacionIa, activo: boolean): Promise<void> {
    await this.hacer(async () => {
      const { id, ...resto } = r;
      await this.api.guardarRelacionIa(id, { ...resto, activo });
      this.relaciones.update((l) => l.map((x) => (x.id === id ? { ...x, activo } : x)));
    });
  }

  protected async eliminarRelacion(r: RelacionIa): Promise<void> {
    if (!(await this.confirmarBorrado('la relación'))) return;
    await this.hacer(async () => {
      await this.api.eliminarRelacionIa(r.id);
      this.relaciones.update((l) => l.filter((x) => x.id !== r.id));
    });
  }

  // ── Caché ──

  protected async limpiarCache(): Promise<void> {
    await this.hacer(async () => {
      const r = await this.api.limpiarCacheIa();
      this.aviso.open(`Caché vaciada (${r.borradas} respuestas).`, 'Cerrar', { duration: 3000 });
    });
  }

  private confirmarBorrado(que: string): Promise<boolean> {
    return confirmar(this.dialogo, {
      titulo: 'Eliminar',
      mensaje: `Se eliminará ${que} para todos los usuarios.`,
      aceptar: 'Eliminar',
      peligro: true,
      icono: 'delete',
    });
  }

  private async hacer(trabajo: () => Promise<void>, ok?: string): Promise<void> {
    this.ocupado.set(true);
    try {
      await trabajo();
      if (ok) this.aviso.open(ok, 'Cerrar', { duration: 2500 });
    } catch (e) {
      this.error(e);
    } finally {
      this.ocupado.set(false);
    }
  }

  private error(e: unknown): void {
    this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
  }
}
