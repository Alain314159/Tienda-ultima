/**
 * Seguimiento de cambios sobre Dexie.
 *
 * Registra en la tabla `cambios` cada alta, modificación y borrado de las
 * tablas sincronizables, sin tocar los stores. Los ganchos de Dexie corren
 * dentro de la misma transacción que la escritura, pero la entrada solo
 * puede escribirse en esa misma transacción si `cambios` está en su
 * alcance: IndexedDB no deja abrir un almacén fuera del alcance con el
 * que se creó la transacción. Por eso TODA escritura de negocio va en una
 * transacción que incluye `cambios` (el helper `P()` lo hace solo para las
 * tablas que viajan; las transacciones explícitas lo llevan en su alcance):
 * la entrada nace atómica con la fila — si la escritura se deshace, se
 * deshace también su entrada, y si la entrada falla (p. ej. cuota), la
 * escritura se deshace con ella en vez de quedar guardada sin registrar.
 *
 * Un borrado deja una lápida (`tipo: 'delete'`): sin ella el otro
 * dispositivo nunca se enteraría y la fila resucitaría al sincronizar.
 *
 * Último recurso: una escritura que llegue con `cambios` fuera de alcance
 * (código futuro, consola) registra su entrada en una transacción aparte
 * (`rescates`, contado en `Seguimiento.rescates`); si también esa falla,
 * solo queda el error en el log y la fila huérfana la recupera el
 * reconciliador de arranque (`sync/reconciliador.ts`). El camino feliz de
 * la app nunca depende de ese rescate.
 *
 * Marca lógica: `ahora()` devuelve siempre «hora del reloj» o «última marca
 * vista + 1», el mayor de los dos. Así un teléfono con el reloj atrasado no
 * pierde todos los conflictos contra otro adelantado, y dos cambios en el
 * mismo milisegundo no comparten marca. El jefe corrige además el reloj
 * local con su latido (`corregirReloj`, lote A8): el desfase se suma a la
 * hora del reloj antes de compararla.
 *
 * Siembra al arrancar (robustez 2026-12-23): el reloj NO nace en 0. Cada
 * marca propia se guarda en localStorage (síncrono, como el id de
 * dispositivo) y al instalar se lee de ahí; además se siembra desde el
 * mayor `ts` ya guardado en `cambios` (instalaciones anteriores a esta
 * siembra, o localStorage borrado). Sin esto, tras un reinicio con el
 * reloj del teléfono atrasado (o corregido hacia atrás), una edición
 * nueva nacía con marca menor que la propia anterior y perdía contra
 * ella al sincronizar. Compatible OTA: el formato de marca no cambia
 * (sigue siendo un timestamp ms), solo deja de retroceder entre sesiones.
 */
import Dexie, { type Table, type Transaction } from 'dexie';
import { genId } from '../utils/id';
import { TABLAS_SINCRONIZABLES } from './tipos';
import type { Cambio, TipoCambio } from './tipos';
import { Log } from '../services/logger';

const CLAVE_DISPOSITIVO = 'tp_dispositivo';
/** Última marca propia, por base (ver siembra en la cabecera). */
const CLAVE_RELOJ = 'tp_reloj_sync:';
/** Tope de cordura de una marca sembrada: más allá es corrupción, no reloj. */
const TS_MAXIMO_SIEMBRA = Date.UTC(2100, 0, 1);

function marcaValida(ts: unknown): ts is number {
  return typeof ts === 'number' && Number.isFinite(ts) && ts > 0 && ts <= TS_MAXIMO_SIEMBRA;
}

/**
 * Identificador estable del dispositivo. Se guarda en localStorage porque los
 * ganchos lo necesitan de forma síncrona; IndexedDB solo responde con promesas.
 */
function leerDispositivo(): string {
  try {
    const guardado = localStorage.getItem(CLAVE_DISPOSITIVO);
    if (guardado) return guardado;
    const nuevo = genId('dev');
    localStorage.setItem(CLAVE_DISPOSITIVO, nuevo);
    return nuevo;
  } catch {
    return genId('dev');
  }
}

export interface Seguimiento {
  /** Identificador estable de este dispositivo (decide los empates). */
  readonly idDispositivo: string;
  /**
   * Veces que el registro de un cambio cayó al rescate aparte (transacción
   * separada) porque `cambios` no estaba en el alcance de la escritura.
   * En el camino feliz de la app es 0: toda escritura de negocio incluye
   * `cambios` en su transacción. Si crece, hay un alcance sin actualizar.
   */
  readonly rescates: number;
  /** Marca lógica para un cambio nuevo: estrictamente creciente. */
  ahora(): number;
  /**
   * Siembra del reloj desde el mayor `ts` guardado en `cambios`
   * (asíncrona: IndexedDB). La siembra síncrona de localStorage ya
   * cubre el arranque normal; esta cubre la primera vez tras
   * actualizar. Nunca rechaza.
   */
  readonly sembrado: Promise<void>;
  /** Da a conocer una marca remota para que la siguiente marca local la supere. */
  ver(ts: number): void;
  /**
   * Corrección del reloj local por el latido del jefe (lote A8, diseño
   * §3.6): el jefe emite su hora en cada latido y cada teléfono corrige
   * sus marcas con el desfase. Sin NTP ni internet. El desfase se ignora
   * si es menor de 1 s y se limita a ±24 h; 0 resetea el desfase. Vive
   * solo en la sesión.
   */
  corregirReloj(desfaseMs: number): void;
  /** Ejecuta `fn` sin registrar cambios (se aplican filas que ya vienen de otro sitio). */
  sinRegistrar<T>(fn: () => Promise<T>): Promise<T>;
  /**
   * Suscribe un oyente a las escrituras de negocio: se llama una vez por
   * fila creada/modificada/borrada en una tabla sincronizable, dentro del
   * gancho de Dexie (antes de que la transacción confirme: si la
   * transacción se deshace, el aviso ya salió; para contar operaciones
   * eso solo adelanta el próximo respaldo, no lo retrasa). También avisa
   * de las filas aplicadas de otro sitio (`sinRegistrar`): el dato local
   * cambió igual y la copia local debe enterarse. Devuelve la función
   * para desuscribir. Lo usa el autosave («cada 10 operaciones»): antes
   * se suscribía a `db.on('changes')`, evento del addon dexie-observable
   * que no está instalado, y el contador nunca se movía en producción.
   * Un oyente que lanza no rompe la escritura: se registra y se sigue.
   */
  suscribirEscrituras(cb: () => void): () => void;
  /** Última entrada (propia o aplicada) de una fila, si existe. */
  ultima(tabla: string, registroId: string): Promise<Cambio | undefined>;
  /** Últimas entradas de varias filas de la misma tabla, en una sola consulta. */
  ultimas(tabla: string, registroIds: string[]): Promise<Map<string, Cambio>>;
  /** Quita entradas obsoletas dejando la última de cada fila. Devuelve cuántas quitó. */
  compactar(hasta: number): Promise<number>;
}

/** Una instancia por base de datos: instalar dos veces no duplica los ganchos. */
const INSTALADOS = new WeakMap<Dexie, Seguimiento>();

export function instalarSeguimiento(db: Dexie, opciones: { dispositivo?: string } = {}): Seguimiento {
  const previa = INSTALADOS.get(db);
  if (previa) return previa;

  const idDispositivo = opciones.dispositivo ?? leerDispositivo();
  const cambios = (): Table<Cambio, number> => db.table<Cambio, number>('cambios');
  const claveReloj = CLAVE_RELOJ + db.name;
  // Siembra síncrona: la última marca propia de la sesión anterior.
  // Sin tope «no futuro»: si el reloj estuvo adelantado y se corrigió
  // hacia atrás, la marca nueva tiene que seguir superando a la propia
  // anterior o pierde contra ella al sincronizar.
  let reloj = 0;
  try {
    const guardada = Number(localStorage.getItem(claveReloj));
    if (marcaValida(guardada)) reloj = guardada;
  } catch {
    // Sin localStorage se siembra solo desde `cambios` (abajo).
  }
  // > 0 mientras se aplican filas remotas: esos escritos no deben volver a propagarse.
  let saltando = 0;
  // Rescates aparte usados desde que se instaló el seguimiento (ver registrar).
  let rescates = 0;
  // Oyentes de escrituras (autosave): ver `suscribirEscrituras`.
  const oyentesEscritura = new Set<() => void>();

  /**
   * Desfase del reloj local respecto al del jefe (ms), fijado por
   * `corregirReloj` con cada latido del jefe (lote A8, diseño §3.6).
   * Solo vive en la sesión: al reabrir la app vuelve a 0 y el primer
   * latido lo corrige. `ahora()` lo suma a `Date.now()` para que las
   * marcas locales no queden sistemáticamente por detrás de las del jefe
   * cuando el reloj del teléfono está atrasado.
   */
  let desfase = 0;

  function ahora(): number {
    reloj = Math.max(Date.now() + desfase, reloj + 1);
    // Persistir cada marca propia: es la siembra síncrona del próximo
    // arranque. Un fallo de localStorage no puede tumbar la escritura
    // de negocio que pidió la marca (queda la siembra desde cambios).
    try {
      localStorage.setItem(claveReloj, String(reloj));
    } catch {
      // best-effort
    }
    return reloj;
  }

  function ver(ts: number): void {
    if (ts > reloj) reloj = ts;
  }

  function corregirReloj(desfaseMs: number): void {
    if (!Number.isFinite(desfaseMs)) return;
    // 0 es «sin desfase»: resetea (los relojes coinciden).
    if (desfaseMs === 0) {
      desfase = 0;
      return;
    }
    // Menos de 1 s es ruido (latencia del latido): no tocar nada.
    if (Math.abs(desfaseMs) < 1000) return;
    const LIMITE = 24 * 60 * 60 * 1000;
    desfase = Math.max(-LIMITE, Math.min(LIMITE, Math.round(desfaseMs)));
  }

  // Siembra asíncrona desde el mayor `ts` ya guardado en `cambios`:
  // cubre instalaciones anteriores a la siembra en localStorage (y un
  // localStorage borrado con la base intacta). Arranca al instalar,
  // antes de que la UI pueda escribir; `ver` solo sube el reloj.
  const sembrado: Promise<void> = (async () => {
    try {
      const ultima = await cambios().orderBy('ts').last();
      if (ultima && marcaValida(ultima.ts)) ver(ultima.ts);
    } catch (e) {
      Log.warn('sync: no se pudo sembrar el reloj desde cambios', e);
    }
  })();

  function registrar(trans: Transaction, tabla: string, registroId: string, tipo: TipoCambio): void {
    // Aviso a los oyentes ANTES del corte de `saltando`: aplicar filas de
    // otro teléfono también cambia el dato local y la copia local debe
    // contar esas escrituras. El aviso va protegido: un oyente roto no
    // puede tumbar la escritura de negocio que lo disparó.
    for (const cb of oyentesEscritura) {
      try {
        cb();
      } catch (e) {
        Log.warn('sync: un oyente de escrituras falló', e);
      }
    }
    if (saltando > 0) return;
    const entrada: Cambio = { tabla, registroId, tipo, ts: ahora(), dispositivo: idDispositivo, propagar: 1 };

    // La entrada va en la misma transacción de IndexedDB que la escritura: si la
    // escritura se deshace, se deshace también su entrada. Se escribe directo en
    // el almacén (sin pasar por Table) porque el gancho no admite abrir tablas
    // fuera del alcance de la transacción.
    const aparte = (): void => {
      // Último recurso, fuera de la transacción en curso y sin esperarla: la
      // nueva espera a que termine la otra, así que ninguna bloquea a la otra.
      // Solo llega aquí una escritura con `cambios` fuera de alcance; el
      // camino feliz de la app no pasa por aquí (ver cabecera del archivo).
      rescates++;
      try {
        Dexie.ignoreTransaction(() => db.transaction('rw', ['cambios'], () => cambios().add(entrada))).catch(
          (e: unknown) => {
            Log.error('sync: no se pudo registrar el cambio', e);
          }
        );
      } catch (e) {
        Log.error('sync: no se pudo registrar el cambio', e);
      }
    };

    if (!trans.idbtrans) {
      aparte();
      return;
    }
    try {
      // Sin preventDefault ni rescate: si la entrada falla (p. ej. cuota),
      // el error aborta la transacción y la escritura se deshace con ella.
      // Una venta guardada sin entrada no vuelve a subirse nunca; una venta
      // deshecha se puede reintentar. El fallo se propaga a quien llamó.
      trans.idbtrans.objectStore('cambios').add(entrada);
    } catch (e) {
      // NotFoundError = `cambios` fuera del alcance de esta transacción:
      // último recurso aparte. Cualquier otro fallo (cuota, transacción
      // inactiva) se propaga y deshace la escritura: tragarlo dejaría la
      // fila guardada como «sincronizada» sin entrada que la suba.
      if (e instanceof DOMException && e.name === 'NotFoundError') aparte();
      else throw e;
    }
  }

  for (const tabla of TABLAS_SINCRONIZABLES) {
    const t = db.table(tabla);
    // Orden de los argumentos de Dexie: creating(clave, objeto, trans).
    t.hook('creating', (primKey: unknown, _obj: unknown, trans: Transaction) => {
      registrar(trans, tabla, String(primKey), 'put');
    });
    t.hook('updating', (_modificaciones: unknown, primKey: unknown, _obj: unknown, trans: Transaction) => {
      registrar(trans, tabla, String(primKey), 'put');
    });
    t.hook('deleting', (primKey: unknown, _obj: unknown, trans: Transaction) => {
      registrar(trans, tabla, String(primKey), 'delete');
    });
  }

  const seg: Seguimiento = {
    idDispositivo,
    get rescates() {
      return rescates;
    },
    ahora,
    sembrado,
    ver,
    corregirReloj,
    async sinRegistrar<T>(fn: () => Promise<T>): Promise<T> {
      saltando++;
      try {
        return await fn();
      } finally {
        saltando--;
      }
    },
    suscribirEscrituras(cb: () => void): () => void {
      oyentesEscritura.add(cb);
      return () => {
        oyentesEscritura.delete(cb);
      };
    },
    async ultima(tabla: string, registroId: string): Promise<Cambio | undefined> {
      return cambios().where('[tabla+registroId]').equals([tabla, registroId]).last();
    },
    async ultimas(tabla: string, registroIds: string[]): Promise<Map<string, Cambio>> {
      const mapa = new Map<string, Cambio>();
      if (!registroIds.length) return mapa;
      const unicos = [...new Set(registroIds)];
      const filas = await cambios()
        .where('[tabla+registroId]')
        .anyOf(unicos.map((id) => [tabla, id]))
        .toArray();
      for (const e of filas) {
        const anterior = mapa.get(e.registroId);
        if (!anterior || (e.id ?? 0) > (anterior.id ?? 0)) mapa.set(e.registroId, e);
      }
      return mapa;
    },
    async compactar(hasta: number): Promise<number> {
      const viejas = await cambios().where('id').below(hasta).toArray();
      const ultimaPorFila = new Map<string, number>();
      for (const e of viejas) {
        const k = e.tabla + '\u0000' + e.registroId;
        const anterior = ultimaPorFila.get(k);
        if (anterior === undefined || (e.id ?? 0) > anterior) ultimaPorFila.set(k, e.id ?? 0);
      }
      const sobran = viejas
        .filter((e) => ultimaPorFila.get(e.tabla + '\u0000' + e.registroId) !== e.id)
        .map((e) => e.id as number);
      await cambios().bulkDelete(sobran);
      return sobran.length;
    },
  };

  INSTALADOS.set(db, seg);
  return seg;
}
