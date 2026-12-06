// Tests for checks.mjs (the drowsiness checks). Run: node --test tests/*.test.mjs
// Times are performance.now() milliseconds, which are never 0 in the app, so tests start at 1000.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EYE_L, ear, mouthRatio, headPose, median, angleDiff,
  updateEyes, updateHead, updateYawn, perclosOf, decide, alertnessTarget,
} from "../checks.mjs";

const SETTINGS = { closedSec: 1.5, sens: 0.70, tilt: 20 };

// The state app.js keeps, right after calibration.
function calibrated(baseEar = 0.3) {
  return {
    startedAt: 0, baseEar, basePitch: 0, baseRoll: 0,
    closedSince: null, blinkTimes: [], samples: [],
    headOffSince: null, yawnSince: null, yawnTimes: [], yawns: 0, alarmReason: null,
  };
}

// An eye drawn with a chosen openness: width 1, upper and lower lids `open` apart.
function eyeLandmarks(idx, open) {
  const lm = [];
  const pts = [[0, 0], [0.33, -open / 2], [0.66, -open / 2], [1, 0], [0.66, open / 2], [0.33, open / 2]];
  idx.forEach((i, k) => { lm[i] = { x: pts[k][0], y: pts[k][1] }; });
  return lm;
}

// A rotation matrix (column-major 4x4, like MediaPipe's) for a pitch about x then roll about z.
function poseMatrix(pitchDeg, rollDeg) {
  const p = (pitchDeg * Math.PI) / 180, r = (rollDeg * Math.PI) / 180;
  const Rx = [[1, 0, 0], [0, Math.cos(p), -Math.sin(p)], [0, Math.sin(p), Math.cos(p)]];
  const Rz = [[Math.cos(r), -Math.sin(r), 0], [Math.sin(r), Math.cos(r), 0], [0, 0, 1]];
  const R = Rz.map((row) => [0, 1, 2].map((c) => row.reduce((s, v, k) => s + v * Rx[k][c], 0)));
  const data = new Array(16).fill(0);
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) data[col * 4 + row] = R[row][col];
  data[15] = 1;
  return { data };
}

// ---------- geometry ----------
test("eye aspect ratio is lid gap over eye width", () => {
  assert.ok(Math.abs(ear(eyeLandmarks(EYE_L, 0.3), EYE_L, 1, 1) - 0.3) < 1e-9);
  assert.equal(ear(eyeLandmarks(EYE_L, 0), EYE_L, 1, 1), 0);
});

test("mouth ratio", () => {
  const lm = [];
  lm[13] = { x: 0.5, y: 0.4 }; lm[14] = { x: 0.5, y: 0.7 }; lm[78] = { x: 0.25, y: 0.55 }; lm[308] = { x: 0.75, y: 0.55 };
  assert.ok(Math.abs(mouthRatio(lm, 1, 1) - 0.6) < 1e-9);
});

test("head pose reads pitch and roll back from the matrix", () => {
  const pose = headPose(poseMatrix(25, -10));
  assert.ok(Math.abs(pose.pitch - 25) < 1e-6 && Math.abs(pose.roll + 10) < 1e-6 && Math.abs(pose.yaw) < 1e-6);
});

test("median and angle difference", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([]), 0);
  assert.equal(angleDiff(170, -170), -20);
  assert.equal(angleDiff(-170, 170), 20);
  assert.equal(angleDiff(10, 0), 10);
});

// ---------- eyes ----------
test("a short closure is a blink; open eyes are not closed", () => {
  const S = calibrated();
  assert.equal(updateEyes(S, 0.29, SETTINGS.sens, 0), false);
  assert.equal(updateEyes(S, 0.10, SETTINGS.sens, 100), true);
  assert.equal(S.closedSince, 100);
  updateEyes(S, 0.29, SETTINGS.sens, 300);
  assert.deepEqual(S.blinkTimes, [300]);
  assert.equal(S.closedSince, null);
});

test("a long closure is not counted as a blink", () => {
  const S = calibrated();
  updateEyes(S, 0.10, SETTINGS.sens, 0);
  updateEyes(S, 0.29, SETTINGS.sens, 800);
  assert.deepEqual(S.blinkTimes, []);
});

test("sensitivity decides what counts as closed", () => {
  const S = calibrated(0.3);
  assert.equal(updateEyes(S, 0.22, 0.70, 0), false); // 0.22 >= 0.21
  assert.equal(updateEyes(S, 0.20, 0.70, 10), true);
});

test("samples and blinks older than a minute are dropped", () => {
  const S = calibrated();
  for (let t = 0; t <= 70000; t += 1000) updateEyes(S, 0.29, SETTINGS.sens, t);
  assert.equal(S.samples[0].t, 10000);
  assert.equal(perclosOf(S.samples), 0);
});

test("PERCLOS is the share of closed samples", () => {
  assert.equal(perclosOf([{ closed: true }, { closed: false }, { closed: false }, { closed: true }]), 0.5);
  assert.equal(perclosOf([]), 0);
});

// ---------- head ----------
test("head off past the tilt setting (roll gets 5 extra degrees)", () => {
  const S = calibrated();
  assert.equal(updateHead(S, { pitch: 15, roll: 0 }, 20, 0).headOff, false);
  assert.equal(updateHead(S, { pitch: 0, roll: 24 }, 20, 0).headOff, false);
  assert.equal(updateHead(S, { pitch: 0, roll: 26 }, 20, 100).headOff, true);
  assert.equal(S.headOffSince, 100);
  const r = updateHead(S, { pitch: -30, roll: 0 }, 20, 200);
  assert.equal(r.dPitch, -30);
  assert.equal(S.headOffSince, 100); // still the same episode
  updateHead(S, { pitch: 0, roll: 0 }, 20, 300);
  assert.equal(S.headOffSince, null);
});

// ---------- yawns ----------
test("a yawn is a wide-open mouth for over 1.2 s", () => {
  const S = calibrated();
  assert.equal(updateYawn(S, 0.7, 0), false);
  assert.equal(updateYawn(S, 0.7, 1000), false);
  assert.equal(updateYawn(S, 0.2, 1100), false); // only 1.1 s: talking, not a yawn
  assert.equal(S.yawns, 0);
  updateYawn(S, 0.7, 2000);
  assert.equal(updateYawn(S, 0.2, 3300), true);
  assert.equal(S.yawns, 1);
  assert.deepEqual(S.yawnTimes, [3300]);
  updateYawn(S, 0.2, 3300 + 300001);
  assert.deepEqual(S.yawnTimes, []); // five-minute window
  assert.equal(S.yawns, 1); // the total stays
});

// ---------- decision ----------
test("eyes closed for the set time raise the alarm", () => {
  const S = calibrated();
  S.closedSince = 1000;
  assert.deepEqual(decide(S, 2400, SETTINGS, 0, 0), {});
  assert.equal(decide(S, 2500, SETTINGS, 0, 0).alarm, "Wake up! Eyes closed");
});

test("head off for 2 s raises the alarm, named by the movement", () => {
  const S = calibrated();
  S.headOffSince = 1000;
  assert.deepEqual(decide(S, 2999, SETTINGS, 0, 30), {});
  assert.equal(decide(S, 3000, SETTINGS, 0, 30).alarm, "Head dropping");
  assert.equal(decide(S, 3000, SETTINGS, 0, 5).alarm, "Head tilting");
});

test("closed eyes win over head movement", () => {
  const S = calibrated();
  S.closedSince = 1000; S.headOffSince = 1000;
  assert.equal(decide(S, 4000, SETTINGS, 0, 30).alarm, "Wake up! Eyes closed");
});

test("tired warnings: three yawns, or eyes closed often after 30 s", () => {
  const S = calibrated();
  S.yawnTimes = [1, 2, 3];
  assert.equal(decide(S, 5000, SETTINGS, 0, 0).key, "yawn");
  S.yawnTimes = [];
  assert.deepEqual(decide(S, 20000, SETTINGS, 0.5, 0), {}); // too early to judge
  assert.equal(decide(S, 31000, SETTINGS, 0.25, 0).key, "perclos");
  assert.deepEqual(decide(S, 31000, SETTINGS, 0.2, 0), {});
});

// ---------- alertness ----------
test("alertness target", () => {
  const S = calibrated();
  assert.equal(alertnessTarget(S, 0), 100);
  assert.equal(alertnessTarget(S, 0.1), 78);
  assert.equal(alertnessTarget(S, 1), 45); // PERCLOS costs at most 55
  S.yawnTimes = [1, 2, 3, 4];
  assert.equal(alertnessTarget(S, 0), 75); // yawns cost at most 25
  S.closedSince = 1; S.headOffSince = 1;
  assert.equal(alertnessTarget(S, 0), 30);
  S.alarmReason = "Head dropping";
  assert.equal(alertnessTarget(S, 0), 15);
  assert.equal(alertnessTarget(S, 1), 0); // never below zero
});
