import { SHEET, STONE_SPECS, PHYSICS_CONFIG } from './Constants.js';

/**
 * Authoritative Curling Physics Engine
 * Shared identically between single-player host and multiplayer authoritative server/room.
 */
export class PhysicsWorld {
  constructor() {
    this.stones = [];
    this.nextStoneId = 1;
    this.activeStoneId = null;

    // Sweeping state applied to the active moving stone
    // intensity: 0..1 (combined rubbing speed & active sweepers)
    // bias: -1..+1 (-1 = left side sweep / curl left, +1 = right side sweep / curl right)
    this.sweepState = {
      intensity: 0,
      bias: 0,
      activeSweepers: 0,
      isDefensive: false,
      targetStoneId: null
    };

    this.collisionEvents = [];
    this.accumulator = 0;
  }

  resetEnd() {
    this.stones = [];
    this.activeStoneId = null;
    this.sweepState = { intensity: 0, bias: 0, activeSweepers: 0 };
    this.collisionEvents = [];
  }

  /**
   * Spawn a stone at the delivery hack or at a preset position
   */
  spawnStone(teamId, x = 0, z = SHEET.THROW_Z) {
    // Clear any leftover trails from previous turns' stones
    for (const s of this.stones) {
      s.trail = [];
      s.trailFade = 0;
    }

    const stone = {
      id: this.nextStoneId++,
      teamId,
      x,
      z,
      vx: 0,
      vz: 0,
      angle: 0,        // visual rotation angle (radians)
      omega: 0,        // angular velocity (rad/s): +1 = clockwise (curls right/+X), -1 = counter-clockwise (curls left/-X)
      inPlay: true,
      launched: false,
      crossedFarHog: false,
      pastTeeLine: z >= SHEET.TEE_Z,
      touchedOtherStone: false,
      trail: [],
      trailFade: 0
    };
    this.stones.push(stone);
    this.activeStoneId = stone.id;
    return stone;
  }

  getActiveStone() {
    if (!this.activeStoneId) return null;
    return this.stones.find(s => s.id === this.activeStoneId) || null;
  }

  /**
   * WCF Rule R7(e) / Behind-the-Tee Sweeping:
   * Returns a currently moving stone that has crossed the Tee line (z >= SHEET.TEE_Z)
   * and can be swept by the defending (non-throwing) team to push it out over the back line.
   */
  getDefensiveSweepStone(throwingTeamId = null) {
    let candidate = null;
    for (const s of this.stones) {
      if (!s.inPlay || !s.launched) continue;
      const spd = Math.hypot(s.vx, s.vz);
      if (spd <= PHYSICS_CONFIG.MIN_VELOCITY) continue;
      if (s.z >= SHEET.TEE_Z) {
        s.pastTeeLine = true;
        // Prefer opponent's (throwing team's) moving stone behind the Tee line
        if (throwingTeamId === null || s.teamId === throwingTeamId || !candidate) {
          candidate = s;
        }
      }
    }
    return candidate;
  }

  /**
   * Synchronize unlaunched stone position & handle orientation with Thrower's live touch gesture
   */
  syncAimingStone({ angleDeg = 0, spinDir = 1, pullBackRatio = 0 }) {
    const stone = this.getActiveStone();
    if (!stone || stone.launched) return null;

    const rad = (angleDeg * Math.PI) / 180;
    // Stone shifts laterally with aim angle and slides back when pulled down
    stone.x = Math.sin(rad) * 0.55;
    stone.z = SHEET.THROW_Z - pullBackRatio * 0.38;
    // Handle points pre-cocked toward the chosen spin direction (CW: +35 deg, CCW: -35 deg) plus aim angle
    stone.angle = rad + (spinDir >= 0 ? 0.62 : -0.62);
    stone.spinDir = spinDir >= 0 ? 1 : -1;
    return stone;
  }

  /**
   * Launch the currently active stone
   * @param {Object} params
   * @param {number} params.speed - launch speed in m/s (between MIN_THROW_SPEED and MAX_THROW_SPEED)
   * @param {number} params.angleDeg - horizontal aim angle in degrees (-10 to +10)
   * @param {number} params.spinDir - +1 for Clockwise (CW / In-turn -> curls right), -1 for Counter-Clockwise (CCW -> curls left)
   * @param {number} params.curlStrength - spin rate multiplier (0.5 to 1.8)
   */
  launchActiveStone({ speed, angleDeg, spinDir = 1, curlStrength = 1.0 }) {
    const stone = this.getActiveStone();
    if (!stone || stone.launched) return null;

    const clampedSpeed = Math.max(
      PHYSICS_CONFIG.MIN_THROW_SPEED,
      Math.min(PHYSICS_CONFIG.MAX_THROW_SPEED, speed)
    );
    const rad = (angleDeg * Math.PI) / 180;

    stone.vx = Math.sin(rad) * clampedSpeed;
    stone.vz = Math.cos(rad) * clampedSpeed;
    stone.omega = spinDir * (2.6 * curlStrength);
    stone.launched = true;
    stone.trail = [{ x: stone.x, z: stone.z, sweepIntensity: 0 }];
    stone.trailFade = 1.0;
    this.sweepState.intensity = 0;
    this.sweepState.bias = 0;

    return stone;
  }

  /**
   * Apply sweeping input from 1 or more sweepers (Throwing team or Defending team behind the Tee line)
   * @param {number} deltaIntensity - instantaneous rub power (0..1)
   * @param {number} bias - lateral brush position (-1 left to +1 right)
   * @param {number} sweeperCount - number of simultaneous sweepers
   * @param {boolean} isDefensive - true if defending team is sweeping a stone behind the Tee line (z >= SHEET.TEE_Z)
   * @param {number|null} targetStoneId - optional target stone ID behind the Tee line
   */
  applySweepImpulse(deltaIntensity, bias = 0, sweeperCount = 1, isDefensive = false, targetStoneId = null) {
    // Multi-sweeper synergy bonus (up to 4 sweepers in 5v5)
    const teamMultiplier = 1 + Math.min(3, Math.max(0, sweeperCount - 1)) * 0.22;
    const boosted = Math.min(1.0, deltaIntensity * teamMultiplier);
    this.sweepState.intensity = Math.min(1.0, Math.max(this.sweepState.intensity, boosted));
    this.sweepState.bias = Math.max(-1, Math.min(1, bias));
    this.sweepState.activeSweepers = sweeperCount;
    this.sweepState.isDefensive = Boolean(isDefensive);
    if (targetStoneId !== null) {
      this.sweepState.targetStoneId = targetStoneId;
    }
  }

  /**
   * Advance physics simulation by elapsed seconds using fixed timestep
   */
  update(dt) {
    this.collisionEvents.length = 0;
    const clampedDt = Math.min(dt, 0.1);
    this.accumulator += clampedDt;

    const fixedDt = PHYSICS_CONFIG.FIXED_DT;
    while (this.accumulator >= fixedDt) {
      this.stepFixed(fixedDt);
      this.accumulator -= fixedDt;
    }
  }

  stepFixed(dt) {
    // Decay sweep intensity naturally if player stops rubbing
    this.sweepState.intensity = Math.max(
      0,
      this.sweepState.intensity - PHYSICS_CONFIG.SWEEP_DECAY_RATE * dt
    );
    if (this.sweepState.intensity < 0.02) {
      this.sweepState.bias *= 0.9;
      this.sweepState.activeSweepers = 0;
      this.sweepState.isDefensive = false;
      this.sweepState.targetStoneId = null;
    }

    const activeStone = this.getActiveStone();

    for (const stone of this.stones) {
      if (!stone.inPlay || !stone.launched) continue;

      // Update WCF Tee Line crossing flag (Z >= 28.0m)
      stone.pastTeeLine = stone.z >= SHEET.TEE_Z;

      const speed = Math.hypot(stone.vx, stone.vz);
      if (speed <= PHYSICS_CONFIG.MIN_VELOCITY) {
        stone.vx = 0;
        stone.vz = 0;
        stone.omega *= 0.85;
        if (Math.abs(stone.omega) < 0.05) stone.omega = 0;

        // Smoothly fade out any remaining trail tail within 0.5 seconds after stopping
        if (stone.trailFade > 0) {
          stone.trailFade = Math.max(0, stone.trailFade - dt * 2.2);
          if (stone.trailFade <= 0) {
            stone.trail = [];
          }
        } else if (stone.trail && stone.trail.length > 0) {
          stone.trail = [];
        }
        continue;
      }

      // Direction unit vector
      const dirX = stone.vx / speed;
      const dirZ = stone.vz / speed;

      // Determine effective sweeping on the primary moving stone or a Behind-the-Tee defensive target stone
      const isTarget =
        (this.sweepState.targetStoneId && stone.id === this.sweepState.targetStoneId) ||
        (activeStone && stone.id === activeStone.id) ||
        (this.sweepState.isDefensive && stone.pastTeeLine);
      const sweepInt = isTarget ? this.sweepState.intensity : 0;
      const sweepBias = isTarget ? this.sweepState.bias : 0;

      // 1. Longitudinal Friction Deceleration
      // In curling, friction increases slightly at very low speeds as the pebble bites
      const lowSpeedFactor = speed < 0.75
        ? 1 + ((0.75 - speed) / 0.75) * (PHYSICS_CONFIG.LOW_SPEED_DECEL / PHYSICS_CONFIG.BASE_DECEL)
        : 1.0;

      // Behind the Tee line (pastTeeLine === true), defensive push-out sweeping cuts through low-speed pebble bite
      // so the defending team can push an opponent stone across the back line (29.83m + radius)
      const maxReduction =
        stone.pastTeeLine && this.sweepState.isDefensive
          ? Math.max(PHYSICS_CONFIG.SWEEP_FRICTION_REDUCTION_MAX, 0.56)
          : PHYSICS_CONFIG.SWEEP_FRICTION_REDUCTION_MAX;
      const frictionMultiplier = 1.0 - sweepInt * maxReduction;
      const decel = PHYSICS_CONFIG.BASE_DECEL * lowSpeedFactor * frictionMultiplier;

      const newSpeed = Math.max(0, speed - decel * dt);

      // 2. Lateral Curl Force (Perpendicular to velocity vector)
      // Right-hand perpendicular vector in (X, Z) when moving towards +Z is (+dirZ, -dirX)
      const perpX = dirZ;
      const perpZ = -dirX;

      // Curl is proportional to spin sign/magnitude and increases as the stone slows down
      const spinSign = Math.sign(stone.omega);
      const spinFactor = Math.min(1.5, Math.abs(stone.omega) / 2.2);
      // Curling stones curl more noticeably in the second half of the sheet
      const speedCurveFactor = Math.min(1.45, 0.45 + 0.72 / Math.max(0.35, speed));

      // Biased sweeping: sweeping harder on one side induces extra lateral curl
      const biasCurlAccel = sweepInt * sweepBias * PHYSICS_CONFIG.SWEEP_CURL_BOOST_MAX * 0.045;
      // Straight sweeping slightly keeps the stone straighter unless biased
      const straightSweepDamp = 1.0 - sweepInt * (1.0 - Math.abs(sweepBias)) * 0.18;

      const curlAccel =
        spinSign *
        spinFactor *
        PHYSICS_CONFIG.CURL_FACTOR *
        speedCurveFactor *
        straightSweepDamp +
        biasCurlAccel;

      // Apply deceleration along velocity + lateral curl acceleration
      stone.vx = dirX * newSpeed + perpX * curlAccel * dt;
      stone.vz = dirZ * newSpeed + perpZ * curlAccel * dt;

      // Integrate position
      stone.x += stone.vx * dt;
      stone.z += stone.vz * dt;

      // Integrate spin
      stone.angle += stone.omega * dt;
      const spinDecay = PHYSICS_CONFIG.SPIN_DECAY * frictionMultiplier * dt;
      if (Math.abs(stone.omega) > spinDecay) {
        stone.omega -= Math.sign(stone.omega) * spinDecay;
      } else {
        stone.omega = 0;
      }

      // Check far hog line crossing
      if (stone.z >= SHEET.FAR_HOG_Z) {
        stone.crossedFarHog = true;
      }

      // Record short comet-tail trail (last 18 points) while stone is actively sliding
      stone.trailFade = 1.0;
      const lastPt = stone.trail[stone.trail.length - 1];
      if (!lastPt || Math.hypot(stone.x - lastPt.x, stone.z - lastPt.z) > 0.09) {
        stone.trail.push({
          x: stone.x,
          z: stone.z,
          sweepIntensity: sweepInt
        });
        if (stone.trail.length > 18) {
          stone.trail.shift();
        }
      }

      // Out-of-bounds check (side boards or back line)
      // Side boards: if edge of stone touches side wall
      if (Math.abs(stone.x) + STONE_SPECS.RADIUS > SHEET.HALF_WIDTH) {
        stone.inPlay = false;
        stone.vx = 0;
        stone.vz = 0;
        stone.trail = [];
        stone.trailFade = 0;
      }
      // Back line (WCF Rule R6e): stone is removed only when its entire inner edge has completely crossed
      // the outer edge of the back line (29.83m + stone radius + stroke tolerance)
      const backLineLimit =
        SHEET.BACK_LINE_Z + STONE_SPECS.RADIUS + (STONE_SPECS.BITER_RING_STROKE_TOLERANCE || 0.025);
      if (stone.z > backLineLimit || stone.z > SHEET.END_BOARD_Z) {
        stone.inPlay = false;
        stone.vx = 0;
        stone.vz = 0;
        stone.trail = [];
        stone.trailFade = 0;
      }
    }

    // 3. Stone-to-Stone Elastic Collisions
    this.resolveCollisions();
  }

  resolveCollisions() {
    const minDist = STONE_SPECS.RADIUS * 2;
    const n = this.stones.length;

    for (let i = 0; i < n; i++) {
      const a = this.stones[i];
      if (!a.inPlay || !a.launched) continue;

      for (let j = i + 1; j < n; j++) {
        const b = this.stones[j];
        if (!b.inPlay || !b.launched) continue;

        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const distSq = dx * dx + dz * dz;

        if (distSq < minDist * minDist && distSq > 1e-9) {
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const nz = dz / dist;

          // Positional correction to prevent overlap
          const overlap = minDist - dist;
          a.x -= nx * (overlap * 0.5);
          a.z -= nz * (overlap * 0.5);
          b.x += nx * (overlap * 0.5);
          b.z += nz * (overlap * 0.5);

          // Relative velocity
          const rvx = b.vx - a.vx;
          const rvz = b.vz - a.vz;
          const velAlongNormal = rvx * nx + rvz * nz;

          if (velAlongNormal < 0) {
            const e = STONE_SPECS.RESTITUTION;
            const impulse = -(1 + e) * velAlongNormal * 0.5; // equal masses

            const ix = impulse * nx;
            const iz = impulse * nz;

            a.vx -= ix;
            a.vz -= iz;
            b.vx += ix;
            b.vz += iz;

            // Tangential friction transfers a bit of spin on angled hits
            const tx = -nz;
            const tz = nx;
            const velAlongTangent = rvx * tx + rvz * tz;
            const tangentImpulse = -velAlongTangent * STONE_SPECS.CONTACT_FRICTION * 0.5;

            a.vx -= tangentImpulse * tx;
            a.vz -= tangentImpulse * tz;
            b.vx += tangentImpulse * tx;
            b.vz += tangentImpulse * tz;

            a.omega += velAlongTangent * 0.45;
            b.omega -= velAlongTangent * 0.45;

            a.touchedOtherStone = true;
            b.touchedOtherStone = true;

            this.collisionEvents.push({
              x: (a.x + b.x) * 0.5,
              z: (a.z + b.z) * 0.5,
              intensity: Math.min(1, Math.abs(velAlongNormal) / 2.8)
            });
          }
        }
      }
    }
  }

  /**
   * Check whether all stones in play have come to a complete rest
   */
  areAllStonesStopped() {
    for (const s of this.stones) {
      if (!s.inPlay || !s.launched) continue;
      if (Math.hypot(s.vx, s.vz) > PHYSICS_CONFIG.MIN_VELOCITY) {
        return false;
      }
    }
    return true;
  }

  /**
   * Enforce Hog Line rule once a shot finishes:
   * A stone that stops short of the far hog line (Z < FAR_HOG_Z) without hitting another stone is removed.
   */
  finalizeShotRules() {
    const removedIds = [];
    for (const s of this.stones) {
      if (!s.inPlay || !s.launched) continue;
      if (!s.crossedFarHog && !s.touchedOtherStone && s.z < SHEET.FAR_HOG_Z) {
        s.inPlay = false;
        removedIds.push(s.id);
      }
    }
    return removedIds;
  }

  /**
   * Compute official WCF (World Curling Federation) House scoring with Biter rule:
   * - A stone is eligible to score if any part of its outer perimeter touches or overlaps
   *   the outer edge of the 12-foot house ring:
   *   distanceFromTee <= SHEET.HOUSE_12FT_RADIUS + STONE_SPECS.RADIUS + BITER_RING_STROKE_TOLERANCE
   * - The team with the stone closest to the Tee (0, SHEET.TEE_Z) scores +1 point for each of its
   *   eligible stones that is closer to the Tee than the opponent's closest eligible stone.
   */
  evaluateHouseScore() {
    const house12FtRadius = SHEET.HOUSE_12FT_RADIUS ?? SHEET.HOUSE_RADII.OUTER_12FT;
    const stoneRadius = STONE_SPECS.RADIUS;
    const strokeTolerance = STONE_SPECS.BITER_RING_STROKE_TOLERANCE ?? 0.025;
    const maxBiterDist = house12FtRadius + stoneRadius + strokeTolerance;

    const candidates = [];

    for (const s of this.stones) {
      s.isInHouse = false;
      s.isBiter = false;
      s.isScoring = false;
      s.scoreRank = null;
      s.distFromTee = Infinity;

      if (!s.inPlay || !s.launched) continue;

      const distFromTee = Math.hypot(s.x, s.z - SHEET.TEE_Z);
      s.distFromTee = distFromTee;

      // WCF Biter judgment: outer edge of stone touches or lies within the 12-foot ring
      if (distFromTee <= maxBiterDist) {
        s.isInHouse = true;
        s.isBiter = distFromTee > house12FtRadius - stoneRadius * 0.5;
        candidates.push({
          stone: s,
          id: s.id,
          teamId: s.teamId,
          distance: distFromTee,
          edgeDistance: distFromTee - stoneRadius
        });
      }
    }

    candidates.sort((a, b) => a.distance - b.distance);

    if (candidates.length === 0) {
      return {
        leadingTeamId: null,
        points: 0,
        scoringStoneIds: [],
        rankedStones: [],
        maxBiterDist
      };
    }

    const leadingTeamId = candidates[0].teamId;
    const scoringStoneIds = [];

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (c.teamId === leadingTeamId) {
        scoringStoneIds.push(c.id);
        c.stone.isScoring = true;
        c.stone.scoreRank = scoringStoneIds.length;
      } else {
        break;
      }
    }

    return {
      leadingTeamId,
      points: scoringStoneIds.length,
      scoringStoneIds,
      rankedStones: candidates,
      maxBiterDist
    };
  }

  calculateHouseScore() {
    return this.evaluateHouseScore();
  }

  /**
   * Predict trajectory for Thrower aim line preview
   */
  predictTrajectory({ speed, angleDeg, spinDir, curlStrength = 1.0 }, maxSteps = 520) {
    const simDt = 1 / 30;
    const clampedSpeed = Math.max(
      PHYSICS_CONFIG.MIN_THROW_SPEED,
      Math.min(PHYSICS_CONFIG.MAX_THROW_SPEED, speed)
    );
    const rad = (angleDeg * Math.PI) / 180;
    const activeStone = this.getActiveStone();

    let x = activeStone && !activeStone.launched ? activeStone.x : 0;
    let z = activeStone && !activeStone.launched ? activeStone.z : SHEET.THROW_Z;
    let vx = Math.sin(rad) * clampedSpeed;
    let vz = Math.cos(rad) * clampedSpeed;
    let omega = spinDir * (2.6 * curlStrength);

    const points = [{ x, z }];

    for (let i = 0; i < maxSteps; i++) {
      const spd = Math.hypot(vx, vz);
      if (spd <= PHYSICS_CONFIG.MIN_VELOCITY) break;

      const dirX = vx / spd;
      const dirZ = vz / spd;

      const lowSpeedFactor = spd < 0.75
        ? 1 + ((0.75 - spd) / 0.75) * (PHYSICS_CONFIG.LOW_SPEED_DECEL / PHYSICS_CONFIG.BASE_DECEL)
        : 1.0;

      const decel = PHYSICS_CONFIG.BASE_DECEL * lowSpeedFactor;
      const newSpd = Math.max(0, spd - decel * simDt);

      const perpX = dirZ;
      const perpZ = -dirX;
      const spinSign = Math.sign(omega);
      const spinFactor = Math.min(1.5, Math.abs(omega) / 2.2);
      const speedCurveFactor = Math.min(1.45, 0.45 + 0.72 / Math.max(0.35, spd));
      const curlAccel = spinSign * spinFactor * PHYSICS_CONFIG.CURL_FACTOR * speedCurveFactor;

      vx = dirX * newSpd + perpX * curlAccel * simDt;
      vz = dirZ * newSpd + perpZ * curlAccel * simDt;
      x += vx * simDt;
      z += vz * simDt;

      const spinDecay = PHYSICS_CONFIG.SPIN_DECAY * simDt;
      omega = Math.abs(omega) > spinDecay ? omega - Math.sign(omega) * spinDecay : 0;

      points.push({ x, z });
      if (z > SHEET.END_BOARD_Z || Math.abs(x) > SHEET.HALF_WIDTH) break;
    }

    return points;
  }

  /**
   * Serialize state for WebSocket network sync
   */
  serialize() {
    return {
      activeStoneId: this.activeStoneId,
      sweepState: { ...this.sweepState },
      stones: this.stones.map(s => ({
        id: s.id,
        teamId: s.teamId,
        x: Number(s.x.toFixed(4)),
        z: Number(s.z.toFixed(4)),
        vx: Number(s.vx.toFixed(4)),
        vz: Number(s.vz.toFixed(4)),
        angle: Number(s.angle.toFixed(3)),
        omega: Number(s.omega.toFixed(3)),
        inPlay: s.inPlay,
        launched: s.launched,
        crossedFarHog: s.crossedFarHog,
        touchedOtherStone: s.touchedOtherStone
      }))
    };
  }

  /**
   * Apply state snapshot from authoritative host/server
   */
  applySnapshot(snapshot) {
    if (!snapshot) return;
    this.activeStoneId = snapshot.activeStoneId;
    if (snapshot.sweepState) {
      this.sweepState = { ...snapshot.sweepState };
    }
    const existingMap = new Map(this.stones.map(s => [s.id, s]));
    this.stones = snapshot.stones.map(netStone => {
      const prev = existingMap.get(netStone.id);
      const isMoving = Math.hypot(netStone.vx, netStone.vz) > PHYSICS_CONFIG.MIN_VELOCITY;
      const trail = prev && isMoving ? prev.trail : [];
      if (isMoving) {
        const lastPt = trail[trail.length - 1];
        if (!lastPt || Math.hypot(netStone.x - lastPt.x, netStone.z - lastPt.z) > 0.09) {
          trail.push({
            x: netStone.x,
            z: netStone.z,
            sweepIntensity: this.sweepState.intensity
          });
          if (trail.length > 18) trail.shift();
        }
      }
      return {
        ...netStone,
        trail,
        trailFade: isMoving ? 1.0 : 0
      };
    });
  }
}
