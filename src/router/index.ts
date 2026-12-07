import { createRouter, createWebHashHistory } from 'vue-router';
import { useConfigStore } from '../stores/useConfigStore';
import { useUIStore } from '../stores/useUIStore';
import { rutaPermitidaEnModoEmpleado } from '../services/modoEmpleado';

/**
 * Rutas de la app.
 * Hash history: compatible con PWA y Capacitor (APK) sin config de servidor.
 * Lazy loading: cada vista se carga solo cuando se visita.
 */
const routes = [
  { path: '/', redirect: '/dashboard' },
  { path: '/dashboard', name: 'dashboard', component: () => import('../views/DashboardView.vue') },
  { path: '/ventas', name: 'ventas', component: () => import('../views/VentasView.vue') },
  { path: '/compras', name: 'compras', component: () => import('../views/ComprasView.vue') },
  { path: '/inventario', name: 'inventario', component: () => import('../views/InventarioView.vue') },
  { path: '/caja', name: 'caja', component: () => import('../views/CajaView.vue') },
  // HITO 3: /socios redirige a /caja (la sección se renombró).
  { path: '/socios', redirect: '/caja' },
  { path: '/turnos-empleados', name: 'turnos-empleados', component: () => import('../views/TurnosEmpleadosView.vue') },
  { path: '/fiados', name: 'fiados', component: () => import('../views/FiadosView.vue') },
  { path: '/clientes', name: 'clientes', component: () => import('../views/ClientesView.vue') },
  { path: '/clientes/:id', name: 'clientes-detalle', component: () => import('../views/ClientesView.vue') },
  { path: '/resumenes', name: 'resumenes', component: () => import('../views/ResumenesView.vue') },
  { path: '/:pathMatch(.*)*', redirect: '/dashboard' },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior() {
    return { top: 0 };
  },
});

/**
 * Modo empleado: solo se puede vender. Cualquier navegación a otra
 * sección (Dashboard, Compras, Inventario, Caja, Turnos y empleados,
 * Resúmenes, Fiados, Clientes) se desvía a Ventas. Es el respaldo del bloqueo visual
 * (BottomNav y header ocultan el resto): aunque se llegue por un enlace
 * profundo, un gesto o la búsqueda global, la ruta no se abre.
 * El try/catch cubre el arranque sin Pinia activa: sin config, no bloquea.
 */
router.beforeEach((to) => {
  try {
    if (useConfigStore().cfg.modoEmpleado && !rutaPermitidaEnModoEmpleado(String(to.name))) {
      return { name: 'ventas' };
    }
  } catch {
    // Pinia aún no lista: no bloquear la navegación inicial.
  }
});

/**
 * Red de seguridad del bloqueo de scroll (bug 2026-12-06): si al cambiar
 * de sección el body quedó con un bloqueo residual (p. ej. el
 * `overflow: hidden` que restaura reka-ui al cerrar un diálogo), limpiarlo.
 * `actualizarScrollLock` solo limpia cuando no hay ningún modal abierto;
 * si lo hay, el bloqueo se mantiene.
 */
router.afterEach(() => {
  try {
    useUIStore().actualizarScrollLock();
  } catch {
    // Best-effort: la navegación no depende del bloqueo de scroll.
  }
});

export default router;
