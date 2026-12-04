import { createRouter, createWebHashHistory } from 'vue-router';
import { useConfigStore } from '../stores/useConfigStore';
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
  { path: '/productos', name: 'productos', component: () => import('../views/ProductosView.vue') },
  { path: '/inventario', name: 'inventario', component: () => import('../views/InventarioView.vue') },
  { path: '/socios', name: 'socios', component: () => import('../views/SociosView.vue') },
  { path: '/gastos', name: 'gastos', component: () => import('../views/GastosView.vue') },
  { path: '/fiados', name: 'fiados', component: () => import('../views/FiadosView.vue') },
  { path: '/reportes', name: 'reportes', component: () => import('../views/ReportesView.vue') },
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
 * sección (Dashboard, Compras, Inventario, Reportes, Socios, Gastos,
 * Productos, Fiados) se desvía a Ventas. Es el respaldo del bloqueo visual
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

export default router;
