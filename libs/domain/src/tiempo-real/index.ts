/** API pública del dominio tiempo real. */
export { AutenticacionWssService, type UsuarioWss } from './autenticacion-wss.service.js';
export { type AvisoPos, AvisosPosService, escaparHtml } from './avisos-pos.service.js';
export { CanalTiempoReal, type RespuestaReceptor, type ResultadoWss } from './canal-tiempo-real.js';
export { TiempoRealModule } from './tiempo-real.module.js';
export { type RespuestaSocket, TiempoRealService } from './tiempo-real.service.js';
