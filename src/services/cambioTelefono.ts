/**
 * Cambio de teléfono guiado: los pasos, en orden, para pasar la tienda
 * a otro teléfono sin perder datos. La guía vive en Ajustes → Datos y
 * seguridad, junto a los botones que ya exportan, comprueban e importan
 * el respaldo; aquí solo está el texto y el orden, para poder probarlo.
 */
export interface PasoCambioTelefono {
  id: string;
  titulo: string;
  detalle: string;
  /** Botón de Ajustes que hace este paso, si lo hay. */
  accion?: 'exportar' | 'comprobar' | 'importar';
}

export const PASOS_CAMBIO_TELEFONO: PasoCambioTelefono[] = [
  {
    id: 'actualizar',
    titulo: 'Actualiza Tienda Pro en los dos teléfonos antes de empezar',
    detalle:
      'Abre la app en el viejo y en el nuevo y deja que se actualice a la última versión en ambos. Una versión anterior no conoce «Proveedores y gastos fijos»: su copia y su sincronización no traen las cuentas por pagar ni los gastos fijos, y mezclar versiones puede dejarlos fuera. Actualizar primero es lo que hace que todo viaje.',
  },
  {
    id: 'cerrar-dia',
    titulo: 'Termina el día en el teléfono viejo',
    detalle:
      'Registra las ventas, compras y abonos pendientes. Si vendes en el viejo después de sacar la copia, eso no viajará al nuevo.',
  },
  {
    id: 'exportar',
    titulo: 'Saca una copia cifrada fuera del teléfono viejo',
    detalle:
      'Exporta el respaldo cifrado y compártelo a un sitio que puedas abrir en el teléfono nuevo (tu correo, Drive o WhatsApp a ti mismo). Anota la contraseña en un papel: sin ella la copia no abre.',
    accion: 'exportar',
  },
  {
    id: 'comprobar',
    titulo: 'Comprueba la copia antes de seguir',
    detalle:
      'Con «Comprobar una copia» verifica que el archivo abre con su contraseña y que la fecha y los conteos son los de hoy. No restaura ni toca tus datos.',
    accion: 'comprobar',
  },
  {
    id: 'instalar',
    titulo: 'Instala Tienda Pro en el teléfono nuevo',
    detalle:
      'Abre la app una vez y deja que termine de cargar. No crees productos ni clientes de prueba: importarás tu tienda encima.',
  },
  {
    id: 'importar',
    titulo: 'Importa la copia en el teléfono nuevo',
    detalle:
      'En Ajustes → Datos y seguridad, «Importar datos» y elige el archivo que compartiste. La app guarda una copia previa y te deja deshacer la importación si algo no cuadra.',
    accion: 'importar',
  },
  {
    id: 'verificar',
    titulo: 'Verifica antes de vender en el nuevo',
    detalle:
      'Compara en los dos teléfonos: saldo de caja, total por cobrar en fiados, total por pagar a proveedores y el próximo gasto fijo en «Proveedores y gastos fijos», existencia de tres productos conocidos y la última venta. Si algo difiere, no borres nada del viejo y repite la exportación.',
  },
  {
    id: 'viejo',
    titulo: 'Guarda el teléfono viejo unos días',
    detalle:
      'No borres la app ni los datos del viejo hasta llevar varios días vendiendo bien en el nuevo. Esa copia es tu red de seguridad si aparece un problema.',
  },
];
