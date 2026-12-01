import { SHEET, TEAMS, STONE_SPECS } from '../physics/Constants.js';
import { CAMERA_MODES } from '../render/CameraController.js';
import { CurlingAI, AI_DIFFICULTIES } from './CurlingAI.js';

export const GAME_PHASES = {
  AIMING: 'AIMING',             // Thrower (Player or AI) is lining up shot in low-angle perspective view
  SLIDING: 'SLIDING',           // Stone is in motion
  SCORING: 'SCORING',           // Shot came to rest; inspecting House
  END_SUMMARY: 'END_SUMMARY',   // End finished; 2-second overlay before auto-advancing to next End
  MATCH_OVER: 'MATCH_OVER'      // All Ends completed; displaying Final Match Results & Stats modal
};

export const ROLES = {
  THROWER: 'THROWER',
  SWEEPER: 'SWEEPER',
  AUTO_1V1: 'AUTO_1V1'          // 1v1 rule: Thrower aims & throws, then camera smoothly transitions to Drone Top-Down to sweep own stone
};

export class GameManager {
  constructor(physics, camera, renderer, roomClient, soundEngine, uiCallbacks) {
    this.physics = physics;
    this.camera = camera;
    this.renderer = renderer;
    this.roomClient = roomClient;
    this.sound = soundEngine;
    this.ui = uiCallbacks;

    // Tactical AI Bot for Single-Player VS AI mode
    this.ai = new CurlingAI(this.physics);
    this.vsAI = true; // Default: Single-Player VS AI Match enabled!
    this.aiDifficulty = 'PRO';
    this.aiLastCallTime = 0;

    // Match settings
    this.totalPlayers = 2;
    this.stonesPerTeam = 4; // 4, 5, 6, or 8 stones per team
    this.stonesPerEnd = 8;  // stonesPerTeam * 2
    this.currentEnd = 1;
    this.maxEnds = 4;       // Even ends (2, 4, 6, 8, 10) for fair Hammer
    this.isExtraEnd = false;

    // Scores & Hammer (Last Rock Advantage)
    this.teamScores = [0, 0]; // [CYAN, MAGENTA]
    this.endHistory = [];     // [{ end: 1, cyan: 2, magenta: 0 }]
    this.leadTeamId = 0;      // Team that throws first in the current End (0 = CYAN, 1 = MAGENTA)
    this.hammerTeamId = 1;    // Team with the Hammer (throws last in the current End)
    this.currentTeamId = 0;
    this.shotsThrownInEnd = 0;

    // Match statistics for Final Summary Modal ([CYAN, MAGENTA])
    this.matchStats = {
      shotsThrown: [0, 0],
      goodShots: [0, 0],      // Landed in house or executed valid guard/hit
      takeouts: [0, 0]        // Opponent stones knocked out or displaced via collision
    };
    this.hadCollisionThisShot = false;

    // Roster rotation for 2~10 players
    this.rosters = [[], []];
    this.teamThrowIndex = [0, 0];

    this.selectedRoleMode = ROLES.AUTO_1V1;
    this.activeViewRole = ROLES.THROWER;

    this.phase = GAME_PHASES.AIMING;
    this.isPaused = false;
    this.activeCallSignal = null;
    this.callTimeout = null;
    this.stepTimeout = null;
    this.netSyncTimer = 0;

    // WCF Behind-the-Tee Defensive Sweeping state
    this.defensiveSweepUnlocked = false;
    this.defensiveTargetStoneId = null;
    this.defensiveCameraZoomed = false;
    this.aiDefensiveAlertShown = false;

    // Local Player Team Ownership (0 = CYAN, 1 = MAGENTA)
    this.localTeamId = 0;
    this.localClientId = roomClient ? roomClient.clientId : null;
    this.isMultiplayerConnected = false;
    this.isPeekingHouse = false;

    this.buildRoster(this.totalPlayers, 'PLAYER 1');
  }

  setAIDifficulty(diffKey) {
    if (AI_DIFFICULTIES[diffKey]) {
      this.aiDifficulty = diffKey;
      this.ai.setDifficulty(diffKey);
      this.notifyUI();
    }
  }

  setVsAI(enabled) {
    this.vsAI = Boolean(enabled);
    this.buildRoster(this.totalPlayers, this.rosters[0][0]?.name || 'PLAYER 1');
    this.notifyUI();
  }

  setPaused(paused) {
    this.isPaused = Boolean(paused);
    if (this.isPaused && this.sound) {
      this.sound.updateContinuous(0, 0);
    }
    this.notifyUI();
    return this.isPaused;
  }

  togglePause() {
    return this.setPaused(!this.isPaused);
  }

  isAITurn() {
    return this.vsAI && this.currentTeamId === 1;
  }

  /**
   * Synchronize local client's assigned team (0=CYAN, 1=MAGENTA) and real player names from Room State
   */
  syncRoomRoster(players = [], localClientId = this.localClientId) {
    this.localClientId = localClientId;
    this.isMultiplayerConnected = Array.isArray(players) && players.length > 0;
    if (!this.isMultiplayerConnected) return;

    const me = players.find(p => p.clientId === localClientId);
    if (me && typeof me.teamId === 'number') {
      this.localTeamId = me.teamId;
    }

    // Update roster slots with real connected player names & clientIds
    const cyanPlayers = players.filter(p => p.teamId === 0);
    const magPlayers = players.filter(p => p.teamId === 1);

    for (let i = 0; i < this.rosters[0].length; i++) {
      if (cyanPlayers[i]) {
        this.rosters[0][i].name = cyanPlayers[i].nickname;
        this.rosters[0][i].clientId = cyanPlayers[i].clientId;
      }
    }
    for (let i = 0; i < this.rosters[1].length; i++) {
      if (magPlayers[i]) {
        this.rosters[1][i].name = magPlayers[i].nickname;
        this.rosters[1][i].clientId = magPlayers[i].clientId;
      }
    }

    this.applyCameraForCurrentPhase();
    this.notifyUI();
  }

  /**
   * True if this device belongs to the team currently taking its turn
   */
  isLocalTeamsTurn() {
    if (this.vsAI) return this.currentTeamId === 0;
    if (this.isMultiplayerConnected) return this.currentTeamId === this.localTeamId;
    return true;
  }

  /**
   * True if this specific device is the active Thrower for the current shot
   */
  isLocalClientsThrow() {
    if (!this.isLocalTeamsTurn()) return false;
    if (this.totalPlayers > 2 && this.isMultiplayerConnected && this.localClientId) {
      const { thrower } = this.getCurrentThrowerAndSweepers();
      if (thrower && thrower.clientId) {
        return thrower.clientId === this.localClientId;
      }
    }
    return true;
  }

  buildRoster(totalPlayers, localNickname = 'PLAYER 1') {
    this.totalPlayers = Math.max(2, Math.min(10, totalPlayers - (totalPlayers % 2)));
    const perTeam = this.totalPlayers / 2;
    this.rosters = [[], []];

    for (let i = 0; i < perTeam; i++) {
      this.rosters[0].push({
        id: `cyan_${i + 1}`,
        name: i === 0 ? localNickname : `CYAN #${i + 1}`,
        teamId: 0
      });
      this.rosters[1].push({
        id: `mag_${i + 1}`,
        name: this.vsAI
          ? i === 0
            ? `🤖 AI (${this.aiDifficulty})`
            : `🤖 AI BOT #${i + 1}`
          : `MAGENTA #${i + 1}`,
        teamId: 1
      });
    }

    this.teamThrowIndex = [0, 0];
    if (this.totalPlayers === 2) {
      this.selectedRoleMode = ROLES.AUTO_1V1;
    }
  }

  startNewMatch(
    totalPlayers = this.totalPlayers,
    localNickname = 'PLAYER 1',
    maxEnds = this.maxEnds,
    stonesPerTeam = this.stonesPerTeam
  ) {
    if (this.stepTimeout) clearTimeout(this.stepTimeout);
    const validStones = [4, 5, 6, 8].includes(Number(stonesPerTeam)) ? Number(stonesPerTeam) : 4;
    const validEnds = [2, 4, 6, 8, 10].includes(Number(maxEnds)) ? Number(maxEnds) : 4;

    this.stonesPerTeam = validStones;
    this.stonesPerEnd = validStones * 2;
    this.maxEnds = validEnds;
    this.isExtraEnd = false;

    this.buildRoster(totalPlayers, localNickname);
    this.teamScores = [0, 0];
    this.endHistory = [];
    this.currentEnd = 1;
    this.leadTeamId = 0;   // Cyan throws first in End 1
    this.hammerTeamId = 1; // Magenta holds Hammer in End 1
    this.matchStats = {
      shotsThrown: [0, 0],
      goodShots: [0, 0],
      takeouts: [0, 0]
    };
    this.startNewEnd();
  }

  startNewEnd() {
    if (this.stepTimeout) clearTimeout(this.stepTimeout);
    this.physics.resetEnd();
    this.shotsThrownInEnd = 0;
    this.teamThrowIndex = [0, 0]; // Reset rotation order at the start of each End
    this.currentTeamId = this.leadTeamId;
    this.prepareNextTurn();
  }

  /**
   * Spawn tactical stones in the House so player can immediately test multi-stone elastic collisions & scoring
   */
  loadTacticalScenario() {
    if (this.stepTimeout) clearTimeout(this.stepTimeout);
    this.physics.resetEnd();
    this.shotsThrownInEnd = 2;

    // Place a Magenta stone near the button (Tee)
    const s1 = this.physics.spawnStone(1, 0.08, SHEET.TEE_Z + 0.15);
    s1.launched = true;
    s1.crossedFarHog = true;

    // Place a Cyan guard stone in front of the house
    const s2 = this.physics.spawnStone(0, -0.22, SHEET.TEE_Z - 2.1);
    s2.launched = true;
    s2.crossedFarHog = true;

    // Place a Magenta stone on the right 4-foot ring
    const s3 = this.physics.spawnStone(1, 0.48, SHEET.TEE_Z - 0.35);
    s3.launched = true;
    s3.crossedFarHog = true;

    this.currentTeamId = 0;
    this.prepareNextTurn();
  }

  getCurrentThrowerAndSweepers() {
    const teamRoster = this.rosters[this.currentTeamId];
    const idx = this.teamThrowIndex[this.currentTeamId] % teamRoster.length;
    const thrower = teamRoster[idx];
    const sweepers = teamRoster.filter((_, i) => i !== idx);
    return {
      thrower,
      sweepers,
      sweeperCount: Math.max(1, sweepers.length)
    };
  }

  prepareNextTurn() {
    this.phase = GAME_PHASES.AIMING;
    this.hadCollisionThisShot = false;
    this.defensiveSweepUnlocked = false;
    this.defensiveTargetStoneId = null;
    this.defensiveCameraZoomed = false;
    this.aiDefensiveAlertShown = false;
    this.physics.spawnStone(this.currentTeamId, 0, SHEET.THROW_Z);

    if (this.selectedRoleMode === ROLES.SWEEPER && this.totalPlayers > 2) {
      this.activeViewRole = ROLES.SWEEPER;
      this.camera.setMode(CAMERA_MODES.SWEEPER_DRONE);
    } else {
      this.activeViewRole = ROLES.THROWER;
      this.camera.setMode(CAMERA_MODES.THROWER_AIM);
    }

    // If it is the AI's turn (Team Magenta in VS AI mode), start AI tactical analysis & aiming animation
    if (this.isAITurn()) {
      this.ai.setDifficulty(this.aiDifficulty);
      const plan = this.ai.planShot();
      if (this.ui.onAIMoveAim) {
        this.ui.onAIMoveAim({
          speed: plan.speed,
          angleDeg: 0,
          spinDir: plan.spinDir,
          curlStrength: 1.0,
          powerRatio: 0.35,
          pullBackRatio: 0.1,
          isDragging: true
        });
      }
    }

    this.notifyUI();
  }

  setRoleMode(roleMode) {
    this.selectedRoleMode = roleMode;
    this.applyCameraForCurrentPhase();
    this.notifyUI();
  }

  /**
   * Hold-to-inspect House Overview:
   * While pressed, smoothly transitions camera to top-down HOUSE_OVERVIEW; on release, restores current phase camera.
   */
  setHousePeek(peeking) {
    this.isPeekingHouse = Boolean(peeking);
    if (this.isPeekingHouse) {
      this.camera.setMode(CAMERA_MODES.HOUSE_OVERVIEW);
    } else {
      this.applyCameraForCurrentPhase();
    }
  }

  applyCameraForCurrentPhase() {
    if (this.isPeekingHouse) {
      this.camera.setMode(CAMERA_MODES.HOUSE_OVERVIEW);
      return;
    }
    const isMyTeam = this.isLocalTeamsTurn();
    const isMyThrow = this.isLocalClientsThrow();

    if (this.phase === GAME_PHASES.AIMING) {
      if (!isMyTeam) {
        // Opponent's turn: watch from broadcast view
        this.activeViewRole = ROLES.THROWER;
        this.camera.setMode(CAMERA_MODES.THROWER_WATCH);
      } else if (!isMyThrow || this.selectedRoleMode === ROLES.SWEEPER) {
        // Teammate sweeper in 2v2+: wait in Drone Top-Down view
        this.activeViewRole = ROLES.SWEEPER;
        this.camera.setMode(CAMERA_MODES.SWEEPER_DRONE);
      } else {
        this.activeViewRole = ROLES.THROWER;
        this.camera.setMode(CAMERA_MODES.THROWER_AIM);
      }
    } else if (this.phase === GAME_PHASES.SLIDING) {
      if (this.defensiveCameraZoomed || this.defensiveSweepUnlocked) {
        this.activeViewRole = ROLES.SWEEPER;
        this.camera.setMode(CAMERA_MODES.SWEEPER_DRONE);
      } else if (!isMyTeam) {
        // Opponent's shot: watch in Broadcast view until it approaches House (z >= 26.5m)
        this.activeViewRole = ROLES.THROWER;
        this.camera.setMode(CAMERA_MODES.THROWER_WATCH);
      } else if (!isMyThrow || this.selectedRoleMode === ROLES.AUTO_1V1 || this.selectedRoleMode === ROLES.SWEEPER) {
        this.activeViewRole = ROLES.SWEEPER;
        this.camera.setMode(CAMERA_MODES.SWEEPER_DRONE);
      } else {
        this.activeViewRole = ROLES.THROWER;
        this.camera.setMode(CAMERA_MODES.THROWER_WATCH);
      }
    } else {
      this.camera.setMode(CAMERA_MODES.HOUSE_OVERVIEW);
    }
  }

  /**
   * Execute stone launch from Thrower touch gesture, UI button, or AI bot
   */
  handleThrow(throwParams, isRemote = false) {
    if (this.phase !== GAME_PHASES.AIMING) return;
    // Strict turn-lock: block local throws when it is not this device's turn!
    if (!isRemote && !this.isAITurn() && !this.isLocalClientsThrow()) return;

    const stone = this.physics.launchActiveStone(throwParams);
    if (!stone) return;

    this.phase = GAME_PHASES.SLIDING;
    this.camera.pullBackRatio = 0;
    this.matchStats.shotsThrown[this.currentTeamId]++;

    if (this.sound) {
      this.sound.playThrowRelease();
    }

    if (!isRemote && this.roomClient) {
      this.roomClient.send({
        type: 'THROW_STONE',
        params: throwParams
      });
    }

    this.applyCameraForCurrentPhase();
    this.notifyUI();
  }

  /**
   * Process sweeping rub gesture:
   * - Before Tee line (pastTeeLine === false): Only the throwing team can sweep.
   * - After Tee line (pastTeeLine === true, defensiveSweepUnlocked === true): Defending team is unlocked to sweep!
   */
  handleSweep({ intensity, bias }, isRemote = false, isAI = false, isDefensiveOverride = false) {
    if (this.phase !== GAME_PHASES.SLIDING) return;

    let isDefensive = isDefensiveOverride;

    if (!isRemote) {
      if (this.isAITurn()) {
        if (!isAI) {
          if (!this.defensiveSweepUnlocked) return;
          isDefensive = true;
        }
      } else if (!this.isLocalTeamsTurn()) {
        // Multiplayer opponent's turn: local client can ONLY sweep once stone crosses Tee line!
        if (!this.defensiveSweepUnlocked) return;
        isDefensive = true;
      } else if (isAI) {
        if (!this.defensiveSweepUnlocked) return;
        isDefensive = true;
      }
    }

    const { sweeperCount } = this.getCurrentThrowerAndSweepers();
    this.physics.applySweepImpulse(
      intensity,
      bias,
      sweeperCount,
      isDefensive,
      isDefensive ? this.defensiveTargetStoneId : null
    );

    if (!isRemote && !isAI && this.roomClient) {
      this.roomClient.send({
        type: 'SWEEP_IMPULSE',
        intensity,
        bias,
        sweeperCount,
        isDefensive,
        targetStoneId: this.defensiveTargetStoneId
      });
    }
  }

  /**
   * Trigger a Team Call Signal or WCF Defensive Push-Out Alert
   */
  triggerCallSignal(callType, isRemote = false) {
    const signals = {
      SWEEP: {
        type: 'SWEEP',
        label: '🔥 닦아! (SWEEP HARD!)',
        subtext: '마찰 감소 — 비거리 최대 연장!',
        color: '#00ff88',
        vignetteClass: 'vignette-sweep'
      },
      STOP: {
        type: 'STOP',
        label: '🛑 멈춰! (CLEAN / OFF!)',
        subtext: '스위핑 중지 — 자연 감속 유지!',
        color: '#ff2a55',
        vignetteClass: 'vignette-stop'
      },
      CURL: {
        type: 'CURL',
        label: '↩️ 휘어! (CURL LINE!)',
        subtext: '편향 스위핑으로 회전 커브 가중!',
        color: '#ffae00',
        vignetteClass: 'vignette-curl'
      },
      PUSH_OUT: {
        type: 'PUSH_OUT',
        label: '🔥 티 라인 통과! 밀어내기 스위핑 가능! (PUSH OUT)',
        subtext: '상대 스톤 앞을 빠르게 문질러 백라인 밖으로 밀어내세요!',
        color: '#ff9100',
        vignetteClass: 'vignette-pushout'
      },
      AI_PUSH_OUT: {
        type: 'AI_PUSH_OUT',
        label: '🤖 티 라인 통과! AI 수비 밀어내기 스위핑 발동!',
        subtext: 'AI가 티 라인을 넘은 스톤을 백라인 밖으로 밀어내고 있습니다!',
        color: '#ff2a85',
        vignetteClass: 'vignette-stop'
      }
    };

    const sig = signals[callType];
    if (!sig) return;

    this.activeCallSignal = sig;

    if (this.sound) {
      this.sound.playCallSignal(callType);
    }

    if (!isRemote && this.roomClient) {
      this.roomClient.send({
        type: 'CALL_SIGNAL',
        callType
      });
    }

    if (this.ui.onCallSignal) {
      this.ui.onCallSignal(sig);
    }

    if (this.callTimeout) clearTimeout(this.callTimeout);
    this.callTimeout = setTimeout(() => {
      this.activeCallSignal = null;
      if (this.ui.onCallSignal) {
        this.ui.onCallSignal(null);
      }
    }, 1900);
  }

  update(dt) {
    if (this.isPaused) return;

    // 1. Handle AI Pre-Throw Thinking & Aiming Animation
    if (this.phase === GAME_PHASES.AIMING && this.isAITurn()) {
      const { readyToThrow, liveParams } = this.ai.updateThinking(dt);
      if (liveParams && this.ui.onAIMoveAim) {
        this.ui.onAIMoveAim(liveParams);
      }
      if (readyToThrow && liveParams) {
        this.handleThrow(liveParams, false);
      }
    }

    // 2. Handle AI Live Sweeping while AI stone is sliding (before Tee line)
    const activeStone = this.physics.getActiveStone();
    if (this.phase === GAME_PHASES.SLIDING && this.isAITurn() && activeStone) {
      const sweepDecision = this.ai.computeLiveSweeping(activeStone);
      if (sweepDecision.shouldSweep) {
        this.handleSweep(
          { intensity: sweepDecision.intensity, bias: sweepDecision.bias },
          false,
          true
        );
      }
      const now = performance.now();
      if (sweepDecision.callSignal && now - this.aiLastCallTime > 1500) {
        this.aiLastCallTime = now;
        this.triggerCallSignal(sweepDecision.callSignal, true);
      }
    }

    // 3. Step authoritative physics
    this.physics.update(dt);

    // 3b. WCF Behind-the-Tee Defensive Sweeping & Auto Drone Camera Zoom
    if (this.phase === GAME_PHASES.SLIDING) {
      // Auto-zoom camera to Drone Top-Down view when stone approaches the Tee line (z >= 26.5m)
      if (activeStone && activeStone.inPlay && activeStone.z >= 26.5 && !this.defensiveCameraZoomed) {
        this.defensiveCameraZoomed = true;
        this.activeViewRole = ROLES.SWEEPER;
        if (!this.isPeekingHouse) this.camera.setMode(CAMERA_MODES.SWEEPER_DRONE);
        this.notifyUI();
      }

      // Check if any moving stone has crossed the Tee line (z >= SHEET.TEE_Z = 28.0m)
      const defStone = this.physics.getDefensiveSweepStone(this.currentTeamId);
      if (defStone) {
        if (!this.defensiveSweepUnlocked || this.defensiveTargetStoneId !== defStone.id) {
          this.defensiveSweepUnlocked = true;
          this.defensiveTargetStoneId = defStone.id;
          this.activeViewRole = ROLES.SWEEPER;
          if (!this.isPeekingHouse) this.camera.setMode(CAMERA_MODES.SWEEPER_DRONE);

          // If it's the opponent/AI's turn, alert the Defending Player that PUSH OUT defensive sweeping is unlocked!
          if (this.isAITurn() || !this.isLocalTeamsTurn()) {
            this.triggerCallSignal('PUSH_OUT', true);
          }
          this.notifyUI();
        }

        // If it's the Player's turn in VS AI mode, AI can defensively sweep Player's stone past the Tee line!
        if (!this.isAITurn() && this.vsAI) {
          const aiDef = this.ai.computeDefensiveSweeping(defStone);
          if (aiDef.shouldSweep) {
            this.handleSweep({ intensity: aiDef.intensity, bias: aiDef.bias }, false, true, true);
            if (!this.aiDefensiveAlertShown) {
              this.aiDefensiveAlertShown = true;
              this.triggerCallSignal('AI_PUSH_OUT', true);
            }
          }
        }
      } else if (this.defensiveSweepUnlocked) {
        // Stone stopped or went out over the Back Line -> Immediately end defensive sweeping authority
        this.defensiveSweepUnlocked = false;
        this.defensiveTargetStoneId = null;
        this.notifyUI();
      }
    }

    // 4. Emit collision shockwaves & granite clack sound
    for (const ev of this.physics.collisionEvents) {
      this.renderer.spawnCollisionShockwave(ev.x, ev.z, ev.intensity);
      if (this.sound) {
        this.sound.playCollision(ev.intensity);
      }
      if (!this.hadCollisionThisShot) {
        this.hadCollisionThisShot = true;
        this.matchStats.takeouts[this.currentTeamId]++;
      }
    }

    // 5. Update continuous ice slide & sweep brush sound effects
    const focusStone =
      (this.defensiveTargetStoneId &&
        this.physics.stones.find(s => s.id === this.defensiveTargetStoneId)) ||
      activeStone;

    if (this.sound) {
      const spd =
        this.phase === GAME_PHASES.SLIDING && focusStone
          ? Math.hypot(focusStone.vx, focusStone.vz)
          : 0;
      const sweepInt = this.phase === GAME_PHASES.SLIDING ? this.physics.sweepState.intensity : 0;
      this.sound.updateContinuous(spd, sweepInt);
    }

    this.camera.update(dt, focusStone);
    this.renderer.updateEffects(dt, focusStone, this.physics.sweepState);

    // 6. Broadcast multiplayer snapshot & check shot completion
    if (this.phase === GAME_PHASES.SLIDING) {
      this.netSyncTimer += dt;
      if (this.netSyncTimer >= 0.05) {
        this.netSyncTimer = 0;
        if (this.roomClient && this.roomClient.connected && this.isLocalClientsThrow()) {
          this.roomClient.send({
            type: 'PHYSICS_SNAPSHOT',
            snapshot: this.physics.serialize()
          });
        }
      }

      if (this.physics.areAllStonesStopped()) {
        this.onShotFinished();
      }
    }
  }

  onShotFinished() {
    this.phase = GAME_PHASES.SCORING;
    this.defensiveSweepUnlocked = false;
    this.defensiveTargetStoneId = null;
    this.defensiveCameraZoomed = false;
    const activeStone = this.physics.getActiveStone();
    const removedHogStones = this.physics.finalizeShotRules();

    // Evaluate shot accuracy statistic: stone stayed in play and either entered house, guarded front, or made takeout
    if (activeStone && activeStone.inPlay) {
      const distToTee = Math.hypot(activeStone.x, activeStone.z - SHEET.TEE_Z);
      const inHouseOrGuard =
        distToTee <= SHEET.HOUSE_RADII.OUTER_12FT + STONE_SPECS.RADIUS ||
        (activeStone.z >= SHEET.FAR_HOG_Z && Math.abs(activeStone.x) < 1.1);
      if (inHouseOrGuard || this.hadCollisionThisShot) {
        this.matchStats.goodShots[this.currentTeamId]++;
      }
    }

    this.shotsThrownInEnd++;
    this.teamThrowIndex[this.currentTeamId]++;
    this.currentTeamId = this.currentTeamId === 0 ? 1 : 0;

    this.camera.setMode(CAMERA_MODES.HOUSE_OVERVIEW);
    this.notifyUI(removedHogStones.length > 0);

    // Pause briefly on House overview so players see the shot result, then advance
    if (this.stepTimeout) clearTimeout(this.stepTimeout);
    this.stepTimeout = setTimeout(() => {
      if (this.shotsThrownInEnd >= this.stonesPerEnd) {
        this.finishEnd();
      } else {
        this.prepareNextTurn();
      }
    }, 1800);
  }

  finishEnd() {
    this.phase = GAME_PHASES.END_SUMMARY;
    const houseScore = this.physics.calculateHouseScore();
    let cyanEndPts = 0;
    let magEndPts = 0;

    if (houseScore.leadingTeamId !== null && houseScore.points > 0) {
      this.teamScores[houseScore.leadingTeamId] += houseScore.points;
      if (houseScore.leadingTeamId === 0) cyanEndPts = houseScore.points;
      else magEndPts = houseScore.points;

      // Official Curling Hammer Rule:
      // The team that scored in this End throws first (Lead) in the next End;
      // the non-scoring team gets the Hammer (last stone advantage) in the next End!
      this.leadTeamId = houseScore.leadingTeamId;
      this.hammerTeamId = houseScore.leadingTeamId === 0 ? 1 : 0;
    }

    this.endHistory.push({
      end: this.currentEnd,
      isExtra: this.isExtraEnd,
      cyan: cyanEndPts,
      magenta: magEndPts
    });

    if (this.sound) {
      this.sound.playScoreFanfare(houseScore.leadingTeamId === 0 || houseScore.points === 0);
    }

    // Determine whether we are entering an Extra End due to a tied score after regulation Ends
    const willEnterExtraEnd =
      this.currentEnd >= this.maxEnds && this.teamScores[0] === this.teamScores[1];

    this.notifyUI(false, willEnterExtraEnd);

    // Auto-advance after 2.3 seconds to either the next End / Extra End or Final Match Result Modal
    if (this.stepTimeout) clearTimeout(this.stepTimeout);
    this.stepTimeout = setTimeout(() => {
      if (this.phase !== GAME_PHASES.END_SUMMARY) return;
      this.advanceFromEndSummary();
    }, 2300);
  }

  advanceFromEndSummary() {
    if (this.stepTimeout) clearTimeout(this.stepTimeout);
    if (this.currentEnd >= this.maxEnds) {
      if (this.teamScores[0] === this.teamScores[1]) {
        // Tied after regulation (or tied after an Extra End) -> Proceed to EXTRA END!
        this.isExtraEnd = true;
        this.currentEnd++;
        this.startNewEnd();
      } else {
        this.finishMatch();
      }
    } else {
      this.currentEnd++;
      this.startNewEnd();
    }
  }

  finishMatch() {
    this.phase = GAME_PHASES.MATCH_OVER;
    if (this.sound) {
      this.sound.playScoreFanfare(this.teamScores[0] >= this.teamScores[1]);
    }
    this.notifyUI();
  }

  getAccuracyPercent(teamId) {
    const thrown = this.matchStats.shotsThrown[teamId];
    if (thrown === 0) return 100;
    return Math.min(100, Math.round((this.matchStats.goodShots[teamId] / thrown) * 100));
  }

  notifyUI(hogViolation = false, willEnterExtraEnd = false) {
    if (!this.ui.onStateUpdate) return;
    const houseScore = this.physics.calculateHouseScore();
    const rotation = this.getCurrentThrowerAndSweepers();
    this.ui.onStateUpdate({
      phase: this.phase,
      isPaused: this.isPaused,
      currentEnd: this.currentEnd,
      maxEnds: this.maxEnds,
      isExtraEnd: this.isExtraEnd,
      willEnterExtraEnd,
      shotsThrownInEnd: this.shotsThrownInEnd,
      stonesPerTeam: this.stonesPerTeam,
      stonesPerEnd: this.stonesPerEnd,
      currentTeamId: this.currentTeamId,
      leadTeamId: this.leadTeamId,
      hammerTeamId: this.hammerTeamId,
      teamScores: [...this.teamScores],
      endHistory: [...this.endHistory],
      totalPlayers: this.totalPlayers,
      selectedRoleMode: this.selectedRoleMode,
      activeViewRole: this.activeViewRole,
      vsAI: this.vsAI,
      isAITurn: this.isAITurn(),
      localTeamId: this.localTeamId,
      isMultiplayerConnected: this.isMultiplayerConnected,
      isLocalTeamsTurn: this.isLocalTeamsTurn(),
      isLocalClientsThrow: this.isLocalClientsThrow(),
      defensiveSweepUnlocked: this.defensiveSweepUnlocked,
      defensiveTargetStoneId: this.defensiveTargetStoneId,
      aiDifficulty: this.aiDifficulty,
      aiPlan: this.ai.currentPlan,
      houseScore,
      rotation,
      hogViolation,
      matchStats: {
        shotsThrown: [...this.matchStats.shotsThrown],
        accuracy: [this.getAccuracyPercent(0), this.getAccuracyPercent(1)],
        takeouts: [...this.matchStats.takeouts]
      }
    });
  }
}
