export type UpgradeId =
  | 'magnet_aura'
  | 'double_pulse'
  | 'overdrive_shield'
  | 'beat_multiplier'
  | 'phase_thrusters'
  | 'hyper_capacitor';

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  tag: string;
  description: string;
  maxStacks: number;
  accent: 'cyan' | 'gold' | 'violet';
}

export interface UpgradeState {
  magnetAura: number;
  doublePulse: number;
  overdriveShield: number;
  beatMultiplierBonus: number;
  phaseThrusters: number;
  hyperCapacitor: number;
}

export interface RunStats {
  score: number;
  distance: number;
  combo: number;
  maxCombo: number;
  orbsSliced: number;
  perfectBeats: number;
  creditsEarned: number;
  shields: number;
  maxShields: number;
}

export interface BeatJudgement {
  rating: 'PERFECT' | 'SYNC' | 'HIT';
  comboIncrement: number;
  scoreBonus: number;
}

export const BPM = 135;
export const BEAT_DURATION = 60 / BPM;
export const LANE_POSITIONS = [-3.6, 0, 3.6] as const;
export const DRAFT_INTERVAL_METERS = 1000;

export const UPGRADE_CATALOG: readonly UpgradeDef[] = [
  {
    id: 'magnet_aura',
    name: 'MAGNET AURA',
    tag: 'PASSIVE FIELD',
    description: 'Pulls nearby Rhythm Orbs and Shield Cells into your hoverbike lanes.',
    maxStacks: 3,
    accent: 'cyan',
  },
  {
    id: 'double_pulse',
    name: 'DOUBLE BLASTER PULSE',
    tag: 'WEAPON MOD',
    description: 'Pulse-Blast expands across adjacent lanes and fires a twin shockwave.',
    maxStacks: 2,
    accent: 'cyan',
  },
  {
    id: 'overdrive_shield',
    name: 'OVERDRIVE SHIELD',
    tag: 'DEFENSE CORE',
    description: 'Restores shields to full and increases maximum Shield capacity by +1.',
    maxStacks: 3,
    accent: 'gold',
  },
  {
    id: 'beat_multiplier',
    name: 'BEAT MULTIPLIER +2X',
    tag: 'RHYTHM SYNC',
    description: 'Permanently boosts your Rhythm Combo multiplier ceiling and base gain by +2x.',
    maxStacks: 3,
    accent: 'gold',
  },
  {
    id: 'phase_thrusters',
    name: 'PHASE THRUSTERS',
    tag: 'MOBILITY',
    description: '30% faster Pulse-Blast cooldown and extended invulnerable dash window.',
    maxStacks: 3,
    accent: 'violet',
  },
  {
    id: 'hyper_capacitor',
    name: 'HYPER CAPACITOR',
    tag: 'OVERDRIVE',
    description: 'Boost Pads last 40% longer and award +50% bonus credits on every smash.',
    maxStacks: 3,
    accent: 'gold',
  },
];

export function createInitialUpgrades(): UpgradeState {
  return {
    magnetAura: 0,
    doublePulse: 0,
    overdriveShield: 0,
    beatMultiplierBonus: 0,
    phaseThrusters: 0,
    hyperCapacitor: 0,
  };
}

/**
 * Evaluates how close a player action is to the 135 BPM kick beat.
 * beatPhase is normalized in [0, 1), where 0 (and 1) is the exact downbeat.
 */
export function evaluateBeatTiming(beatPhase: number): BeatJudgement {
  const normalized = ((beatPhase % 1) + 1) % 1;
  const distToBeat = Math.min(normalized, 1 - normalized);
  const secondsOffBeat = distToBeat * BEAT_DURATION;

  if (secondsOffBeat <= 0.11) {
    return { rating: 'PERFECT', comboIncrement: 2, scoreBonus: 250 };
  }
  if (secondsOffBeat <= 0.19) {
    return { rating: 'SYNC', comboIncrement: 1, scoreBonus: 150 };
  }
  return { rating: 'HIT', comboIncrement: 1, scoreBonus: 100 };
}

/**
 * Maps current combo count + roguelike beatMultiplierBonus to active score multiplier (1x..14x).
 */
export function computeComboMultiplier(combo: number, beatMultiplierBonus: number): number {
  let baseMult = 1;
  if (combo >= 12) baseMult = 8;
  else if (combo >= 6) baseMult = 4;
  else if (combo >= 2) baseMult = 2;

  return baseMult + Math.max(0, beatMultiplierBonus) * 2;
}

/**
 * Computes progressive speed (meters/sec) and spawn cadence for a given distance.
 * Keeps opening 10-15s approachable and smoothly scales across distance.
 */
export function computeDifficultyForDistance(distance: number): {
  speed: number;
  spawnInterval: number;
  doubleBarrierChance: number;
  droneChance: number;
} {
  const d = Math.max(0, distance);
  const ramp = Math.min(1, d / 4500);
  const speed = 56 + ramp * 52;
  const spawnInterval = Math.max(0.42, 0.88 - ramp * 0.42);
  const doubleBarrierChance = d < 350 ? 0 : Math.min(0.45, ((d - 350) / 3000) * 0.45);
  const droneChance = d < 250 ? 0.08 : Math.min(0.32, 0.12 + ramp * 0.2);
  return { speed, spawnInterval, doubleBarrierChance, droneChance };
}

/**
 * Generates a fair barrier lane mask for 3 lanes: guarantees at least 1 lane is open.
 */
export function selectSafeBarrierLanes(
  wantDouble: boolean,
  rng: () => number = Math.random,
): number[] {
  const lanes = [0, 1, 2];
  const openLane = Math.floor(rng() * 3);
  if (wantDouble) {
    return lanes.filter((l) => l !== openLane);
  }
  const blocked = Math.floor(rng() * 3);
  return [blocked];
}

/**
 * Picks 3 distinct eligible upgrades for the roguelike draft modal.
 */
export function pickUpgradeDraftOptions(
  upgrades: UpgradeState,
  rng: () => number = Math.random,
): UpgradeDef[] {
  const stackCount = (id: UpgradeId): number => {
    switch (id) {
      case 'magnet_aura':
        return upgrades.magnetAura;
      case 'double_pulse':
        return upgrades.doublePulse;
      case 'overdrive_shield':
        return upgrades.overdriveShield;
      case 'beat_multiplier':
        return upgrades.beatMultiplierBonus;
      case 'phase_thrusters':
        return upgrades.phaseThrusters;
      case 'hyper_capacitor':
        return upgrades.hyperCapacitor;
    }
  };

  let eligible = UPGRADE_CATALOG.filter((u) => stackCount(u.id) < u.maxStacks);
  if (eligible.length < 3) {
    eligible = [...UPGRADE_CATALOG];
  }

  const pool = [...eligible];
  const picks: UpgradeDef[] = [];
  while (picks.length < 3 && pool.length > 0) {
    const idx = Math.floor(rng() * pool.length);
    picks.push(pool.splice(idx, 1)[0]);
  }
  return picks;
}

/**
 * Applies a chosen roguelike upgrade to the upgrade state & shield stats.
 */
export function applyUpgradeChoice(
  upgrades: UpgradeState,
  stats: Pick<RunStats, 'shields' | 'maxShields'>,
  id: UpgradeId,
): { upgrades: UpgradeState; shields: number; maxShields: number } {
  const next = { ...upgrades };
  let shields = stats.shields;
  let maxShields = stats.maxShields;

  switch (id) {
    case 'magnet_aura':
      next.magnetAura += 1;
      break;
    case 'double_pulse':
      next.doublePulse += 1;
      break;
    case 'overdrive_shield':
      next.overdriveShield += 1;
      maxShields = Math.min(6, maxShields + 1);
      shields = maxShields;
      break;
    case 'beat_multiplier':
      next.beatMultiplierBonus += 1;
      break;
    case 'phase_thrusters':
      next.phaseThrusters += 1;
      break;
    case 'hyper_capacitor':
      next.hyperCapacitor += 1;
      break;
  }

  return { upgrades: next, shields, maxShields };
}

/**
 * Determines whether a new 1,000m milestone has been crossed.
 */
export function shouldTriggerUpgradeDraft(
  distance: number,
  nextMilestoneMeters: number,
): boolean {
  return distance >= nextMilestoneMeters;
}

/**
 * Computes credits awarded from a run and updates persisted best score + total credits.
 */
export function computePersistedProgress(
  prevHighScore: number,
  prevTotalCredits: number,
  runScore: number,
  runCredits: number,
): { highScore: number; totalCredits: number; isNewBest: boolean } {
  const cleanScore = Math.max(0, Math.round(runScore));
  const cleanCredits = Math.max(0, Math.round(runCredits));
  const isNewBest = cleanScore > prevHighScore;
  return {
    highScore: Math.max(prevHighScore, cleanScore),
    totalCredits: prevTotalCredits + cleanCredits,
    isNewBest,
  };
}

export type ControlModeSetting = 'auto' | 'buttons' | 'tilt';
export type ActiveControlMode = 'buttons' | 'tilt';

export const ROAD_HALF_WIDTH = 4.5;
export const TILT_DEADZONE_DEG = 3;
export const TILT_MAX_DEG = 25;
export const ANALOG_SLIDE_SPEED = 13.5;

export function resolveControlMode(
  setting: ControlModeSetting,
  isMobileDevice: boolean,
  gyroAvailable: boolean,
): ActiveControlMode {
  if (setting === 'buttons') return 'buttons';
  if (setting === 'tilt') return gyroAvailable ? 'tilt' : 'buttons';
  return isMobileDevice && gyroAvailable ? 'tilt' : 'buttons';
}

export interface ContinuousTiltResult {
  relativeDeg: number;
  normalized: number;
  targetX: number;
  bankRadians: number;
}

/**
 * Maps gyroscope gamma angle continuously to track X in [-roadHalfWidth, +roadHalfWidth].
 * Applies a ±3° neutral deadzone around the calibrated baseline and reaches full road edge at ±25°.
 */
export function mapContinuousGyroTilt(
  rawGammaDeg: number,
  baselineDeg: number,
  roadHalfWidth: number = ROAD_HALF_WIDTH,
): ContinuousTiltResult {
  const relativeDeg = Math.max(-45, Math.min(45, rawGammaDeg - baselineDeg));
  const absTilt = Math.abs(relativeDeg);

  if (absTilt <= TILT_DEADZONE_DEG) {
    return {
      relativeDeg,
      normalized: 0,
      targetX: 0,
      bankRadians: 0,
    };
  }

  const span = Math.max(1, TILT_MAX_DEG - TILT_DEADZONE_DEG);
  const mag = Math.min(1, (absTilt - TILT_DEADZONE_DEG) / span);
  const normalized = Math.sign(relativeDeg) * mag;
  const targetX = normalized * roadHalfWidth;
  const bankRadians = -normalized * 0.42;

  return {
    relativeDeg,
    normalized,
    targetX,
    bankRadians,
  };
}

/**
 * Advances continuous analog targetX from held left/right input (-1..+1) clamped to track edges.
 */
export function stepContinuousSteer(
  currentTargetX: number,
  steerAxis: number,
  dt: number,
  slideSpeed: number = ANALOG_SLIDE_SPEED,
  roadHalfWidth: number = ROAD_HALF_WIDTH,
): number {
  const next = currentTargetX + steerAxis * slideSpeed * Math.max(0, dt);
  return Math.max(-roadHalfWidth, Math.min(roadHalfWidth, next));
}

/**
 * Continuous 2D (X, Z) hitbox check between hoverbike at (playerX, 0) and an entity at (entityX, entityZ).
 */
export function checkContinuousHitbox(
  playerX: number,
  entityX: number,
  entityZ: number,
  halfWidthX: number,
  halfDepthZ: number,
): boolean {
  return Math.abs(entityZ) < halfDepthZ && Math.abs(entityX - playerX) < halfWidthX;
}


