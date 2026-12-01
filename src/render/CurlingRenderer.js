import { SHEET, STONE_SPECS, TEAMS } from '../physics/Constants.js';
import { CAMERA_MODES } from './CameraController.js';

/**
 * Dark-Neon / Modern Arcade Curling 3D Perspective Renderer
 * Renders a unified 3D physical space through role-specific perspective cameras.
 */
export class CurlingRenderer {
  constructor(canvas, cameraController) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.camera = cameraController;
    this.width = 420;
    this.height = 840;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.particles = [];
    this.shockwaves = [];
    this.brushVisual = {
      active: false,
      x: 0,
      z: 0,
      bias: 0,
      intensity: 0,
      phase: 0
    };

    // Pre-generate ice pebble reflection specks in world coordinates
    this.iceSpecks = [];
    for (let i = 0; i < 320; i++) {
      this.iceSpecks.push({
        x: (Math.random() - 0.5) * (SHEET.WIDTH - 0.18),
        z: Math.random() * (SHEET.END_BOARD_Z + 0.5),
        size: 0.7 + Math.random() * 1.5,
        alpha: 0.06 + Math.random() * 0.16
      });
    }

    // Subtle longitudinal stone/skate ice scratches along the playing surface
    this.iceScratches = [];
    for (let i = 0; i < 34; i++) {
      const sx = (Math.random() - 0.5) * (SHEET.WIDTH - 0.7);
      const sz = 1.5 + Math.random() * (SHEET.END_BOARD_Z - 4.0);
      const len = 1.8 + Math.random() * 4.5;
      this.iceScratches.push({
        x1: sx,
        z1: sz,
        x2: sx + (Math.random() - 0.5) * 0.22,
        z2: Math.min(SHEET.END_BOARD_Z - 0.5, sz + len),
        alpha: 0.04 + Math.random() * 0.07
      });
    }

    // 3D World-Space Ambient Snow / Cold-Air Ice Crystals strictly over the rink (|x| <= HALF_WIDTH, 0 <= z <= END_BOARD_Z)
    this.ambientSnow = [];
    for (let i = 0; i < 32; i++) {
      this.ambientSnow.push(this.createSnowflake(Math.random() * 3.4));
    }
    this.ambientTime = 0;

    // Procedural Granite & Pebbled Ice Patterns (cached on offscreen canvases)
    this.granitePattern = this.createGranitePattern();

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  createSnowflake(initialY = null) {
    return {
      x: (Math.random() - 0.5) * (SHEET.WIDTH - 0.16),
      y: initialY !== null ? initialY : 2.1 + Math.random() * 1.4,
      z: Math.random() * SHEET.END_BOARD_Z,
      vy: 0.42 + Math.random() * 0.52,
      swayAmp: 0.08 + Math.random() * 0.12,
      swayFreq: 0.8 + Math.random() * 1.2,
      phase: Math.random() * Math.PI * 2,
      size: 1.0 + Math.random() * 1.3,
      alpha: 0.18 + Math.random() * 0.17,
      landed: false,
      meltLife: 0.4
    };
  }

  createGranitePattern() {
    if (typeof document === 'undefined') return null;
    const off = document.createElement('canvas');
    off.width = 96;
    off.height = 96;
    const octx = off.getContext('2d');
    if (!octx) return null;

    // Dark slate granite base
    octx.fillStyle = '#3b4554';
    octx.fillRect(0, 0, 96, 96);

    // Subtle marble veins
    for (let i = 0; i < 8; i++) {
      octx.strokeStyle = i % 2 === 0 ? 'rgba(205, 222, 240, 0.12)' : 'rgba(15, 22, 32, 0.28)';
      octx.lineWidth = 0.8 + Math.random() * 1.4;
      octx.beginPath();
      let vx = Math.random() * 96;
      let vy = Math.random() * 96;
      octx.moveTo(vx, vy);
      for (let s = 0; s < 4; s++) {
        vx += (Math.random() - 0.5) * 32;
        vy += (Math.random() - 0.5) * 32;
        octx.lineTo(vx, vy);
      }
      octx.stroke();
    }

    // Quartz, feldspar & mica speckles
    const colors = ['#1b222c', '#26303d', '#586678', '#7d8da1', '#b8c8db', '#dde8f5'];
    for (let i = 0; i < 240; i++) {
      octx.fillStyle = colors[i % colors.length];
      octx.globalAlpha = 0.45 + Math.random() * 0.45;
      const sx = Math.random() * 96;
      const sy = Math.random() * 96;
      const sw = 0.8 + Math.random() * 2.1;
      const sh = 0.8 + Math.random() * 1.8;
      octx.fillRect(sx, sy, sw, sh);
    }
    octx.globalAlpha = 1;

    return this.ctx.createPattern(off, 'repeat');
  }

  resize() {
    const rect = this.canvas.parentElement
      ? this.canvas.parentElement.getBoundingClientRect()
      : { width: window.innerWidth, height: window.innerHeight };

    this.width = Math.max(320, rect.width);
    this.height = Math.max(480, rect.height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
  }

  spawnCollisionShockwave(x, z, intensity = 1) {
    const clampedInt = Math.max(0.35, Math.min(1.2, intensity));
    this.shockwaves.push({
      x,
      z,
      radius: STONE_SPECS.RADIUS,
      maxRadius: 0.6 + clampedInt * 0.9,
      alpha: 0.95
    });

    // Radial ice-shard burst on granite collision
    const shardCount = Math.round(24 + clampedInt * 14);
    const shardColors = ['#ffffff', '#e6fbff', '#9bf4ff', '#ffffff'];
    for (let i = 0; i < shardCount; i++) {
      const ang = (Math.PI * 2 * i) / shardCount + (Math.random() - 0.5) * 0.28;
      const spd = (1.1 + Math.random() * 2.8) * clampedInt;
      const maxLife = 0.42 + Math.random() * 0.32;
      this.particles.push({
        x: x + Math.cos(ang) * 0.06,
        y: 0.04 + Math.random() * 0.05,
        z: z + Math.sin(ang) * 0.06,
        vx: Math.cos(ang) * spd,
        vy: 0.75 + Math.random() * 1.65 * clampedInt,
        vz: Math.sin(ang) * spd,
        gravity: 5.2,
        drag: 2.2,
        life: maxLife,
        maxLife,
        color: shardColors[i % shardColors.length],
        alpha: 1,
        size: 1.8 + Math.random() * 2.2,
        isCrystal: i % 2 === 0
      });
    }
  }

  /**
   * Spawn 6~12 ice-crystal / snow-spark particles per frame around the brush head
   * spraying opposite/laterally to the scrub motion with parabolic gravity & fade-out (0.35~0.6s)
   */
  spawnSweepIceParticles(stone, intensity, bias) {
    if (!stone || intensity < 0.05) return;
    const speed = Math.hypot(stone.vx, stone.vz);
    if (speed < 0.04) return;

    const dirX = stone.vx / speed;
    const dirZ = stone.vz / speed;
    const perpX = dirZ;
    const perpZ = -dirX;

    // Determine instantaneous brush scrub direction (-1 or +1) so ice shavings spray opposite & laterally
    const scrubVelSign = Math.cos(this.brushVisual.phase) >= 0 ? 1 : -1;
    const sprayDirSign = -scrubVelSign;

    const count = Math.round(6 + intensity * 6); // 6 ~ 12 particles per frame
    const spreadRadius = 0.14 + intensity * 0.24;
    const iceColors = stone.pastTeeLine
      ? ['#ffffff', '#e0fbff', '#7df9ff', '#ffd599']
      : ['#ffffff', '#e8fcff', '#a6f6ff', '#00f3ff'];

    for (let i = 0; i < count; i++) {
      // Alternate between opposite-to-scrub spray and bidirectional lateral scatter
      const sideSign = i < count * 0.65 ? sprayDirSign : (Math.random() < 0.5 ? -1 : 1);
      const lateralSpeed = sideSign * (0.55 + Math.random() * (0.95 + intensity * 1.55));
      const backwardSpeed = -(0.25 + Math.random() * (0.65 + intensity * 0.8));

      const spawnX = this.brushVisual.x + (Math.random() - 0.5) * spreadRadius;
      const spawnZ = this.brushVisual.z + (Math.random() - 0.5) * (spreadRadius * 0.7);
      const maxLife = 0.35 + Math.random() * 0.25; // 0.35 ~ 0.60s lifetime

      this.particles.push({
        x: spawnX,
        y: 0.015 + Math.random() * 0.025,
        z: spawnZ,
        vx: perpX * lateralSpeed + dirX * backwardSpeed,
        vy: 0.55 + Math.random() * (0.85 + intensity * 1.1),
        vz: perpZ * lateralSpeed + dirZ * backwardSpeed,
        gravity: 4.4,
        drag: 2.6,
        life: maxLife,
        maxLife,
        color: iceColors[i % iceColors.length],
        alpha: 0.95,
        size: 1.5 + Math.random() * (1.4 + intensity * 1.2),
        isCrystal: i % 3 === 0
      });
    }
  }

  updateEffects(dt, activeStone, sweepState) {
    this.ambientTime += dt;

    // Update 3D world-space snow strictly over the ice sheet: lands at y = 0, sparkles & melts in 0.4s
    for (let i = 0; i < this.ambientSnow.length; i++) {
      const flake = this.ambientSnow[i];
      if (!flake.landed) {
        flake.y -= flake.vy * dt;
        flake.x += Math.sin(this.ambientTime * flake.swayFreq + flake.phase) * flake.swayAmp * dt;
        // Clamp strictly inside sheet lateral boundaries
        const maxX = SHEET.HALF_WIDTH - 0.08;
        if (flake.x < -maxX) flake.x = -maxX;
        if (flake.x > maxX) flake.x = maxX;

        if (flake.y <= 0) {
          flake.y = 0;
          flake.landed = true;
          flake.meltLife = 0.4;
        }
      } else {
        flake.meltLife -= dt;
        if (flake.meltLife <= 0) {
          this.ambientSnow[i] = this.createSnowflake();
        }
      }
    }

    // Update brush visual ahead of active stone
    if (activeStone && activeStone.launched && sweepState && sweepState.intensity > 0.03) {
      const speed = Math.hypot(activeStone.vx, activeStone.vz);
      const dirX = speed > 0.01 ? activeStone.vx / speed : 0;
      const dirZ = speed > 0.01 ? activeStone.vz / speed : 1;
      const perpX = dirZ;
      const perpZ = -dirX;

      this.brushVisual.active = true;
      this.brushVisual.intensity = sweepState.intensity;
      this.brushVisual.bias = sweepState.bias;
      this.brushVisual.phase += dt * (18 + sweepState.intensity * 32);

      const scrubOsc = Math.sin(this.brushVisual.phase) * 0.14;
      const lateral = sweepState.bias * 0.16 + scrubOsc;
      const ahead = STONE_SPECS.RADIUS + 0.24;

      this.brushVisual.x = activeStone.x + dirX * ahead + perpX * lateral;
      this.brushVisual.z = activeStone.z + dirZ * ahead + perpZ * lateral;

      this.spawnSweepIceParticles(activeStone, sweepState.intensity, sweepState.bias);
    } else {
      this.brushVisual.active = false;
      this.brushVisual.intensity *= 0.85;
    }

    // Update shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.radius += dt * 2.4;
      sw.alpha -= dt * 2.1;
      if (sw.alpha <= 0 || sw.radius >= sw.maxRadius) {
        this.shockwaves.splice(i, 1);
      }
    }

    // Update parabolic ice-crystal & shard particles with gravity, air drag, and fade-out
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      const dragFactor = Math.exp(-(p.drag || 2.0) * dt);
      p.vx *= dragFactor;
      p.vz *= dragFactor;
      p.vy -= (p.gravity || 4.0) * dt;

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      // Soft ice bounce if crystal hits ice surface before fading out
      if (p.y < 0.005) {
        p.y = 0.005;
        p.vy = Math.abs(p.vy) * 0.25;
      }

      p.life -= dt;
      p.alpha = Math.max(0, p.life / p.maxLife);
      if (p.life <= 0) {
        this.particles.splice(i, 1);
      }
    }
  }

  /**
   * Main render entry point
   */
  render(state) {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. Background Arena Void
    const bgGrad = ctx.createLinearGradient(0, 0, 0, this.height);
    bgGrad.addColorStop(0, '#040711');
    bgGrad.addColorStop(0.45, '#070d1d');
    bgGrad.addColorStop(1, '#091326');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    // 2. Ice Sheet Surface Polygon in 3D
    this.drawIceSheet(ctx);

    // 3. Glowing Neon House Rings (12ft, 8ft, 4ft, Button)
    this.drawHouseRings(ctx);

    // 4. Sheet Lines (Hog lines, Tee line, Center line, Back line, Distance markers)
    this.drawSheetMarkings(ctx);

    // 5. Ice Pebble Specks
    this.drawIceSpecks(ctx);

    // 6. Aim Trajectory Preview & On-Ice Power Tension Gauge (when Thrower is aiming)
    if (state.aimPreview && state.aimPreview.points && state.aimPreview.points.length > 1) {
      this.drawAimPreview(ctx, state.aimPreview, state.activeStone);
    }

    // 7. Sweeper Interactive Zone Overlay (when in Sweeper Drone view)
    if (this.camera.mode === CAMERA_MODES.SWEEPER_DRONE && state.activeStone && state.activeStone.launched) {
      this.drawSweeperZoneHUD(ctx, state.activeStone, state.sweepState);
    }

    // 8. Stone Neon Trails (only for currently moving stones or during 0.5s stop fade-out)
    for (const stone of state.stones) {
      if (
        stone.inPlay &&
        stone.launched &&
        stone.trail &&
        stone.trail.length > 1 &&
        (stone.trailFade ?? 0) > 0.01
      ) {
        this.drawStoneTrail(ctx, stone);
      }
    }

    // 9. Thermal Brush Head & Particles
    if (this.brushVisual.active) {
      this.drawThermalBrush(ctx, state.activeStone);
    }
    this.drawShockwavesAndParticles(ctx);

    // 10. 3D Curling Stones (Sorted back-to-front by camera depth)
    this.drawAllStones(ctx, state.stones, state.activeStone, state.scoringStoneIds || []);

    // 11. Subtle Ambient Ice Dust / Cold-Air Snowflakes
    this.drawAmbientIceDust(ctx);

    // 12. PIP Mini-Radar on top-right (only shown after stone is launched so aiming view is unobstructed)
    if (this.camera.mode !== CAMERA_MODES.THROWER_AIM) {
      this.drawMiniSheetRadar(ctx, state.stones, state.activeStone);
    }

    ctx.restore();
  }

  drawPolygon3D(ctx, worldPoints, fillStyle, strokeStyle = null, lineWidth = 1) {
    const projected = [];
    for (const pt of worldPoints) {
      const p = this.camera.project(pt.x, pt.y || 0, pt.z, this.width, this.height);
      if (!p.visible) return false;
      projected.push(p);
    }
    ctx.beginPath();
    ctx.moveTo(projected[0].x, projected[0].y);
    for (let i = 1; i < projected.length; i++) {
      ctx.lineTo(projected[i].x, projected[i].y);
    }
    ctx.closePath();
    if (fillStyle) {
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
    if (strokeStyle) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
    return true;
  }

  drawSegment3D(ctx, p1, p2, color, width = 1.5, dash = null) {
    // Subdivide long segments so perspective clipping near the camera stays accurate
    const steps = 16;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const wx = p1.x + (p2.x - p1.x) * t;
      const wy = (p1.y || 0) + ((p2.y || 0) - (p1.y || 0)) * t;
      const wz = p1.z + (p2.z - p1.z) * t;
      const proj = this.camera.project(wx, wy, wz, this.width, this.height);
      if (proj.visible) {
        if (!started) {
          ctx.moveTo(proj.x, proj.y);
          started = true;
        } else {
          ctx.lineTo(proj.x, proj.y);
        }
      }
    }
    if (started) ctx.stroke();
    ctx.restore();
  }

  drawCircleOnIce(ctx, centerX, centerZ, radius, fillStyle, strokeStyle, lineWidth = 2, segments = 56) {
    ctx.save();
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= segments; i++) {
      const ang = (i / segments) * Math.PI * 2;
      const wx = centerX + Math.cos(ang) * radius;
      const wz = centerZ + Math.sin(ang) * radius;
      const p = this.camera.project(wx, 0, wz, this.width, this.height);
      if (p.visible) {
        if (!started) {
          ctx.moveTo(p.x, p.y);
          started = true;
        } else {
          ctx.lineTo(p.x, p.y);
        }
      }
    }
    if (started) {
      if (fillStyle) {
        ctx.fillStyle = fillStyle;
        ctx.fill();
      }
      if (strokeStyle) {
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawIceSheet(ctx) {
    const hw = SHEET.HALF_WIDTH;
    const zStep = 1.5;

    // 1. Dark Pebbled Ice Surface Segments
    for (let z = 0; z < SHEET.END_BOARD_Z; z += zStep) {
      const zNext = Math.min(SHEET.END_BOARD_Z, z + zStep);
      const isAlt = Math.floor(z / 3.0) % 2 === 0;
      const fill = isAlt ? 'rgba(11, 22, 42, 0.96)' : 'rgba(9, 19, 37, 0.96)';
      this.drawPolygon3D(
        ctx,
        [
          { x: -hw, y: 0, z },
          { x: hw, y: 0, z },
          { x: hw, y: 0, z: zNext },
          { x: -hw, y: 0, z: zNext }
        ],
        fill
      );
    }

    // 2. Arena Overhead Specular Light Sheen (elongated ice reflection down the center & House)
    const sheenBands = [
      { halfW: 1.35, z0: 1.0, z1: 31.5, alpha: 0.045 },
      { halfW: 0.72, z0: 3.0, z1: 30.5, alpha: 0.055 },
      { halfW: 0.34, z0: 6.0, z1: 29.5, alpha: 0.05 }
    ];
    for (const band of sheenBands) {
      this.drawPolygon3D(
        ctx,
        [
          { x: -band.halfW, y: 0.002, z: band.z0 },
          { x: band.halfW, y: 0.002, z: band.z0 },
          { x: band.halfW, y: 0.002, z: band.z1 },
          { x: -band.halfW, y: 0.002, z: band.z1 }
        ],
        `rgba(165, 220, 255, ${band.alpha})`
      );
    }

    // 3. 3D Side Foam Bumpers (Left & Right raised padded dividers + Far End Bumper)
    const bumperH = 0.125;
    const bumperW = 0.16;
    const zSeg = 3.0;
    for (let z = 0; z < SHEET.END_BOARD_Z; z += zSeg) {
      const zNext = Math.min(SHEET.END_BOARD_Z, z + zSeg);

      // Left Bumper: Top bevel + Inner vertical wall
      this.drawPolygon3D(
        ctx,
        [
          { x: -hw - bumperW, y: bumperH, z },
          { x: -hw, y: bumperH, z },
          { x: -hw, y: bumperH, z: zNext },
          { x: -hw - bumperW, y: bumperH, z: zNext }
        ],
        '#142238',
        'rgba(70, 130, 190, 0.25)',
        0.8
      );
      this.drawPolygon3D(
        ctx,
        [
          { x: -hw, y: 0, z },
          { x: -hw, y: bumperH, z },
          { x: -hw, y: bumperH, z: zNext },
          { x: -hw, y: 0, z: zNext }
        ],
        '#091221'
      );

      // Right Bumper: Top bevel + Inner vertical wall
      this.drawPolygon3D(
        ctx,
        [
          { x: hw, y: bumperH, z },
          { x: hw + bumperW, y: bumperH, z },
          { x: hw + bumperW, y: bumperH, z: zNext },
          { x: hw, y: bumperH, z: zNext }
        ],
        '#142238',
        'rgba(70, 130, 190, 0.25)',
        0.8
      );
      this.drawPolygon3D(
        ctx,
        [
          { x: hw, y: 0, z },
          { x: hw, y: bumperH, z },
          { x: hw, y: bumperH, z: zNext },
          { x: hw, y: 0, z: zNext }
        ],
        '#091221'
      );
    }

    // Far End Bumper Wall (Z = END_BOARD_Z)
    this.drawPolygon3D(
      ctx,
      [
        { x: -hw - bumperW, y: 0, z: SHEET.END_BOARD_Z },
        { x: hw + bumperW, y: 0, z: SHEET.END_BOARD_Z },
        { x: hw + bumperW, y: bumperH, z: SHEET.END_BOARD_Z },
        { x: -hw - bumperW, y: bumperH, z: SHEET.END_BOARD_Z }
      ],
      '#0b1526',
      'rgba(0, 243, 255, 0.28)',
      1.2
    );

    // Subtle Ice-Edge Trim Lines at y = 0.01
    this.drawSegment3D(
      ctx,
      { x: -hw, y: 0.01, z: 0 },
      { x: -hw, y: 0.01, z: SHEET.END_BOARD_Z },
      'rgba(0, 243, 255, 0.42)',
      1.8
    );
    this.drawSegment3D(
      ctx,
      { x: hw, y: 0.01, z: 0 },
      { x: hw, y: 0.01, z: SHEET.END_BOARD_Z },
      'rgba(0, 243, 255, 0.42)',
      1.8
    );
  }

  drawHouseRings(ctx) {
    const tz = SHEET.TEE_Z;
    const r = SHEET.HOUSE_RADII;
    const outer12FtRadius = SHEET.HOUSE_12FT_RADIUS ?? r.OUTER_12FT;

    // Outer 12ft ring (Neon Cyan glow — uses shared SHEET.HOUSE_12FT_RADIUS identical to WCF biter scoring)
    this.drawCircleOnIce(
      ctx,
      0,
      tz,
      outer12FtRadius,
      'rgba(0, 195, 255, 0.16)',
      'rgba(0, 243, 255, 0.85)',
      2.4
    );

    // 8ft ring (Deep Dark Navy contrast ring)
    this.drawCircleOnIce(
      ctx,
      0,
      tz,
      r.MIDDLE_8FT,
      'rgba(8, 16, 34, 0.92)',
      'rgba(140, 220, 255, 0.5)',
      1.8
    );

    // 4ft ring (Neon Magenta / Crimson ring)
    this.drawCircleOnIce(
      ctx,
      0,
      tz,
      r.INNER_4FT,
      'rgba(255, 42, 133, 0.24)',
      'rgba(255, 65, 150, 0.9)',
      2.2
    );

    // Button center (Core White/Gold glow)
    this.drawCircleOnIce(
      ctx,
      0,
      tz,
      r.BUTTON,
      'rgba(255, 255, 255, 0.85)',
      '#00f3ff',
      2.0
    );
  }

  drawSheetMarkings(ctx) {
    const hw = SHEET.HALF_WIDTH;

    // Subtle longitudinal lane grids
    for (const lx of [-1.22, -0.61, 0.61, 1.22]) {
      this.drawSegment3D(
        ctx,
        { x: lx, z: 0 },
        { x: lx, z: SHEET.END_BOARD_Z },
        'rgba(56, 118, 176, 0.12)',
        1
      );
    }

    // Center Line
    this.drawSegment3D(
      ctx,
      { x: 0, z: 0 },
      { x: 0, z: SHEET.BACK_LINE_Z + 1.0 },
      'rgba(0, 243, 255, 0.35)',
      1.5,
      [6, 6]
    );

    // Near Hog Line (Z = 8.5m)
    this.drawSegment3D(
      ctx,
      { x: -hw, z: SHEET.NEAR_HOG_Z },
      { x: hw, z: SHEET.NEAR_HOG_Z },
      'rgba(255, 180, 0, 0.65)',
      2.5
    );

    // Far Hog Line (Z = 21.6m - critical must-cross line)
    this.drawSegment3D(
      ctx,
      { x: -hw, z: SHEET.FAR_HOG_Z },
      { x: hw, z: SHEET.FAR_HOG_Z },
      'rgba(255, 55, 95, 0.85)',
      3.0
    );

    // Tee Line (Z = 28.0m)
    this.drawSegment3D(
      ctx,
      { x: -hw, z: SHEET.TEE_Z },
      { x: hw, z: SHEET.TEE_Z },
      'rgba(255, 255, 255, 0.45)',
      1.6
    );

    // Back Line (Z = 29.83m)
    this.drawSegment3D(
      ctx,
      { x: -hw, z: SHEET.BACK_LINE_Z },
      { x: hw, z: SHEET.BACK_LINE_Z },
      'rgba(255, 55, 95, 0.55)',
      1.8,
      [5, 5]
    );
  }

  drawIceSpecks(ctx) {
    // 1. Subtle longitudinal stone/skate ice scratches
    ctx.save();
    for (const sc of this.iceScratches) {
      const p1 = this.camera.project(sc.x1, 0.003, sc.z1, this.width, this.height);
      const p2 = this.camera.project(sc.x2, 0.003, sc.z2, this.width, this.height);
      if (!p1.visible || !p2.visible) continue;
      ctx.strokeStyle = `rgba(180, 230, 255, ${sc.alpha})`;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }
    ctx.restore();

    // 2. Pebbled Ice Water-Droplet Specks
    for (const sp of this.iceSpecks) {
      const p = this.camera.project(sp.x, 0, sp.z, this.width, this.height);
      if (!p.visible || p.x < 0 || p.x > this.width || p.y < 0 || p.y > this.height) continue;
      ctx.fillStyle = `rgba(185, 235, 255, ${sp.alpha})`;
      ctx.fillRect(p.x, p.y, sp.size, sp.size);
    }
  }

  drawAimPreview(ctx, aimPreview, activeStone) {
    const pts = aimPreview.points;
    ctx.save();
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < pts.length; i++) {
      const p = this.camera.project(pts[i].x, 0.02, pts[i].z, this.width, this.height);
      if (p.visible) {
        if (!started) {
          ctx.moveTo(p.x, p.y);
          started = true;
        } else {
          ctx.lineTo(p.x, p.y);
        }
      }
    }
    if (started) {
      ctx.strokeStyle = aimPreview.color || 'rgba(0, 243, 255, 0.78)';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Ghost landing marker at end of predicted trajectory
    const last = pts[pts.length - 1];
    if (last) {
      this.drawCircleOnIce(
        ctx,
        last.x,
        last.z,
        STONE_SPECS.RADIUS,
        'rgba(0, 243, 255, 0.18)',
        aimPreview.color || '#00f3ff',
        2,
        24
      );
    }

    // Draw On-Ice Power Tension Arrow & Gauge around the aiming stone
    if (activeStone && !activeStone.launched) {
      this.drawOnIceTensionGauge(ctx, activeStone, aimPreview);
    }

    ctx.restore();
  }

  /**
   * Renders an intuitive on-ice 3D Power Tension Arrow, Slingshot Anchor, and Floating Weight HUD
   * directly around the stone so the player can gauge power & spin without looking at the bottom bar.
   */
  drawOnIceTensionGauge(ctx, stone, aimPreview) {
    const powerRatio = aimPreview.powerRatio ?? 0.56;
    const angleRad = ((aimPreview.angleDeg || 0) * Math.PI) / 180;
    const dirX = Math.sin(angleRad);
    const dirZ = Math.cos(angleRad);
    const perpX = dirZ;
    const perpZ = -dirX;

    // Color shifts smoothly from Cyan (GUARD) -> Emerald (DRAW/TEE sweet spot) -> Magenta/Amber (TAKEOUT)
    let gaugeColor = '#00f3ff';
    if (powerRatio >= 0.45 && powerRatio <= 0.74) {
      gaugeColor = '#00ff88';
    } else if (powerRatio > 0.74) {
      gaugeColor = '#ff2a85';
    }

    // 1. Slingshot pull-back tension anchor ring at hack (0, SHEET.THROW_Z) when pulling back
    if (aimPreview.isDragging || (aimPreview.pullBackRatio || 0) > 0.02) {
      this.drawCircleOnIce(
        ctx,
        0,
        SHEET.THROW_Z,
        STONE_SPECS.RADIUS * 1.15,
        'rgba(0, 243, 255, 0.08)',
        'rgba(0, 243, 255, 0.45)',
        1.5,
        28
      );
    }

    // 2. Graduated 3D Power Tension Track & Filled Power Arrow on the ice ahead of the stone
    const minAhead = STONE_SPECS.RADIUS + 0.14;
    const maxGaugeLen = 2.65; // meters on the ice in front of the stone
    const activeLen = minAhead + (0.22 + powerRatio * 0.78) * maxGaugeLen;
    const trackHalfW = 0.11;

    // Background gauge track on ice (shows max takeout range & sweet spot)
    this.drawPolygon3D(
      ctx,
      [
        { x: stone.x + dirX * minAhead - perpX * trackHalfW, y: 0.012, z: stone.z + dirZ * minAhead - perpZ * trackHalfW },
        { x: stone.x + dirX * minAhead + perpX * trackHalfW, y: 0.012, z: stone.z + dirZ * minAhead + perpZ * trackHalfW },
        { x: stone.x + dirX * (minAhead + maxGaugeLen) + perpX * trackHalfW, y: 0.012, z: stone.z + dirZ * (minAhead + maxGaugeLen) + perpZ * trackHalfW },
        { x: stone.x + dirX * (minAhead + maxGaugeLen) - perpX * trackHalfW, y: 0.012, z: stone.z + dirZ * (minAhead + maxGaugeLen) - perpZ * trackHalfW }
      ],
      'rgba(6, 16, 34, 0.72)',
      'rgba(0, 243, 255, 0.28)',
      1.2
    );

    // Active filled power shaft on ice
    const shaftEnd = Math.max(minAhead + 0.18, activeLen - 0.32);
    this.drawPolygon3D(
      ctx,
      [
        { x: stone.x + dirX * minAhead - perpX * (trackHalfW * 0.82), y: 0.016, z: stone.z + dirZ * minAhead - perpZ * (trackHalfW * 0.82) },
        { x: stone.x + dirX * minAhead + perpX * (trackHalfW * 0.82), y: 0.016, z: stone.z + dirZ * minAhead + perpZ * (trackHalfW * 0.82) },
        { x: stone.x + dirX * shaftEnd + perpX * (trackHalfW * 0.82), y: 0.016, z: stone.z + dirZ * shaftEnd + perpZ * (trackHalfW * 0.82) },
        { x: stone.x + dirX * shaftEnd - perpX * (trackHalfW * 0.82), y: 0.016, z: stone.z + dirZ * shaftEnd - perpZ * (trackHalfW * 0.82) }
      ],
      gaugeColor,
      '#ffffff',
      1.2
    );

    // 3D Arrowhead tip at activeLen
    const headHalfW = trackHalfW * 2.15;
    this.drawPolygon3D(
      ctx,
      [
        { x: stone.x + dirX * shaftEnd - perpX * headHalfW, y: 0.018, z: stone.z + dirZ * shaftEnd - perpZ * headHalfW },
        { x: stone.x + dirX * shaftEnd + perpX * headHalfW, y: 0.018, z: stone.z + dirZ * shaftEnd + perpZ * headHalfW },
        { x: stone.x + dirX * (activeLen + 0.12), y: 0.018, z: stone.z + dirZ * (activeLen + 0.12) }
      ],
      gaugeColor,
      '#ffffff',
      1.5
    );

    // Chevron tick markers along the power arrow
    const numTicks = Math.max(2, Math.floor(powerRatio * 6));
    for (let i = 1; i <= numTicks; i++) {
      const d = minAhead + (i / 6) * maxGaugeLen * 0.88;
      if (d >= shaftEnd) break;
      this.drawSegment3D(
        ctx,
        { x: stone.x + dirX * (d - 0.08) - perpX * (trackHalfW * 0.65), y: 0.02, z: stone.z + dirZ * (d - 0.08) - perpZ * (trackHalfW * 0.65) },
        { x: stone.x + dirX * d, y: 0.02, z: stone.z + dirZ * d },
        '#041022',
        2.0
      );
      this.drawSegment3D(
        ctx,
        { x: stone.x + dirX * (d - 0.08) + perpX * (trackHalfW * 0.65), y: 0.02, z: stone.z + dirZ * (d - 0.08) + perpZ * (trackHalfW * 0.65) },
        { x: stone.x + dirX * d, y: 0.02, z: stone.z + dirZ * d },
        '#041022',
        2.0
      );
    }

    // 3. Floating Power & Spin HUD Pill directly beside the stone
    const stoneScreen = this.camera.project(stone.x, STONE_SPECS.HEIGHT * 0.6, stone.z, this.width, this.height);
    if (stoneScreen.visible) {
      const pct = aimPreview.pct ?? Math.round(powerRatio * 100);
      const weightLabel = aimPreview.weightLabel || (pct < 45 ? 'GUARD' : pct > 74 ? 'TAKEOUT' : 'DRAW');
      const spinText = (aimPreview.spinDir ?? 1) >= 0 ? 'CW ↻' : 'CCW ↺';

      const pillX = Math.min(this.width - 68, Math.max(68, stoneScreen.x + 76));
      const pillY = stoneScreen.y - 14;

      ctx.save();
      ctx.fillStyle = 'rgba(4, 12, 26, 0.9)';
      ctx.strokeStyle = gaugeColor;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(pillX - 54, pillY - 19, 108, 38, 10);
      ctx.fill();
      ctx.stroke();

      ctx.font = '800 11.5px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = gaugeColor;
      ctx.fillText(`${weightLabel} ${pct}%`, pillX, pillY - 3);

      ctx.font = '700 10px "Inter", system-ui, sans-serif';
      ctx.fillStyle = '#d8eeff';
      ctx.fillText(`${spinText} · ${(aimPreview.angleDeg || 0).toFixed(1)}°`, pillX, pillY + 12);
      ctx.restore();
    }
  }

  drawSweeperZoneHUD(ctx, activeStone, sweepState) {
    const speed = Math.hypot(activeStone.vx, activeStone.vz);
    if (speed < 0.04) return;

    const dirX = activeStone.vx / speed;
    const dirZ = activeStone.vz / speed;
    const perpX = dirZ;
    const perpZ = -dirX;

    // Draw interactive "SCRUB ZONE" box on the ice in front of the stone
    const zoneStart = STONE_SPECS.RADIUS + 0.08;
    const zoneEnd = STONE_SPECS.RADIUS + 0.85;
    const halfW = 0.55;

    const corners = [
      {
        x: activeStone.x + dirX * zoneStart - perpX * halfW,
        z: activeStone.z + dirZ * zoneStart - perpZ * halfW
      },
      {
        x: activeStone.x + dirX * zoneStart + perpX * halfW,
        z: activeStone.z + dirZ * zoneStart + perpZ * halfW
      },
      {
        x: activeStone.x + dirX * zoneEnd + perpX * halfW,
        z: activeStone.z + dirZ * zoneEnd + perpZ * halfW
      },
      {
        x: activeStone.x + dirX * zoneEnd - perpX * halfW,
        z: activeStone.z + dirZ * zoneEnd - perpZ * halfW
      }
    ];

    const intensity = sweepState ? sweepState.intensity : 0;
    const isPushOut = Boolean(activeStone.pastTeeLine || (sweepState && sweepState.isDefensive));
    const fillAlpha = (isPushOut ? 0.14 : 0.07) + intensity * 0.25;
    const strokeAlpha = (isPushOut ? 0.65 : 0.35) + intensity * 0.35;

    const fillColor = isPushOut
      ? `rgba(255, 145, 0, ${fillAlpha})`
      : `rgba(0, 255, 200, ${fillAlpha})`;
    const strokeColor = isPushOut
      ? `rgba(255, 165, 0, ${strokeAlpha})`
      : `rgba(0, 255, 200, ${strokeAlpha})`;

    this.drawPolygon3D(ctx, corners, fillColor, strokeColor, isPushOut ? 2.4 : 1.8);

    // Label inside the scrub zone
    const centerZone = this.camera.project(
      activeStone.x + dirX * (zoneStart + 0.42),
      0.01,
      activeStone.z + dirZ * (zoneStart + 0.42),
      this.width,
      this.height
    );
    if (centerZone.visible) {
      ctx.save();
      ctx.font = '800 11px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      if (isPushOut) {
        ctx.fillStyle = intensity > 0.1 ? '#ffae00' : '#00f3ff';
        ctx.fillText(
          intensity > 0.1
            ? `🔥 밀어내기 스위핑! (PUSH OUT ${(intensity * 100).toFixed(0)}%)`
            : '🔥 티 라인 통과! 문질러서 백라인 밖으로 밀어내기 (PUSH OUT!)',
          centerZone.x,
          centerZone.y
        );
      } else {
        ctx.fillStyle = intensity > 0.15 ? '#00ffcc' : 'rgba(180, 240, 255, 0.72)';
        ctx.fillText(
          intensity > 0.15
            ? `🔥 SWEEPING ${(intensity * 100).toFixed(0)}%`
            : '↔ 좌우로 빠르게 문질러 스위핑 (SCRUB HERE)',
          centerZone.x,
          centerZone.y
        );
      }
      ctx.restore();
    }
  }

  drawStoneTrail(ctx, stone) {
    const fadeFactor = Math.max(0, Math.min(1, stone.trailFade ?? 0));
    if (fadeFactor <= 0.01) return;

    const team = stone.teamId === 0 ? TEAMS.CYAN : TEAMS.MAGENTA;
    // Keep only the most recent 18 points behind the stone + current stone position
    const recent = stone.trail.slice(-18);
    const pts = [
      ...recent,
      {
        x: stone.x,
        z: stone.z,
        sweepIntensity: recent[recent.length - 1]?.sweepIntensity || 0
      }
    ];
    if (pts.length < 2) return;

    ctx.save();
    for (let i = 1; i < pts.length; i++) {
      const p0 = this.camera.project(pts[i - 1].x, 0.01, pts[i - 1].z, this.width, this.height);
      const p1 = this.camera.project(pts[i].x, 0.01, pts[i].z, this.width, this.height);
      if (!p0.visible || !p1.visible) continue;

      // Smooth fade-out: 0.0 at tail tip (i=1) -> 1.0 right behind stone
      const progress = (i - 1) / Math.max(1, pts.length - 1);
      const tailAlphaCurve = Math.pow(progress, 1.85);
      const sweepBoost = pts[i].sweepIntensity || 0;

      const alpha = tailAlphaCurve * fadeFactor * (0.45 + sweepBoost * 0.45);
      if (alpha <= 0.01) continue;

      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.strokeStyle = sweepBoost > 0.25 ? '#00ffcc' : team.color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = Math.max(
        1.0,
        Math.min(12, STONE_SPECS.RADIUS * p1.scale * (0.18 + progress * 0.55 + sweepBoost * 0.3))
      );
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.restore();
  }

  drawThermalBrush(ctx, activeStone) {
    const b = this.brushVisual;
    const p = this.camera.project(b.x, 0.03, b.z, this.width, this.height);
    if (!p.visible) return;

    const brushW = Math.max(18, 0.34 * p.scale);
    const brushH = Math.max(7, 0.11 * p.scale);
    const isPushOut = Boolean(activeStone && activeStone.pastTeeLine);

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.shadowColor = isPushOut ? '#ff9100' : '#00ffcc';
    ctx.shadowBlur = 14 + b.intensity * 16;

    ctx.fillStyle = isPushOut ? '#ff9100' : b.intensity > 0.5 ? '#00ffcc' : '#00d9ff';
    ctx.beginPath();
    ctx.roundRect(-brushW * 0.5, -brushH * 0.5, brushW, brushH, 4);
    ctx.fill();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  drawShockwavesAndParticles(ctx) {
    for (const sw of this.shockwaves) {
      this.drawCircleOnIce(
        ctx,
        sw.x,
        sw.z,
        sw.radius,
        null,
        `rgba(255, 255, 255, ${Math.max(0, sw.alpha)})`,
        2.5,
        32
      );
    }

    for (const pt of this.particles) {
      const proj = this.camera.project(pt.x, pt.y, pt.z, this.width, this.height);
      if (!proj.visible) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.alpha);
      ctx.fillStyle = pt.color;
      ctx.shadowColor = pt.color;
      ctx.shadowBlur = pt.isCrystal ? 6 : 3;

      if (pt.isCrystal) {
        // 4-point diamond ice crystal flake
        const r = pt.size * 1.25;
        ctx.beginPath();
        ctx.moveTo(proj.x, proj.y - r);
        ctx.lineTo(proj.x + r * 0.65, proj.y);
        ctx.lineTo(proj.x, proj.y + r);
        ctx.lineTo(proj.x - r * 0.65, proj.y);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, pt.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /**
   * 3D World-Space Ambient Snow / Cold-Air Ice Crystals:
   * Falls strictly over the ice sheet (y = 0..3.5m) and melts with a 0.4s sparkle upon touching y = 0
   */
  drawAmbientIceDust(ctx) {
    ctx.save();
    for (const flake of this.ambientSnow) {
      const proj = this.camera.project(flake.x, flake.y, flake.z, this.width, this.height);
      if (!proj.visible || proj.x < 0 || proj.x > this.width || proj.y < 0 || proj.y > this.height) {
        continue;
      }

      if (flake.landed) {
        // 0.4s twinkling ice-floor melt fade-out
        const t = Math.max(0, flake.meltLife / 0.4);
        ctx.globalAlpha = flake.alpha * 1.4 * t;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(proj.x, proj.y, flake.size * (1.8 - t * 0.6), flake.size * 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.globalAlpha = flake.alpha;
        ctx.fillStyle = '#e6f9ff';
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, flake.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  drawAllStones(ctx, stones, activeStone, scoringStoneIds) {
    const renderList = [];
    for (const stone of stones) {
      if (!stone.inPlay) continue;
      const baseProj = this.camera.project(stone.x, 0, stone.z, this.width, this.height);
      if (!baseProj.visible) continue;
      renderList.push({ stone, depth: baseProj.depth });
    }

    // Painter's algorithm: far to near
    renderList.sort((a, b) => b.depth - a.depth);

    for (const item of renderList) {
      const isScoring = scoringStoneIds.includes(item.stone.id);
      const isActive = activeStone && activeStone.id === item.stone.id;
      this.drawStone3D(ctx, item.stone, isActive, isScoring);
    }
  }

  drawStone3D(ctx, stone, isActive, isScoring) {
    const team = stone.teamId === 0 ? TEAMS.CYAN : TEAMS.MAGENTA;
    const baseProj = this.camera.project(stone.x, 0, stone.z, this.width, this.height);
    const midProj = this.camera.project(stone.x, STONE_SPECS.HEIGHT * 0.5, stone.z, this.width, this.height);
    const topProj = this.camera.project(stone.x, STONE_SPECS.HEIGHT, stone.z, this.width, this.height);
    if (!baseProj.visible || !topProj.visible) return;

    // Project exact STONE_SPECS.RADIUS on the y = 0 ice plane along X and Z axes
    // so the stone's base ellipse matches drawCircleOnIce(0, TEE_Z, HOUSE_12FT_RADIUS) 100%
    const edgeXProj = this.camera.project(
      stone.x + STONE_SPECS.RADIUS,
      0,
      stone.z,
      this.width,
      this.height
    );
    const edgeZProj = this.camera.project(
      stone.x,
      0,
      stone.z + STONE_SPECS.RADIUS,
      this.width,
      this.height
    );
    const rPx = Math.max(2.5, Math.hypot(edgeXProj.x - baseProj.x, edgeXProj.y - baseProj.y));
    const ryPx = Math.max(1.5, Math.hypot(edgeZProj.x - baseProj.x, edgeZProj.y - baseProj.y));
    const ellipseRatio = Math.min(1.0, Math.max(0.18, ryPx / rPx));

    ctx.save();

    // 0. Dashed Measurement Laser Line from Tee Button (0, SHEET.TEE_Z) to Scoring Stone in Top-Down / Overview
    if (
      isScoring &&
      (this.camera.mode === CAMERA_MODES.HOUSE_OVERVIEW || this.camera.mode === CAMERA_MODES.SWEEPER_DRONE)
    ) {
      this.drawSegment3D(
        ctx,
        { x: 0, y: 0.008, z: SHEET.TEE_Z },
        { x: stone.x, y: 0.008, z: stone.z },
        'rgba(255, 230, 0, 0.55)',
        1.5,
        [4, 4]
      );
    }

    // 1. Exact WCF Ice Contact Ring & Scoring Halo on Ice (y = 0)
    if (isScoring || isActive) {
      ctx.save();
      // Exact outer perimeter contact line at 1.0 * STONE_SPECS.RADIUS
      ctx.beginPath();
      ctx.ellipse(baseProj.x, baseProj.y, rPx, ryPx, 0, 0, Math.PI * 2);
      ctx.strokeStyle = isScoring ? '#ffe600' : team.color;
      ctx.lineWidth = isScoring ? 2.5 : 1.8;
      ctx.shadowColor = isScoring ? '#ffe600' : team.color;
      ctx.shadowBlur = 14;
      ctx.stroke();

      // Secondary outer pulse ring for scoring stones
      if (isScoring) {
        const pulse = 1.18 + 0.08 * Math.sin(performance.now() * 0.008);
        ctx.beginPath();
        ctx.ellipse(baseProj.x, baseProj.y, rPx * pulse, ryPx * pulse, 0, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 230, 0, 0.65)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Ice Contact Drop Shadow & Narrow Running Band Footprint
    ctx.beginPath();
    ctx.ellipse(baseProj.x, baseProj.y + rPx * 0.05, rPx * 0.96, ryPx * 0.96, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fill();

    // 3. Convex Bevelled Curling Stone Body (tapers at Running Band & Top Shoulder, bulges at Striking Band)
    const runRx = rPx * 0.86;
    const runRy = ryPx * 0.86;
    const topRx = rPx * 0.88;
    const topRy = ryPx * 0.88;
    const bulgeRx = rPx * 1.04;

    ctx.beginPath();
    ctx.ellipse(baseProj.x, baseProj.y, runRx, runRy, 0, 0, Math.PI);
    // Left convex curve up to top shoulder
    ctx.quadraticCurveTo(
      midProj.x - bulgeRx,
      midProj.y,
      topProj.x - topRx,
      topProj.y
    );
    ctx.lineTo(topProj.x + topRx, topProj.y);
    // Right convex curve down to running band
    ctx.quadraticCurveTo(
      midProj.x + bulgeRx,
      midProj.y,
      baseProj.x + runRx,
      baseProj.y
    );
    ctx.closePath();

    // Fill with procedural granite pattern anchored to stone position
    if (this.granitePattern) {
      ctx.save();
      ctx.translate(topProj.x, topProj.y);
      ctx.fillStyle = this.granitePattern;
      ctx.fill();
      ctx.restore();
    } else {
      ctx.fillStyle = '#3b4554';
      ctx.fill();
    }

    // 3D directional cylindrical lighting overlay (left overhead rim light -> right deep shadow)
    const bodyShade = ctx.createLinearGradient(midProj.x - bulgeRx, midProj.y, midProj.x + bulgeRx, midProj.y);
    bodyShade.addColorStop(0, 'rgba(18, 24, 34, 0.55)');
    bodyShade.addColorStop(0.28, 'rgba(220, 238, 255, 0.16)');
    bodyShade.addColorStop(0.62, 'rgba(20, 28, 40, 0.15)');
    bodyShade.addColorStop(1, 'rgba(8, 12, 18, 0.72)');
    ctx.fillStyle = bodyShade;
    ctx.fill();

    // 3b. Natural Honed Granite Striking Band around the stone's waist
    const bodyHeightPx = Math.abs(baseProj.y - topProj.y);
    if (bodyHeightPx > 2.2) {
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(midProj.x, midProj.y, rPx * 1.0, ryPx * 1.0, 0, 0.04 * Math.PI, 0.96 * Math.PI);
      ctx.strokeStyle = 'rgba(195, 212, 230, 0.38)';
      ctx.lineWidth = Math.max(1.8, bodyHeightPx * 0.3);
      ctx.stroke();
      ctx.restore();
    }

    // 4. Bevelled Granite Top Cap with Specular Gloss
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(topProj.x, topProj.y, topRx, topRy, 0, 0, Math.PI * 2);
    if (this.granitePattern) {
      ctx.save();
      ctx.translate(topProj.x, topProj.y);
      ctx.fillStyle = this.granitePattern;
      ctx.fill();
      ctx.restore();
    } else {
      ctx.fillStyle = '#434f61';
      ctx.fill();
    }

    // Radial polish & overhead ice-light specular sheen on top cap
    const topSheen = ctx.createRadialGradient(
      topProj.x - topRx * 0.34,
      topProj.y - topRy * 0.34,
      topRx * 0.06,
      topProj.x,
      topProj.y,
      topRx
    );
    topSheen.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
    topSheen.addColorStop(0.45, 'rgba(180, 210, 240, 0.08)');
    topSheen.addColorStop(1, 'rgba(10, 16, 26, 0.45)');
    ctx.fillStyle = topSheen;
    ctx.fill();

    ctx.lineWidth = Math.max(1.2, rPx * 0.06);
    ctx.strokeStyle = isScoring ? '#ffe600' : 'rgba(195, 215, 235, 0.55)';
    ctx.stroke();
    ctx.restore();

    // 5. Refined Team Color Circular Inlay Ring (replaces heavy neon cylinder)
    ctx.beginPath();
    ctx.ellipse(topProj.x, topProj.y, topRx * 0.64, topRy * 0.64, 0, 0, Math.PI * 2);
    ctx.fillStyle = team.color;
    ctx.globalAlpha = 0.92;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(1.2, rPx * 0.05);
    ctx.strokeStyle = '#0d1524';
    ctx.stroke();

    // Inner recessed granite hub around handle bolt
    ctx.beginPath();
    ctx.ellipse(topProj.x, topProj.y, topRx * 0.3, topRy * 0.3, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#1b2434';
    ctx.fill();

    // 5b. Spin Direction Arc Indicator on Active Unlaunched Stone (shows CW ↻ vs CCW ↺ clearly)
    if (isActive && !stone.launched) {
      const spinDir = stone.spinDir ?? 1;
      ctx.save();
      ctx.beginPath();
      if (spinDir >= 0) {
        ctx.ellipse(topProj.x, topProj.y, rPx * 0.84, ryPx * 0.84, 0, -Math.PI * 0.8, -Math.PI * 0.15, false);
      } else {
        ctx.ellipse(topProj.x, topProj.y, rPx * 0.84, ryPx * 0.84, 0, -Math.PI * 0.2, -Math.PI * 0.85, true);
      }
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, rPx * 0.08);
      ctx.stroke();
      ctx.restore();
    }

    // 6. 3D Rotating Handle Bar
    const handleElevProj = this.camera.project(
      stone.x,
      STONE_SPECS.HEIGHT + 0.028,
      stone.z,
      this.width,
      this.height
    );
    const hCenterX = handleElevProj.visible ? handleElevProj.x : topProj.x;
    const hCenterY = handleElevProj.visible ? handleElevProj.y : topProj.y - 3;

    const handleLen = rPx * 0.52;
    const hx = Math.sin(stone.angle) * handleLen;
    const hy = -Math.cos(stone.angle) * handleLen * ellipseRatio;

    // Handle drop shadow on top cap
    ctx.beginPath();
    ctx.moveTo(topProj.x - hx * 0.52, topProj.y - hy * 0.52 + 2);
    ctx.lineTo(topProj.x + hx, topProj.y + hy + 2);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.lineWidth = Math.max(2.5, rPx * 0.22);
    ctx.lineCap = 'round';
    ctx.stroke();

    // Vertical gooseneck stem connecting top cap to elevated grip
    ctx.beginPath();
    ctx.moveTo(topProj.x, topProj.y);
    ctx.lineTo(hCenterX, hCenterY);
    ctx.strokeStyle = '#182233';
    ctx.lineWidth = Math.max(2.2, rPx * 0.18);
    ctx.stroke();

    // Team-colored ergonomic curling grip bar
    ctx.beginPath();
    ctx.moveTo(hCenterX - hx * 0.52, hCenterY - hy * 0.52);
    ctx.lineTo(hCenterX + hx, hCenterY + hy);
    ctx.strokeStyle = team.color;
    ctx.lineWidth = Math.max(2.4, rPx * 0.21);
    ctx.lineCap = 'round';
    ctx.stroke();

    // Crisp specular highlight along top edge of handle grip
    ctx.beginPath();
    ctx.moveTo(hCenterX - hx * 0.45, hCenterY - hy * 0.45 - 0.8);
    ctx.lineTo(hCenterX + hx * 0.9, hCenterY + hy * 0.9 - 0.8);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.lineWidth = Math.max(1.0, rPx * 0.07);
    ctx.lineCap = 'round';
    ctx.stroke();

    // Chrome center bolt cap
    ctx.beginPath();
    ctx.arc(hCenterX, hCenterY, Math.max(1.8, rPx * 0.12), 0, Math.PI * 2);
    ctx.fillStyle = '#d4e2f0';
    ctx.fill();
    ctx.strokeStyle = '#0d1524';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 7. Floating "+1" Score Badge above every scoring stone
    if (isScoring && stone.launched) {
      const badgeX = topProj.x;
      const badgeY = topProj.y - Math.max(14, ryPx + 12);
      const rankLabel = stone.scoreRank ? `#${stone.scoreRank} ` : '';
      const biterTag = stone.isBiter ? ' BITER' : '';
      const badgeText = `${rankLabel}+1${biterTag}`;

      ctx.save();
      ctx.font = '900 11px "Inter", system-ui, sans-serif';
      const textW = ctx.measureText(badgeText).width;
      const pillW = Math.max(36, textW + 14);
      const pillH = 19;

      ctx.shadowColor = '#ffe600';
      ctx.shadowBlur = 10;
      ctx.fillStyle = 'rgba(10, 18, 34, 0.92)';
      ctx.strokeStyle = '#ffe600';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(badgeX - pillW * 0.5, badgeY - pillH * 0.5, pillW, pillH, 99);
      ctx.fill();
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffe600';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeText, badgeX, badgeY + 0.5);
      ctx.restore();
    }

    ctx.restore();
  }

  /**
   * Compact PIP Radar on the top-right (below the telemetry strip), shown only after stone launch
   */
  drawMiniSheetRadar(ctx, stones, activeStone) {
    const rw = 30;
    const rh = 124;
    const rx = this.width - rw - 10;
    const ry = 64;

    ctx.save();
    ctx.fillStyle = 'rgba(6, 14, 28, 0.84)';
    ctx.strokeStyle = 'rgba(0, 243, 255, 0.38)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, 8);
    ctx.fill();
    ctx.stroke();

    const mapZToY = z => ry + rh - 8 - (z / SHEET.END_BOARD_Z) * (rh - 16);
    const mapXToX = x => rx + rw * 0.5 + (x / SHEET.HALF_WIDTH) * (rw * 0.38);

    // Mini House rings on radar
    const teeY = mapZToY(SHEET.TEE_Z);
    ctx.beginPath();
    ctx.arc(rx + rw * 0.5, teeY, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 243, 255, 0.25)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(rx + rw * 0.5, teeY, 3.8, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 42, 133, 0.55)';
    ctx.fill();

    // Far Hog Line on radar
    const hogY = mapZToY(SHEET.FAR_HOG_Z);
    ctx.strokeStyle = 'rgba(255, 70, 100, 0.75)';
    ctx.beginPath();
    ctx.moveTo(rx + 3, hogY);
    ctx.lineTo(rx + rw - 3, hogY);
    ctx.stroke();

    // Stones on radar
    for (const s of stones) {
      if (!s.inPlay) continue;
      const sx = mapXToX(s.x);
      const sy = mapZToY(s.z);
      const team = s.teamId === 0 ? TEAMS.CYAN : TEAMS.MAGENTA;
      ctx.beginPath();
      ctx.arc(sx, sy, activeStone && activeStone.id === s.id ? 3.4 : 2.4, 0, Math.PI * 2);
      ctx.fillStyle = team.color;
      ctx.fill();
    }

    ctx.restore();
  }
}
