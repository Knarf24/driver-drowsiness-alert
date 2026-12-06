// Driver Drowsiness Alert: the drowsiness checks, with no page or camera code,
// so they can be tested on their own (tests/checks.test.mjs). app.js calls these.

// Landmark indices (MediaPipe 478-point mesh). Six points per eye for the eye aspect ratio:
// [outer corner, upper 1, upper 2, inner corner, lower 2, lower 1]
export const EYE_R = [33, 160, 158, 133, 153, 144];
export const EYE_L = [362, 385, 387, 263, 373, 380];

// ---------- geometry ----------
export const dist = (a, b, w, h) => Math.hypot((a.x - b.x) * w, (a.y - b.y) * h);
export function ear(lm, idx, w, h) {
  const p = idx.map((i) => lm[i]);
  return (dist(p[1], p[5], w, h) + dist(p[2], p[4], w, h)) / (2 * dist(p[0], p[3], w, h));
}
// Mouth opening: inner lips gap divided by mouth width.
export const mouthRatio = (lm, w, h) => dist(lm[13], lm[14], w, h) / dist(lm[78], lm[308], w, h);
export function headPose(matrix) {
  // 4x4 column-major facial transformation matrix -> pitch / yaw / roll in degrees
  const m = matrix.data, r = (row, col) => m[col * 4 + row];
  const deg = 180 / Math.PI;
  return {
    pitch: Math.atan2(r(2, 1), r(2, 2)) * deg,
    yaw: Math.asin(Math.max(-1, Math.min(1, -r(2, 0)))) * deg,
    roll: Math.atan2(r(1, 0), r(0, 0)) * deg,
  };
}
export const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
export const angleDiff = (a, b) => ((a - b + 540) % 360) - 180;

// ---------- one frame, after calibration ----------
// Each step updates the state S in place, exactly as app.js keeps it.

// Eyes: closed when openness drops below the calibrated level times the sensitivity.
// A closure of 60 to 500 ms that ends counts as a blink. Keeps one minute of samples.
export function updateEyes(S, e, sens, now) {
  const closed = e < S.baseEar * sens;
  if (closed) S.closedSince ??= now;
  else if (S.closedSince) {
    const d = now - S.closedSince;
    if (d > 60 && d < 500) S.blinkTimes.push(now);
    S.closedSince = null;
  }
  S.samples.push({ t: now, closed });
  while (S.samples.length && now - S.samples[0].t > 60000) S.samples.shift();
  while (S.blinkTimes.length && now - S.blinkTimes[0] > 60000) S.blinkTimes.shift();
  return closed;
}

// Head: nod (pitch) past the tilt setting, or roll past the tilt setting + 5°.
export function updateHead(S, pose, tilt, now) {
  const dPitch = angleDiff(pose.pitch, S.basePitch), dRoll = angleDiff(pose.roll, S.baseRoll);
  const headOff = Math.abs(dPitch) > tilt || Math.abs(dRoll) > tilt + 5;
  if (headOff) S.headOffSince ??= now; else S.headOffSince = null;
  return { dPitch, dRoll, headOff };
}

// Yawn: mouth wide open for over 1.2 s. Returns true on the frame a yawn is counted.
// Keeps five minutes of yawns.
export function updateYawn(S, mar, now) {
  let yawned = false;
  if (mar > 0.6) S.yawnSince ??= now;
  else {
    if (S.yawnSince && now - S.yawnSince > 1200) {
      S.yawns++; S.yawnTimes.push(now); yawned = true;
    }
    S.yawnSince = null;
  }
  while (S.yawnTimes.length && now - S.yawnTimes[0] > 300000) S.yawnTimes.shift();
  return yawned;
}

// PERCLOS: share of the last minute's samples with the eyes closed.
export const perclosOf = (samples) => samples.filter((s) => s.closed).length / Math.max(1, samples.length);

// What to do this frame: an alarm, a "you look tired" warning, or nothing.
export function decide(S, now, settings, perclos, dPitch) {
  if (S.closedSince && now - S.closedSince >= settings.closedSec * 1000) {
    return { alarm: "Wake up! Eyes closed", speech: "Wake up! Your eyes are closing. Please pull over and rest." };
  }
  if (S.headOffSince && now - S.headOffSince >= 2000) {
    return {
      alarm: Math.abs(dPitch) > settings.tilt ? "Head dropping" : "Head tilting",
      speech: "Wake up! Your head is dropping. Lift your head and focus on the road.",
    };
  }
  const elapsed = now - S.startedAt;
  if (S.yawnTimes.length >= 3) {
    return { warn: "You look tired", speech: "You have yawned several times. Consider taking a break soon.", key: "yawn" };
  }
  if (elapsed > 30000 && perclos > 0.2) {
    return { warn: "You look tired", speech: "Your eyes are closing often. Consider taking a break soon.", key: "perclos" };
  }
  return {};
}

// The alertness score (0 to 100) moves 8% of the way to this target each frame.
export function alertnessTarget(S, perclos) {
  let target = 100 - Math.min(55, (perclos ?? 0) * 220) - Math.min(25, S.yawnTimes.length * 8);
  if (S.closedSince) target -= 25;
  if (S.headOffSince) target -= 20;
  if (S.alarmReason) target = Math.min(target, 15);
  return Math.max(0, target);
}
