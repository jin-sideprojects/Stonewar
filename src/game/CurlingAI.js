import { SHEET, STONE_SPECS, PHYSICS_CONFIG } from '../physics/Constants.js';

/**
 * AI Difficulty Presets
 * Controls aiming angle noise, launch speed error, and sweeping precision
 */
export const AI_DIFFICULTIES = {
  ROOKIE: {
    id: 'ROOKIE',
    label: '쉬움 (ROOKIE)',
    angleErrorDeg: 1.15,
    speedError: 0.22,
    sweepEfficiency: 0.45
  },
  PRO: {
    id: 'PRO',
    label: '보통 (PRO)',
    angleErrorDeg: 0.48,
    speedError: 0.09,
    sweepEfficiency: 0.78
  },
  MASTER: {
    id: 'MASTER',
    label: '어려움 (MASTER)',
    angleErrorDeg: 0.14,
    speedError: 0.03,
    sweepEfficiency: 0.98
  }
};

/**
 * Tactical Curling AI Engine (Team Magenta Bot)
 * Analyzes the current ice state, plans Draw / Takeout / Guard shots using trajectory simulation,
 * animates a 1.2~1.8s thinking/aiming phase, and dynamically sweeps its own sliding stone.
 */
export class CurlingAI {
  constructor(physics) {
    this.physics = physics;
    this.difficulty = AI_DIFFICULTIES.PRO;
    this.aiTeamId = 1; // Team Magenta

    // Current turn plan
    this.currentPlan = null;
    this.thinkingElapsed = 0;
    this.thinkingDuration = 1.45;
    this.isThinking = false;
  }

  setDifficulty(diffKey) {
    if (AI_DIFFICULTIES[diffKey]) {
      this.difficulty = AI_DIFFICULTIES[diffKey];
    }
  }

  /**
   * Analyze the sheet and select the optimal tactical shot:
   * 1. TAKEOUT: If player (Cyan, team 0) holds the #1 scoring stone inside the 8-foot ring (dist < 1.35m)
   * 2. GUARD: If AI (Magenta, team 1) already holds the #1 scoring stone close to the button (dist < 0.75m)
   * 3. DRAW: Otherwise, draw to the best open spot near the Tee (0, SHEET.TEE_Z)
   */
  planShot() {
    const scoreState = this.physics.calculateHouseScore();
    const ranked = scoreState.rankedStones || [];
    const bestStone = ranked.length > 0 ? ranked[0] : null;

    let tactic = 'DRAW';
    let tacticLabel = '드로우 (DRAW TO BUTTON)';
    let targetX = 0;
    let targetZ = SHEET.TEE_Z;
    let desiredStopSpeed = true; // true for Draw/Guard (stone stops at target), false for Takeout (hits target with high velocity)

    if (bestStone && bestStone.teamId !== this.aiTeamId && bestStone.distance < 1.38) {
      // Opponent (Player) is sitting #1 in the house -> Attempt TAKEOUT!
      tactic = 'TAKEOUT';
      tacticLabel = '테이크아웃 (TAKEOUT)';
      targetX = bestStone.stone.x;
      targetZ = bestStone.stone.z;
      desiredStopSpeed = false;
    } else if (bestStone && bestStone.teamId === this.aiTeamId && bestStone.distance < 0.85) {
      // AI is already sitting #1 near the button -> Place a center/corner GUARD in front of the house!
      tactic = 'GUARD';
      tacticLabel = '프리가드 방어 (CENTER GUARD)';
      targetX = bestStone.stone.x * 0.7 + (Math.random() - 0.5) * 0.25;
      targetZ = SHEET.TEE_Z - 2.35; // Front of the 12ft ring in the Free Guard Zone
      desiredStopSpeed = true;
    } else {
      // House is open or contested outer ring -> DRAW around any front guards toward the Button
      tactic = 'DRAW';
      tacticLabel = '드로우 (DRAW TO TEE)';
      // Find an open spot near the Tee
      const offsets = [
        { x: 0, z: SHEET.TEE_Z },
        { x: 0.32, z: SHEET.TEE_Z - 0.15 },
        { x: -0.32, z: SHEET.TEE_Z - 0.15 },
        { x: 0.18, z: SHEET.TEE_Z + 0.22 },
        { x: -0.18, z: SHEET.TEE_Z + 0.22 }
      ];
      let chosen = offsets[0];
      for (const cand of offsets) {
        const blocked = this.physics.stones.some(
          s => s.inPlay && s.launched && Math.hypot(s.x - cand.x, s.z - cand.z) < STONE_SPECS.RADIUS * 2.4
        );
        if (!blocked) {
          chosen = cand;
          break;
        }
      }
      targetX = chosen.x;
      targetZ = chosen.z;
      desiredStopSpeed = true;
    }

    // Search candidate trajectories (both CW and CCW spins) to find the best angle & speed
    const idealShot = this.solveTrajectory(targetX, targetZ, desiredStopSpeed);

    // Apply difficulty-based human-like execution error
    const diff = this.difficulty;
    const angleNoise = (Math.random() * 2 - 1) * diff.angleErrorDeg;
    const speedNoise = (Math.random() * 2 - 1) * diff.speedError;

    const finalSpeed = Math.max(
      PHYSICS_CONFIG.MIN_THROW_SPEED,
      Math.min(PHYSICS_CONFIG.MAX_THROW_SPEED, idealShot.speed + speedNoise)
    );
    const finalAngleDeg = Math.max(-7.5, Math.min(7.5, idealShot.angleDeg + angleNoise));
    const finalPowerRatio =
      (finalSpeed - PHYSICS_CONFIG.MIN_THROW_SPEED) /
      (PHYSICS_CONFIG.MAX_THROW_SPEED - PHYSICS_CONFIG.MIN_THROW_SPEED);

    this.currentPlan = {
      tactic,
      tacticLabel,
      targetX,
      targetZ,
      idealSpeed: idealShot.speed,
      idealAngleDeg: idealShot.angleDeg,
      speed: finalSpeed,
      angleDeg: Number(finalAngleDeg.toFixed(2)),
      spinDir: idealShot.spinDir,
      curlStrength: 1.0,
      powerRatio: Number(finalPowerRatio.toFixed(3))
    };

    this.thinkingElapsed = 0;
    this.thinkingDuration = 1.3 + Math.random() * 0.45; // 1.3s ~ 1.75s natural thinking animation
    this.isThinking = true;

    return this.currentPlan;
  }

  /**
   * Inverse trajectory solver using physics.predictTrajectory
   */
  solveTrajectory(targetX, targetZ, shouldStopAtTarget) {
    let bestCandidate = {
      speed: shouldStopAtTarget ? 3.85 : 4.38,
      angleDeg: 0,
      spinDir: targetX >= 0 ? -1 : 1,
      cost: Infinity
    };

    const speeds = shouldStopAtTarget
      ? [3.48, 3.58, 3.68, 3.76, 3.82, 3.85, 3.90, 3.96]
      : [4.22, 4.38, 4.55];

    const spins = [1, -1];

    for (const spinDir of spins) {
      for (const speed of speeds) {
        for (let angleDeg = -6.0; angleDeg <= 6.0; angleDeg += 0.4) {
          const pts = this.physics.predictTrajectory({
            speed,
            angleDeg,
            spinDir,
            curlStrength: 1.0
          });

          if (shouldStopAtTarget) {
            // For DRAW / GUARD, evaluate the resting endpoint of the trajectory
            const endPt = pts[pts.length - 1];
            const distErr = Math.hypot(endPt.x - targetX, endPt.z - targetZ);

            // Also check if the path collides prematurely with a front guard
            let guardPenalty = 0;
            for (let i = 5; i < pts.length - 6; i += 4) {
              const p = pts[i];
              if (p.z >= targetZ - 0.6) break;
              for (const s of this.physics.stones) {
                if (!s.inPlay || !s.launched) continue;
                if (Math.hypot(s.x - p.x, s.z - p.z) < STONE_SPECS.RADIUS * 2.05) {
                  guardPenalty += 3.5;
                }
              }
            }

            const cost = distErr + guardPenalty;
            if (cost < bestCandidate.cost) {
              bestCandidate = { speed, angleDeg, spinDir, cost };
            }
          } else {
            // For TAKEOUT, evaluate closest pass to (targetX, targetZ) while still moving fast
            let minPassErr = Infinity;
            for (const p of pts) {
              if (Math.abs(p.z - targetZ) < 0.45) {
                const err = Math.hypot(p.x - targetX, p.z - targetZ);
                if (err < minPassErr) minPassErr = err;
              }
            }
            if (minPassErr < bestCandidate.cost) {
              bestCandidate = { speed, angleDeg, spinDir, cost: minPassErr };
            }
          }
        }
      }
    }

    return bestCandidate;
  }

  /**
   * Step the AI's 1.2~1.8s pre-throw aiming animation
   * Returns { readyToThrow: boolean, liveParams: Object }
   */
  updateThinking(dt) {
    if (!this.isThinking || !this.currentPlan) {
      return { readyToThrow: false, liveParams: null };
    }

    this.thinkingElapsed += dt;
    const progress = Math.min(1, this.thinkingElapsed / this.thinkingDuration);

    // Smooth ease-out interpolation + subtle human aiming oscillation that settles at progress -> 1
    const ease = 1 - Math.pow(1 - progress, 3);
    const searchWobble = Math.sin(progress * Math.PI * 3.5) * (1 - ease) * 2.2;

    const currentAngle = this.currentPlan.angleDeg * ease + searchWobble;
    const currentPower = 0.28 + (this.currentPlan.powerRatio - 0.28) * ease;
    const currentSpeed =
      PHYSICS_CONFIG.MIN_THROW_SPEED +
      currentPower * (PHYSICS_CONFIG.MAX_THROW_SPEED - PHYSICS_CONFIG.MIN_THROW_SPEED);

    const liveParams = {
      speed: currentSpeed,
      angleDeg: Number(currentAngle.toFixed(2)),
      spinDir: this.currentPlan.spinDir,
      curlStrength: 1.0,
      powerRatio: Number(currentPower.toFixed(3)),
      pullBackRatio: Number((ease * 0.72).toFixed(3)),
      isDragging: true
    };

    if (progress >= 1) {
      this.isThinking = false;
      return {
        readyToThrow: true,
        liveParams: {
          speed: this.currentPlan.speed,
          angleDeg: this.currentPlan.angleDeg,
          spinDir: this.currentPlan.spinDir,
          curlStrength: 1.0,
          powerRatio: this.currentPlan.powerRatio,
          pullBackRatio: 0,
          isDragging: false
        }
      };
    }

    return {
      readyToThrow: false,
      liveParams
    };
  }

  /**
   * Dynamically decides whether the AI should sweep its currently sliding stone
   * Called every frame while AI stone is sliding
   */
  computeLiveSweeping(activeStone) {
    if (!activeStone || !activeStone.launched || !this.currentPlan) {
      return { shouldSweep: false, intensity: 0, bias: 0, callSignal: null };
    }

    // Only sweep Draw or Guard shots when they appear short of targetZ, or adjust line
    const speed = Math.hypot(activeStone.vx, activeStone.vz);
    if (speed < 0.15) {
      return { shouldSweep: false, intensity: 0, bias: 0, callSignal: null };
    }

    const remainingDist = this.currentPlan.targetZ - activeStone.z;
    if (remainingDist <= 0.3) {
      return { shouldSweep: false, intensity: 0, bias: 0, callSignal: 'STOP' };
    }

    // Estimate stopping distance without sweeping: d ≈ v^2 / (2 * a_avg)
    const avgDecel = PHYSICS_CONFIG.BASE_DECEL * 1.14;
    const predictedStopDist = (speed * speed) / (2 * avgDecel);
    const shortfall = remainingDist - predictedStopDist;

    const eff = this.difficulty.sweepEfficiency;

    if (shortfall > 0.25 && this.currentPlan.tactic !== 'TAKEOUT') {
      // Stone is running short -> AI sweeps hard!
      const intensity = Math.min(1.0, (0.45 + shortfall * 0.35) * eff);
      const lateralErr = this.currentPlan.targetX - activeStone.x;
      const bias = Math.max(-0.85, Math.min(0.85, lateralErr * 1.2));
      return {
        shouldSweep: true,
        intensity,
        bias,
        callSignal: Math.abs(bias) > 0.45 ? 'CURL' : 'SWEEP'
      };
    }

    return {
      shouldSweep: false,
      intensity: 0,
      bias: 0,
      callSignal: null
    };
  }

  /**
   * WCF Behind-the-Tee Defensive Sweeping by AI:
   * When the Player's (Cyan) stone crosses the Tee line (z >= SHEET.TEE_Z = 28.0m)
   * and would otherwise stop inside the House rings, AI sweeps aggressively in front of it
   * to push it deeper (away from the Tee or completely out over the Back Line).
   */
  computeDefensiveSweeping(targetStone) {
    if (!targetStone || !targetStone.inPlay || !targetStone.launched) {
      return { shouldSweep: false, intensity: 0, bias: 0 };
    }

    // Only opponent (Player) stones that have passed the Tee line (z >= 28.0m) and are moving away (+vz > 0)
    if (targetStone.teamId === this.aiTeamId || targetStone.z < SHEET.TEE_Z || targetStone.vz <= 0.01) {
      return { shouldSweep: false, intensity: 0, bias: 0 };
    }

    const speed = Math.hypot(targetStone.vx, targetStone.vz);
    if (speed <= PHYSICS_CONFIG.MIN_VELOCITY) {
      return { shouldSweep: false, intensity: 0, bias: 0 };
    }

    // Estimate where the opponent stone will stop without sweeping
    const avgDecel = PHYSICS_CONFIG.BASE_DECEL * 1.2;
    const predictedStopZ = targetStone.z + (speed * speed) / (2 * avgDecel);
    const backOutZ =
      SHEET.BACK_LINE_Z + STONE_SPECS.RADIUS + (STONE_SPECS.BITER_RING_STROKE_TOLERANCE || 0.025);

    // If the stone is already fast enough to fly way out of play on its own, no need to sweep;
    // otherwise sweep hard to push it further away from the Tee / out over the back line!
    if (predictedStopZ < backOutZ + 0.35) {
      const eff = this.difficulty.sweepEfficiency;
      return {
        shouldSweep: true,
        intensity: Math.min(1.0, 0.92 * eff),
        bias: 0
      };
    }

    return { shouldSweep: false, intensity: 0, bias: 0 };
  }
}
