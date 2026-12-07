import { Capacitor } from '@capacitor/core';

export const esNativo = () => Capacitor.isNativePlatform();
// C-P7 (lote r15): esWeb borrado (0 usos en src; solo vivía como mock
// en tests/backup-ui.test.js). Su gemelo esNativo se usa en ~15 sitios.
export const plataforma = () => Capacitor.getPlatform(); // 'web' | 'android' | 'ios'
