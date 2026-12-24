import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import router from './router/index';
import AppIcon from './components/AppIcon.vue';
import './styles.css';
import { Capacitor } from '@capacitor/core';
import { esNativo } from './services/platform';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { SplashScreen } from '@capacitor/splash-screen';
import { Autosave } from './services/autosave';
import { Log } from './services/logger';
import { seguimiento } from './db';
import { datosDeStores } from './stores/exportar';
import { useUIStore } from './stores/useUIStore';
import { registrarAtajosAndroid } from './services/atajosAndroid';
import { version as versionApp } from '../package.json';
import { sistemaOscuroActual } from './utils/tema';

// Logger: captura console, errores globales y eventos
Log.init().catch((e) => console.warn('Log init fallo:', e));

// Tema antes del primer pintado: la preferencia por defecto es
// Automático, así que el documento nace con el tema del sistema y no
// hay destello claro en un teléfono en oscuro. Al cargar la config,
// App.vue reaplica el tema efectivo (si la preferencia era fija,
// manda ella).
try {
  document.documentElement.setAttribute('data-theme', sistemaOscuroActual() ? 'dark' : 'light');
} catch {
  // Sin documento accesible: App.vue lo aplica al montar igual.
}

// Crear instancia de Pinia
const pinia = createPinia();

const app = createApp(App);

app.use(pinia);
app.use(router);
app.component('Icon', AppIcon);

app.config.errorHandler = (err, instance, info) => {
  console.error('Vue Error:', err, info);
  try {
    if (window.Log) window.Log.evento('vue-error', { message: err instanceof Error ? err.message : String(err), info });
  } catch (e) {
    // El registro en Log falló (el logger es el que está roto): dejar
    // constancia por consola sin reintentar Log (bucle).
    console.warn('vue-error: Log.evento falló', e);
  }
};

const vm = app.mount('#app');
// Depuración en `window` SOLO en desarrollo (1.11): en producción la
// instancia de la app, el logger y la base de datos no se exponen.
// `window.db` lo pone db.ts al importar; aquí se retira en producción
// (el cambio de origen en db.ts queda para otro trabajador).
if (import.meta.env.DEV) {
  window.__app = vm;
  window.Log = Log;
} else {
  const w = window as unknown as Record<string, unknown>;
  delete w.db;
  delete w.__app;
  delete w.Log;
}
setTimeout(() => {
  try {
    Log.evento('app-boot', {
      plataforma: Capacitor.getPlatform(),
      nativo: esNativo(),
      userAgent: navigator.userAgent.slice(0, 80),
    });
  } catch (e) {
    // Arranque: si el evento de boot no se pudo registrar, que quede rastro.
    console.warn('app-boot: Log.evento falló', e);
  }
}, 500);

// ============================================================
// CAPACITOR: inicializacion nativa (solo en APK)
// Botón back usando el store de UI (sin acoplarse a App.vue)
// ============================================================
if (esNativo()) {
  // OTA (lotes O1/O2): `sync/ota.ts` solo se usa en el APK — en web es
  // código muerto — así que se importa dinámico (REND-96) para que fflate
  // y el plugin de LiveUpdate no pesen en el arranque web.
  // Pieza 14 (frente 33, A2): ya no se confirma el bundle tras montar.
  // `confirmarBundleCuandoSirva` espera el arranque útil + el chunk de
  // Ventas (tope interno 7 s; readyTimeout nativo 10 s) y solo entonces
  // llama a `ready()`; un fallo definido no confirma y el plugin
  // revierte. La comprobación en segundo plano arranca tras la
  // decisión, para no competir por CPU/red con el arranque.
  void import('./sync/ota')
    .then(async ({ confirmarBundleCuandoSirva, comprobarEnSegundoPlano, registrarVersionAlArrancar }) => {
      // La precarga de Ventas se inyecta desde aquí: `sync/ota.ts` no
      // importa vistas (cerraba un ciclo stores -> ota -> vista ->
      // stores). Es el mismo import dinámico del router: mismo chunk.
      await confirmarBundleCuandoSirva({ precargarVentas: () => import('./views/VentasView.vue') });
      // Aviso «Actualizado a la versión X» una sola vez (añadido
      // oleada 2): se registra tras confirmar el bundle, para no
      // anunciar una actualización que luego revierte.
      await registrarVersionAlArrancar(versionApp).catch(() => null);
      comprobarEnSegundoPlano();
    })
    .catch(() => {});

  // Best-effort (P2-B, 4.6): si el estilo de la barra o el splash fallan,
  // la app sigue funcionando; no hay nada que recuperar ni que avisar.
  StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
  StatusBar.setBackgroundColor({ color: '#15803d' }).catch(() => {});
  StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});

  SplashScreen.hide().catch(() => {});

  CapApp.addListener('backButton', () => {
    // La cadena de prioridad vive en el UI store (manejarBotonAtras,
    // con tests): aquí solo se navega o minimiza según el resultado.
    // Incluye los diálogos locales de vista (formulario de producto,
    // hoja Editar/Archivar, modal de abono, escáner) y la ficha de
    // cliente, que vuelve a la lista de clientes.
    const destino = useUIStore().manejarBotonAtras(router.currentRoute.value.name as string | undefined);
    if (destino === 'minimizar') CapApp.minimizeApp();
    else if (destino !== 'cerrado') void router.replace({ name: destino });
  });

  // Atajos del icono (oleada 7.11, zona E): «Vender», «Cobrar fiado»
  // y «Arqueo» llegan como tiendapro://ir/<seccion> (shortcuts.xml).
  // Solo navegan, con lista blanca en services/atajosAndroid; el
  // regreso de Google (tiendapro://auth) lo sigue atendiendo nube.ts.
  void registrarAtajosAndroid((ruta) => {
    void router.replace({ name: ruta }).catch((e: unknown) => {
      console.warn('atajos: no se pudo abrir la sección del atajo', ruta, e);
    });
  }).catch((e: unknown) => {
    console.warn('atajos: no se pudieron registrar los atajos del icono', e);
  });
}

// ============================================================
// AUTOSAVE
// ============================================================
// El contador «cada 10 operaciones» se alimenta de los ganchos de
// escritura que ya existen (seguimiento de cambios): una notificación
// por fila escrita en una tabla sincronizable. Antes esto se suscribía
// a `db.on('changes')`, evento del addon dexie-observable que NO está
// instalado: la suscripción lanzaba, el catch lo tragaba y el contador
// nunca se movía en producción (solo guardaba al arrancar y al salir).
// La suscripción es inmediata (no espera al init diferido): las
// escrituras de los primeros 1,5 s también cuentan, y si el contador
// llega a 10 antes del init, el guardado se completa en cuanto init
// deja `getData` listo y llega la siguiente escritura.
seguimiento.suscribirEscrituras(() => Autosave.notificarOperacion());
setTimeout(async () => {
  try {
    await Autosave.init({ getData: datosDeStores });
    await Autosave.verificarAlArrancar();
  } catch (e) {
    console.warn('[Autosave] init fallo:', e);
  }
}, 1500);

// ============================================================
// SERVICE WORKER (PWA): solo en web
// ============================================================
// REND-96: el registro del SW se difiere a después de `load` (y a un
// momento idle): registrarlo durante la carga inicial hace que el SW se
// instale y descargue el precache (~2,2 MB) compitiendo por red con el
// primer pintado. El offline no se pierde: el SW se instala igual
// segundos después, y el ya instalado sigue dando offline.
function registrarSW(): void {
  import('virtual:pwa-register')
    .then(({ registerSW }) => {
      registerSW({
        immediate: true,
        onNeedRefresh() {
          window.dispatchEvent(new CustomEvent('pwa:update'));
        },
        onOfflineReady() {
          console.log('✅ PWA lista para uso offline');
        },
        onRegisteredSW(url: string, reg: ServiceWorkerRegistration | undefined) {
          // El update horario es best-effort: si falla, el SW instalado
          // sigue dando offline; solo queda constancia en Log (H-P3: el
          // aviso persistente es solo para el FALLO DE REGISTRO, que sí
          // deja sin offline).
          if (reg)
            setInterval(
              () =>
                reg.update().catch((e) => {
                  Log.warn('SW: actualización periódica falló (el offline sigue con el SW instalado)', e);
                }),
              60 * 60 * 1000
            );
        },
        onRegisterError(err: unknown) {
          // H-P3: antes solo `console.error` y el usuario no se enteraba
          // de que no hay offline — justo el caso crítico en Cuba. Aviso
          // persistente en App.vue (evento `pwa:sw-error`) + Log.
          Log.error('SW: registro falló (modo sin conexión no disponible)', err);
          window.dispatchEvent(new CustomEvent('pwa:sw-error'));
        },
      });
    })
    .catch((err) => {
      // Sin `virtual:pwa-register` no hay SW: mismo aviso que onRegisterError.
      Log.error('SW: registro falló (modo sin conexión no disponible)', err);
      window.dispatchEvent(new CustomEvent('pwa:sw-error'));
    });
}

if (!esNativo() && 'serviceWorker' in navigator) {
  const aplazarRegistroSW = () => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => registrarSW(), { timeout: 5000 });
    } else {
      window.setTimeout(registrarSW, 2000);
    }
  };
  if (document.readyState === 'complete') aplazarRegistroSW();
  else window.addEventListener('load', aplazarRegistroSW, { once: true });
}
