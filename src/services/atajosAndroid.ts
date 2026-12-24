/**
 * Atajos de Android (oleada 7.11, zona E): mantener pulsado el icono
 * de Tienda Pro ofrece «Vender», «Cobrar fiado» y «Arqueo»
 * (android/app/src/main/res/xml/shortcuts.xml). Cada atajo abre la app
 * con un enlace `tiendapro://ir/<seccion>` y aquí se traduce a una
 * navegación interna.
 *
 * Seguridad: lista blanca cerrada de tres secciones de primer nivel.
 * El enlace solo NAVEGA: no ejecuta ventas, abonos ni arqueos, y las
 * operaciones sensibles siguen pidiendo el PIN como siempre
 * (`ui.pedirPin`). El regreso de Google (`tiendapro://auth`) no pasa
 * por aquí: lo sigue atendiendo `sync/nube.ts` con su verificación de
 * `state`/PKCE, y este módulo lo ignora.
 */
import { App as CapApp } from '@capacitor/app';

/** Secciones alcanzables desde un atajo (nombres de ruta del router). */
export const RUTAS_ATAJO = ['ventas', 'fiados', 'caja'] as const;
export type RutaAtajo = (typeof RUTAS_ATAJO)[number];

/**
 * Ruta interna de un enlace de atajo, o null si no es un atajo válido.
 * Estricto a propósito: esquema `tiendapro`, anfitrión `ir` y un único
 * segmento de la lista blanca. Cualquier otra cosa (auth, rutas con
 * parámetros, subrutas) se ignora sin navegar.
 */
export function rutaDeEnlaceAtajo(url: string | null | undefined): RutaAtajo | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'tiendapro:' || parsed.hostname !== 'ir') return null;
  const segmento = parsed.pathname.replace(/^\/+|\/+$/g, '');
  return (RUTAS_ATAJO as readonly string[]).includes(segmento) ? (segmento as RutaAtajo) : null;
}

/** Superficie mínima de @capacitor/app que usa el registro (inyectable en tests). */
export interface AppEnlaces {
  getLaunchUrl(): Promise<{ url?: string } | undefined>;
  addListener(evento: 'appUrlOpen', cb: (datos: { url: string }) => void): Promise<{ remove: () => Promise<void> }>;
}

/**
 * Escucha los atajos en frío (`getLaunchUrl`: la app estaba cerrada) y
 * en caliente (`appUrlOpen`: ya estaba abierta). Capacitor puede
 * entregar el mismo enlace por las dos vías al arrancar, así que el
 * mismo enlace repetido en menos de 2 s se atiende una sola vez.
 * Devuelve cómo dejar de escuchar.
 */
export async function registrarAtajosAndroid(
  navegar: (ruta: RutaAtajo) => void,
  app: AppEnlaces = CapApp
): Promise<() => void> {
  let ultimoEnlace = '';
  let ultimoInstante = 0;
  const atender = (url: string | null | undefined) => {
    const ruta = rutaDeEnlaceAtajo(url);
    if (!ruta || !url) return;
    const ahora = Date.now();
    if (url === ultimoEnlace && ahora - ultimoInstante < 2000) return;
    ultimoEnlace = url;
    ultimoInstante = ahora;
    navegar(ruta);
  };

  const escucha = await app.addListener('appUrlOpen', ({ url }) => atender(url));
  // En frío el enlace llega como URL de lanzamiento, no como evento.
  // Si la navegación de arranque de App.vue aún no se aplicó, la ruta
  // explícita se respeta (hash distinto de Inicio); si ya se aplicó,
  // este replace es justo lo que pidió el usuario al tocar el atajo.
  try {
    const lanzamiento = await app.getLaunchUrl();
    atender(lanzamiento?.url);
  } catch {
    // Sin URL de lanzamiento legible: los atajos en caliente siguen vivos.
  }
  return () => {
    void escucha.remove();
  };
}
