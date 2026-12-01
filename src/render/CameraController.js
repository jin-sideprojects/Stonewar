import { SHEET } from '../physics/Constants.js';

/**
 * Role-based 3D Camera Controller
 * Manages smooth spring-damped transitions between:
 * 1. THROWER_AIM: Low-angle 1st-person perspective on the ice showing the Thrower's 3D stone & far House
 * 2. THROWER_WATCH: Elevated broadcast camera tracking the stone while Thrower calls signals
 * 3. SWEEPER_DRONE: Pure Top-Down Drone tracking camera directly above the moving stone
 * 4. HOUSE_OVERVIEW: Top-down overview of the House during scoring/between turns
 */
export const CAMERA_MODES = {
  THROWER_AIM: 'THROWER_AIM',
  THROWER_WATCH: 'THROWER_WATCH',
  SWEEPER_DRONE: 'SWEEPER_DRONE',
  HOUSE_OVERVIEW: 'HOUSE_OVERVIEW'
};

export class CameraController {
  constructor() {
    this.mode = CAMERA_MODES.THROWER_AIM;

    // Current interpolated camera state in 3D world space (X, Y, Z)
    // +X = Right, +Y = Up, +Z = Forward toward the far House
    this.position = { x: 0, y: 1.55, z: -2.4 };
    this.target = { x: 0, y: -1.15, z: 16.0 };
    this.fov = 46; // vertical FOV in degrees
    this.up = { x: 0, y: 1, z: 0 };

    // Desired target camera state
    this.desiredPosition = { ...this.position };
    this.desiredTarget = { ...this.target };
    this.desiredFov = this.fov;
    this.desiredUp = { ...this.up };

    // Aim offset from thrower drag
    this.aimAngleDeg = 0;
    this.pullBackRatio = 0; // 0..1 while pulling back
  }

  setMode(mode, instant = false) {
    this.mode = mode;
    if (instant) {
      this.computeDesiredState(null);
      this.position = { ...this.desiredPosition };
      this.target = { ...this.desiredTarget };
      this.fov = this.desiredFov;
      this.up = { ...this.desiredUp };
    }
  }

  computeDesiredState(activeStone) {
    const stoneX = activeStone ? activeStone.x : 0;
    const stoneZ = activeStone ? activeStone.z : SHEET.THROW_Z;

    switch (this.mode) {
      case CAMERA_MODES.THROWER_AIM: {
        // Low-angle perspective framed so the 3D stone at Z = SHEET.THROW_Z (2.0m)
        // sits clearly at ~62% screen height (well above the bottom control panel even when pulled back)
        // while the far House (Z = 28.0m) is clearly framed in the upper-middle ice area.
        const pullOffset = this.pullBackRatio * 0.22;
        this.desiredPosition = {
          x: stoneX * 0.35,
          y: 1.55 + pullOffset * 0.1,
          z: -2.35 - pullOffset * 0.25
        };
        this.desiredTarget = {
          x: stoneX * 0.35 + Math.sin((this.aimAngleDeg * Math.PI) / 180) * 1.8,
          y: -1.75,
          z: 16.0
        };
        this.desiredFov = 46;
        this.desiredUp = { x: 0, y: 1, z: 0 };
        break;
      }

      case CAMERA_MODES.THROWER_WATCH: {
        // Broadcast camera that rises smoothly after release so Thrower can judge line & weight and call signals
        const followZ = Math.min(SHEET.TEE_Z - 6.5, Math.max(SHEET.THROW_Z - 1.5, stoneZ * 0.62 - 2.2));
        this.desiredPosition = {
          x: stoneX * 0.45,
          y: 3.15 + Math.max(0, (stoneZ - 5) * 0.08),
          z: followZ
        };
        this.desiredTarget = {
          x: stoneX * 0.65,
          y: -0.4,
          z: Math.min(SHEET.TEE_Z + 1.0, Math.max(stoneZ + 5.5, 18.0))
        };
        this.desiredFov = 44;
        this.desiredUp = { x: 0, y: 1, z: 0 };
        break;
      }

      case CAMERA_MODES.SWEEPER_DRONE: {
        // Drone Top-Down Tracking View directly above the stone
        // Looking slightly ahead of the stone (+0.55m in Z) so the sweeping zone in front of the stone is centered in the upper half of the screen
        const lookAheadZ = stoneZ + 0.55;
        this.desiredPosition = {
          x: stoneX,
          y: 5.2,
          z: lookAheadZ - 0.18
        };
        this.desiredTarget = {
          x: stoneX,
          y: 0.0,
          z: lookAheadZ
        };
        this.desiredFov = 45;
        this.desiredUp = { x: 0, y: 0, z: 1 };
        break;
      }

      case CAMERA_MODES.HOUSE_OVERVIEW: {
        this.desiredPosition = {
          x: 0,
          y: 6.4,
          z: SHEET.TEE_Z - 0.35
        };
        this.desiredTarget = {
          x: 0,
          y: 0,
          z: SHEET.TEE_Z
        };
        this.desiredFov = 48;
        this.desiredUp = { x: 0, y: 0, z: 1 };
        break;
      }
    }
  }

  update(dt, activeStone) {
    this.computeDesiredState(activeStone);

    const speed = this.mode === CAMERA_MODES.SWEEPER_DRONE ? 7.5 : 6.5;
    const t = 1 - Math.exp(-speed * Math.min(dt, 0.1));

    this.position.x += (this.desiredPosition.x - this.position.x) * t;
    this.position.y += (this.desiredPosition.y - this.position.y) * t;
    this.position.z += (this.desiredPosition.z - this.position.z) * t;

    this.target.x += (this.desiredTarget.x - this.target.x) * t;
    this.target.y += (this.desiredTarget.y - this.target.y) * t;
    this.target.z += (this.desiredTarget.z - this.target.z) * t;

    this.fov += (this.desiredFov - this.fov) * t;

    this.up.x += (this.desiredUp.x - this.up.x) * t;
    this.up.y += (this.desiredUp.y - this.up.y) * t;
    this.up.z += (this.desiredUp.z - this.up.z) * t;
    const upLen = Math.hypot(this.up.x, this.up.y, this.up.z) || 1;
    this.up.x /= upLen;
    this.up.y /= upLen;
    this.up.z /= upLen;
  }

  /**
   * Compute orthonormal camera basis where:
   * +Forward = from camera to target (+Z)
   * +Right = Up x Forward (+X is strictly right on screen)
   * +TrueUp = Forward x Right (+Y is strictly up on screen)
   */
  getBasis() {
    let fx = this.target.x - this.position.x;
    let fy = this.target.y - this.position.y;
    let fz = this.target.z - this.position.z;
    const fLen = Math.hypot(fx, fy, fz) || 1;
    fx /= fLen;
    fy /= fLen;
    fz /= fLen;

    // Right = Up x Forward (ensures +X in world space projects to +X / Right on screen)
    let rx = this.up.y * fz - this.up.z * fy;
    let ry = this.up.z * fx - this.up.x * fz;
    let rz = this.up.x * fy - this.up.y * fx;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen;
    ry /= rLen;
    rz /= rLen;

    // True Up = Forward x Right
    const ux = fy * rz - fz * ry;
    const uy = fz * rx - fx * rz;
    const uz = fx * ry - fy * rx;

    return { fx, fy, fz, rx, ry, rz, ux, uy, uz };
  }

  /**
   * Project a 3D world point (x, y, z) to 2D canvas screen coordinates (sx, sy, depth, scale)
   */
  project(wx, wy, wz, width, height) {
    const { fx, fy, fz, rx, ry, rz, ux, uy, uz } = this.getBasis();

    const dx = wx - this.position.x;
    const dy = wy - this.position.y;
    const dz = wz - this.position.z;

    const camX = dx * rx + dy * ry + dz * rz;
    const camY = dx * ux + dy * uy + dz * uz;
    const camZ = dx * fx + dy * fy + dz * fz;

    if (camZ <= 0.08) {
      return { visible: false, x: 0, y: 0, depth: camZ, scale: 0 };
    }

    const fovRad = (this.fov * Math.PI) / 180;
    const focalLength = (height * 0.5) / Math.tan(fovRad * 0.5);

    const sx = width * 0.5 + (camX / camZ) * focalLength;
    const sy = height * 0.5 - (camY / camZ) * focalLength;
    const scale = focalLength / camZ;

    return {
      visible: true,
      x: sx,
      y: sy,
      depth: camZ,
      scale
    };
  }

  /**
   * Unproject a 2D screen point (sx, sy) onto the horizontal ice plane (wy = 0)
   */
  screenToIcePlane(sx, sy, width, height) {
    const { fx, fy, fz, rx, ry, rz, ux, uy, uz } = this.getBasis();

    const fovRad = (this.fov * Math.PI) / 180;
    const focalLength = (height * 0.5) / Math.tan(fovRad * 0.5);

    const ndcX = (sx - width * 0.5) / focalLength;
    const ndcY = (height * 0.5 - sy) / focalLength;

    const rayX = fx + rx * ndcX + ux * ndcY;
    const rayY = fy + ry * ndcX + uy * ndcY;
    const rayZ = fz + rz * ndcX + uz * ndcY;

    if (Math.abs(rayY) < 1e-5) return null;
    const t = -this.position.y / rayY;
    if (t <= 0) return null;

    return {
      x: this.position.x + rayX * t,
      z: this.position.z + rayZ * t
    };
  }
}
