// Authoritative Curling Sheet Constants & Physics Parameters
// Coordinate System:
// X: lateral (-2.375m left board to +2.375m right board, center line = 0)
// Z: longitudinal (0m = delivery hack/throw line, +28.0m = house tee center, +30.5m = back line, +34.0m = back bumper)
// Y: vertical height above ice (ice surface = 0)

export const SHEET = {
  WIDTH: 4.75,            // meters
  HALF_WIDTH: 2.375,
  LENGTH: 36.0,           // total visual length
  THROW_Z: 2.0,           // starting position of stone at throw
  NEAR_HOG_Z: 8.5,        // release line
  FAR_HOG_Z: 21.6,        // stone must cross this line to stay in play (Z >= 21.6)
  TEE_Z: 28.0,            // center of the House (Target)
  HOUSE_12FT_RADIUS: 1.83, // explicit constant shared 100% between renderer and WCF scoring
  HOUSE_RADII: {
    OUTER_12FT: 1.83,     // 12-foot ring radius (1.83m)
    MIDDLE_8FT: 1.22,     // 8-foot ring radius (1.22m)
    INNER_4FT: 0.61,      // 4-foot ring radius (0.61m)
    BUTTON: 0.18          // button center radius (0.18m)
  },
  BACK_LINE_Z: 28.0 + 1.83, // back edge of 12-foot ring (29.83m)
  END_BOARD_Z: 33.0       // out of bounds at far end
};

export const STONE_SPECS = {
  RADIUS: 0.165,          // shared 100% between physics collision/biter scoring and 3D ice projection
  BITER_RING_STROKE_TOLERANCE: 0.025, // accounts for visual outer stroke width of the 12ft ring line
  HEIGHT: 0.12,           // 12cm height
  MASS: 19.1,             // kg
  RESTITUTION: 0.93,      // granite-on-granite elastic restitution
  CONTACT_FRICTION: 0.12  // tangential spin transfer during collision
};

export const PHYSICS_CONFIG = {
  FIXED_DT: 1 / 120,      // 120Hz deterministic physics step
  BASE_DECEL: 0.282,      // m/s^2 ice friction deceleration (calibrated so 55% power stops at Tee Z=28.0m)
  LOW_SPEED_DECEL: 0.22,  // extra bite when stone slows down (< 0.75 m/s)
  CURL_FACTOR: 0.034,     // lateral curl acceleration coefficient (~0.55m curl over full sheet)
  SPIN_DECAY: 0.18,       // rad/s^2 angular decay
  MIN_VELOCITY: 0.012,    // stop threshold (m/s)
  SWEEP_FRICTION_REDUCTION_MAX: 0.125, // calibrated so a 45~48% short shot can be swept into the Tee (28.0m)
  SWEEP_CURL_BOOST_MAX: 0.45,          // extra/directional curl from biased sweeping
  SWEEP_DECAY_RATE: 3.0,               // how quickly sweep heat dissipates per second
  MIN_THROW_SPEED: 2.94,  // m/s (0% gauge)
  MAX_THROW_SPEED: 4.59   // m/s (25~40% Guard=21.7~24.8m, 48~62% House=26.5~29.6m, 55%=Tee 28.0m, 75~100% Takeout)
};

export const TEAMS = {
  CYAN: {
    id: 0,
    name: 'TEAM CYAN',
    shortName: 'CYAN',
    color: '#00f3ff',
    glow: 'rgba(0, 243, 255, 0.7)',
    accentHex: 0x00f3ff
  },
  MAGENTA: {
    id: 1,
    name: 'TEAM MAGENTA',
    shortName: 'MAGENTA',
    color: '#ff2a85',
    glow: 'rgba(255, 42, 133, 0.7)',
    accentHex: 0xff2a85
  }
};
