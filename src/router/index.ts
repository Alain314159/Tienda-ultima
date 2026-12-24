import { createRouter, createWebHashHistory } from 'vue-router';
import { useConfigStore } from '../stores/useConfigStore';
import { cargarEmpleadoDormido, empleadoSiCargado } from '../stores/empleadosDormidos';
import { useUIStore } from '../stores/useUIStore';
import { dismissToasts } from '../utils/toast';
import { esModoEmpleadoActivo, rutaPermitidaEnModoEmpleado } from '../services/modoEmpleado';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../features';
import { guardarUltimaSeccionTrasArranque, rutaHashDuranteArranque } from '../utils/navegacion';

/**
 * Rutas de la app.
 * Hash history: compatible con PWA y Capacitor (APK) sin config de servidor.
 * Lazy loading: cada vista se carga solo cuando se visita.
 *
 * D-P2 (vue-router 5.6): desde 5.6 `sensitive` es `true` por defecto
 * (antes las rutas eran insensibles a mayúsculas). Toda la navegación
 * interna usa nombres de ruta en minúsculas y coincide con lo definido,
 * pero se fija `sensitive: false` explícito para conservar el
 * comportamiento anterior ante enlaces profundos o URLs tecleadas
 * a mano (p. ej. `#/Ventas` seguiría resolviendo a Ventas).
 */
/**
 * Rutas del sistema de cuentas jefe/empleados (ADR-0009/0013),
 * desactivado el 2026-12-14 (ADR-0015): solo se registran con la
 * llave encendida. Con la llave apagada no existen — ni escribiendo
 * la dirección a mano — y el catch-all manda al Dashboard. El código
 * de las vistas sigue en el repo, inalcanzable.
 */
const rutasCuentas = CUENTAS_EMPLEADOS_ACTIVO
  ? [
      {
        path: '/turnos-empleados',
        name: 'turnos-empleados',
        sensitive: false,
        component: () => import('../views/TurnosEmpleadosView.vue'),
      },
      // Lote A6 (D6): sub-ruta de abonos del empleado. Es la misma vista
      // FiadosView en variante empleado (sin totales ni resto de la vista),
      // no la ruta `fiados` entera: el guard solo la abre con empleado
      // identificado; el jefe que cae aquí va a su vista de Fiados.
      {
        path: '/ventas/abonos',
        name: 'ventas-abonos',
        sensitive: false,
        component: () => import('../views/FiadosView.vue'),
        props: { varianteEmpleado: true },
      },
      // Lote A4: Equipo, solo el jefe. El guard (modo empleado) solo deja
      // 'ventas', así que el empleado nunca llega aquí ni por enlace profundo.
      { path: '/equipo', name: 'equipo', sensitive: false, component: () => import('../views/EquipoView.vue') },
      // Lote A9b: «La tienda ahora mismo», solo el jefe (mismo guard que
      // /equipo: el empleado solo puede ir a 'ventas' y 'ventas-abonos').
      {
        path: '/tienda-ahora',
        name: 'tienda-ahora',
        sensitive: false,
        component: () => import('../views/TiendaAhoraView.vue'),
      },
    ]
  : [];

const routes = [
  { path: '/', redirect: '/dashboard' },
  { path: '/dashboard', name: 'dashboard', sensitive: false, component: () => import('../views/DashboardView.vue') },
  { path: '/ventas', name: 'ventas', sensitive: false, component: () => import('../views/VentasView.vue') },
  { path: '/compras', name: 'compras', sensitive: false, component: () => import('../views/ComprasView.vue') },
  { path: '/inventario', name: 'inventario', sensitive: false, component: () => import('../views/InventarioView.vue') },
  { path: '/caja', name: 'caja', sensitive: false, component: () => import('../views/CajaView.vue') },
  {
    path: '/proveedores',
    name: 'proveedores',
    sensitive: false,
    component: () => import('../views/ProveedoresView.vue'),
  },
  // W-E4: el atajo de manifiesto «Arqueo de Caja» apunta a #auditoria y
  // esa ruta no existía: el catch-all lo mandaba al Dashboard. Redirige
  // a /caja, donde vive el arqueo (sección «Merma, gastos y arqueo»).
  { path: '/auditoria', redirect: '/caja' },
  // HITO 3: /socios redirige a /caja (la sección se renombró).
  { path: '/socios', redirect: '/caja' },
  { path: '/fiados', name: 'fiados', sensitive: false, component: () => import('../views/FiadosView.vue') },
  { path: '/clientes', name: 'clientes', sensitive: false, component: () => import('../views/ClientesView.vue') },
  {
    path: '/clientes/:id',
    name: 'clientes-detalle',
    sensitive: false,
    // R3 P13: el id llega como prop (la vista ya no lee route.params.id).
    props: true,
    component: () => import('../views/ClientesView.vue'),
  },
  { path: '/resumenes', name: 'resumenes', sensitive: false, component: () => import('../views/ResumenesView.vue') },
  // Oleada 1, punto 3: «Ventas en conflicto» tiene ruta propia SIEMPRE
  // registrada, también con las cuentas desactivadas (ADR-0015): el
  // resolutor sigue marcando ventas sin-stock/fuera-periodo al
  // sincronizar entre los teléfonos del dueño y tienen que poder
  // confirmarse como fiado/encargo o anularse. Esto no reactiva
  // cuentas ni empleados: es solo el bloque de conflictos.
  {
    path: '/ventas-conflicto',
    name: 'ventas-conflicto',
    sensitive: false,
    component: () => import('../views/VentasConflictoView.vue'),
  },
  ...rutasCuentas,
  { path: '/:pathMatch(.*)*', redirect: '/dashboard' },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
  // R3 P14: al volver (atrás del navegador) se conserva la posición
  // de scroll; al entrar a una sección nueva se vuelve arriba.
  scrollBehavior(_to, _from, savedPosition) {
    if (savedPosition) return savedPosition;
    return { top: 0 };
  },
});

/**
 * Hash pedido durante la navegación inicial (2026-12-24, flake E2E
 * lote r4 en CI 51488619829, reproducido con CPU estrangulada): si
 * el hash cambia a otra sección (enlace, atajo o goto del test)
 * mientras la navegación inicial aún no confirmó, vue-router no
 * genera navegación por ese hashchange y al confirmar la inicial
 * reescribe el hash a Inicio: el destino pedido se pierde sin
 * rastro. Se registra el último hash visto hasta que el router
 * está listo y, si pedía otra ruta, se repone con replace (sin
 * crecer el historial). La navegación de arranque de App.vue ya
 * respeta esa sección al decidir (hash explícito / sec distinta
 * de Inicio), así que no la pisa después.
 */
if (typeof window !== 'undefined') {
  let hashDuranteArranque: string | null = null;
  const registrarHash = () => {
    hashDuranteArranque = window.location.hash;
  };
  window.addEventListener('hashchange', registrarHash);
  void router
    .isReady()
    .then(() => {
      window.removeEventListener('hashchange', registrarHash);
      const perdida = rutaHashDuranteArranque(hashDuranteArranque, router.currentRoute.value.fullPath);
      if (perdida) {
        void router.replace(perdida).catch((e: unknown) => {
          console.warn('router: no se pudo reponer la ruta pedida durante el arranque', perdida, e);
        });
      }
    })
    .catch(() => {
      window.removeEventListener('hashchange', registrarHash);
    });
}

/**
 * Modo empleado: solo se puede vender. Cualquier navegación a otra
 * sección (Dashboard, Compras, Inventario, Caja, Turnos y empleados,
 * Resúmenes, Fiados, Clientes, Equipo) se desvía a Ventas. Es el respaldo del bloqueo visual
 * (BottomNav y header ocultan el resto): aunque se llegue por un enlace
 * profundo, un gesto o la búsqueda global, la ruta no se abre.
 *
 * Lote A6: el modo empleado es el legado (interruptor + PIN del jefe)
 * O una sesión de empleado identificado (A5). La sub-ruta
 * `ventas/abonos` (D6) solo la abre el empleado identificado: el modo
 * legado sin identidad va a Ventas y el jefe que cae ahí va a su vista
 * de Fiados. El try/catch cubre el arranque sin Pinia activa: sin
 * config, no bloquea.
 */
router.beforeEach(async (to) => {
  // ADR-0015: con las cuentas desactivadas no hay modo empleado que
  // guardar: la app es de un solo usuario y ninguna ruta se bloquea
  // (las de empleados ni siquiera están registradas). Dormir de
  // verdad: el store de empleados tampoco se importa estáticamente.
  // Con la llave encendida el guard solo espera a que cargue por
  // import() dinámico cuando la decisión depende de la sesión: en
  // modo legado (interruptor) todo lo que no sea Ventas ni
  // ventas/abonos va a Ventas haya o no sesión, y Ventas siempre se
  // abre, así que esos caminos no descargan el chunk dormido.
  if (!CUENTAS_EMPLEADOS_ACTIVO) return;
  try {
    const nombre = String(to.name);
    const config = useConfigStore();
    if (nombre === 'ventas') return;
    if (config.cfg.modoEmpleado && nombre !== 'ventas-abonos') {
      return { name: 'ventas' };
    }
    await cargarEmpleadoDormido();
    let hayEmpleado = false;
    try {
      hayEmpleado = empleadoSiCargado().haySesionEmpleado;
    } catch {
      hayEmpleado = false;
    }
    // Lote A10: el empleado bloqueado o revocado solo ve Ventas, donde
    // está su pantalla («Terminal bloqueado» / «Tu acceso fue revocado»);
    // ni siquiera cobra abonos. Va ANTES de la rama de `ventas-abonos`:
    // esa rama deja pasar al empleado con sesión y nunca llegaría aquí.
    let sinAcceso = false;
    try {
      const emp = empleadoSiCargado();
      sinAcceso = emp.bloqueado || emp.revocado;
    } catch {
      sinAcceso = false;
    }
    if (hayEmpleado && sinAcceso && nombre !== 'ventas') {
      return { name: 'ventas' };
    }
    if (nombre === 'ventas-abonos') {
      if (hayEmpleado) return;
      return { name: config.cfg.modoEmpleado ? 'ventas' : 'fiados' };
    }
    if (
      esModoEmpleadoActivo(config.cfg.modoEmpleado, hayEmpleado) &&
      !rutaPermitidaEnModoEmpleado(nombre, { hayEmpleado })
    ) {
      return { name: 'ventas' };
    }
  } catch {
    // Pinia aún no lista: no bloquear la navegación inicial.
  }
  return undefined;
});

/**
 * Red de seguridad del bloqueo de scroll (bug 2026-12-06): si al cambiar
 * de sección el body quedó con un bloqueo residual (p. ej. el
 * `overflow: hidden` que restaura reka-ui al cerrar un diálogo), limpiarlo.
 * `actualizarScrollLock` solo limpia cuando no hay ningún modal abierto;
 * si lo hay, el bloqueo se mantiene.
 */
router.afterEach((to) => {
  try {
    const ui = useUIStore();
    // Navegación (oleada 1): cada llegada a una sección de primer nivel
    // se apila para el botón atrás y se guarda con el día de hoy para
    // «abrir donde estabas». La llegada que provoca el propio atrás no
    // se re-apila (lo suprime el UI store una vez). El guardado espera
    // a que App aplique la navegación de arranque (P2-4): la primera
    // llegada en frío es el redirect a Inicio y pisaría la sección
    // guardada del mismo día antes de leerla.
    ui.registrarSeccion(to.name as string | undefined);
    guardarUltimaSeccionTrasArranque(to.name as string | undefined);
    ui.actualizarScrollLock();
  } catch {
    // Best-effort: la navegación no depende del bloqueo de scroll.
  }
  // W5 (2026-12-09, §11): al cambiar de pantalla no queda ningún toast
  // viejo visible (un error se quedaba en varias pantallas tras el fallo).
  try {
    dismissToasts();
  } catch {
    // Best-effort: la navegación no depende de los toasts.
  }
});

export default router;
