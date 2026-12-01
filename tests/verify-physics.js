import assert from 'node:assert/strict';
import { PhysicsWorld } from '../src/physics/PhysicsWorld.js';
import { SHEET, PHYSICS_CONFIG } from '../src/physics/Constants.js';
import { CameraController, CAMERA_MODES } from '../src/render/CameraController.js';
import { CurlingAI } from '../src/game/CurlingAI.js';
import { GameManager, GAME_PHASES } from '../src/game/GameManager.js';

function speedForPower(ratio) {
  return (
    PHYSICS_CONFIG.MIN_THROW_SPEED +
    ratio * (PHYSICS_CONFIG.MAX_THROW_SPEED - PHYSICS_CONFIG.MIN_THROW_SPEED)
  );
}

function simulateUntilStop(world, onStep = null) {
  let elapsed = 0;
  const dt = 1 / 60;
  while (elapsed < 30) {
    if (onStep) onStep(world, elapsed);
    world.update(dt);
    elapsed += dt;
    if (world.areAllStonesStopped()) break;
  }
  return elapsed;
}

// 1. Test 55% Power Gauge Tee Calibration & Spin-Induced Curl (CW vs CCW)
{
  const draw55Speed = speedForPower(0.55);

  const worldCW = new PhysicsWorld();
  worldCW.spawnStone(0, 0, SHEET.THROW_Z);
  worldCW.launchActiveStone({ speed: draw55Speed, angleDeg: 0, spinDir: 1, curlStrength: 1.0 });
  simulateUntilStop(worldCW);
  const stoneCW = worldCW.getActiveStone();
  const previewPts = worldCW.predictTrajectory({ speed: draw55Speed, angleDeg: 0, spinDir: 1, curlStrength: 1.0 });
  const previewEnd = previewPts[previewPts.length - 1];
  assert(
    Math.abs(previewEnd.z - stoneCW.z) < 0.15,
    `Expected aim preview endpoint (${previewEnd.z.toFixed(2)}m) to match actual stop (${stoneCW.z.toFixed(2)}m)`
  );

  const worldCCW = new PhysicsWorld();
  worldCCW.spawnStone(0, 0, SHEET.THROW_Z);
  worldCCW.launchActiveStone({ speed: draw55Speed, angleDeg: 0, spinDir: -1, curlStrength: 1.0 });
  simulateUntilStop(worldCCW);
  const stoneCCW = worldCCW.getActiveStone();

  assert(
    Math.abs(stoneCW.z - SHEET.TEE_Z) < 0.12,
    `Expected 55% power (unswept) to stop on the Tee Z=28.0m, got ${stoneCW.z.toFixed(2)}m`
  );
  assert(stoneCW.x > 0.15, `Expected CW spin to curl right (+X), got ${stoneCW.x}`);
  assert(stoneCCW.x < -0.15, `Expected CCW spin to curl left (-X), got ${stoneCCW.x}`);
  assert(Math.abs(stoneCW.z - stoneCCW.z) < 0.05, 'Expected symmetric longitudinal distance');
  // Verify trail fades out within 0.5s after stopping
  for (let i = 0; i < 35; i++) worldCW.update(1 / 60);
  assert.equal(stoneCW.trail.length, 0, 'Expected stopped stone trail to fade out and clear within 0.5s');
  console.log(
    `✔ [1/6] 55% Power Tee Calibration & Spin Curl Verified: Z=${stoneCW.z.toFixed(2)}m (Tee=28.0m), CW x=+${stoneCW.x.toFixed(3)}m, CCW x=${stoneCCW.x.toFixed(3)}m`
  );
}

// 2. Test 46% Short Draw Sweeping Extension into Tee (Z = 28.0m) & Biased Sweeping Curl
{
  const short46Speed = speedForPower(0.46);

  const worldNoSweep = new PhysicsWorld();
  worldNoSweep.spawnStone(0, 0, SHEET.THROW_Z);
  worldNoSweep.launchActiveStone({ speed: short46Speed, angleDeg: 0, spinDir: 1 });
  simulateUntilStop(worldNoSweep);
  const stoneNoSweep = worldNoSweep.getActiveStone();

  const worldSwept = new PhysicsWorld();
  worldSwept.spawnStone(0, 0, SHEET.THROW_Z);
  worldSwept.launchActiveStone({ speed: short46Speed, angleDeg: 0, spinDir: 1 });
  simulateUntilStop(worldSwept, w => {
    w.applySweepImpulse(0.8, 0.5, 1); // 1 sweeper rubbing vigorously
  });
  const stoneSwept = worldSwept.getActiveStone();

  assert(
    stoneNoSweep.z >= 25.5 && stoneNoSweep.z <= 26.4,
    `Expected 46% unswept shot to stop just short of house front, got ${stoneNoSweep.z}`
  );
  assert(
    stoneSwept.z >= 27.8 && stoneSwept.z <= 29.0,
    `Expected 46% swept shot to reach the Tee area (~28.0m), got ${stoneSwept.z}`
  );
  assert(
    stoneSwept.x > stoneNoSweep.x + 0.15,
    `Expected right-biased sweeping to add right curl (${stoneSwept.x} vs ${stoneNoSweep.x})`
  );
  console.log(
    `✔ [2/6] 46% Short Draw Sweeping Verified: Unswept=(z:${stoneNoSweep.z.toFixed(2)}m, x:${stoneNoSweep.x.toFixed(2)}m) -> Swept=(z:${stoneSwept.z.toFixed(2)}m, x:${stoneSwept.x.toFixed(2)}m)`
  );
}

// 3. Test Multi-Stone Elastic Collision (Takeout Shot)
{
  const world = new PhysicsWorld();
  const target = world.spawnStone(1, 0, SHEET.TEE_Z);
  target.launched = true;
  target.crossedFarHog = true;

  const shooter = world.spawnStone(0, 0, SHEET.TEE_Z - 3.0);
  world.launchActiveStone({ speed: 3.2, angleDeg: 0, spinDir: 1, curlStrength: 0.1 });
  simulateUntilStop(world);

  assert(target.z > SHEET.TEE_Z + 1.0, `Expected target stone to be knocked back from Tee (${target.z})`);
  console.log(`✔ [3/4] Multi-Stone Elastic Collision Verified: Target knocked to z=${target.z.toFixed(2)}m, Shooter stopped at z=${shooter.z.toFixed(2)}m`);
}

// 4. Test Official WCF House Scoring & Biter Rule (3 Stones in House including 12ft Biter -> 3 Points)
{
  const world = new PhysicsWorld();
  const c1 = world.spawnStone(0, 0.08, SHEET.TEE_Z + 0.05); // #1 Cyan on Button
  c1.launched = true;
  const c2 = world.spawnStone(0, -0.45, SHEET.TEE_Z + 0.35); // #2 Cyan in 4ft ring
  c2.launched = true;
  // #3 Cyan Biter stone: center is outside 12ft (1.83m), at 1.98m, so its outer edge touches the 12ft ring!
  const c3 = world.spawnStone(0, 0, SHEET.TEE_Z - 1.98);
  c3.launched = true;

  const score3 = world.evaluateHouseScore();
  assert.equal(score3.leadingTeamId, 0, 'Expected Team Cyan (0) to lead');
  assert.equal(score3.points, 3, `Expected all 3 Cyan stones (including 12ft Biter) to score 3 points, got ${score3.points}`);
  assert.equal(c3.isBiter, true, 'Expected 3rd stone at 1.98m to be recognized as a WCF Biter');
  assert.equal(c3.isScoring, true, 'Expected 3rd Biter stone to be marked isScoring=true');
  assert.equal(c3.scoreRank, 3, 'Expected 3rd stone to have scoreRank=3');

  // Now add a Magenta stone at 0.64m from Tee (closer than c3 at 1.98m, further than c1 & c2)
  const m1 = world.spawnStone(1, 0.5, SHEET.TEE_Z - 0.4);
  m1.launched = true;
  const scoreCut = world.evaluateHouseScore();
  assert.equal(scoreCut.points, 2, 'Expected Magenta stone at 0.64m to cut Cyan score to 2 points');
  console.log(
    `✔ [4/6] WCF Biter & House Scoring Verified: 3 stones (incl. 1.98m Biter) -> ${score3.points} pts; with opponent cutoff -> ${scoreCut.points} pts`
  );
}

// 5. Test 3D Camera Handedness (+X -> Right on Screen) & Thrower Stone Framing
{
  const cam = new CameraController();
  cam.setMode(CAMERA_MODES.THROWER_AIM, true);
  const w = 420;
  const h = 840;

  const stoneProj = cam.project(0, 0, SHEET.THROW_Z, w, h);
  assert(stoneProj.visible, 'Expected Thrower stone at THROW_Z to be visible');
  assert(
    stoneProj.y > h * 0.52 && stoneProj.y < h * 0.72,
    `Expected Thrower stone screen Y (${stoneProj.y.toFixed(1)}) to sit clearly above bottom UI panel (52%~72% of ${h}px)`
  );

  // Check CW trajectory endpoint (+X) projects to the right of screen center (sx > w/2)
  // and CCW trajectory endpoint (-X) projects to the left of screen center (sx < w/2)
  const rightProj = cam.project(0.8, 0, SHEET.TEE_Z, w, h);
  const leftProj = cam.project(-0.8, 0, SHEET.TEE_Z, w, h);
  assert(rightProj.x > w * 0.5, `Expected +X (CW curl) to project to right of screen, got ${rightProj.x}`);
  assert(leftProj.x < w * 0.5, `Expected -X (CCW curl) to project to left of screen, got ${leftProj.x}`);
  console.log(
    `✔ [5/5] 3D Camera Framing & CW/CCW Screen Alignment Verified: Stone sy=${stoneProj.y.toFixed(1)}px (${((stoneProj.y / h) * 100).toFixed(1)}%), CW sx=${rightProj.x.toFixed(1)}px, CCW sx=${leftProj.x.toFixed(1)}px`
  );
}

// 6. Test Tactical Curling AI Decision Engine (DRAW, TAKEOUT, GUARD)
{
  const world = new PhysicsWorld();
  const ai = new CurlingAI(world);
  ai.setDifficulty('MASTER');

  // Case A: Empty house -> AI selects DRAW
  world.spawnStone(1, 0, SHEET.THROW_Z);
  const drawPlan = ai.planShot();
  assert.equal(drawPlan.tactic, 'DRAW', 'Expected AI to select DRAW on empty house');

  // Case B: Opponent (Cyan, team 0) sitting #1 on button -> AI selects TAKEOUT
  world.resetEnd();
  const oppStone = world.spawnStone(0, 0.05, SHEET.TEE_Z);
  oppStone.launched = true;
  oppStone.crossedFarHog = true;
  world.spawnStone(1, 0, SHEET.THROW_Z);
  const takeoutPlan = ai.planShot();
  assert.equal(takeoutPlan.tactic, 'TAKEOUT', 'Expected AI to select TAKEOUT when opponent holds #1 stone');
  assert(takeoutPlan.powerRatio > 0.7, `Expected TAKEOUT to use high weight, got ${takeoutPlan.powerRatio}`);

  // Case C: AI (Magenta, team 1) sitting #1 on button -> AI selects GUARD
  world.resetEnd();
  const aiStone = world.spawnStone(1, -0.04, SHEET.TEE_Z + 0.05);
  aiStone.launched = true;
  aiStone.crossedFarHog = true;
  world.spawnStone(1, 0, SHEET.THROW_Z);
  const guardPlan = ai.planShot();
  assert.equal(guardPlan.tactic, 'GUARD', 'Expected AI to select GUARD when AI already holds button');

  console.log(
    `✔ [6/6] Tactical Curling AI Verified: Empty->${drawPlan.tactic} (${Math.round(drawPlan.powerRatio * 100)}%), OppOnTee->${takeoutPlan.tactic} (${Math.round(takeoutPlan.powerRatio * 100)}%), AIOnTee->${guardPlan.tactic} (${Math.round(guardPlan.powerRatio * 100)}%)`
  );
}

// 7. Test WCF Behind-the-Tee Defensive Sweeping (Push-Out Across Back Line)
{
  const heavyDrawSpeed = speedForPower(0.595);

  // Without defensive sweeping behind the Tee line: stone stops inside the back 8ft/12ft house ring and scores
  const worldNoDef = new PhysicsWorld();
  worldNoDef.spawnStone(1, 0, SHEET.THROW_Z);
  worldNoDef.launchActiveStone({ speed: heavyDrawSpeed, angleDeg: -1.8, spinDir: 1 });
  simulateUntilStop(worldNoDef);
  const stoneNoDef = worldNoDef.getActiveStone();
  assert.equal(stoneNoDef.pastTeeLine, true, 'Expected stone to have crossed Tee line (28.0m)');
  assert.equal(stoneNoDef.inPlay, true, `Expected unswept stone at z=${stoneNoDef.z.toFixed(2)}m to remain in play`);
  assert.equal(worldNoDef.evaluateHouseScore().points, 1, 'Expected unswept stone in back house to score 1 pt');

  // With defensive sweeping ONLY after crossing the Tee line (pastTeeLine === true): pushed out over Back Line!
  const worldDef = new PhysicsWorld();
  const ai = new CurlingAI(worldDef);
  ai.setDifficulty('MASTER');
  worldDef.spawnStone(0, 0, SHEET.THROW_Z);
  worldDef.launchActiveStone({ speed: heavyDrawSpeed, angleDeg: -1.8, spinDir: 1 });

  let aiDefTriggered = false;
  simulateUntilStop(worldDef, w => {
    const defTarget = w.getDefensiveSweepStone(0);
    if (defTarget && defTarget.pastTeeLine) {
      const aiDec = ai.computeDefensiveSweeping(defTarget);
      if (aiDec.shouldSweep) {
        aiDefTriggered = true;
        w.applySweepImpulse(aiDec.intensity, aiDec.bias, 1, true, defTarget.id);
      }
    }
  });
  const stoneDef = worldDef.getActiveStone();
  assert.equal(aiDefTriggered, true, 'Expected defensive sweeping to trigger once stone passed Tee line');
  assert.equal(stoneDef.inPlay, false, `Expected defensively swept stone (z=${stoneDef.z.toFixed(2)}m) to be pushed out over Back Line`);
  assert.equal(worldDef.evaluateHouseScore().points, 0, 'Expected pushed-out stone to score 0 points');
  console.log(
    `✔ [7/7] WCF Behind-the-Tee Defensive Push-Out Verified: Unswept z=${stoneNoDef.z.toFixed(2)}m (InPlay, 1pt) -> Defensively Swept past Tee z=${stoneDef.z.toFixed(2)}m (OUT OVER BACK LINE, 0pt)`
  );
}

// 8. Test Custom Match Setup (Stones, Even Ends, Team Rotation, Extra End Tie-Breaker)
{
  const world = new PhysicsWorld();
  const cam = new CameraController();
  const dummyRenderer = { spawnCollisionShockwave() {}, updateEffects() {} };
  const gm = new GameManager(world, cam, dummyRenderer, null, null, {});

  // 4-player (2v2), 6 stones per team (12 per end), 2 regulation ends
  gm.setVsAI(false);
  gm.startNewMatch(4, 'SKIP_KIM', 2, 6);
  assert.equal(gm.totalPlayers, 4);
  assert.equal(gm.stonesPerTeam, 6);
  assert.equal(gm.stonesPerEnd, 12);
  assert.equal(gm.maxEnds, 2);

  // Verify 2v2 rotation wraps cleanly across 6 stones per team (index % 2)
  const thrownNames = [];
  for (let i = 0; i < 4; i++) {
    const { thrower } = gm.getCurrentThrowerAndSweepers();
    thrownNames.push(thrower.name);
    gm.teamThrowIndex[0]++;
  }
  assert.deepEqual(thrownNames, ['SKIP_KIM', 'CYAN #2', 'SKIP_KIM', 'CYAN #2']);

  // Simulate tied score (2 : 2) at end of regulation End 2 -> Must enter EXTRA END
  gm.currentEnd = 2;
  gm.teamScores = [2, 2];
  gm.advanceFromEndSummary();
  assert.equal(gm.isExtraEnd, true, 'Expected tied game at regulation end to trigger EXTRA END');
  assert.equal(gm.currentEnd, 3, 'Expected currentEnd to advance to 3 (Extra End)');
  assert.equal(gm.phase, GAME_PHASES.AIMING, 'Expected Extra End to begin in AIMING phase');

  // Break tie (3 : 2) in Extra End -> Must transition to MATCH_OVER
  gm.teamScores = [3, 2];
  gm.advanceFromEndSummary();
  assert.equal(gm.phase, GAME_PHASES.MATCH_OVER, 'Expected tie-breaking Extra End to finish match');

  console.log(
    `✔ [8/8] Custom Match Setup, 2v2 Rotation & Extra End Verified: ${gm.stonesPerTeam} stones/team, rotation=${thrownNames.join('->')}, tie->EXTRA END->MATCH_OVER`
  );
}

// 9. Test Multiplayer Team Turn-Lock (Only active team color can throw on their device)
{
  const dummyRenderer = { spawnCollisionShockwave() {}, updateEffects() {} };
  const gmA = new GameManager(new PhysicsWorld(), new CameraController(), dummyRenderer, null, null, {});
  const gmB = new GameManager(new PhysicsWorld(), new CameraController(), dummyRenderer, null, null, {});

  const players = [
    { clientId: 'devA', nickname: 'PC', teamId: 0 },
    { clientId: 'devB', nickname: 'TAB', teamId: 1 }
  ];

  gmA.setVsAI(false);
  gmB.setVsAI(false);
  gmA.startNewMatch(2, 'PC', 4, 4);
  gmB.startNewMatch(2, 'TAB', 4, 4);
  gmA.syncRoomRoster(players, 'devA');
  gmB.syncRoomRoster(players, 'devB');

  // Turn 1: CYAN (teamId = 0). Device A can throw, Device B CANNOT throw!
  assert.equal(gmA.isLocalClientsThrow(), true, 'Device A (CYAN) should be allowed to throw on CYAN turn');
  assert.equal(gmB.isLocalClientsThrow(), false, 'Device B (MAGENTA) must be blocked from throwing on CYAN turn');

  // Attempt local throw from Device B -> must be rejected (phase stays AIMING)
  gmB.handleThrow({ speed: 3.8, angleDeg: 0, spinDir: 1 }, false);
  assert.equal(gmB.phase, GAME_PHASES.AIMING, 'Local throw from Device B on CYAN turn must be ignored');

  // Local throw from Device A -> succeeds (phase becomes SLIDING)
  gmA.handleThrow({ speed: 3.8, angleDeg: 0, spinDir: 1 }, false);
  assert.equal(gmA.phase, GAME_PHASES.SLIDING, 'Local throw from Device A on CYAN turn must succeed');

  console.log('✔ [9/9] Multiplayer Team Turn-Lock Verified: CYAN(devA) allowed, MAGENTA(devB) strictly blocked on CYAN turn');
}
