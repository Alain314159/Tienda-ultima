/**
 * Composable de compartir (oleada calma, 2026-12-24): un solo camino
 * para los cuatro textos compartibles de la tienda — recordatorio de
 * cobro al cliente, recibo, lista de precios y cierre del día — más la
 * existencia de inventario.
 *
 * Orden de vías (la primera que funcione gana):
 * 1. `Share` de Capacitor (plugin oficial): en el APK abre el selector
 *    nativo del sistema; en web delega en navigator.share si existe.
 * 2. `navigator.share` directo (Web Share).
 * 3. Solo si se pide WhatsApp: enlace wa.me con el texto codificado
 *    (con teléfono abre ese chat; sin teléfono, el selector).
 * 4. Portapapeles (clipboard API y, si no está, textarea + copy).
 *
 * Cancelar el selector NO es un fallo: no se avisa de error y NO se
 * sigue al fallback (abrir wa.me o copiar tras cancelar sería compartir
 * algo que el jefe no quiso). Nada de envío automático: el jefe elige
 * la app/contacto y toca enviar. Compartir nunca mueve dinero ni datos.
 */
import { n } from '../utils/numero';
import { fmt, fmtCant, fmtFecha } from '../utils/formato';
import { urlWhatsApp } from '../utils/whatsapp';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { useConfigStore } from '../stores/useConfigStore';
import { useProductosStore } from '../stores/useProductosStore';
import { useLotesStore } from '../stores/useLotesStore';

/** Vía por la que salió (o no salió) un texto compartido. */
export type ViaCompartir = 'share' | 'wa' | 'clipboard' | 'cancelado' | 'error';

export interface OpcionesCompartirTexto {
  titulo: string;
  texto: string;
  /** Teléfono del destinatario, si se conoce (solo para wa.me). */
  telefono?: string | undefined;
  /**
   * true = el destino pensado es WhatsApp (recordatorio de cobro): si
   * no hay selector del sistema se abre wa.me antes que copiar.
   */
  preferirWhatsApp?: boolean;
  /** Toast al abrir el selector / WhatsApp. Por defecto «Compartido». */
  mensajeCompartido?: string;
  /** Toast al caer al portapapeles. */
  mensajeCopiado?: string;
  /** Toast si ninguna vía funciona. */
  mensajeError?: string;
}

/**
 * ¿El error es una cancelación del usuario en el diálogo de compartir?
 */
function esCancelacionCompartir(e: unknown): boolean {
  if (e instanceof Error) {
    if (e.name === 'AbortError') return true;
    if (/cancel/i.test(e.message)) return true;
  }
  return false;
}

/**
 * Copia un texto al portapapeles: clipboard API si está; si no (web sin
 * contexto seguro, WebView viejo), textarea temporal + execCommand.
 * Devuelve si se copió; nunca lanza.
 */
export async function copiarTextoSistema(texto: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(texto);
      return true;
    }
  } catch {
    /* sigue al textarea */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = texto;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Comparte un texto por la primera vía disponible (ver cabecera).
 * Sin stores: lo usan el recibo y el cierre del día además de este
 * composable. Devuelve la vía usada; los toasts salen de las opciones.
 */
export async function compartirTextoSistema(op: OpcionesCompartirTexto): Promise<ViaCompartir> {
  const mensajeCompartido = op.mensajeCompartido ?? 'Compartido';
  const mensajeCopiado = op.mensajeCopiado ?? 'Copiado al portapapeles';
  const mensajeError = op.mensajeError ?? 'No se pudo compartir';

  // 1. Share de Capacitor (carga perezosa: el plugin solo se trae
  // cuando se comparte, no en cada arranque).
  try {
    const { Share } = await import('@capacitor/share');
    await Share.share({ title: op.titulo, text: op.texto, dialogTitle: op.titulo });
    toastMsg(mensajeCompartido);
    return 'share';
  } catch (e) {
    if (esCancelacionCompartir(e)) return 'cancelado';
    // Sin Share (p. ej. web sin soporte): seguir al fallback.
  }
  // 2. Web Share directo.
  try {
    if (navigator.share) {
      await navigator.share({ title: op.titulo, text: op.texto });
      toastMsg(mensajeCompartido);
      return 'share';
    }
  } catch (e) {
    if (esCancelacionCompartir(e)) return 'cancelado';
  }
  // 3. WhatsApp por enlace, solo cuando ese es el destino pensado.
  if (op.preferirWhatsApp) {
    const ventana = window.open(urlWhatsApp(op.texto, op.telefono), '_blank');
    // Solo null es bloqueo seguro: hay WebViews que abren el enlace y
    // devuelven undefined.
    if (ventana !== null) {
      toastMsg(mensajeCompartido);
      return 'wa';
    }
    // Ventana bloqueada: el texto aún sirve en el portapapeles.
  }
  // 4. Portapapeles.
  if (await copiarTextoSistema(op.texto)) {
    toastMsg(mensajeCopiado);
    return 'clipboard';
  }
  toastMsg(mensajeError, TOAST.BAD);
  return 'error';
}

/** Copia un texto avisando el resultado (botones «Copiar …»). */
export async function copiarTextoConAviso(
  texto: string,
  mensajeCopiado: string,
  mensajeError = 'No se pudo copiar'
): Promise<boolean> {
  const ok = await copiarTextoSistema(texto);
  toastMsg(ok ? mensajeCopiado : mensajeError, ok ? undefined : TOAST.BAD);
  return ok;
}

export function useCompartir() {
  const configStore = useConfigStore();
  const productosStore = useProductosStore();
  const lotesStore = useLotesStore();

  /**
   * Productos y lotes cargados antes de armar el texto: sin los lotes,
   * el stock saldría 0 y la lista marcaría todo agotado sin ser verdad.
   */
  async function asegurarDatos() {
    await Promise.all([productosStore.asegurarProductos(), lotesStore.asegurarLotes()]).catch(() => undefined);
  }

  async function compartirExistencia() {
    await asegurarDatos();
    const activos = productosStore.productos.filter((p) => !p.archivado);
    if (activos.length === 0) return toastMsg('No hay productos', TOAST.WARN);

    const nombre = (configStore.cfg.nombre || 'Tienda Pro').trim() || 'Tienda Pro';
    const lineas = [
      '*' + nombre.toUpperCase() + '*',
      '_Existencia · ' + fmtFecha(new Date().toISOString()) + '_',
      '',
      ...activos.map((p) => {
        const unidad = (p.unidad || '').trim();
        return '• ' + p.nombre + ': ' + fmtCant(productosStore.stock(p.id)) + (unidad ? ' ' + unidad : '');
      }),
    ];
    await compartirTextoSistema({
      titulo: 'Existencia',
      texto: lineas.join('\n'),
      mensajeCompartido: 'Existencia compartida',
      mensajeCopiado: 'Existencia copiada al portapapeles',
      mensajeError: 'No se pudo compartir la existencia',
    });
  }

  function generarTextoPrecios() {
    const nombre = (configStore.cfg.nombre || 'Tienda Pro').trim() || 'Tienda Pro';
    const fecha = fmtFecha(new Date().toISOString());
    const prods = productosStore.prodsActivos.slice().sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
    if (prods.length === 0) return null;

    const lineas: string[] = [];
    lineas.push('*' + nombre.toUpperCase() + '*');
    lineas.push('_Lista de precios · ' + fecha + '_');
    lineas.push('');

    for (const p of prods) {
      const unidad = (p.unidad || '').trim();
      // Agotado se dice: prometer en la lista lo que no hay genera el
      // viaje en balde del cliente. El stock sale de los lotes, igual
      // que el badge de Inventario.
      const agotado = productosStore.stock(p.id) <= 0;
      lineas.push(
        '• *' + p.nombre + '* — ' + fmt(n(p.precio)) + ' / ' + (unidad || 'u.') + (agotado ? ' _(agotado)_' : '')
      );
    }

    lineas.push('');
    lineas.push('_Precios vigentes a la fecha de esta lista. Existencia sujeta a disponibilidad._');

    // Contacto editable desde Ajustes (antes hardcodeado en el código)
    const direccion = (configStore.cfg.contactoDireccion || '').trim();
    const telefonos = (configStore.cfg.contactoTelefonos || '').trim();
    const grupoWa = (configStore.cfg.contactoGrupoWa || '').trim();
    if (direccion || telefonos || grupoWa) lineas.push('');
    if (direccion) lineas.push('Dirección: ' + direccion);
    if (telefonos) lineas.push('Teléfono: ' + telefonos);
    if (grupoWa) {
      lineas.push('Grupo de WhatsApp:');
      lineas.push(grupoWa);
    }

    return lineas.join('\n');
  }

  async function compartirPrecios() {
    await asegurarDatos();
    const texto = generarTextoPrecios();
    if (!texto) return toastMsg('No hay productos para compartir', TOAST.WARN);
    // Sin confirmación intermedia: no mueve dinero ni datos y el propio
    // selector de compartir del sistema ya es el paso de confirmación
    // (se puede cancelar ahí, y cancelar no copia nada).
    await compartirTextoSistema({
      titulo: 'Lista de precios',
      texto,
      mensajeCompartido: 'Lista de precios compartida',
      mensajeCopiado: 'Lista de precios copiada al portapapeles',
      mensajeError: 'No se pudo compartir la lista de precios',
    });
  }

  async function copiarPrecios() {
    await asegurarDatos();
    const texto = generarTextoPrecios();
    if (!texto) return toastMsg('No hay productos para copiar', TOAST.WARN);
    await copiarTextoConAviso(texto, 'Lista de precios copiada al portapapeles', 'No se pudo copiar la lista');
  }

  /**
   * Recordatorio de cobro a un cliente: selector nativo/Web Share y,
   * si no hay, WhatsApp por enlace (con su teléfono si está en la
   * ficha; sin teléfono el jefe elige el contacto) y por último el
   * portapapeles. NADA de envío automático.
   */
  async function compartirRecordatorioCobro(texto: string, telefono?: string): Promise<ViaCompartir> {
    return compartirTextoSistema({
      titulo: 'Recordatorio de cobro',
      texto,
      telefono,
      preferirWhatsApp: true,
      mensajeCompartido: 'Recordatorio listo para enviar',
      mensajeCopiado: 'Recordatorio copiado al portapapeles',
      mensajeError: 'No se pudo compartir el recordatorio',
    });
  }

  async function copiarRecordatorioCobro(texto: string): Promise<boolean> {
    return copiarTextoConAviso(texto, 'Recordatorio copiado al portapapeles', 'No se pudo copiar el recordatorio');
  }

  /**
   * Compatibilidad: compartir un texto pensado para WhatsApp.
   * @returns 'share' si se abrió el selector (o se canceló ahí, como
   * antes), 'wa' si se abrió wa.me, 'clipboard' si acabó copiado.
   */
  async function compartirPorWhatsApp(texto: string, telefono?: string): Promise<'share' | 'wa' | 'clipboard'> {
    const via = await compartirTextoSistema({
      titulo: 'Tienda Pro',
      texto,
      telefono,
      preferirWhatsApp: true,
    });
    return via === 'wa' || via === 'clipboard' ? via : 'share';
  }

  return {
    compartirExistencia,
    generarTextoPrecios,
    compartirPrecios,
    copiarPrecios,
    compartirPorWhatsApp,
    compartirRecordatorioCobro,
    copiarRecordatorioCobro,
    compartirTexto: compartirTextoSistema,
    copiarTexto: copiarTextoConAviso,
  };
}
