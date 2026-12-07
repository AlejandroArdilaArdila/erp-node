import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

/**
 * Logo de la empresa para los PDF, como integros_pdf_resolveLogoPath: la miniatura
 * (logos/thumbs/<LOGO_SMALL>) salvo MAIN_PDF_USE_LARGE_LOGO (miniatura null); solo si la empresa
 * tiene logo y es PNG o JPEG.
 */
export async function logoEmpresaPdf(
  raizDocumentos: string,
  logo: string,
  miniatura: string | null,
): Promise<Buffer | null> {
  const raiz = raizDocumentos.replace(/\/+$/, '');
  if (logo === '' || raiz === '') return null;
  const ruta =
    miniatura === null
      ? join(raiz, 'mycompany', 'logos', basename(logo))
      : join(raiz, 'mycompany', 'logos', 'thumbs', basename(miniatura));
  try {
    const datos = await readFile(ruta);
    const png = datos.subarray(0, 4).toString('hex') === '89504e47';
    const jpg = datos.subarray(0, 2).toString('hex') === 'ffd8';
    return png || jpg ? datos : null;
  } catch {
    return null;
  }
}
