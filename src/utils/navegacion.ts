/**
 * Utilidades de navegación entre secciones con scroll + highlight
 * del elemento destino (ref-<id>), y la decisión de arranque
 * (oleada 1, navegación): abrir donde estabas el mismo día, Inicio
 * en día nuevo y Ventas si hay un carrito a medias.
 */
import { hoyLocal } from './fecha';

/**
 * Secciones de primer nivel (barra inferior + hoja Más). Solo estas
 * entran en la pila del botón atrás y en «abrir donde estabas»: la
 * ficha de un cliente (`clientes-detalle`) es detalle y vuelve a la
 * lista, y `ventas-abonos` (empleado dormido) cuenta como Ventas.
 */
export const SECCIONES_PRIMER_NIVEL = [
  'dashboard',
  'ventas',
  'fiados',
  'inventario',
  'compras',
  'clientes',
  'caja',
  'resumenes',
  'ventas-conflicto',
  'equipo',
  'tienda-ahora',
  'turnos-empleados',
] as const;

/** Normaliza un nombre de ruta a sección de primer nivel, o null si es detalle/desconocida. */
export function seccionPrimerNivel(nombre: string | null | undefined): string | null {
  if (!nombre) return null;
  if (nombre === 'ventas-abonos') return 'ventas';
  return (SECCIONES_PRIMER_NIVEL as readonly string[]).includes(nombre) ? nombre : null;
}

// ===== ABRIR DONDE ESTABAS (mismo día) =====
const CLAVE_ULTIMA_SECCION = 'tienda:ultima-seccion:v1';

interface UltimaSeccion {
  seccion: string;
  /** Día local (YYYY-MM-DD) en que se guardó. */
  dia: string;
}

/**
 * Puerta del guardado (P2-4, revisión oleada 1): en frío (APK con
 * hash vacío) la primera navegación cae en Inicio por el redirect
 * `/` → `/dashboard`, y el `afterEach` del router guardaba
 * «dashboard hoy» ANTES de que App aplicara la navegación de
 * arranque, pisando la sección guardada del mismo día: «abrir donde
 * estabas» nunca abría donde estabas. Por eso el router no guarda
 * nada hasta que App marca el arranque aplicado
 * (`marcarArranqueNavegacionAplicado`, al decidir destino: donde
 * estabas / Inicio / Ventas por carrito / ruta explícita).
 */
let arranqueNavegacionAplicado = false;

/** App ya decidió la sección de arranque: desde aquí sí se guarda. */
export function marcarArranqueNavegacionAplicado(): void {
  arranqueNavegacionAplicado = true;
}

/** Solo tests: simula un arranque en frío nuevo. */
export function restablecerArranqueNavegacion(): void {
  arranqueNavegacionAplicado = false;
}

/** Guarda solo si el arranque ya se aplicó (lo que llama el router). */
export function guardarUltimaSeccionTrasArranque(nombre: string | null | undefined, dia: string = hoyLocal()): void {
  if (!arranqueNavegacionAplicado) return;
  guardarUltimaSeccion(nombre, dia);
}

/** Guarda la sección actual con el día de hoy (best-effort: sin localStorage no pasa nada). */
export function guardarUltimaSeccion(nombre: string | null | undefined, dia: string = hoyLocal()): void {
  const seccion = seccionPrimerNivel(nombre);
  if (!seccion) return;
  try {
    localStorage.setItem(CLAVE_ULTIMA_SECCION, JSON.stringify({ seccion, dia } satisfies UltimaSeccion));
  } catch {
    // Sin almacenamiento (modo privado, cuota): el arranque irá a Inicio.
  }
}

/** Lee la última sección guardada; null si no hay o está corrupta. */
export function leerUltimaSeccion(): UltimaSeccion | null {
  try {
    const crudo = localStorage.getItem(CLAVE_ULTIMA_SECCION);
    if (!crudo) return null;
    const datos = JSON.parse(crudo) as Partial<UltimaSeccion>;
    const seccion = seccionPrimerNivel(datos?.seccion);
    if (!seccion || typeof datos?.dia !== 'string') return null;
    return { seccion, dia: datos.dia };
  } catch {
    return null;
  }
}

/**
 * Sección con la que abre la app (oleada 1):
 * 1. Si hay carrito a medias → Ventas (la venta manda, también en día nuevo).
 * 2. Si la última sección es de hoy → donde estabas.
 * 3. Día nuevo (o sin dato) → Inicio.
 * Una ruta explícita al abrir (enlace profundo, atajo del manifiesto)
 * no pasa por aquí: quien llama la respeta y no redirige.
 */
export function seccionDeArranque(opciones: {
  hayCarrito: boolean;
  ultima?: UltimaSeccion | null;
  dia?: string;
}): string {
  if (opciones.hayCarrito) return 'ventas';
  const ultima = opciones.ultima === undefined ? leerUltimaSeccion() : opciones.ultima;
  const dia = opciones.dia ?? hoyLocal();
  if (ultima && ultima.dia === dia) return ultima.seccion;
  return 'dashboard';
}

/**
 * Ruta pedida por hash mientras la navegación inicial del router
 * aún no confirmó, si se perdió por el camino (2026-12-24, flake
 * E2E lote r4 en CI 51488619829): un `hashchange` durante esa
 * navegación inicial no genera navegación en vue-router y al
 * confirmar la inicial el hash se reescribe a la ruta inicial
 * (Inicio), perdiendo el destino pedido (p. ej. `#/caja` tras un
 * reload). El router registra el último hash visto hasta
 * `isReady()` y con esto decide si hay que reponerlo: solo si el
 * hash registrado pide una ruta distinta de la que quedó activa.
 * Sin hash, con `#/` o coincidiendo con la ruta actual no hay
 * nada que recuperar (el redirect inicial a Inicio manda).
 */
export function rutaHashDuranteArranque(hashRegistrado: string | null, rutaActual: string): string | null {
  if (!hashRegistrado) return null;
  const ruta = hashRegistrado.replace(/^#/, '');
  if (!ruta || ruta === '/' || ruta === rutaActual) return null;
  return ruta;
}

/**
 * Comportamiento de scroll según el sistema: si el usuario pide
 * movimiento reducido (`prefers-reduced-motion: reduce`), el scroll
 * es instantáneo (`auto`); si no, suave (`smooth`). A-M2: el CSS ya
 * anulaba animaciones con movimiento reducido, pero el scroll por JS
 * seguía siendo suave.
 */
export function comportamientoScroll(): ScrollBehavior {
  try {
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return 'auto';
    }
  } catch {
    // Sin matchMedia (o sin window): scroll suave como antes.
  }
  return 'smooth';
}

/**
 * Navega a una sección y (opcionalmente) hace scroll + highlight
 * al elemento `ref-<refId>`.
 *
 * Entre secciones de primer nivel se usa `replace` (frente 25, pieza
 * B): el historial del navegador no crece con cada toque de pestaña
 * y el botón atrás lo resuelve la pila de secciones del UI store.
 * Tocar la pestaña ya activa sube al principio de la lista (sin
 * recargar ni limpiar búsquedas).
 * @param {import('vue-router').Router} router
 * @param {string} s nombre de la ruta/sección
 * @param {string} [refId] id del elemento a resaltar
 */
export function ir(router: import('vue-router').Router, s: string, refId?: string) {
  if (router.currentRoute.value.name !== s) {
    try {
      const navegacion = seccionPrimerNivel(s) ? router.replace({ name: s }) : router.push({ name: s });
      // replace/push devuelven promesa: un fallo (guard, chunk) no debe
      // quedar como rechazo sin tratar; queda rastro en consola.
      void Promise.resolve(navegacion).catch((e: unknown) => {
        console.warn('navegacion: no se pudo ir a la sección', s, e);
      });
    } catch (e) {
      // Navegación fallida: el usuario tocó y no llegó a la sección.
      // No es un error visible (no hay toast aquí), pero queda rastro.
      console.warn('navegacion: router.replace/push falló', s, e);
    }
  } else if (!refId) {
    // Pestaña ya activa: subir al principio (frente 25, pieza D).
    try {
      window.scrollTo({ top: 0, behavior: comportamientoScroll() });
    } catch {
      // Sin ventana (tests): nada que desplazar.
    }
  }
  if (refId) {
    setTimeout(() => {
      const el = document.getElementById('ref-' + refId);
      if (el) {
        el.scrollIntoView({ behavior: comportamientoScroll(), block: 'center' });
        el.classList.add('highlight-flash');
        setTimeout(() => el.classList.remove('highlight-flash'), 3000);
      }
    }, 400);
  }
}
