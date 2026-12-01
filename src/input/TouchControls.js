import { PHYSICS_CONFIG } from '../physics/Constants.js';

/**
 * Mobile-First Touch & Pointer Gesture Controller
 *
 * Supports two role-specific interaction modes:
 * 1. THROWER Mode:
 *    - Drag horizontally to adjust launch angle (-7.5° to +7.5°)
 *    - Pull back (downwards) to stretch the on-ice Power Tension Gauge (GUARD -> DRAW/TEE -> TAKEOUT)
 *    - Or flick forward (upwards) to launch with swipe speed
 * 2. SWEEPER Mode:
 *    - Rapid left-right rubbing (scrubbing) on the upper ice region ahead of the stone
 *    - Measures instantaneous horizontal scrub velocity -> reduces friction (increases distance)
 *    - Measures lateral finger position relative to center -> applies left/right directional curl bias
 */
export class TouchControls {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.interactionMode = 'NONE'; // 'THROWER' | 'SWEEPER' | 'NONE'

    // Thrower Aim State
    this.aimState = {
      angleDeg: 0,
      spinDir: 1,       // +1: Clockwise (CW ↻ / Right Curl), -1: Counter-Clockwise (CCW ↺ / Left Curl)
      curlStrength: 1.0,
      powerRatio: 0.55, // 0..1 (55% = exact center of HOUSE TEE at Z=28.0m)
      isDragging: false,
      pullBackPx: 0,
      pullBackRatio: 0  // 0..1 visual tension stretch
    };

    // Gesture tracking
    this.pointerActive = false;
    this.pointerId = null;
    this.startX = 0;
    this.startY = 0;
    this.initialAngleDeg = 0;
    this.lastX = 0;
    this.lastY = 0;
    this.lastTime = 0;
    this.velocitySamples = [];

    // Sweeper gesture tracking
    this.lastSweepX = 0;
    this.lastSweepTime = 0;
    this.lastDirectionSign = 0;

    this.bindEvents();
  }

  setMode(mode) {
    this.interactionMode = mode;
    this.pointerActive = false;
    this.aimState.isDragging = false;
    this.aimState.pullBackPx = 0;
    this.aimState.pullBackRatio = 0;
  }

  setSpinDirection(spinDir) {
    this.aimState.spinDir = spinDir >= 0 ? 1 : -1;
    if (this.callbacks.onAimChanged) {
      this.callbacks.onAimChanged(this.getThrowParams());
    }
  }

  getThrowParams() {
    const speed =
      PHYSICS_CONFIG.MIN_THROW_SPEED +
      this.aimState.powerRatio * (PHYSICS_CONFIG.MAX_THROW_SPEED - PHYSICS_CONFIG.MIN_THROW_SPEED);
    return {
      speed,
      angleDeg: this.aimState.angleDeg,
      spinDir: this.aimState.spinDir,
      curlStrength: this.aimState.curlStrength,
      powerRatio: this.aimState.powerRatio,
      pullBackRatio: this.aimState.pullBackRatio,
      isDragging: this.aimState.isDragging
    };
  }

  bindEvents() {
    this.canvas.addEventListener('pointerdown', e => this.onPointerDown(e));
    window.addEventListener('pointermove', e => this.onPointerMove(e));
    window.addEventListener('pointerup', e => this.onPointerUp(e));
    window.addEventListener('pointercancel', e => this.onPointerUp(e));
  }

  getCanvasCoords(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      width: rect.width,
      height: rect.height
    };
  }

  onPointerDown(e) {
    if (this.interactionMode === 'NONE') return;
    const coords = this.getCanvasCoords(e);

    this.pointerActive = true;
    this.pointerId = e.pointerId;
    this.startX = coords.x;
    this.startY = coords.y;
    this.initialAngleDeg = this.aimState.angleDeg;
    this.lastX = coords.x;
    this.lastY = coords.y;
    this.lastTime = performance.now();
    this.velocitySamples = [];

    if (this.interactionMode === 'THROWER') {
      this.aimState.isDragging = true;
      this.aimState.pullBackPx = 0;
      this.aimState.pullBackRatio = 0.15;
      if (this.callbacks.onAimChanged) {
        this.callbacks.onAimChanged(this.getThrowParams());
      }
    } else if (this.interactionMode === 'SWEEPER') {
      this.lastSweepX = coords.x;
      this.lastSweepTime = performance.now();
    }
  }

  onPointerMove(e) {
    if (!this.pointerActive || e.pointerId !== this.pointerId) return;
    const coords = this.getCanvasCoords(e);
    const now = performance.now();
    const dtMs = Math.max(4, now - this.lastTime);

    if (this.interactionMode === 'THROWER') {
      const dxFromStart = coords.x - this.startX;
      const dyFromStart = coords.y - this.startY;

      // 1. Horizontal drag sets launch aim angle (-7.5° to +7.5°)
      // Dragging right (+dx) aims right (+angleDeg); dragging left (-dx) aims left (-angleDeg)
      const maxDragX = coords.width * 0.38;
      const deltaAngle = (dxFromStart / maxDragX) * 7.5;
      this.aimState.angleDeg = Number(
        Math.max(-7.5, Math.min(7.5, this.initialAngleDeg + deltaAngle)).toFixed(2)
      );

      // 2. Vertical drag controls Power Tension:
      // Pulling downwards (dyFromStart > 0) stretches the slingshot tension from 25% (GUARD) to 98% (TAKEOUT)
      if (dyFromStart >= 0) {
        const pullRatio = Math.min(1, dyFromStart / 145);
        this.aimState.pullBackPx = dyFromStart;
        this.aimState.pullBackRatio = pullRatio;
        this.aimState.powerRatio = Number((0.25 + pullRatio * 0.73).toFixed(3));
      } else {
        // Dragging upwards while aiming also previews power proportional to upward drag distance
        const upRatio = Math.min(1, Math.abs(dyFromStart) / 170);
        this.aimState.pullBackPx = 0;
        this.aimState.pullBackRatio = upRatio * 0.65;
        this.aimState.powerRatio = Number((0.30 + upRatio * 0.66).toFixed(3));
      }

      // Record vertical velocity sample (negative vy = upward flick)
      const vy = (coords.y - this.lastY) / dtMs; // px/ms
      this.velocitySamples.push({ vy, time: now });
      if (this.velocitySamples.length > 6) {
        this.velocitySamples.shift();
      }

      if (this.callbacks.onAimChanged) {
        this.callbacks.onAimChanged(this.getThrowParams());
      }
    } else if (this.interactionMode === 'SWEEPER') {
      // Sweeper rubbing detection on the upper/front ice area
      const dx = coords.x - this.lastSweepX;
      const sweepDt = Math.max(5, now - this.lastSweepTime);
      const horizSpeedPxPerMs = Math.abs(dx) / sweepDt;

      if (Math.abs(dx) > 2.5) {
        const dirSign = Math.sign(dx);
        const directionChangeBonus =
          this.lastDirectionSign !== 0 && dirSign !== this.lastDirectionSign ? 1.25 : 1.0;
        this.lastDirectionSign = dirSign;

        const rawIntensity = Math.min(1.0, (horizSpeedPxPerMs / 1.85) * directionChangeBonus);

        // Bias: where on the horizontal screen the sweeper is scrubbing (-1 left to +1 right)
        const normalizedScreenX = (coords.x - coords.width * 0.5) / (coords.width * 0.36);
        const bias = Math.max(-1, Math.min(1, normalizedScreenX));

        if (rawIntensity > 0.04 && this.callbacks.onSweepInput) {
          this.callbacks.onSweepInput({
            intensity: rawIntensity,
            bias
          });
        }

        this.lastSweepX = coords.x;
        this.lastSweepTime = now;
      }
    }

    this.lastX = coords.x;
    this.lastY = coords.y;
    this.lastTime = now;
  }

  onPointerUp(e) {
    if (!this.pointerActive || e.pointerId !== this.pointerId) return;
    const coords = this.getCanvasCoords(e);

    if (this.interactionMode === 'THROWER' && this.aimState.isDragging) {
      this.aimState.isDragging = false;

      const totalDy = coords.y - this.startY;
      let peakUpwardVy = 0;
      for (const s of this.velocitySamples) {
        if (s.vy < peakUpwardVy) peakUpwardVy = s.vy; // negative is upward
      }

      const isFlickUp = totalDy < -32 || peakUpwardVy < -0.38;
      const isPullSlingshot = this.aimState.pullBackPx >= 24;

      if (isFlickUp && !isPullSlingshot) {
        const flickSpeedNorm = Math.min(1, Math.abs(peakUpwardVy) / 2.2);
        const swipeLenNorm = Math.min(1, Math.abs(totalDy) / 190);
        this.aimState.powerRatio = Math.max(
          0.25,
          Math.min(0.98, Math.max(this.aimState.powerRatio, flickSpeedNorm * 0.5 + swipeLenNorm * 0.5))
        );
      }

      this.aimState.pullBackPx = 0;
      this.aimState.pullBackRatio = 0;

      if ((isPullSlingshot || isFlickUp) && this.callbacks.onThrowRelease) {
        this.callbacks.onThrowRelease(this.getThrowParams());
      } else if (this.callbacks.onAimChanged) {
        this.callbacks.onAimChanged(this.getThrowParams());
      }
    }

    this.pointerActive = false;
    this.pointerId = null;
  }
}
