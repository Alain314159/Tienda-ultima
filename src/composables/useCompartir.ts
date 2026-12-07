/**
 * Composable de compartir: lista de precios (WhatsApp-ready),
 * copiar al portapapeles y existencia de inventario.
 */
import { n } from '../utils/numero';
import { fmt, fmtCant, fmtFecha } from '../utils/formato';
import { urlWhatsApp } from '../utils/whatsapp';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { useUIStore } from '../stores/useUIStore';
import { useConfigStore } from '../stores/useConfigStore';
import { useProductosStore } from '../stores/useProductosStore';

/**
 * ¿El error es una cancelación del usuario en el diálogo de compartir?
 * Cancelar NO es un fallo: no se avisa nada y NO se sigue al fallback
 * (abrir wa.me tras cancelar sería compartir algo que el jefe no quiso).
 */
function esCancelacionCompartir(e: unknown): boolean {
  if (e instanceof Error) {
    if (e.name === 'AbortError') return true;
    if (/cancel/i.test(e.message)) return true;
  }
  return false;
}

export function useCompartir() {
  const ui = useUIStore();
  const configStore = useConfigStore();
  const productosStore = useProductosStore();

  async function compartirExistencia() {
    const lineas = productosStore.productos
      .filter((p) => !p.archivado)
      .map((p) => p.nombre + ': ' + fmtCant(productosStore.stock(p.id)));

    if (lineas.length === 0) return toastMsg('No hay productos', TOAST.WARN);

    const texto =
      (configStore.cfg.nombre || 'Tienda Pro') +
      '\nExistencia al ' +
      fmtFecha(new Date().toISOString()) +
      '\n\n' +
      lineas.join('\n');

    if (navigator.share) {
      try {
        await navigator.share({ title: 'Existencia', text: texto });
      } catch {
        /* cancelado */
      }
    } else {
      try {
        await navigator.clipboard.writeText(texto);
        toastMsg('Copiado al portapapeles');
      } catch {
        toastMsg('No se pudo compartir', TOAST.WARN);
      }
    }
  }

  function generarTextoPrecios() {
    const nombre = configStore.cfg.nombre || 'Tienda Pro';
    const fecha = fmtFecha(new Date().toISOString());
    const prods = productosStore.prodsActivos.slice().sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
    if (prods.length === 0) return null;

    const lineas: string[] = [];
    lineas.push('🛒 *' + nombre.toUpperCase() + '*');
    lineas.push('_Lista de precios · ' + fecha + '_');
    lineas.push('');

    prods.forEach((p) => {
      const precioBase = n(p.precio);

      // Linea 1: nombre en negrita
      lineas.push('✔️ *' + p.nombre + '*');

      // Linea 2: precio único
      lineas.push('   $' + fmt(precioBase).replace('$', '') + ' c/u');

      lineas.push('');
    });

    // Contacto editable desde Ajustes (antes hardcodeado en el código)
    const direccion = (configStore.cfg.contactoDireccion || '').trim();
    const telefonos = (configStore.cfg.contactoTelefonos || '').trim();
    const grupoWa = (configStore.cfg.contactoGrupoWa || '').trim();
    if (direccion) lineas.push('📍 ' + direccion);
    if (telefonos) lineas.push('📞 ' + telefonos);
    if (grupoWa) {
      lineas.push('');
      lineas.push('💬 *Únete a nuestro grupo:*');
      lineas.push(grupoWa);
    }

    return lineas.join('\n');
  }

  async function compartirPrecios() {
    const texto = generarTextoPrecios();
    if (!texto) return toastMsg('No hay productos para compartir', TOAST.WARN);

    // Preview antes de compartir
    ui.confirmar({
      titulo: 'Compartir precios',
      msg: 'Se compartira la lista de precios de ' + productosStore.prodsActivos.length + ' producto(s). ¿Continuar?',
      onOk: async () => {
        try {
          if (navigator.share) {
            await navigator.share({ title: 'Lista de precios', text: texto });
            toastMsg('Compartido');
          } else {
            await navigator.clipboard.writeText(texto);
            toastMsg('Copiado al portapapeles');
          }
        } catch (e) {
          if (!(e instanceof Error) || e.name !== 'AbortError') {
            // Fallback a clipboard
            try {
              await navigator.clipboard.writeText(texto);
              toastMsg('Copiado al portapapeles');
            } catch {
              toastMsg('No se pudo compartir', TOAST.BAD);
            }
          }
        }
      },
    });
  }

  async function copiarPrecios() {
    const texto = generarTextoPrecios();
    if (!texto) return toastMsg('No hay productos para copiar', TOAST.WARN);
    try {
      await navigator.clipboard.writeText(texto);
      toastMsg('Lista copiada al portapapeles');
    } catch {
      toastMsg('No se pudo copiar', TOAST.BAD);
    }
  }

  /**
   * Comparte un texto por WhatsApp (falta #2 del segundo informe de
   * mercado: recordatorios de fiados; también la usa el recibo de
   * abono). NADA de envío automático: se abre el compartir y el jefe
   * elige WhatsApp y toca enviar.
   *
   * Orden de vías (la primera que funcione gana):
   * 1. `Share` de Capacitor (plugin oficial, MIT): en el APK abre el
   *    selector del sistema; en web usa navigator.share.
   * 2. `navigator.share` directo (web con soporte).
   * 3. Enlace wa.me con el texto codificado (con el teléfono si lo hay:
   *    abre el chat de ese contacto; sin teléfono abre el selector).
   * Funciona offline: el mensaje se envía cuando WhatsApp tenga internet.
   * Cancelar el diálogo no es un error y no sigue al fallback.
   *
   * @returns 'share' si se abrió el compartir, 'wa' si se abrió wa.me.
   */
  async function compartirPorWhatsApp(texto: string, telefono?: string): Promise<'share' | 'wa'> {
    // 1. Share de Capacitor (carga perezosa: el plugin solo se trae
    // cuando se comparte, no en cada arranque).
    try {
      const { Share } = await import('@capacitor/share');
      await Share.share({ title: 'Tienda Pro', text: texto, dialogTitle: 'Compartir por WhatsApp' });
      toastMsg('Compartido');
      return 'share';
    } catch (e) {
      if (esCancelacionCompartir(e)) return 'share';
      // Sin Share (p. ej. web sin soporte): seguir al fallback.
    }
    // 2. navigator.share directo.
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Tienda Pro', text: texto });
        toastMsg('Compartido');
        return 'share';
      }
    } catch (e) {
      if (esCancelacionCompartir(e)) return 'share';
    }
    // 3. wa.me con el texto codificado.
    window.open(urlWhatsApp(texto, telefono), '_blank');
    return 'wa';
  }

  return { compartirExistencia, generarTextoPrecios, compartirPrecios, copiarPrecios, compartirPorWhatsApp };
}
