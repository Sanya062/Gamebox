import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFinalRotation } from '../src/ui/wheel.js';

const TAU = Math.PI * 2;
const mod = (value, divisor) => ((value % divisor) + divisor) % divisor;

function angularDistance(a, b) {
  return Math.abs(mod(a - b + Math.PI, TAU) - Math.PI);
}

test('旋转终点始终让指针落在目标扇区中心', () => {
  const targetMids = [-Math.PI / 2, -Math.PI / 4, 0, Math.PI / 3, 1.9, -3.4];
  const currentRotations = [0, 0.3, 2.4, -1.2, 5.9, 12.7];
  const turns = [1, 6, 7, 6.9];

  for (const targetMid of targetMids) {
    for (const currentRotation of currentRotations) {
      for (const extraTurns of turns) {
        const { finalRotation, normalizedRotation } = computeFinalRotation(
          currentRotation,
          targetMid,
          extraTurns,
        );

        const pointerLocal = mod(-Math.PI / 2 - normalizedRotation, TAU);
        assert.ok(
          angularDistance(pointerLocal, targetMid) < 1e-9,
          `指针未对齐：targetMid=${targetMid}, current=${currentRotation}, turns=${extraTurns}`,
        );
        assert.ok(finalRotation > currentRotation, '终点应大于起点，保证正向转动');
      }
    }
  }
});

test('额外圈数会被截断为整数，避免指针产生半圈偏移', () => {
  const targetMid = 0.8;
  const currentRotation = 1.3;
  const whole = computeFinalRotation(currentRotation, targetMid, 6);
  const fractional = computeFinalRotation(currentRotation, targetMid, 6.75);

  assert.ok(Math.abs(whole.finalRotation - fractional.finalRotation) < 1e-9);

  const pointerLocal = mod(-Math.PI / 2 - fractional.normalizedRotation, TAU);
  assert.ok(angularDistance(pointerLocal, targetMid) < 1e-9);
});

test('指针已经指向目标时也会完整多转一圈以上', () => {
  const targetMid = -0.4;
  const desiredRotation = mod(-Math.PI / 2 - targetMid, TAU);
  const result = computeFinalRotation(desiredRotation, targetMid, 6);

  assert.ok(result.finalRotation - desiredRotation >= TAU * 6);
  assert.ok(angularDistance(result.normalizedRotation, result.desiredRotation) < 1e-9);
});
