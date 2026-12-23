#!/usr/bin/env node
/**
 * Aserción de sanidad de Stryker (robustez 2026-12-23, tanda 3).
 *
 * El informe de librerías verificó la trampa: con
 * @stryker-mutator/vitest-runner por debajo de 10.1.1 y Vitest 5,
 * todo mutante «sobrevive» en falso y el informe parece decir que la
 * suite no caza nada cuando en realidad el runner no está mutando.
 * Este script convierte esa trampa en un fallo ruidoso:
 *
 *   node scripts/verificar-stryker.mjs
 *     Comprueba las versiones INSTALADAS (node_modules), no las del
 *     rango en package.json: runner y core >= 10.1.1, Vitest 5.x.
 *
 *   node scripts/verificar-stryker.mjs --informe reports/mutation/mutation.json
 *     Comprueba el informe tras la corrida: tiene que haber mutantes
 *     muertos. Si sobrevive el 100 % (o no hay mutantes), el runner
 *     está roto y se sale con error en vez de dar el informe por bueno.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Compara versiones x.y.z sin dependencias. Devuelve -1, 0 o 1. */
export function compararVersiones(a, b) {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0) ? -1 : 1;
  }
  return 0;
}

function versionInstalada(paquete) {
  const ruta = join(RAIZ, 'node_modules', ...paquete.split('/'), 'package.json');
  return JSON.parse(readFileSync(ruta, 'utf8')).version;
}

function comprobarVersiones() {
  const runner = versionInstalada('@stryker-mutator/vitest-runner');
  const core = versionInstalada('@stryker-mutator/core');
  const vitest = versionInstalada('vitest');
  console.log(`stryker: core ${core}, vitest-runner ${runner}, vitest ${vitest}`);
  const fallos = [];
  if (compararVersiones(runner, '10.1.1') < 0) {
    fallos.push(`vitest-runner ${runner} < 10.1.1: con Vitest 5 todo mutante sobrevive en falso`);
  }
  if (compararVersiones(core, '10.1.1') < 0) {
    fallos.push(`@stryker-mutator/core ${core} < 10.1.1`);
  }
  if (!vitest.startsWith('5.')) {
    fallos.push(`vitest ${vitest} no es 5.x: la combinación verificada es runner >=10.1.1 con Vitest 5`);
  }
  return fallos;
}

function comprobarInforme(ruta) {
  const informe = JSON.parse(readFileSync(resolve(process.cwd(), ruta), 'utf8'));
  let muertos = 0;
  let supervivientes = 0;
  let otros = 0;
  for (const archivo of Object.values(informe.files || {})) {
    for (const mutante of archivo.mutants || []) {
      if (mutante.status === 'Killed' || mutante.status === 'Timeout') muertos += 1;
      else if (mutante.status === 'Survived' || mutante.status === 'NoCoverage') supervivientes += 1;
      else otros += 1;
    }
  }
  const total = muertos + supervivientes + otros;
  console.log(`stryker: ${total} mutantes, ${muertos} muertos, ${supervivientes} supervivientes/sin cobertura, ${otros} otros`);
  const fallos = [];
  if (total === 0) fallos.push('el informe no trae mutantes: la corrida no mutó nada');
  if (total > 0 && muertos === 0) {
    fallos.push(
      'ningún mutante muerto: o la suite no caza nada del núcleo de dinero (grave) o el runner está roto ' +
        '(la trampa runner <10.1.1 con Vitest 5). No dar el informe por bueno sin investigarlo.'
    );
  }
  return fallos;
}

const idxInforme = process.argv.indexOf('--informe');
const fallos =
  idxInforme >= 0 ? comprobarInforme(process.argv[idxInforme + 1]) : comprobarVersiones();
if (fallos.length > 0) {
  for (const fallo of fallos) console.error(`::error::Sanidad Stryker: ${fallo}`);
  process.exit(1);
}
console.log('stryker: sanidad OK');
