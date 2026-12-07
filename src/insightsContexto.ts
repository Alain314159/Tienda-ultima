/**
 * Contexto temporal de las recomendaciones (C-M3, lote r16).
 *
 * Parte del viejo `insights.ts`: la recomendación que depende del
 * momento (nuevo mes, lunes, viernes, sábado, domingo, cierre del
 * día). Pura: solo mira la fecha/hora y los agregados que le pasan.
 */
import type { Recomendacion } from './types';

/** Datos que necesita el contexto temporal (ya agregados: no re-filtra ventas). */
export interface ContextoData {
  ventasHoy: number;
  totalHoy: number;
  totalMes: number;
  diasSinCierre: number;
  formatMoney: (n: number) => string;
}

export function contextoDelMomento(ahora: Date, data: ContextoData): Recomendacion | null {
  const dia = ahora.getDay();
  const hora = ahora.getHours();
  const diaMes = ahora.getDate();
  const diasEnMes = new Date(ahora.getFullYear(), ahora.getMonth() + 1, 0).getDate();
  const { ventasHoy, totalHoy, diasSinCierre, formatMoney } = data;

  if (diaMes === 1 && hora <= 11) {
    return {
      nivel: 'info',
      peso: 28,
      icono: 'calendar',
      titulo: 'Comenzó un nuevo mes',
      detalle: 'Revisa el resumen del mes pasado en Resúmenes',
      sec: 'resumenes',
      clave: 'ctx-nuevo-mes',
    };
  }

  if (diaMes >= diasEnMes - 1 && diasSinCierre >= 25) {
    return {
      nivel: 'atencion',
      peso: 68,
      icono: 'calendar',
      titulo: 'Es momento de cerrar el mes',
      detalle: 'Cierra el período para acumular la ganancia',
      sec: 'caja',
      clave: 'ctx-cierre-mes',
    };
  }

  if (dia === 1 && hora >= 6 && hora <= 12) {
    return {
      nivel: 'info',
      peso: 18,
      icono: 'zap',
      titulo: 'Buena semana' + (ventasHoy > 0 ? ' · ' + ventasHoy + ' venta(s) hoy' : ''),
      detalle: 'Empieza bien la semana registrando cada movimiento',
      sec: null,
      clave: 'ctx-lunes',
    };
  }

  if (dia === 5 && hora >= 15 && hora <= 20) {
    return {
      nivel: 'info',
      peso: 18,
      icono: 'trend',
      titulo: 'Viernes por la tarde',
      detalle: 'Suele ser buen día de ventas, ten stock listo',
      sec: null,
      clave: 'ctx-viernes',
    };
  }

  if (dia === 6 && hora >= 9 && hora <= 14) {
    return {
      nivel: 'info',
      peso: 15,
      icono: 'zap',
      titulo: 'Sábado por la mañana',
      detalle: 'Día fuerte, asegúrate de tener todo listo',
      sec: null,
      clave: 'ctx-sabado',
    };
  }

  if (dia === 0 && hora >= 18) {
    return {
      nivel: 'info',
      peso: 20,
      icono: 'calendar',
      titulo: 'Resumen semanal',
      detalle: 'Revisa las ventas de la semana en Resúmenes',
      sec: 'resumenes',
      clave: 'ctx-domingo',
    };
  }

  if (hora >= 22) {
    if (ventasHoy > 0) {
      return {
        nivel: 'info',
        peso: 16,
        icono: 'check',
        titulo: 'Cierre del día: ' + formatMoney(totalHoy),
        detalle: ventasHoy + ' venta(s) registradas',
        sec: null,
        clave: 'ctx-cierre-dia',
      };
    }
  }

  return null;
}
