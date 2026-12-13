import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  HostListener,
  inject,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { mensajeDeError } from '../../../../nucleo/sesion.service';
import { type DatosEmpresa, type FondoFormato, GeneradorApi } from '../generador-api';
import {
  altoCuerpo,
  type ElementoFormato,
  type FormatoCompleto,
  formatoEstandar,
  formatoVacio,
  hojaDe,
  nuevoElemento,
  nuevoId,
  normalizarFormato,
  REGIONES,
  type RegionFormato,
  type TipoElemento,
  TIPOS_ELEMENTO,
  VARIABLES_BASE,
} from './formato-modelo';

export interface DisenadorFormatoEntrada {
  formato: unknown;
  titulo: string;
  /** Columnas del resultado (el elemento tabla puede mostrar solo algunas). */
  columnas: string[];
  /** Variables propias de la consulta: entradas ($_<slug>) y totales ($_total_<slug>). */
  variables: string[];
  empresa: DatosEmpresa | null;
  editable: boolean;
}

export interface DisenadorFormatoSalida {
  formato: FormatoCompleto;
  generar: boolean;
}

const PT_A_MM = 25.4 / 72;

interface Arrastre {
  tipo: 'mover' | 'tamano' | 'borde';
  region: RegionFormato;
  id: string;
  x0: number;
  y0: number;
  inicial: { x: number; y: number; w: number; h: number };
}

/**
 * Diseñador del «Formato PDF» (pestaña Formato PDF del sistema anterior): la hoja con sus tres
 * regiones fijas (encabezado, cuerpo y pie, con el borde entre ellas arrastrable), los elementos
 * que se arrastran y cambian de tamaño sobre el lienzo, sus propiedades, las variables, el fondo
 * de página y el «Formato estándar».
 */
@Component({
  selector: 'erp-disenador-formato',
  imports: [
    NgTemplateOutlet,
    FormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './disenador-formato.html',
  styleUrl: './disenador-formato.scss',
})
export class DisenadorFormato {
  protected readonly datos = inject<DisenadorFormatoEntrada>(MAT_DIALOG_DATA);
  private readonly ref =
    inject<MatDialogRef<DisenadorFormato, DisenadorFormatoSalida>>(MatDialogRef);
  private readonly api = inject(GeneradorApi);
  private readonly aviso = inject(MatSnackBar);

  protected readonly Math = Math;
  protected readonly regiones = REGIONES;
  protected readonly tipos = TIPOS_ELEMENTO;
  protected readonly variables = [...VARIABLES_BASE, ...this.datos.variables];
  protected readonly f = signal<FormatoCompleto>(normalizarFormato(this.datos.formato));
  protected readonly region = signal<RegionFormato>('header');
  protected readonly sel = signal<string | null>(null);
  protected readonly fondos = signal<FondoFormato[]>([]);
  protected readonly subiendo = signal(false);
  /** valor (img:…) → URL del blob para el lienzo. */
  protected readonly urls = signal<Record<string, string>>({});
  private arrastre: Arrastre | null = null;

  protected readonly hoja = computed(() => hojaDe(this.f(), this.datos.columnas.length));
  /** px por mm: la hoja cabe en unos 640 px de ancho. */
  protected readonly escala = computed(() => Math.min(3, 640 / this.hoja().ancho));
  protected readonly anchoUtil = computed(() =>
    Math.max(20, this.hoja().ancho - 2 * this.f().margen),
  );
  protected readonly altoBody = computed(() => altoCuerpo(this.f(), this.datos.columnas.length));

  /** Posición (mm) de cada región dentro de la hoja. */
  protected readonly cajas = computed(() => {
    const f = this.f();
    const h = this.hoja();
    const m = f.margen;
    return {
      header: { top: m, alto: f.regiones.header.alto },
      body: { top: m + f.regiones.header.alto, alto: this.altoBody() },
      footer: { top: h.alto - m - f.regiones.footer.alto, alto: f.regiones.footer.alto },
    } satisfies Record<RegionFormato, { top: number; alto: number }>;
  });

  protected readonly seleccionado = computed(() => {
    const id = this.sel();
    if (!id) return null;
    for (const r of REGIONES) {
      const e = this.f().regiones[r.clave].elementos.find((x) => x.id === id);
      if (e) return { region: r.clave, el: e };
    }
    return null;
  });

  protected readonly hayTabla = computed(() =>
    this.f().regiones.body.elementos.some((e) => e.tipo === 'tabla'),
  );

  protected readonly fondoPrimeraUrl = computed(() => {
    const f = this.f();
    if (f.fondoModo === '' || !f.fondoPrimera) return null;
    return this.fondos().find((x) => x.valor === f.fondoPrimera)?.imagen ?? null;
  });

  constructor() {
    void this.api
      .fondosFormato()
      .then((r) => this.fondos.set(r))
      .catch(() => this.fondos.set([]));
    for (const r of REGIONES) {
      for (const e of this.f().regiones[r.clave].elementos) {
        if (e.tipo === 'imagen' && e.archivo) void this.cargarImagen(e.archivo);
      }
    }
    inject(DestroyRef).onDestroy(() => {
      for (const u of Object.values(this.urls())) URL.revokeObjectURL(u);
    });
  }

  private async cargarImagen(valor: string): Promise<void> {
    if (this.urls()[valor]) return;
    try {
      const b = await this.api.imagenFormato(valor);
      this.urls.update((u) => ({ ...u, [valor]: URL.createObjectURL(b) }));
    } catch {
      // No está en este servidor: el lienzo muestra el aviso.
    }
  }

  // ── Cambios ───────────────────────────────────────────────────────────────────

  protected cambiar(cambio: Partial<FormatoCompleto>): void {
    this.f.update((f) => ({ ...f, ...cambio }));
  }

  protected cambiarAlto(region: 'header' | 'footer', alto: number): void {
    const a = Math.max(0, Math.min(150, Math.round(alto * 2) / 2));
    this.f.update((f) => ({
      ...f,
      regiones: { ...f.regiones, [region]: { ...f.regiones[region], alto: a } },
    }));
  }

  protected cambiarEl(id: string, cambio: Partial<ElementoFormato>): void {
    this.f.update((f) => {
      const regiones = { ...f.regiones };
      for (const r of REGIONES) {
        const g = regiones[r.clave];
        if (g.elementos.some((e) => e.id === id)) {
          regiones[r.clave] = {
            ...g,
            elementos: g.elementos.map((e) => (e.id === id ? { ...e, ...cambio } : e)),
          };
        }
      }
      return { ...f, regiones };
    });
  }

  /** Cambia una propiedad por su nombre (medidas y colores en el panel). */
  protected cambiarCampo(id: string, clave: string, valor: unknown): void {
    this.cambiarEl(id, { [clave]: valor } as Partial<ElementoFormato>);
  }

  protected cambiarEmpresa(
    id: string,
    clave: keyof NonNullable<ElementoFormato['header']>,
    v: boolean,
  ) {
    const e = this.seleccionado()?.el;
    if (!e?.header) return;
    this.cambiarEl(id, { header: { ...e.header, [clave]: v } });
  }

  protected agregar(tipo: TipoElemento): void {
    const region = this.region();
    if (tipo === 'tabla' && (region !== 'body' || this.hayTabla())) return;
    const alto = region === 'body' ? this.altoBody() : this.f().regiones[region].alto;
    const e = nuevoElemento(tipo, region, this.anchoUtil(), alto);
    // Que quepa en la región.
    e.w = Math.min(e.w, this.anchoUtil());
    e.h = Math.min(e.h, Math.max(3, alto));
    this.f.update((f) => ({
      ...f,
      regiones: {
        ...f.regiones,
        [region]: { ...f.regiones[region], elementos: [...f.regiones[region].elementos, e] },
      },
    }));
    this.sel.set(e.id);
  }

  protected eliminar(id: string): void {
    this.f.update((f) => {
      const regiones = { ...f.regiones };
      for (const r of REGIONES) {
        regiones[r.clave] = {
          ...regiones[r.clave],
          elementos: regiones[r.clave].elementos.filter((e) => e.id !== id),
        };
      }
      return { ...f, regiones };
    });
    this.sel.set(null);
  }

  protected duplicar(): void {
    const s = this.seleccionado();
    if (!s || s.el.tipo === 'tabla') return;
    const copia = { ...s.el, id: nuevoId(), x: s.el.x + 4, y: s.el.y + 4 };
    this.f.update((f) => ({
      ...f,
      regiones: {
        ...f.regiones,
        [s.region]: {
          ...f.regiones[s.region],
          elementos: [...f.regiones[s.region].elementos, copia],
        },
      },
    }));
    this.sel.set(copia.id);
  }

  protected elegir(region: RegionFormato, id: string | null): void {
    this.region.set(region);
    this.sel.set(id);
  }

  /** Clic en una variable: al texto o al campo elegido; si no, se copia. */
  protected usarVariable(v: string): void {
    const s = this.seleccionado();
    if (s?.el.tipo === 'texto') {
      const t = s.el.texto ?? '';
      this.cambiarEl(s.el.id, { texto: t + (t && !t.endsWith(' ') ? ' ' : '') + v });
    } else if (s?.el.tipo === 'campo') {
      this.cambiarEl(s.el.id, { variable: v });
    } else {
      void navigator.clipboard?.writeText(v);
      this.aviso.open(`${v} copiada: péguela en un texto.`, undefined, { duration: 2500 });
    }
  }

  protected alternarColumna(id: string, columna: string, marcada: boolean): void {
    const e = this.seleccionado()?.el;
    if (!e) return;
    const actuales = e.columnas ?? this.datos.columnas;
    const nuevas = this.datos.columnas.filter((c) =>
      c === columna ? marcada : actuales.includes(c),
    );
    this.cambiarEl(id, {
      columnas: nuevas.length === this.datos.columnas.length ? null : nuevas,
    });
  }

  protected columnaMarcada(e: ElementoFormato, c: string): boolean {
    return !e.columnas || e.columnas.includes(c);
  }

  protected estandar(): void {
    if (
      !formatoVacio(this.f()) &&
      !confirm(
        '¿Reemplazar el formato actual?\n\nSe borran los elementos del lienzo y se arma uno nuevo: empresa, título, filtros, numeración de página y la tabla completa, sin pie.',
      )
    ) {
      return;
    }
    this.f.set(formatoEstandar(this.f(), this.datos.titulo, this.datos.columnas.length));
    this.sel.set(null);
  }

  // ── Fondo e imágenes ──────────────────────────────────────────────────────────

  protected elegirFondo(valor: string, resto = false): void {
    if (resto) {
      this.cambiar({ fondoResto: valor });
      return;
    }
    if (valor === '') {
      this.cambiar({ fondoPrimera: '', fondoResto: '', fondoModo: '' });
      return;
    }
    const modo = this.f().fondoModo || 'todas';
    this.cambiar({ fondoPrimera: valor, fondoModo: modo });
  }

  protected async subir(destino: 'imagen' | 'fondo', evento: Event): Promise<void> {
    const input = evento.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = '';
    if (!archivo) return;
    this.subiendo.set(true);
    try {
      const { valor } = await this.api.subirFormato(destino, archivo);
      if (destino === 'fondo') {
        this.fondos.set(await this.api.fondosFormato());
        this.elegirFondo(valor);
      } else {
        const id = this.sel();
        if (id) this.cambiarEl(id, { archivo: valor });
        await this.cargarImagen(valor);
      }
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    } finally {
      this.subiendo.set(false);
    }
  }

  // ── Lienzo: arrastrar ─────────────────────────────────────────────────────────

  protected iniciar(
    evento: PointerEvent,
    tipo: Arrastre['tipo'],
    region: RegionFormato,
    e: ElementoFormato | null,
  ): void {
    if (!this.datos.editable || evento.button !== 0) return;
    evento.stopPropagation();
    evento.preventDefault();
    (evento.target as HTMLElement).setPointerCapture?.(evento.pointerId);
    if (e) this.elegir(region, e.id);
    const g = this.f().regiones[region];
    this.arrastre = {
      tipo,
      region,
      id: e?.id ?? '',
      x0: evento.clientX,
      y0: evento.clientY,
      inicial: e ? { x: e.x, y: e.y, w: e.w, h: e.h } : { x: 0, y: 0, w: 0, h: g.alto },
    };
  }

  protected mover(evento: PointerEvent): void {
    const a = this.arrastre;
    if (!a) return;
    const k = this.escala();
    const dx = (evento.clientX - a.x0) / k;
    const dy = (evento.clientY - a.y0) / k;
    const redondo = (n: number) => Math.round(n * 2) / 2;
    if (a.tipo === 'borde') {
      this.cambiarAlto(
        a.region as 'header' | 'footer',
        a.inicial.h + (a.region === 'header' ? dy : -dy),
      );
      return;
    }
    const anchoR = this.anchoUtil();
    const altoR = a.region === 'body' ? this.altoBody() : this.f().regiones[a.region].alto;
    const i = a.inicial;
    if (a.tipo === 'mover') {
      this.cambiarEl(a.id, {
        x: redondo(Math.max(0, Math.min(anchoR - i.w, i.x + dx))),
        y: redondo(Math.max(0, Math.min(Math.max(0, altoR - i.h), i.y + dy))),
      });
    } else {
      this.cambiarEl(a.id, {
        w: redondo(Math.max(5, Math.min(anchoR - i.x, i.w + dx))),
        h: redondo(Math.max(3, Math.min(Math.max(3, altoR - i.y), i.h + dy))),
      });
    }
  }

  protected soltar(): void {
    this.arrastre = null;
  }

  @HostListener('document:keydown', ['$event'])
  protected tecla(evento: KeyboardEvent): void {
    const s = this.seleccionado();
    const t = evento.target as HTMLElement | null;
    if (!s || !this.datos.editable) return;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    if (evento.key === 'Delete') {
      evento.preventDefault();
      this.eliminar(s.el.id);
      return;
    }
    const paso = evento.shiftKey ? 5 : 0.5;
    const d: Record<string, [number, number]> = {
      ArrowLeft: [-paso, 0],
      ArrowRight: [paso, 0],
      ArrowUp: [0, -paso],
      ArrowDown: [0, paso],
    };
    const mov = d[evento.key];
    if (!mov) return;
    evento.preventDefault();
    this.cambiarEl(s.el.id, {
      x: Math.max(0, s.el.x + mov[0]),
      y: Math.max(0, s.el.y + mov[1]),
    });
  }

  // ── Vista del lienzo ──────────────────────────────────────────────────────────

  /** Tamaño de letra en px del lienzo para unos puntos del PDF. */
  protected px(puntos: number | null | undefined): number {
    return (puntos ?? 10) * PT_A_MM * this.escala();
  }

  protected titulo(e: ElementoFormato): string {
    const t = TIPOS_ELEMENTO.find((x) => x.tipo === e.tipo)?.texto ?? e.tipo;
    if (e.tipo === 'texto') return `${t}: ${(e.texto ?? '').slice(0, 30) || '(vacío)'}`;
    if (e.tipo === 'campo') return `${t}: ${e.variable || '(sin variable)'}`;
    return t;
  }

  protected icono(e: ElementoFormato): string {
    return TIPOS_ELEMENTO.find((x) => x.tipo === e.tipo)?.icono ?? 'crop_square';
  }

  protected columnasTabla(e: ElementoFormato): string[] {
    return (e.columnas ?? this.datos.columnas).slice(0, 12);
  }

  protected lineasEmpresa(e: ElementoFormato): string[] {
    const h = e.header;
    const emp = this.datos.empresa;
    if (!h) return [];
    const r: string[] = [];
    if (h.nombre) r.push(emp?.nombre || 'Nombre de la empresa');
    if (h.direccion) {
      r.push([emp?.direccion, emp?.ciudad].filter(Boolean).join(', ') || 'Dirección');
    }
    const extra = [h.nit ? `NIT: ${emp?.nit || '…'}` : '', h.correo ? emp?.correo || 'correo' : '']
      .filter(Boolean)
      .join('   •   ');
    if (extra) r.push(extra);
    return r;
  }

  protected numero(v: unknown, d: number): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  }

  protected cerrar(generar: boolean): void {
    this.ref.close({ formato: this.f(), generar });
  }
}
