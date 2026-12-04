import { DOCUMENT } from '@angular/common';
import { inject, Injectable, signal } from '@angular/core';
import {
  type Candidato,
  DetectorShift,
  normalizarTecla,
  resolverConflictos,
  teclaDeEvento,
  textoSinIconos,
} from './atajos-logica';

/** Un atajo registrado: una tecla que ejecuta una acción sobre un elemento de la pantalla. */
export interface RegistroAtajo {
  tecla: () => string;
  /** Texto en la lista; vacío: el del elemento (aria-label o su texto). */
  etiqueta: () => string;
  /** Dónde se dibuja la etiqueta y qué debe estar visible para que el atajo cuente. */
  elemento: () => HTMLElement | null;
  ejecutar: () => void;
}

/** Una grilla en pantalla, para cambiar de página con AvPág/RePág sin tener el foco en ella. */
export interface RegistroGrilla {
  elemento: HTMLElement;
  cambiarPagina: (paso: 1 | -1) => void;
}

/** Atajo visible mientras se muestran las etiquetas. */
export interface AtajoVisible {
  tecla: string;
  etiqueta: string;
  arriba: number;
  izquierda: number;
  registro: RegistroAtajo;
}

/** Teclas generales que se listan cuando hay una grilla en pantalla. */
export const TECLAS_GRILLA: ReadonlyArray<{ teclas: string; etiqueta: string }> = [
  { teclas: 'AvPág / RePág', etiqueta: 'Página siguiente / anterior' },
  { teclas: '↑ ↓', etiqueta: 'Moverse por las filas (después de "Ir a la grilla")' },
  { teclas: 'Enter', etiqueta: 'Abrir la fila seleccionada' },
  { teclas: 'Ctrl+Enter', etiqueta: 'Abrir la fila en una pestaña nueva' },
  { teclas: 'Esc', etiqueta: 'Cerrar el panel o el diálogo' },
];

const esVisible = (el: HTMLElement): boolean => {
  if (!el.isConnected || el.getClientRects().length === 0) return false;
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
};

const deshabilitado = (el: HTMLElement): boolean =>
  el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true';

const esEditable = (el: EventTarget | null): boolean =>
  el instanceof HTMLElement &&
  (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/**
 * Atajos de teclado de la aplicación (estilo KeyTips de Office): un toque de Shift solo muestra una
 * etiqueta con una letra junto a cada acción visible; esa letra la ejecuta y Esc (u otro toque de
 * Shift) las oculta. Las acciones se registran con la directiva `erpAtajo` o desde las grillas
 * (`VistaGrilla`). Con un diálogo abierto solo cuentan las de ese diálogo; con el panel lateral
 * abierto, sus atajos ganan a los de la grilla que queda detrás si comparten letra.
 *
 * AvPág/RePág cambian de página la grilla visible aunque el foco no esté en ella.
 */
@Injectable({ providedIn: 'root' })
export class AtajosService {
  private readonly doc = inject(DOCUMENT);
  private readonly registros = new Map<RegistroAtajo, number>();
  private readonly grillas = new Set<RegistroGrilla>();
  private readonly detector = new DetectorShift();
  private orden = 0;
  private escuchando = false;

  readonly activo = signal(false);
  readonly visibles = signal<AtajoVisible[]>([]);
  readonly conGrilla = signal(false);

  registrar(r: RegistroAtajo): () => void {
    this.escuchar();
    this.registros.set(r, ++this.orden);
    return () => {
      this.registros.delete(r);
    };
  }

  registrarGrilla(g: RegistroGrilla): () => void {
    this.escuchar();
    this.grillas.add(g);
    return () => {
      this.grillas.delete(g);
    };
  }

  mostrar(): void {
    const capaSuperior = this.capaSuperior();
    const candidatos: Array<Candidato<{ r: RegistroAtajo; el: HTMLElement }>> = [];
    for (const [r, orden] of this.registros) {
      const el = r.elemento();
      const tecla = normalizarTecla(r.tecla());
      if (!el || !tecla || !esVisible(el) || deshabilitado(el)) continue;
      if (capaSuperior && !capaSuperior.contains(el)) continue;
      const capa = el.closest('erp-panel-lateral') ? 0 : 1;
      candidatos.push({ tecla, capa, orden, valor: { r, el } });
    }
    const visibles = resolverConflictos(candidatos).map((c) => {
      const caja = c.valor.el.getBoundingClientRect();
      return {
        tecla: c.tecla,
        etiqueta:
          c.valor.r.etiqueta() ||
          c.valor.el.getAttribute('aria-label') ||
          textoSinIconos(c.valor.el) ||
          c.tecla,
        arriba: Math.max(0, caja.top - 6),
        izquierda: Math.max(0, caja.left - 6),
        registro: c.valor.r,
      };
    });
    this.visibles.set(visibles);
    this.conGrilla.set(!capaSuperior && [...this.grillas].some((g) => esVisible(g.elemento)));
    this.activo.set(true);
  }

  ocultar(): void {
    if (!this.activo()) return;
    this.activo.set(false);
    this.visibles.set([]);
  }

  ejecutar(a: AtajoVisible): void {
    this.ocultar();
    a.registro.ejecutar();
  }

  /** El diálogo abierto más reciente (sus atajos son los únicos que cuentan), o null. */
  private capaSuperior(): HTMLElement | null {
    const dialogos = this.doc.querySelectorAll<HTMLElement>(
      '.cdk-overlay-container .mat-mdc-dialog-container',
    );
    return dialogos.length ? dialogos[dialogos.length - 1] : null;
  }

  private escuchar(): void {
    if (this.escuchando) return;
    this.escuchando = true;
    const ventana = this.doc.defaultView;
    if (!ventana) return;
    // Fase de captura: con las etiquetas abiertas, la letra y Esc no deben llegar a la página (Esc
    // cerraría el panel lateral; la letra se escribiría en el campo con el foco).
    ventana.addEventListener('keydown', (e) => this.alBajar(e), true);
    ventana.addEventListener('keyup', (e) => this.alSoltar(e), true);
    ventana.addEventListener('mousedown', () => {
      this.detector.clic();
      this.ocultar();
    }, true);
    ventana.addEventListener('blur', () => this.ocultar());
    ventana.addEventListener('resize', () => this.ocultar());
    ventana.addEventListener('scroll', () => this.ocultar(), true);
  }

  private alBajar(e: KeyboardEvent): void {
    this.detector.abajo(e, performance.now());
    if (this.activo()) {
      if (e.key === 'Shift') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        this.ocultar();
        return;
      }
      const tecla = teclaDeEvento(e);
      const a = tecla ? this.visibles().find((v) => v.tecla === tecla) : undefined;
      if (a) this.ejecutar(a);
      else this.ocultar();
      return;
    }
    if ((e.key === 'PageDown' || e.key === 'PageUp') && !e.ctrlKey && !e.altKey && !e.metaKey) {
      this.paginar(e, e.key === 'PageDown' ? 1 : -1);
    }
  }

  private alSoltar(e: KeyboardEvent): void {
    if (!this.detector.arriba(e, performance.now())) return;
    if (this.activo()) this.ocultar();
    else this.mostrar();
  }

  /** AvPág/RePág fuera de una grilla y de un campo: cambia de página la primera grilla visible. */
  private paginar(e: KeyboardEvent, paso: 1 | -1): void {
    const destino = e.target as HTMLElement | null;
    // Dentro de la grilla ya lo hace Syncfusion; en un campo o un diálogo, AvPág es de ellos.
    if (esEditable(destino) || destino?.closest?.('.e-grid') || this.capaSuperior()) return;
    const panel = this.doc.querySelector('erp-panel-lateral');
    const grilla = [...this.grillas].find(
      (g) => esVisible(g.elemento) && (!panel || panel.contains(g.elemento)),
    );
    if (!grilla) return;
    e.preventDefault();
    grilla.cambiarPagina(paso);
  }
}
