/**
 * Composable del recibo digital por venta (falta 4 del análisis de
 * mercado). Orquesta: ofrecer el recibo al terminar una venta (solo
 * si el ajuste está activado), compartirlo por la API del sistema
 * (con copia al portapapeles si no hay compartir) y guardarlo en PDF.
 * El texto lo arma src/utils/recibo.ts (puro y testeable); aquí solo
 * vive la interacción con el sistema.
 */
import { computed } from 'vue';
import type { Venta, Fiado, AbonoFiado } from '../types';
import { generarTextoRecibo, type DatosRecibo, type DatosReciboAbono, esReciboAbono } from '../utils/recibo';
import { generarPDFRecibo } from '../services/pdf';
import { saldoPendienteDe } from '../stores/useFiadosStore';
import { TOAST } from '../constants';
import { toastMsg } from '../utils/toast';
import { useUIStore } from '../stores/useUIStore';
import { useConfigStore } from '../stores/useConfigStore';

export function useRecibo() {
  const ui = useUIStore();
  const configStore = useConfigStore();

  /** Texto del recibo que se está mostrando ('' si no hay ninguno). */
  const textoRecibo = computed(() => (ui.reciboDatos ? generarTextoRecibo(ui.reciboDatos) : ''));

  /**
   * Ofrece el recibo al terminar una venta. Con el ajuste apagado
   * (valor por defecto) no hace nada y devuelve false: la venta
   * termina como antes, sin ofrecer ningún recibo.
   */
  function ofrecerRecibo(venta: Venta, recibido?: number, cliente?: string): boolean {
    if (!configStore.cfg.reciboActivo) return false;
    const datos: DatosRecibo = {
      venta,
      nombreTienda: configStore.cfg.nombre || 'Tienda Pro',
      recibido,
      cliente,
    };
    ui.reciboDatos = datos;
    ui.reciboAbierto = true;
    return true;
  }

  function cerrarRecibo() {
    ui.reciboAbierto = false;
    ui.reciboDatos = null;
  }

  /**
   * Datos del recibo de un abono ya guardado (falta #8 del segundo
   * informe de mercado): quién pagó, cuánto, cuánto queda por pagar y
   * la fecha. El saldo restante sale del fiado actualizado (después del
   * abono), no se recalcula a mano.
   */
  function construirDatosAbono(f: Fiado, abono: AbonoFiado): DatosReciboAbono {
    return {
      tipo: 'abono',
      nombreTienda: configStore.cfg.nombre || 'Tienda Pro',
      abono: {
        cliente: f.cliente,
        monto: abono.monto,
        saldoRestante: saldoPendienteDe(f),
        fecha: abono.fecha,
        totalFiado: f.total,
        abonadoTotal: f.abonado,
        fechaVenta: f.fechaVenta,
        nota: abono.nota,
      },
    };
  }

  /**
   * Muestra el recibo de un abono (sin pasar por el ajuste: el jefe lo
   * pidió explícitamente desde FiadosView).
   */
  function mostrarReciboAbono(f: Fiado, abono: AbonoFiado): boolean {
    ui.reciboDatos = construirDatosAbono(f, abono);
    ui.reciboAbierto = true;
    return true;
  }

  /**
   * Ofrece el recibo tras registrar un abono. Con el ajuste de recibo
   * apagado (valor por defecto) no hace nada y devuelve false: el abono
   * termina como antes, sin ofrecer ningún recibo (mismo criterio que
   * el recibo de venta).
   */
  function ofrecerReciboAbono(f: Fiado, abono: AbonoFiado): boolean {
    if (!configStore.cfg.reciboActivo) return false;
    return mostrarReciboAbono(f, abono);
  }

  /**
   * Comparte el recibo por la API del sistema (WhatsApp, etc.). Si el
   * sistema no soporta compartir, copia el texto al portapapeles.
   * Cancelar el diálogo no es un error: no avisa nada.
   */
  async function compartirRecibo() {
    const texto = textoRecibo.value;
    if (!texto) return;
    const titulo = ui.reciboDatos && esReciboAbono(ui.reciboDatos) ? 'Recibo de abono' : 'Recibo de venta';
    try {
      if (navigator.share) {
        await navigator.share({ title: titulo, text: texto });
        toastMsg('Recibo compartido');
      } else {
        await navigator.clipboard.writeText(texto);
        toastMsg('Recibo copiado al portapapeles');
      }
    } catch (e) {
      if (!(e instanceof Error) || e.name !== 'AbortError') {
        // El compartir falló (p. ej. sin app para compartir): el texto
        // sigue siendo útil en el portapapeles.
        try {
          await navigator.clipboard.writeText(texto);
          toastMsg('Recibo copiado al portapapeles');
        } catch {
          toastMsg('No se pudo compartir el recibo', TOAST.BAD);
        }
      }
    }
  }

  async function copiarRecibo() {
    const texto = textoRecibo.value;
    if (!texto) return;
    try {
      await navigator.clipboard.writeText(texto);
      toastMsg('Recibo copiado al portapapeles');
    } catch {
      toastMsg('No se pudo copiar el recibo', TOAST.BAD);
    }
  }

  /**
   * Guarda el recibo en PDF (mismo patrón que el PDF del cuadre:
   * jsPDF + autoTable; en el APK va a Documentos, en web descarga).
   */
  async function guardarPdfRecibo() {
    const datos = ui.reciboDatos;
    if (!datos) return;
    try {
      const destino = await generarPDFRecibo(datos);
      toastMsg(destino ? 'Recibo guardado en ' + destino : 'Recibo guardado en PDF');
    } catch {
      toastMsg('No se pudo guardar el recibo en PDF', TOAST.BAD);
    }
  }

  return {
    textoRecibo,
    ofrecerRecibo,
    ofrecerReciboAbono,
    mostrarReciboAbono,
    cerrarRecibo,
    compartirRecibo,
    copiarRecibo,
    guardarPdfRecibo,
  };
}
