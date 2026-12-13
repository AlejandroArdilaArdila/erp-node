import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  type ConfigColumnaSql,
  configInicial,
  ETIQUETA_TIPO_SQL,
  FORMATOS_COLUMNA,
  type TipoSql,
} from '../generador-modelo';
import {
  TotalColor,
  type TotalColorEntrada,
  type ValoresTotalColor,
} from '../total-color/total-color';

export interface ColumnaDetectada {
  nombre: string;
  tipo?: string;
}

/**
 * «Columnas del resultado» del modo SQL: título, formato, alineación, ancho %, fijación, tipo de
 * filtro y totalizar/color de cada columna del SELECT. Se aplica en la grilla, en el informe y en
 * el PDF. No guarda nada: avisa cada cambio con la configuración completa.
 */
@Component({
  selector: 'erp-columnas-sql',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './columnas-sql.html',
  styleUrl: './columnas-sql.scss',
})
export class ColumnasSql {
  private readonly dialogo = inject(MatDialog);

  readonly columnas = input.required<ColumnaDetectada[]>();
  readonly config = input.required<Record<string, ConfigColumnaSql>>();
  readonly editable = input(true);
  readonly obteniendo = input(false);

  readonly cambio = output<Record<string, ConfigColumnaSql>>();
  readonly obtener = output<void>();
  readonly titulosDesdeNombre = output<void>();
  readonly calcularAnchos = output<void>();

  protected readonly formatos = FORMATOS_COLUMNA;

  protected cfg(nombre: string): ConfigColumnaSql {
    return this.config()[nombre] ?? configInicial();
  }

  protected etiquetaTipo(tipo: string | undefined): string {
    return tipo ? (ETIQUETA_TIPO_SQL[tipo as TipoSql] ?? tipo) : '?';
  }

  protected conTotalOColor(nombre: string): boolean {
    const c = this.cfg(nombre);
    return !!c.totalizar || (c.colorReglas?.length ?? 0) > 0;
  }

  protected cambiar(nombre: string, cambio: Partial<ConfigColumnaSql>): void {
    this.cambio.emit({ ...this.config(), [nombre]: { ...this.cfg(nombre), ...cambio } });
  }

  protected cambiarAncho(nombre: string, texto: string): void {
    const n = Math.trunc(Number(texto));
    this.cambiar(nombre, { ancho: n > 0 ? Math.min(100, n) : 0 });
  }

  protected totalColor(nombre: string): void {
    const c = this.cfg(nombre);
    this.dialogo
      .open<TotalColor, TotalColorEntrada, ValoresTotalColor>(TotalColor, {
        width: '52rem',
        maxWidth: '96vw',
        data: {
          titulo: c.titulo || nombre,
          totalizar: c.totalizar ?? '',
          colorReglas: c.colorReglas ?? [],
          columnas: this.columnas()
            .map((x) => x.nombre)
            .filter((x) => x !== nombre),
          editable: this.editable(),
        },
      })
      .afterClosed()
      .subscribe((v) => {
        if (v) this.cambiar(nombre, v);
      });
  }
}
