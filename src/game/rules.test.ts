import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyUpgradeChoice,
  checkContinuousHitbox,
  computeComboMultiplier,
  computeDifficultyForDistance,
  computePersistedProgress,
  createInitialUpgrades,
  DRAFT_INTERVAL_METERS,
  evaluateBeatTiming,
  mapContinuousGyroTilt,
  pickUpgradeDraftOptions,
  resolveControlMode,
  ROAD_HALF_WIDTH,
  selectSafeBarrierLanes,
  shouldTriggerUpgradeDraft,
  stepContinuousSteer,
} from './rules';

test('beat timing awards PERFECT near downbeat and wrap-around, SYNC mid-window, HIT off-beat', () => {
  assert.equal(evaluateBeatTiming(0.02).rating, 'PERFECT');
  assert.equal(evaluateBeatTiming(0.96).rating, 'PERFECT');
  assert.equal(evaluateBeatTiming(0.32).rating, 'SYNC');
  assert.equal(evaluateBeatTiming(0.5).rating, 'HIT');
});

test('combo multiplier scales through 1x -> 2x -> 4x -> 8x and stacks Beat Multiplier +2x', () => {
  assert.equal(computeComboMultiplier(0, 0), 1);
  assert.equal(computeComboMultiplier(2, 0), 2);
  assert.equal(computeComboMultiplier(6, 0), 4);
  assert.equal(computeComboMultiplier(12, 0), 8);
  assert.equal(computeComboMultiplier(12, 1), 10);
  assert.equal(computeComboMultiplier(0, 2), 5);
});

test('difficulty ramp keeps opening approachable and increases speed/density cleanly', () => {
  const start = computeDifficultyForDistance(0);
  const mid = computeDifficultyForDistance(2000);
  const high = computeDifficultyForDistance(5000);

  assert.equal(start.doubleBarrierChance, 0);
  assert.ok(mid.speed > start.speed);
  assert.ok(high.speed > mid.speed);
  assert.ok(high.spawnInterval < start.spawnInterval);
  assert.ok(high.doubleBarrierChance <= 0.45);
});

test('barrier lane generation always leaves at least one open lane', () => {
  for (let i = 0; i < 30; i++) {
    const blocked = selectSafeBarrierLanes(true, () => (i * 0.17) % 1);
    assert.equal(blocked.length, 2);
    const open = [0, 1, 2].filter((lane) => !blocked.includes(lane));
    assert.equal(open.length, 1);
  }
});

test('roguelike upgrade draft returns 3 unique cards and applies stacks properly', () => {
  const initial = createInitialUpgrades();
  const options = pickUpgradeDraftOptions(initial, () => 0.25);
  assert.equal(options.length, 3);
  assert.equal(new Set(options.map((o) => o.id)).size, 3);

  const afterShield = applyUpgradeChoice(initial, { shields: 1, maxShields: 3 }, 'overdrive_shield');
  assert.equal(afterShield.maxShields, 4);
  assert.equal(afterShield.shields, 4);
  assert.equal(afterShield.upgrades.overdriveShield, 1);

  const afterDouble = applyUpgradeChoice(
    afterShield.upgrades,
    { shields: afterShield.shields, maxShields: afterShield.maxShields },
    'double_pulse',
  );
  assert.equal(afterDouble.upgrades.doublePulse, 1);
});

test('upgrade draft triggers on every 1,000m milestone and persists high score & credits', () => {
  assert.equal(shouldTriggerUpgradeDraft(999, DRAFT_INTERVAL_METERS), false);
  assert.equal(shouldTriggerUpgradeDraft(1000, DRAFT_INTERVAL_METERS), true);

  const progress = computePersistedProgress(5000, 120, 7420, 85);
  assert.equal(progress.highScore, 7420);
  assert.equal(progress.totalCredits, 205);
  assert.equal(progress.isNewBest, true);

  const noNewBest = computePersistedProgress(7420, 205, 3100, 40);
  assert.equal(noNewBest.highScore, 7420);
  assert.equal(noNewBest.totalCredits, 245);
  assert.equal(noNewBest.isNewBest, false);
});

test('control mode resolution auto-detects desktop/mobile and falls back cleanly without gyro', () => {
  assert.equal(resolveControlMode('auto', false, true), 'buttons');
  assert.equal(resolveControlMode('auto', true, true), 'tilt');
  assert.equal(resolveControlMode('auto', true, false), 'buttons');
  assert.equal(resolveControlMode('tilt', false, false), 'buttons');
  assert.equal(resolveControlMode('tilt', false, true), 'tilt');
  assert.equal(resolveControlMode('buttons', true, true), 'buttons');
});

test('continuous gyro tilt maps ±3deg deadzone to center and ±25deg smoothly to full track edges', () => {
  // Inside ±3° deadzone -> dead center
  const deadzone = mapContinuousGyroTilt(2.5, 0);
  assert.equal(deadzone.targetX, 0);
  assert.equal(deadzone.bankRadians, 0);

  // Midpoint (+14° = halfway between 3° and 25°) -> +50% of roadHalfWidth
  const midRight = mapContinuousGyroTilt(14, 0);
  assert.ok(Math.abs(midRight.targetX - ROAD_HALF_WIDTH * 0.5) < 1e-6);
  assert.ok(midRight.bankRadians < 0);

  // Full tilt (-25° left, +25° right, and beyond) -> clamped smoothly to ±ROAD_HALF_WIDTH
  const fullLeft = mapContinuousGyroTilt(-25, 0);
  assert.equal(fullLeft.targetX, -ROAD_HALF_WIDTH);
  const overRight = mapContinuousGyroTilt(38, 0);
  assert.equal(overRight.targetX, ROAD_HALF_WIDTH);

  // Recalibrated baseline (+12° held steady -> 0; -13° -> full left edge)
  assert.equal(mapContinuousGyroTilt(12, 12).targetX, 0);
  assert.equal(mapContinuousGyroTilt(-13, 12).targetX, -ROAD_HALF_WIDTH);
});

test('continuous hold-to-slide steering and X/Z hitbox collision work smoothly across full road width', () => {
  // Sliding right continuously from center and clamping at +ROAD_HALF_WIDTH
  const slid = stepContinuousSteer(0, 1, 0.2);
  assert.ok(slid > 2 && slid < ROAD_HALF_WIDTH);
  const clampedRight = stepContinuousSteer(4.2, 1, 0.5);
  assert.equal(clampedRight, ROAD_HALF_WIDTH);
  const clampedLeft = stepContinuousSteer(-4.1, -1, 0.5);
  assert.equal(clampedLeft, -ROAD_HALF_WIDTH);

  // Continuous X-distance hitbox check
  assert.equal(checkContinuousHitbox(2.1, 2.8, 0.4, 1.68, 1.85), true);
  assert.equal(checkContinuousHitbox(2.1, 4.1, 0.4, 1.68, 1.85), false);
  assert.equal(checkContinuousHitbox(2.1, 2.2, 3.0, 1.68, 1.85), false);
});

