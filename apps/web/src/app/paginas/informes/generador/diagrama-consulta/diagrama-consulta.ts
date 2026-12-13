import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { ColumnaTabla } from '../generador-api';
import type { CampoConsulta, JoinConsulta } from '../generador-modelo';

/** Medidas fijas de los cuadros (px): las líneas se calculan con ellas, sin medir el DOM. */
const ANCHO = 230;
const CABECERA = 34;
const FILA = 24;
const SEPARACION_X = 90;
const SEPARACION_Y = 40;
const POR_FILA = 3;

interface CampoCuadro {
  nombre: string;
  titulo: string;
  pk: boolean;
  fk: boolean;
  elegido: boolean;
}

interface Cuadro {
  tabla: string;
  titulo: string;
  x: number;
  y: number;
  campos: CampoCuadro[];
}

interface Linea {
  d: string;
  titulo: string;
}

/**
 * Pestaña Diagrama del Generador de informes: un cuadro por tabla con los campos que usa la
 * consulta (los elegidos y los de sus relaciones) y una línea por relación, de campo a campo.
 * Los cuadros se arrastran por la cabecera; la posición vale mientras dure la pantalla.
 */
@Component({
  selector: 'erp-diagrama-consulta',
  imports: [MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './diagrama-consulta.html',
  styleUrl: './diagrama-consulta.scss',
})
export class DiagramaConsulta {
  readonly tablas = input.required<string[]>();
  readonly campos = input.required<CampoConsulta[]>();
  readonly joins = input.required<JoinConsulta[]>();
  readonly columnas = input.required<Record<string, ColumnaTabla[]>>();
  readonly titulo = input.required<(tabla: string) => string>();
  readonly sueltas = input<string[]>([]);

  readonly quitar = output<string>();
  readonly abrir = output<string>();

  protected readonly ancho = ANCHO;
  protected readonly cabecera = CABECERA;
  protected readonly fila = FILA;

  /** Posiciones movidas a mano (las demás salen de la cuadrícula). */
  private readonly movidas = signal<Record<string, { x: number; y: number }>>({});
  private arrastre: { tabla: string; dx: number; dy: number } | null = null;

  protected readonly cuadros = computed<Cuadro[]>(() => {
    const campos = this.campos();
    const joins = this.joins();
    const columnas = this.columnas();
    const movidas = this.movidas();
    const sinPosicion: Array<Omit<Cuadro, 'x' | 'y'>> = this.tablas().map((tabla) => {
      const cols = columnas[tabla] ?? [];
      const elegidos = new Set(
        campos.filter((c) => !c.manual && c.tabla === tabla).map((c) => c.campo ?? ''),
      );
      const deRelacion = new Set<string>();
      for (const j of joins) {
        if (j.tabla_a === tabla) deRelacion.add(j.campo_a);
        if (j.tabla_b === tabla) deRelacion.add(j.campo_b);
      }
      // Primero los de las relaciones, luego los elegidos en el orden de la tabla.
      const nombres = [
        ...cols.map((c) => c.nombre).filter((n) => deRelacion.has(n)),
        ...[...deRelacion].filter((n) => !cols.some((c) => c.nombre === n)),
        ...cols.map((c) => c.nombre).filter((n) => elegidos.has(n) && !deRelacion.has(n)),
      ];
      return {
        tabla,
        titulo: this.titulo()(tabla),
        campos: nombres.map((nombre) => {
          const col = cols.find((c) => c.nombre === nombre);
          return {
            nombre,
            titulo: col?.alias ?? nombre,
            pk: !!col?.pk,
            fk: deRelacion.has(nombre),
            elegido: elegidos.has(nombre),
          };
        }),
      };
    });
    // Cuadrícula: cada fila tan alta como su cuadro más alto.
    const altoFila: number[] = [];
    sinPosicion.forEach((c, i) => {
      const f = Math.floor(i / POR_FILA);
      altoFila[f] = Math.max(altoFila[f] ?? 0, alto(c.campos.length));
    });
    return sinPosicion.map((c, i) => {
      const f = Math.floor(i / POR_FILA);
      const y = 16 + altoFila.slice(0, f).reduce((s, a) => s + a + SEPARACION_Y, 0);
      const x = 16 + (i % POR_FILA) * (ANCHO + SEPARACION_X);
      return { ...c, ...(movidas[c.tabla] ?? { x, y }) };
    });
  });

  protected readonly tamano = computed(() => {
    const cs = this.cuadros();
    return {
      ancho: Math.max(...cs.map((c) => c.x + ANCHO), 0) + 40,
      alto: Math.max(...cs.map((c) => c.y + alto(c.campos.length)), 0) + 40,
    };
  });

  protected readonly lineas = computed<Linea[]>(() => {
    const porTabla = new Map(this.cuadros().map((c) => [c.tabla, c]));
    const salida: Linea[] = [];
    for (const j of this.joins()) {
      const a = porTabla.get(j.tabla_a);
      const b = porTabla.get(j.tabla_b);
      if (!a || !b) continue;
      const ya = yCampo(a, j.campo_a);
      const yb = yCampo(b, j.campo_b);
      // Sale por el lado que mira al otro cuadro.
      const aDerecha = a.x + ANCHO / 2 <= b.x + ANCHO / 2;
      const xa = aDerecha ? a.x + ANCHO : a.x;
      const xb = aDerecha ? b.x : b.x + ANCHO;
      const curva = Math.max(40, Math.abs(xb - xa) / 2);
      const ca = aDerecha ? xa + curva : xa - curva;
      const cb = aDerecha ? xb - curva : xb + curva;
      salida.push({
        d: `M ${xa} ${ya} C ${ca} ${ya}, ${cb} ${yb}, ${xb} ${yb}`,
        titulo: `${a.titulo}.${j.campo_a} = ${b.titulo}.${j.campo_b}`,
      });
    }
    return salida;
  });

  protected empezar(e: PointerEvent, c: Cuadro): void {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.arrastre = { tabla: c.tabla, dx: e.clientX - c.x, dy: e.clientY - c.y };
  }

  protected arrastrar(e: PointerEvent): void {
    const a = this.arrastre;
    if (!a) return;
    const x = Math.max(0, e.clientX - a.dx);
    const y = Math.max(0, e.clientY - a.dy);
    this.movidas.update((m) => ({ ...m, [a.tabla]: { x, y } }));
  }

  protected soltar(e: PointerEvent): void {
    if (!this.arrastre) return;
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    this.arrastre = null;
  }
}

function alto(campos: number): number {
  return CABECERA + Math.max(1, campos) * FILA + 2;
}

/** Altura del centro de la fila del campo (o de la cabecera si no está en el cuadro). */
function yCampo(c: Cuadro, campo: string): number {
  const i = c.campos.findIndex((f) => f.nombre === campo);
  return i < 0 ? c.y + CABECERA / 2 : c.y + CABECERA + i * FILA + FILA / 2 + 1;
}
