#!/usr/bin/env bash
# Guion dentro del emulador (google_apis API 34, Pixel 6, 1080x2400).
# Lo corre .github/workflows/gboard-prueba.yml (solo manual).
# Objetivo: ver si Gboard muestra la tira de sugerencias en Tienda Pro.
#
# Primera corrida (2026-12-24, run 51513185476): los toques cayeron en
# el splash (8 s no bastan en el emulador) y nunca se abrio el teclado;
# las capturas 03/04 eran Inicio sin teclado. Ahora se espera a que el
# arbol de accesibilidad contenga la pantalla Inicio antes de tocar, y
# se toca el buscador global (lupa del encabezado, ~486,216 en la
# captura 03 de esa corrida), que abre un campo de texto.
set -u
mkdir -p gboard-salida
cap() { adb exec-out screencap -p > "gboard-salida/$1.png"; }
volcar() { adb shell uiautomator dump /sdcard/window_dump.xml >/dev/null 2>&1; adb exec-out cat /sdcard/window_dump.xml; }

# 1. IME disponibles y Gboard activo sin cuenta Google
adb shell ime list -a > gboard-salida/ime-list.txt
adb shell ime enable com.google.android.inputmethod.latin/com.android.inputmethod.latin.LatinIME || true
adb shell ime set com.google.android.inputmethod.latin/com.android.inputmethod.latin.LatinIME || true
adb shell settings get secure default_input_method > gboard-salida/ime-defecto.txt

# 2. Instalar y abrir Tienda Pro; esperar a Inicio de verdad (no al splash)
adb install -r tienda-debug.apk
adb shell monkey -p com.tiendapro.app -c android.intent.category.LAUNCHER 1
for i in $(seq 1 30); do
  if volcar | grep -q "Efectivo inicial"; then echo "Inicio visible tras $((i*2))s aprox"; break; fi
  sleep 2
done
sleep 2
cap 01-inicio
volcar > gboard-salida/arbol-01-inicio.xml

# 3. Tocar la lupa del encabezado (buscador global, campo de texto)
adb shell input tap 486 216
sleep 4
cap 02-teclado-abierto
volcar > gboard-salida/arbol-02-buscador.xml

# 4. Teclear como persona: keyevents letra a letra (c a f e)
for k in 31 29 34 33; do adb shell input keyevent $k; sleep 1; done
sleep 3
cap 03-cafe-sugerencias
adb shell dumpsys input_method > gboard-salida/dumpsys-input-method.txt
grep -E "mInputShown|mCurMethodId" gboard-salida/dumpsys-input-method.txt | head -5 || true

# 5. Borrar y teclear arroz en el mismo campo
adb shell input keyevent 67 67 67 67
for k in 29 46 46 43 54; do adb shell input keyevent $k; sleep 1; done  # a r r o z
sleep 3
cap 04-arroz-sugerencias

# 6. Campo numerico: volver, tocar «Monto» de efectivo inicial (~540,770)
adb shell input keyevent 4
sleep 3
adb shell input tap 540 770
sleep 2
adb shell input tap 540 770
sleep 3
cap 05-numerico
adb shell input keyevent 4
sleep 1
cap 06-fin
echo "Listo: revisa gboard-salida/*.png y ime-defecto.txt"
