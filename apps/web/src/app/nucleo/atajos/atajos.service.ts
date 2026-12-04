import { DOCUMENT } from '@angular/common';
import { inject, Injectable, signal } from '@angular/core';
import {
  activar,
  asignarCodigos,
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
  /** Una letra o número; dos en los automáticos cuando no alcanzan. */
  tecla: string;
  etiqueta: string;
  arriba: number;
  izquierda: number;
  ejecutar: () => void;
}

/**
 * Lo que recibe un atajo automático (fichas y diálogos): botones, enlaces, pestañas, casillas e
 * interruptores y los campos de un formulario (la etiqueta va sobre el campo entero).
 */
const AUTOMATICOS = [
  'button',
  'a[href]',
  '[role="tab"]',
  'mat-slide-toggle',
  'mat-checkbox',
  'mat-radio-button',
  'mat-form-field',
].join(', ');
/** Lo que no lleva atajo automático: lo que ya tiene uno, lo de adentro de un control y las grillas. */
const SIN_AUTOMATICO =
  '[erpAtajo], mat-form-field, mat-slide-toggle, mat-checkbox, mat-radio-button, .e-grid, ' +
  '[role="listbox"], erp-capa-atajos';

/** Teclas generales que se listan cuando hay una grilla en pantalla. */
export const TECLAS_GRILLA: ReadonlyArray<{ teclas: string; etiqueta: string }> = [
  { teclas: 'AvPág / RePág', etiqueta: 'Página siguiente / anterior' },
  { teclas: '↑ ↓', etiqueta: 'Cambiar la fila seleccionada (pasa de página en los bordes)' },
  { teclas: 'Inicio / Fin', etiqueta: 'Primera / última fila de la página' },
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

/** El control de un campo de formulario (input, textarea o lista desplegable). */
const controlDe = (campo: HTMLElement): HTMLElement | null =>
  campo.querySelector<HTMLElement>('input:not([type="hidden"]), textarea, select, [role="combobox"]');

/** Nombre de un elemento para la lista de atajos. */
const nombreDe = (el: HTMLElement): string => {
  if (el.matches('mat-form-field')) {
    return (el.querySelector('mat-label')?.textContent ?? '').replace(/[\s*]+$/, '').trim();
  }
  return (
    el.getAttribute('aria-label') ||
    el.getAttribute('mattooltip') ||
    textoSinIconos(el)
  );
};

const esEditable = (el: EventTarget | null): boolean =>
  el instanceof HTMLElement &&
  (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/**
 * Atajos de teclado de la aplicación (estilo KeyTips de Office): un toque de Shift solo muestra una
 * etiqueta con una letra junto a cada acción visible; esa letra la ejecuta y Esc (u otro toque de
 * Shift) las oculta. Las acciones se registran con la directiva `erpAtajo` o desde las grillas
 * (`VistaGrilla`); en las fichas y los diálogos además se asignan solos (ver `mostrar`). Con un
 * diálogo abierto solo cuentan los suyos y con una ficha abierta en el panel lateral, solo los de la
 * ficha (no los del listado de atrás).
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
  /** Primera letra ya tecleada de un código de dos. */
  readonly prefijo = signal('');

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

  /**
   * Muestra los atajos de la capa de arriba: el diálogo abierto o, si no hay, el panel lateral (la
   * ficha abierta); sin ninguno, la página. En un diálogo o un panel, además de los declarados con
   * `erpAtajo`, cada botón, pestaña y campo visible recibe uno automático. En la página solo los
   * declarados, salvo que no tenga grilla (una ficha en su propia ventana, una configuración).
   */
  mostrar(): void {
    const capa = this.capaSuperior();
    const candidatos: Array<Candidato<{ r: RegistroAtajo; el: HTMLElement }>> = [];
    for (const [r, orden] of this.registros) {
      const el = r.elemento();
      const tecla = normalizarTecla(r.tecla());
      if (!el || !tecla || !esVisible(el) || deshabilitado(el)) continue;
      if (capa ? !capa.contains(el) : el.closest('erp-panel-lateral')) continue;
      candidatos.push({ tecla, capa: 0, orden, valor: { r, el } });
    }
    const declarados = resolverConflictos(candidatos).map((c) =>
      this.aVisible(c.tecla, c.valor.el, c.valor.r.etiqueta(), c.valor.r.ejecutar),
    );
    const hayGrilla = [...this.grillas].some(
      (g) => esVisible(g.elemento) && (capa ? capa.contains(g.elemento) : true),
    );
    const automaticos = capa || !hayGrilla ? this.automaticos(capa ?? this.doc.body, declarados) : [];
    this.visibles.set([...declarados, ...automaticos]);
    this.conGrilla.set(hayGrilla);
    this.prefijo.set('');
    this.activo.set(true);
  }

  ocultar(): void {
    if (!this.activo()) return;
    this.activo.set(false);
    this.prefijo.set('');
    this.visibles.set([]);
  }

  ejecutar(a: AtajoVisible): void {
    this.ocultar();
    a.ejecutar();
  }

  private aVisible(
    tecla: string,
    el: HTMLElement,
    etiqueta: string,
    ejecutar: () => void,
  ): AtajoVisible {
    const caja = el.getBoundingClientRect();
    return {
      tecla,
      etiqueta: etiqueta || nombreDe(el) || tecla,
      arriba: Math.max(0, caja.top - 6),
      izquierda: Math.max(0, caja.left - 6),
      ejecutar,
    };
  }

  /** Atajos automáticos de lo visible en la capa, con letras que no choquen con las declaradas. */
  private automaticos(capa: HTMLElement, declarados: AtajoVisible[]): AtajoVisible[] {
    const elementos = [...capa.querySelectorAll<HTMLElement>(AUTOMATICOS)].filter((el) => {
      if (!esVisible(el) || deshabilitado(el)) return false;
      if (el.parentElement?.closest(SIN_AUTOMATICO) || el.matches('[erpAtajo]')) return false;
      if (el.matches('mat-form-field')) {
        const control = controlDe(el);
        return !!control && !deshabilitado(control) && !control.matches('[readonly]');
      }
      return !!nombreDe(el);
    });
    const nombres = elementos.map(nombreDe);
    const codigos = asignarCodigos(new Set(declarados.map((d) => d.tecla)), nombres);
    return elementos.map((el, i) =>
      this.aVisible(codigos[i], el, nombres[i], () => {
        const control = el.matches('mat-form-field') ? controlDe(el) : null;
        activar(control ?? el);
      }),
    );
  }

  /** El diálogo abierto más reciente o, si no hay, el panel lateral abierto; null: la página. */
  private capaSuperior(): HTMLElement | null {
    const dialogos = this.doc.querySelectorAll<HTMLElement>(
      '.cdk-overlay-container .mat-mdc-dialog-container',
    );
    if (dialogos.length) return dialogos[dialogos.length - 1];
    const paneles = [...this.doc.querySelectorAll<HTMLElement>('erp-panel-lateral .panel')].filter(
      esVisible,
    );
    return paneles.length ? paneles[paneles.length - 1] : null;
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
      const escrito = this.prefijo() + (tecla ?? '');
      const a = tecla ? this.visibles().find((v) => v.tecla === escrito) : undefined;
      if (a) this.ejecutar(a);
      else if (tecla && this.visibles().some((v) => v.tecla.startsWith(escrito))) {
        this.prefijo.set(escrito);
      } else this.ocultar();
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
    if (esEditable(destino) || destino?.closest?.('.e-grid')) return;
    const capa = this.capaSuperior();
    if (capa?.matches('.mat-mdc-dialog-container')) return;
    const grilla = [...this.grillas].find(
      (g) => esVisible(g.elemento) && (!capa || capa.contains(g.elemento)),
    );
    if (!grilla) return;
    e.preventDefault();
    grilla.cambiarPagina(paso);
  }
}
