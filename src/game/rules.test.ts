import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyUpgradeChoice,
  computeComboMultiplier,
  computeDifficultyForDistance,
  computePersistedProgress,
  createInitialUpgrades,
  DRAFT_INTERVAL_METERS,
  evaluateBeatTiming,
  evaluateGyroTilt,
  pickUpgradeDraftOptions,
  resolveControlMode,
  selectSafeBarrierLanes,
  shouldTriggerUpgradeDraft,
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

test('gyro tilt enforces ±8deg deadzone, ±22deg lane threshold, baseline recalibration, and anti-jitter cooldown', () => {
  // Within ±8° deadzone -> zero steering and zero bank
  const calm = evaluateGyroTilt(6, 0, 0, true, 0.016);
  assert.equal(calm.steerDelta, 0);
  assert.equal(calm.bankRadians, 0);

  // Mid tilt (15°) -> banks bike smoothly without triggering lane switch
  const mid = evaluateGyroTilt(15, 0, 0, true, 0.016);
  assert.equal(mid.steerDelta, 0);
  assert.ok(mid.bankRadians < 0);

  // Past +22° -> triggers right lane switch and sets cooldown + disarms neutralReady
  const rightSwitch = evaluateGyroTilt(25, 0, 0, true, 0.016);
  assert.equal(rightSwitch.steerDelta, 1);
  assert.ok(rightSwitch.nextCooldown > 0.3);
  assert.equal(rightSwitch.nextNeutralReady, false);

  // Sustained shake at +24° before re-entering neutral -> does not double-fire
  const jitter = evaluateGyroTilt(24, 0, 0, rightSwitch.nextNeutralReady, 0.016);
  assert.equal(jitter.steerDelta, 0);

  // Recalibrated baseline at +18° makes +18° neutral and -6° (-24° relative) steer left
  const recenteredNeutral = evaluateGyroTilt(18, 18, 0, true, 0.016);
  assert.equal(recenteredNeutral.steerDelta, 0);
  const recenteredLeft = evaluateGyroTilt(-6, 18, 0, true, 0.016);
  assert.equal(recenteredLeft.steerDelta, -1);
});
