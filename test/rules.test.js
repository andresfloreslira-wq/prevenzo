import test from 'node:test';
import assert from 'node:assert/strict';
import { addDaysISO, can, checkTransition, diffDays, docLight, dueOn, isOverdue } from '../server/lib/rules.js';
import { computeDv, formatRut, isValidRut, normalizeRut } from '../server/lib/rut.js';
import { csvToObjects, toCsv } from '../server/lib/csv.js';
import { createRateLimiter, hashPassword, verifyPassword } from '../server/lib/security.js';

test('el plazo depende de la criticidad y de la política de la empresa', () => {
  assert.equal(dueOn('critico', {}, '2026-10-13'), '2026-10-14');
  assert.equal(dueOn('grave', {}, '2026-10-13'), '2026-10-20');
  assert.equal(dueOn('leve', { leve: 10 }, '2026-10-13'), '2026-10-23');
  assert.throws(() => dueOn('otro', {}, '2026-10-13'));
});

test('las fechas se calculan por día calendario, también al cruzar el año', () => {
  assert.equal(addDaysISO('2026-12-31', 1), '2027-01-01');
  assert.equal(diffDays('2026-03-01', '2026-02-01'), 28);
});

test('semáforo de documentos: falta, vencido, por vencer y vigente', () => {
  const type = { expires: 1, warn_days: 30 };
  const today = '2026-10-13';
  assert.equal(docLight(null, type, today), 'rojo');
  assert.equal(docLight({ expires_on: '2026-10-12' }, type, today), 'rojo');
  assert.equal(docLight({ expires_on: '2026-10-13' }, type, today), 'amarillo');
  assert.equal(docLight({ expires_on: '2026-11-12' }, type, today), 'amarillo');
  assert.equal(docLight({ expires_on: '2026-11-13' }, type, today), 'verde');
  assert.equal(docLight({ expires_on: null }, { expires: 0, warn_days: 30 }, today), 'verde');
});

test('un hallazgo cerrado nunca está vencido', () => {
  assert.equal(isOverdue({ status: 'cerrado', due_on: '2020-01-01' }, '2026-10-13'), false);
  assert.equal(isOverdue({ status: 'abierto', due_on: '2026-10-12' }, '2026-10-13'), true);
  assert.equal(isOverdue({ status: 'abierto', due_on: '2026-10-13' }, '2026-10-13'), false);
});

test('permisos: el mandante solo lee y el supervisor no verifica', () => {
  assert.equal(can('mandante', 'findings.create'), false);
  assert.equal(can('mandante', 'reports.read'), true);
  assert.equal(can('supervisor', 'findings.verify'), false);
  assert.equal(can('prevencionista', 'findings.verify'), true);
  assert.equal(can('prevencionista', 'users.admin'), false);
  assert.equal(can('admin_org', 'users.admin'), true);
  assert.equal(can('inexistente', 'findings.read'), false);
});

test('ciclo de vida: reglas de quién avanza y qué evidencia exige', () => {
  const base = { role: 'prevencionista', isAssignee: false, hasEvidence: true, note: '' };
  assert.equal(checkTransition({ ...base, from: 'abierto', to: 'cerrado' }).ok, false);
  assert.equal(checkTransition({ ...base, from: 'abierto', to: 'en_ejecucion' }).ok, true);
  assert.equal(checkTransition({ ...base, from: 'en_ejecucion', to: 'por_verificar', hasEvidence: false }).ok, false);
  assert.equal(checkTransition({ ...base, from: 'por_verificar', to: 'cerrado' }).ok, true);
  assert.equal(checkTransition({ ...base, from: 'por_verificar', to: 'en_ejecucion' }).ok, false); // rechazo sin motivo
  assert.equal(checkTransition({ ...base, from: 'por_verificar', to: 'en_ejecucion', note: 'Falta foto nítida' }).ok, true);
  assert.equal(checkTransition({ ...base, from: 'cerrado', to: 'abierto' }).ok, false); // reabrir sin motivo

  const sup = { role: 'supervisor', hasEvidence: true, note: '' };
  assert.equal(checkTransition({ ...sup, from: 'abierto', to: 'en_ejecucion', isAssignee: true }).ok, true);
  assert.equal(checkTransition({ ...sup, from: 'abierto', to: 'en_ejecucion', isAssignee: false }).ok, false);
  assert.equal(checkTransition({ ...sup, from: 'por_verificar', to: 'cerrado', isAssignee: true }).ok, false);
});

test('RUT: dígito verificador, normalización y formato', () => {
  assert.equal(computeDv('12345678'), '5');
  assert.equal(isValidRut('12.345.678-5'), true);
  assert.equal(isValidRut('12345678-9'), false);
  assert.equal(isValidRut('16543210k'), true);
  assert.equal(normalizeRut(' 12.345.678-5 '), '12345678-5');
  assert.equal(normalizeRut('abc'), null);
  assert.equal(formatRut('12345678-5'), '12.345.678-5');
});

test('CSV: acepta ; de Excel, comillas y BOM; y neutraliza fórmulas al exportar', () => {
  const rows = csvToObjects('﻿RUT;Nombre;Cargo\r\n12345678-5;"Pérez; Juan";Soldador\r\n');
  assert.deepEqual({ ...rows[0] }, { rut: '12345678-5', nombre: 'Pérez; Juan', cargo: 'Soldador' });
  const out = toCsv([['a', '=CMD()'], ['-5', 'dice "hola"']]);
  assert.match(out, /'=CMD\(\)/);
  assert.match(out, /-5;"dice ""hola"""/);
});

test('contraseñas: hash con sal y verificación; límite de intentos', () => {
  const hash = hashPassword('una-clave-larga');
  assert.notEqual(hash, hashPassword('una-clave-larga'));
  assert.equal(verifyPassword('una-clave-larga', hash), true);
  assert.equal(verifyPassword('otra', hash), false);
  assert.equal(verifyPassword('x', 'formato-roto'), false);

  let now = 0;
  const limiter = createRateLimiter({ max: 2, windowMs: 1000, now: () => now });
  limiter.fail('k'); limiter.fail('k');
  assert.equal(limiter.check('k'), false);
  now = 1500;
  assert.equal(limiter.check('k'), true);
});
