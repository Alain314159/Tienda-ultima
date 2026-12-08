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
import { db } from './db';
import { datosDeStores } from './stores/exportar';
import { useUIStore } from './stores/useUIStore';

// Logger: captura console, errores globales y eventos
Log.init().catch((e) => console.warn('Log init fallo:', e));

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
  // y el plugin de LiveUpdate no pesen en el arranque web. En nativo se
  // llama igual de pronto: el import es local y `marcarAppLista` tiene
  // 10 s de margen (readyTimeout) antes del rollback automático, y traga
  // sus propios errores, así que un fallo del import no bloquea nada.
  void import('./sync/ota')
    .then(({ marcarAppLista, comprobarEnSegundoPlano }) => {
      marcarAppLista();
      // O2: comprobar en segundo plano si hay actualización. No bloquea
      // el arranque; con WiFi descarga sola, con datos solo la deja
      // marcada (la UI pregunta, lote O3).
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
    const ui = useUIStore();
    // Prioridad: cobro > recibo > ajustes > mas > retiro > aporte > confirm > prompt >
    // share > busqueda > backup > status > umbrales > cuenta > sync > navegar a inicio
    if (ui.cobroAbierto) {
      // P1-C: con algo tecleado (recibido/billetes) pide confirmación
      // antes de descartar; sin nada, cierra directo como antes.
      ui.cerrarCobro();
      return;
    }
    if (ui.reciboAbierto) {
      ui.reciboAbierto = false;
      return;
    }
    if (ui.ajustesAbierto) {
      // Dentro de Ajustes, atrás primero cierra el desplegable
      // «Cuándo avisarme» y luego vuelve al menú de secciones; solo
      // con el menú a la vista cierra Ajustes.
      if (ui.umbralesAbierto) {
        ui.umbralesAbierto = false;
        return;
      }
      if (ui.ajustesSeccion) {
        ui.ajustesSeccion = null;
        return;
      }
      ui.ajustesAbierto = false;
      return;
    }
    if (ui.masAbierto) {
      ui.masAbierto = false;
      return;
    }
    if (ui.retiroAbierto) {
      ui.retiroAbierto = false;
      return;
    }
    if (ui.aporteAbierto) {
      ui.aporteAbierto = false;
      return;
    }
    if (ui.confirm.activo) {
      ui.confirm.activo = false;
      return;
    }
    if (ui.prompt.activo) {
      ui.prompt.activo = false;
      return;
    }
    if (ui.shareSheetAbierto) {
      ui.shareSheetAbierto = false;
      return;
    }
    if (ui.busquedaGlobalAbierta) {
      ui.busquedaGlobalAbierta = false;
      return;
    }
    if (ui.backupPanelAbierto) {
      ui.backupPanelAbierto = false;
      return;
    }
    if (ui.statusPanelAbierto) {
      ui.statusPanelAbierto = false;
      return;
    }
    // P1-C: «Cuándo avisarme» estaba en hayModalAbierto (bloquea el
    // scroll) pero no en esta cadena: atrás saltaba al dashboard o
    // minimizaba con el panel abierto.
    if (ui.umbralesAbierto) {
      ui.umbralesAbierto = false;
      return;
    }
    // 5.4: «Nube y cuenta» y «Compartir por WiFi» también se cierran con
    // atrás (antes saltaban al dashboard o minimizaban la app). Viven en
    // el store desde esta oleada para que este listener pueda verlos.
    if (ui.cuentaAbierta) {
      ui.cuentaAbierta = false;
      return;
    }
    if (ui.syncAbierto) {
      ui.syncAbierto = false;
      return;
    }
    const ruta = router.currentRoute.value.name;
    if (ruta && ruta !== 'dashboard') {
      router.push({ name: 'dashboard' });
      return;
    }
    CapApp.minimizeApp();
  });
}

// ============================================================
// AUTOSAVE
// ============================================================
setTimeout(async () => {
  try {
    await Autosave.init({ getData: datosDeStores });
    await Autosave.verificarAlArrancar();
    (db as unknown as { on: (ev: string, cb: (changes: { type: number }[]) => void) => void }).on(
      'changes',
      (changes) => {
        const hayEscritura = changes.some((ch) => ch.type === 1 || ch.type === 2 || ch.type === 3);
        if (hayEscritura) Autosave.notificarOperacion();
      }
    );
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
