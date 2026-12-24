#!/usr/bin/env bash
# Guion dentro del emulador (google_apis API 34, Pixel 6).
# Lo corre .github/workflows/gboard-prueba.yml (solo manual).
# Objetivo: ver si Gboard muestra la tira de sugerencias en Tienda Pro.
set -u
mkdir -p gboard-salida
cap() { adb exec-out screencap -p > "gboard-salida/$1.png"; }

# 1. IME disponibles y Gboard activo sin cuenta Google
adb shell ime list -a > gboard-salida/ime-list.txt
adb shell ime enable com.google.android.inputmethod.latin/com.android.inputmethod.latin.LatinIME || true
adb shell ime set com.google.android.inputmethod.latin/com.android.inputmethod.latin.LatinIME || true
adb shell settings get secure default_input_method > gboard-salida/ime-defecto.txt

# 2. Instalar y abrir Tienda Pro
adb install -r tienda-debug.apk
adb shell monkey -p com.tiendapro.app -c android.intent.category.LAUNCHER 1
sleep 8
cap 01-inicio

# 3. Tocar el buscador de Ventas.
# AJUSTAR coordenadas tras ver 01-inicio.png (Pixel 6: 1080x2400).
adb shell input tap 540 420
sleep 3
cap 02-teclado-abierto   # aqui se ve si Gboard abre y su bienvenida

# 4. Teclear como persona: input text no compone igual que dedos;
#    por eso se teclea letra a letra con keyevents y se captura entre medias.
for k in 31 29 34 33; do adb shell input keyevent $k; sleep 1; done  # c a f e
sleep 2
cap 03-cafe-sugerencias
adb shell dumpsys input_method > gboard-salida/dumpsys-input-method.txt

# 5. Segundo campo de texto (nombre) si el flujo lo permite: borrar y teclear arroz
adb shell input keyevent 67 67 67 67
for k in 29 46 46 43 56; do adb shell input keyevent $k; sleep 1; done  # a r r o z
sleep 2
cap 04-arroz-sugerencias

# 6. Campo numerico: debe salir teclado de numero, sin sugerencias
adb shell input keyevent 4
sleep 1
cap 05-fin
echo "Listo: revisa gboard-salida/*.png y ime-defecto.txt"
