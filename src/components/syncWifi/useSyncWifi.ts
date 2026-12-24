/**
 * Lógica de SyncWifi (oleada 4: extraída del componente, sin cambio
 * de comportamiento): fases, sala WebRTC, código de 6 dígitos con
 * encuentro cifrado, QR y canal persistente. El componente queda como
 * plantilla + cableado de props/emit.
 */
import { ref, watch, onBeforeUnmount } from 'vue';
import { db, seguimiento } from '../../db';
import { recargarTrasSync } from '../../stores/recarga';
import { useNubeStore } from '../../stores/useNubeStore';
import { useRedTiendaStore } from '../../stores/useRedTiendaStore';
import { toastMsg } from '../../utils/toast';
import { TOAST } from '../../constants';
import { esCodigoEnlace, limpiarCodigo } from '../../sync/codigo';
import { sincronizarPorCanal } from '../../sync/enlace';
import { esErrorSyncTienda } from '../../sync/tiendaSync';
import { canalEncuentroWifi, canalSenalWifi } from '../../sync/nube';
import { fallosAuth, fijarFallosAuth, limpiarFallosAuth, vidaSalaMs } from '../../sync/fallosAuth';
import {
  aceptarOferta,
  aceptarRespuesta,
  anunciarSala,
  buscarIdSala,
  cerrarEnlace,
  crearOferta,
  esperarUnionPorSenal,
  unirseASala,
} from '../../sync/webrtc';
import type { Enlace, SenalWifi } from '../../sync/webrtc';
import type { ProgresoSync } from '../../sync/enlace';
import { useEscanerQr } from './useEscanerQr';
import { useDescartesSync } from './useDescartesSync';
import { CUENTAS_EMPLEADOS_ACTIVO } from '../../features';

export function useSyncWifi(props: { abierto?: boolean }, emit: (evento: 'cerrar') => void) {
  type Fase =
    | 'inicio'
    | 'creando'
    | 'sala'
    | 'codigo'
    | 'escaneando'
    | 'pegar'
    | 'emparejar'
    | 'unirse'
    | 'sincronizando'
    | 'listo'
    | 'error';

  const fase = ref<Fase>('inicio');
  const rol = ref<'creador' | 'union'>('creador');
  /**
   * Variante «emparejar como empleado» (Lote A5): el teléfono que se une
   * es el del empleado y viene a recibir su acceso. No cambia el flujo
   * de sync, solo los textos y el final: al terminar se le dice que entre
   * con su usuario y su contraseña en «Nube y cuenta».
   */
  const modoEmpleado = ref(false);
  const codigoPropio = ref('');
  const textoVisible = ref(false);
  /** R8: «pegar / ver como texto» escondidos tras «¿Problemas para
   *  conectar?»: el último recurso no tiene que ocupar la pantalla
   *  siempre (antes eran 5 acciones a la vista en la fase 'sala'). */
  const problemasAbierto = ref(false);
  const pegado = ref('');
  const error = ref('');
  /** Código de emparejamiento (6 dígitos) que muestra el creador del enlace. */
  const codigoCreador = ref('');
  /** Código de emparejamiento que escribe quien se une. */
  const codigoEmparejamiento = ref('');
  /** Código (6 dígitos) que escribe quien se une: abre el encuentro y es el de emparejamiento. */
  const codigoSala = ref('');
  /** Quien se une por código: ya se unió por la sala, no hay QR que mostrar. */
  const unionPorCodigo = ref(false);
  /** Aviso no fatal en la sala del creador (p. ej. sin señalización: queda el QR). */
  const avisoSala = ref('');
  /** En la pantalla de error, además de empezar de nuevo se ofrece escanear el QR. */
  const accionError = ref<'' | 'escanear'>('');
  /** Código de oferta escaneado por quien se une, a la espera del emparejamiento. */
  const codigoOfertaEscaneado = ref('');
  /** La cámara no se pudo abrir: se ofrece pegar el código en su lugar. */
  const camaraFallida = ref(false);
  const progreso = ref<ProgresoSync>({ fase: 'conectando', enviadas: 0, porEnviar: 0, recibidas: 0, porRecibir: 0 });
  const resultado = ref({ enviado: 0, aplicados: 0, descartes: 0, avisos: [] as string[] });
  // C-M3 (lote r16): los descartes y su paginación viven en
  // useDescartesSync; el padre conserva fases y enlace WebRTC.
  /** La pausa de sync tras restaurar un respaldo también vale para WiFi (W-P2): se lee del store compartido. */
  const nube = useNubeStore();
  const {
    descartes,
    hayMasDescartes,
    invalidosDescartes,
    rechazadosServidorDescartes,
    fusionadosDescartes,
    cargarDescartes,
    cargarMasDescartes,
  } = useDescartesSync();
  const red = useRedTiendaStore();
  const video = ref<HTMLVideoElement | null>(null);
  const lienzo = ref<HTMLCanvasElement | null>(null);
  /** Instancia del QR visible (fases 'sala'/'codigo'): expone si se dibujó. */
  const qrCodigo = ref<{ codigoDibujado: boolean } | null>(null);

  let enlace: Enlace | null = null;
  /** Número de intento: lo que llegue de una sincronización ya abandonada se ignora. */
  let intento = 0;
  /** Cancela la espera de la sala (creador) o la unión por código. */
  let abortSala: AbortController | null = null;

  const { linterna, linternaDisponible, abrirCamara, detenerCamara, alternarLinterna } = useEscanerQr({
    video,
    lienzo,
    estaEscaneando: () => fase.value === 'escaneando',
    tipoEsperado: () => (rol.value === 'creador' ? 'respuesta' : 'oferta'),
    alDetectar: (codigo) => void alDetectar(codigo),
    alFalloCamara: (mensaje, e) => fallo(mensaje, e, true),
    // W-P4: el lector QR no cargó (primera vez sin internet): avisar y no
    // reintentar en silencio para siempre.
    alLectorNoDisponible: (mensaje) => fallo(mensaje, null),
  });

  /** Al abrir el panel se refresca si la sync está en pausa (W-P2). */
  watch(
    () => props.abierto,
    (abierto) => {
      if (abierto) void nube.cargarUltimaSync();
    }
  );

  /** R8: al cambiar de fase se pliega el «¿problemas?» (cada fase tiene sus propios recursos). */
  watch(fase, () => {
    problemasAbierto.value = false;
    textoVisible.value = false;
  });

  function reiniciar(): void {
    intento++;
    abortSala?.abort();
    abortSala = null;
    detenerCamara();
    cerrarEnlace(enlace);
    enlace = null;
    modoEmpleado.value = false;
    codigoPropio.value = '';
    textoVisible.value = false;
    pegado.value = '';
    codigoCreador.value = '';
    codigoEmparejamiento.value = '';
    codigoSala.value = '';
    unionPorCodigo.value = false;
    avisoSala.value = '';
    accionError.value = '';
    codigoOfertaEscaneado.value = '';
    error.value = '';
    progreso.value = { fase: 'conectando', enviadas: 0, porEnviar: 0, recibidas: 0, porRecibir: 0 };
    fase.value = 'inicio';
  }

  function cerrar(): void {
    reiniciar();
    emit('cerrar');
  }

  /** A-E3: reka-ui cierra con Escape/click fuera -> lo tratamos como cerrar. */
  function onOpenChange(open: boolean): void {
    if (!open) cerrar();
  }

  function fallo(mensaje: string, e: unknown, sinCamara = false, accion: '' | 'escanear' = ''): void {
    if (e) console.error('[sync-wifi]', e);
    detenerCamara();
    camaraFallida.value = sinCamara;
    accionError.value = accion;
    error.value = mensaje;
    fase.value = 'error';
  }

  async function iniciarCreador(): Promise<void> {
    reiniciar();
    rol.value = 'creador';
    fase.value = 'creando';
    try {
      enlace = await crearOferta();
      codigoCreador.value = enlace.codigoEmparejamiento;
      await mostrarCodigo(enlace.codigo, 'sala');
      void esperarSala();
    } catch (e) {
      fallo('No se pudo crear el enlace en este teléfono.', e);
    }
  }

  /**
   * El creador espera a que otro teléfono se una a la sala con el código.
   * Si la señalización falla (sin internet, Realtime no disponible…), no es
   * un error fatal: la sala sigue ahí y el otro teléfono puede unirse con el
   * QR. Si ya se conectó por QR mientras tanto, no se inicia otra sync.
   */
  async function esperarSala(): Promise<void> {
    const actual = intento;
    const enlaceActual = enlace;
    if (!enlaceActual) return;
    let senal: SenalWifi | null = null;
    let dejarDeAnunciar: (() => void) | null = null;
    try {
      // Oleada 1 punto 4: la sala se abre con su id largo y el código
      // solo anuncia ese id cifrado en el canal de encuentro.
      senal = await canalSenalWifi(enlaceActual.idSala);
      const encuentro = await canalEncuentroWifi(codigoCreador.value);
      dejarDeAnunciar = await anunciarSala(encuentro, codigoCreador.value, enlaceActual.idSala);
      if (actual !== intento) {
        dejarDeAnunciar();
        senal.cerrar();
        return;
      }
      abortSala = new AbortController();
      // W-P9: tras varios fallos la sala vive menos (2 min en vez de 5).
      await esperarUnionPorSenal(enlaceActual, senal, {
        abortar: abortSala.signal,
        esperaMs: vidaSalaMs(codigoCreador.value),
      }).finally(() => dejarDeAnunciar?.());
      if (actual !== intento || !enlace) return;
      if (fase.value === 'sincronizando' || fase.value === 'listo') return;
      await conectar();
    } catch (e) {
      if (actual !== intento) return;
      const mensaje = e instanceof Error ? e.message : '';
      if (mensaje === 'cancelado') return;
      if (fase.value !== 'sala') return;
      if (mensaje === 'sala-tiempo-agotado') {
        const minutos = Math.round(vidaSalaMs(codigoCreador.value) / 60000);
        avisoSala.value =
          'Pasaron ' +
          minutos +
          ' minutos sin que nadie se uniera con el código. El código QR de abajo sigue funcionando, o crea el enlace de nuevo para obtener otro código.';
        return;
      }
      avisoSala.value =
        'Sin conexión al servicio de señalización: el otro teléfono puede unirse escaneando el código QR de abajo.';
      console.warn('[sync-wifi] señalización no disponible', e);
    }
  }

  function iniciarUnion(): void {
    reiniciar();
    rol.value = 'union';
    codigoSala.value = '';
    fase.value = 'unirse';
  }

  /**
   * Variante «emparejar como empleado» (Lote A5): el mismo flujo de
   * unión, pero el teléfono viene a recibir su acceso. Al terminar, la
   * pantalla de «listo» le dice que entre con su usuario y contraseña.
   */
  function iniciarUnionEmpleado(): void {
    iniciarUnion();
    modoEmpleado.value = true;
  }

  /**
   * Quien se une con el código de 6 dígitos que muestra el creador. El
   * código abre el canal de encuentro (donde el id de sala viaja cifrado)
   * y es también el del handshake del canal: no hay que escribir otro.
   */
  async function conectarPorCodigo(): Promise<void> {
    const codigo = codigoSala.value.trim();
    if (!/^\d{6}$/.test(codigo)) {
      error.value = 'Escribe el código de 6 dígitos que muestra el otro teléfono.';
      fase.value = 'error';
      return;
    }
    const actual = intento;
    rol.value = 'union';
    unionPorCodigo.value = true;
    codigoEmparejamiento.value = codigo;
    fase.value = 'sincronizando';
    progreso.value = { fase: 'conectando', enviadas: 0, porEnviar: 0, recibidas: 0, porRecibir: 0 };
    let unido = false;
    try {
      // Oleada 1 punto 4: con el código se pide el anuncio cifrado del
      // id de sala en el canal de encuentro; la sala se abre con ese id.
      abortSala = new AbortController();
      const encuentro = await canalEncuentroWifi(codigo);
      const idSala = await buscarIdSala(encuentro, codigo, { abortar: abortSala.signal });
      const senal = await canalSenalWifi(idSala);
      if (actual !== intento) {
        senal.cerrar();
        return;
      }
      enlace = await unirseASala(senal, { abortar: abortSala.signal });
      unido = true;
      await conectar();
    } catch (e) {
      if (actual !== intento) return;
      // Si ya se había unido, el error viene de conectar(): ya mostró su
      // propio mensaje y no se pisa con uno genérico.
      if (unido) return;
      const mensaje = e instanceof Error ? e.message : '';
      if (mensaje === 'cancelado') return;
      fallo(
        mensaje === 'sala-no-encontrada'
          ? 'No hay ninguna sala con ese código. Revisa que el código esté bien escrito y que el otro teléfono ya haya creado el enlace. Si no tienes internet, escanea el código QR en su lugar.'
          : mensaje === 'senal-no-disponible'
            ? 'No se pudo conectar con el servicio de señalización. Revisa el internet y vuelve a intentarlo, o escanea el código QR.'
            : mensaje === 'codigo-invalido'
              ? 'La respuesta del otro teléfono no se pudo leer. Pídele que cree el enlace de nuevo.'
              : 'No se pudo conectar. Revisa que los dos teléfonos tengan internet y estén en la misma WiFi, y vuelve a intentarlo.',
        e,
        false,
        mensaje === 'sala-no-encontrada' || mensaje === 'senal-no-disponible' ? 'escanear' : ''
      );
    }
  }

  async function mostrarCodigo(codigo: string, destino: 'codigo' | 'sala' = 'codigo'): Promise<void> {
    codigoPropio.value = codigo;
    fase.value = destino;
    // El QR lo dibuja SyncQrCodigo al montar / al cambiar el código.
  }

  function iniciarCamara(): void {
    fase.value = 'escaneando';
    void abrirCamara();
  }

  async function alDetectar(codigo: string): Promise<void> {
    try {
      if (rol.value === 'creador') {
        if (!enlace) throw new Error('sin-enlace');
        await aceptarRespuesta(enlace, codigo);
        await conectar();
      } else {
        // Quien se une primero escribe el código de emparejamiento que
        // muestra el creador: sin él no se acepta el enlace (1.7).
        codigoOfertaEscaneado.value = codigo;
        codigoEmparejamiento.value = '';
        fase.value = 'emparejar';
      }
    } catch (e) {
      fallo(
        rol.value === 'creador'
          ? 'Ese no es el código de respuesta del otro teléfono.'
          : 'Ese código no es válido. Pide al otro teléfono que lo genere de nuevo.',
        e
      );
    }
  }

  /** Quien se une, tras escribir el código de emparejamiento del creador. */
  async function conectarUnion(): Promise<void> {
    const codigo = codigoEmparejamiento.value.trim();
    if (!/^\d{6}$/.test(codigo)) {
      error.value = 'Escribe el código de 6 dígitos que muestra el otro teléfono.';
      fase.value = 'error';
      return;
    }
    try {
      enlace = await aceptarOferta(codigoOfertaEscaneado.value);
      await mostrarCodigo(enlace.codigo);
      // La sincronización ya queda esperando: empieza cuando el otro teléfono
      // escanee este código, mientras aquí se sigue mostrando.
      void conectar();
    } catch (e) {
      fallo('Ese código no es válido. Pide al otro teléfono que lo genere de nuevo.', e);
    }
  }

  function abrirPegar(): void {
    detenerCamara();
    pegado.value = '';
    fase.value = 'pegar';
  }

  async function conectarPegado(): Promise<void> {
    const codigo = limpiarCodigo(pegado.value);
    if (!esCodigoEnlace(codigo)) {
      fallo('Ese código no está completo. Cópialo entero desde el otro teléfono.', null);
      return;
    }
    await alDetectar(codigo);
  }

  /** Reanuda la sync tras la pausa por restaurar un respaldo (W-P2: mismo botón que en nube). */
  async function reanudarSyncWifi(): Promise<void> {
    try {
      await nube.reanudarSyncFondo();
      toastMsg('Sincronización reanudada');
    } catch (e) {
      fallo('No se pudo reanudar la sincronización.', e);
    }
  }

  /**
   * Canal persistente (Lote A7): mantener el canal abierto con el otro
   * teléfono para que los cambios se pasen solos por WiFi, sin abrir este
   * panel en cada venta. Si no hay emparejamiento recordado (solo QR),
   * lo dice: hace falta volver a conectar con el código o el QR.
   */
  async function activarCanalPersistente(): Promise<void> {
    // La pausa tras restaurar vale también para el canal persistente:
    // activarlo pasaría lo restaurado al otro teléfono por WiFi.
    if (nube.syncPausada) {
      toastMsg(
        'La sincronización está en pausa desde que restauraste un respaldo. Reanúdala antes de sincronizar por WiFi.',
        TOAST.WARN
      );
      return;
    }
    const r = await red.iniciar();
    if (r === 'sin-equipo')
      toastMsg(
        CUENTAS_EMPLEADOS_ACTIVO ? 'Aún no hay empleados emparejados.' : 'Aún no hay otro teléfono emparejado.',
        TOAST.WARN
      );
    else if (r === 'en-pausa')
      toastMsg(
        'La sincronización está en pausa desde que restauraste un respaldo. Reanúdala antes de sincronizar por WiFi.',
        TOAST.WARN
      );
    else if (r === 'sin-emparejar') toastMsg('Falta emparejar con el otro teléfono (código o QR).', TOAST.WARN);
    else toastMsg('Canal persistente activo: los cambios se pasarán solos por WiFi.');
  }

  async function conectar(): Promise<void> {
    if (!enlace) return;
    // W-P2: la pausa tras restaurar un respaldo vale también para WiFi. Sin
    // este guarda, un sync WiFi justo después borraba los datos nuevos del
    // otro teléfono: lo restaurado gana los conflictos con `ts` fresco.
    if (nube.syncPausada) {
      toastMsg(
        'La sincronización está en pausa desde que restauraste un respaldo. Reanúdala antes de sincronizar por WiFi.',
        TOAST.WARN
      );
      return;
    }
    const actual = ++intento;
    // Quien se unió por QR sigue mostrando su código hasta que el otro lo
    // escanee; quien se unió por código y el creador ven el progreso.
    const creador = rol.value === 'creador';
    if (creador || unionPorCodigo.value) fase.value = 'sincronizando';
    try {
      const r = await sincronizarPorCanal({ db, seg: seguimiento }, enlace.canal, {
        // El que se unió se queda esperando a que el otro teléfono escanee su código.
        esperaConexionMs: 300_000,
        // Autenticación de emparejamiento (1.7): el creador verifica el código
        // que muestra; quien se une envía el que escribió. Sin código no hay sync.
        // W-P9: el creador trae los fallos acumulados de sesiones anteriores
        // de esta sala y persiste cada fallo nuevo: abrir otra sesión no
        // resetea el freno.
        auth:
          rol.value === 'creador'
            ? {
                esperado: codigoCreador.value,
                fallosPrevios: fallosAuth(codigoCreador.value),
                alFalloAuth: (n) => fijarFallosAuth(codigoCreador.value, n),
              }
            : { enviar: codigoEmparejamiento.value.trim() },
        enProgreso: (p) => {
          if (actual !== intento) return;
          progreso.value = p;
          if (p.fase !== 'conectando') fase.value = 'sincronizando';
        },
      });
      if (actual !== intento) return;
      resultado.value = { enviado: r.enviado, aplicados: r.aplicados, descartes: r.descartes, avisos: r.avisos ?? [] };
      // Emparejamiento correcto: los fallos acumulados de este código ya no cuentan.
      if (creador) limpiarFallosAuth(codigoCreador.value);
      await cargarDescartes();
      // Recarga selectiva: solo lo que la sesión tocó (sin cambios,
      // nada); el historial dormido no se materializa.
      if (r.tablas.length) await recargarTrasSync(r.tablas, r.refs);
      // Canal persistente (Lote A7): recordar al otro teléfono para que el
      // canal se reabra solo al arrancar, sin volver a escanear el QR. El
      // código de sala es el de este enlace (creador) o al que se unió
      // (unión por código); por QR no hay sala y la reapertura es manual
      // («Volver a conectar» en este mismo panel). El creador es el jefe;
      // quien se une, el empleado. Se arranca ya: de puntual a persistente.
      // Best-effort: que nunca rompa el resultado de la sync.
      try {
        const codigoSalaRecordado = creador ? codigoCreador.value : codigoSala.value.trim();
        red.recordarTrasSync({
          remotoDispositivo: r.dispositivoRemoto,
          rolRemoto: creador ? 'empleado' : 'jefe',
          rolLocal: creador ? 'jefe' : 'empleado',
          ...(codigoSalaRecordado ? { codigoSala: codigoSalaRecordado } : {}),
        });
        void red.iniciar();
      } catch {
        // Best-effort.
      }
      toastMsg(`Teléfonos sincronizados: ${r.aplicados} cambios recibidos`);
      // W-E2/W-E3: los avisos del motor se muestran además con un toast y
      // en la lista de resultado: si no, la media operación pasaba
      // desapercibida tras cerrar el panel.
      if (resultado.value.avisos.length) {
        toastMsg(
          resultado.value.avisos[0] +
            (resultado.value.avisos.length > 1 ? ` (y ${resultado.value.avisos.length - 1} más)` : ''),
          TOAST.WARN
        );
      }
      fase.value = 'listo';
    } catch (e) {
      if (actual !== intento) return;
      const mensaje = e instanceof Error ? e.message : '';
      // Multi-tienda: el rechazo por tiendas distintas ya trae el
      // mensaje llano con los nombres («Este teléfono está en X y el
      // otro en Y…»); se muestra tal cual, no como enlace perdido.
      const tiendasDistintas = esErrorSyncTienda(e) && e.codigo === 'tiendas-distintas';
      const codigoMal = mensaje === 'codigo-emparejamiento-incorrecto';
      const bloqueado = mensaje === 'codigo-emparejamiento-bloqueado';
      const webrtcFallo = mensaje === 'conexion-webrtc-fallida';
      const sinRespuesta = mensaje === 'tiempo-agotado';
      if (bloqueado && rol.value === 'creador') {
        // Tras 3 códigos incorrectos la sesión se cortó y el código viejo
        // queda muerto (P1-B): se crea un enlace nuevo, que trae un código
        // nuevo, y se avisa. El otro teléfono debe empezar de nuevo con
        // el código de arriba; el viejo ya no abre nada.
        await iniciarCreador();
        avisoSala.value =
          'Demasiados intentos con un código incorrecto: se generó un código nuevo. El otro teléfono debe empezar de nuevo con el código de arriba.';
        return;
      }
      fallo(
        tiendasDistintas
          ? mensaje
          : codigoMal
            ? 'El código de emparejamiento no coincide. Revisa el código que muestra el teléfono que creó el enlace y vuelve a intentarlo.'
            : bloqueado
              ? 'El otro teléfono bloqueó los intentos tras varios códigos incorrectos. Pídele el código nuevo y empieza de nuevo.'
              : webrtcFallo
                ? 'Los teléfonos no lograron verse en la red WiFi. Revisa que los dos estén en la misma red WiFi (mismo router) y que el router no tenga activado el «aislamiento de clientes» o «AP isolation». Acércalos al router y vuelve a intentarlo.'
                : sinRespuesta
                  ? 'El otro teléfono tardó demasiado en conectarse. Revisa que los dos estén en la misma red WiFi y vuelve a intentarlo.'
                  : 'El enlace se perdió. Acerca los teléfonos, revisa que estén en la misma WiFi y vuelve a intentarlo.',
        e
      );
    }
  }

  async function copiar(): Promise<void> {
    try {
      await navigator.clipboard.writeText(codigoPropio.value);
      toastMsg('Código copiado');
    } catch {
      textoVisible.value = true;
      toastMsg('No se pudo copiar solo: selecciónalo desde el texto');
    }
  }

  function seleccionar(e: Event): void {
    (e.target as HTMLTextAreaElement | null)?.select();
  }

  onBeforeUnmount(() => {
    abortSala?.abort();
    detenerCamara();
    cerrarEnlace(enlace);
  });

  return {
    nube,
    red,
    fase,
    rol,
    modoEmpleado,
    codigoPropio,
    textoVisible,
    problemasAbierto,
    pegado,
    error,
    codigoCreador,
    codigoEmparejamiento,
    codigoSala,
    unionPorCodigo,
    avisoSala,
    accionError,
    codigoOfertaEscaneado,
    camaraFallida,
    progreso,
    resultado,
    video,
    lienzo,
    qrCodigo,
    reiniciar,
    cerrar,
    onOpenChange,
    fallo,
    iniciarCreador,
    esperarSala,
    iniciarUnion,
    iniciarUnionEmpleado,
    conectarPorCodigo,
    mostrarCodigo,
    iniciarCamara,
    alDetectar,
    conectarUnion,
    abrirPegar,
    conectarPegado,
    reanudarSyncWifi,
    activarCanalPersistente,
    conectar,
    copiar,
    seleccionar,
    descartes,
    hayMasDescartes,
    invalidosDescartes,
    rechazadosServidorDescartes,
    fusionadosDescartes,
    cargarDescartes,
    cargarMasDescartes,
    linterna,
    linternaDisponible,
    abrirCamara,
    detenerCamara,
    alternarLinterna,
  };
}
