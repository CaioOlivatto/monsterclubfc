// Câmera de transmissão (lado z+), aproximação na comemoração e ângulos do replay.
import * as THREE from "three";
import { PITCH } from "../sim/constants.ts";

export type Shot = "live" | "celebrate" | "replaySide" | "replayGoal";
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Mola criticamente amortecida: suave e sem passar do ponto. */
class Spring {
  v = 0;
  constructor(public x: number) {}
  to(target: number, time: number, dt: number) {
    const w = 2 / time,
      k = w * dt,
      e = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k),
      d = this.x - target,
      tmp = (this.v + w * d) * dt;
    this.v = (this.v - w * tmp) * e;
    this.x = target + (d + tmp) * e;
    return this.x;
  }
  snap(v: number) {
    this.x = v;
    this.v = 0;
  }
}

export interface Focus {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
}

export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(27, 16 / 9, 0.6, 420);
  private fx = new Spring(0);
  private fz = new Spring(0);
  private zoom = new Spring(1);
  private close = new Spring(0);
  private sx = new Spring(0);
  private sy = new Spring(1);
  private sz = new Spring(0);
  private last: Shot | null = null;
  private goalSide = 1;
  private aspect = 16 / 9;

  setAspect(a: number) {
    this.aspect = a;
    this.camera.aspect = a;
  }
  setGoalSide(s: number) {
    this.goalSide = s;
  }

  private fov(base: number) {
    // em tela estreita abre o ângulo para continuar mostrando o lance de lado a lado
    const minH = 2 * Math.tan(THREE.MathUtils.degToRad(base) / 2) * 1.25;
    const f =
      2 * Math.atan(Math.max(Math.tan(THREE.MathUtils.degToRad(base) / 2), minH / 2 / this.aspect));
    return clamp(THREE.MathUtils.radToDeg(f), base, 52);
  }

  update(shot: Shot, ball: Focus, subject: Focus | null, tight: boolean, dt: number) {
    const cam = this.camera,
      cut = this.last !== shot && !(this.last === "live" && shot === "celebrate");
    this.last = shot;
    if (shot === "live" || shot === "celebrate") {
      const lead = 0.5,
        x = clamp(ball.x + clamp(ball.vx * lead, -7, 7), -45, 45),
        z = clamp(ball.z + clamp(ball.vz * 0.25, -3, 3), -34, 34);
      const speed = Math.hypot(ball.vx, ball.vz);
      const inBox = Math.max(0, Math.abs(ball.x) - 30) / 22;
      const want = clamp(
        1 -
          0.13 * inBox +
          clamp((speed - 12) / 60, 0, 0.12) +
          clamp((ball.y - 3) / 40, 0, 0.12) -
          (tight ? 0.08 : 0),
        0.78,
        1.18,
      );
      if (cut) {
        this.fx.snap(x);
        this.fz.snap(z);
        this.zoom.snap(want);
        this.close.snap(0);
      }
      const fx = this.fx.to(x, 0.62, dt),
        fz = this.fz.to(z, 0.85, dt),
        zm = this.zoom.to(want, 1.5, dt);
      const c = this.close.to(shot === "celebrate" && subject ? 1 : 0, 1.1, dt);
      let px = fx * 0.93,
        py = 17.8 * zm,
        pz = fz * (fz > 0 ? 0.6 : 0.42) + 51 * zm,
        lx = fx,
        ly = 0.4,
        lz = fz * (fz > 0 ? 0.76 : 0.42) - 4.4 * (fz > 0 ? 1 : 1 + fz / 60);
      if (subject && c > 0.001) {
        const sx = this.sx.to(subject.x, 0.3, dt),
          sz = this.sz.to(subject.z, 0.3, dt),
          k = c * c * (3 - 2 * c);
        const cz = Math.min(39, sz + 13);
        px += (sx + 2.5 - px) * k;
        py += (4.2 - py) * k;
        pz += (cz - pz) * k;
        lx += (sx - lx) * k;
        ly += (1.25 - ly) * k;
        lz += (sz - lz) * k;
      } else if (subject) {
        this.sx.snap(subject.x);
        this.sz.snap(subject.z);
      }
      cam.position.set(px, py, pz);
      cam.fov = this.fov(26);
      cam.lookAt(lx, ly, lz);
    } else {
      if (cut) {
        this.sx.snap(ball.x);
        this.sy.snap(ball.y);
        this.sz.snap(ball.z);
      }
      const g = this.goalSide,
        gx = g * PITCH.halfLength;
      const bx = this.sx.to(clamp(ball.x, -54, 54), 0.22, dt),
        by = this.sy.to(ball.y, 0.3, dt),
        bz = this.sz.to(ball.z, 0.22, dt);
      if (shot === "replaySide") {
        const d = Math.abs(gx - bx);
        cam.position.set(gx - g * (12 + d * 0.35), 4.6 + d * 0.08, 33);
        cam.fov = this.fov(clamp(24 + Math.max(0, bz) * 0.35, 22, 38));
        cam.lookAt(bx + g * Math.min(3, d * 0.2), 1 + by * 0.35, bz);
      } else {
        cam.position.set(gx + g * 5.6, 3.5, clamp(-bz * 0.25, -5, 5) + 2.5);
        cam.fov = this.fov(40);
        cam.lookAt(bx * 0.82 + gx * 0.18, 0.9 + by * 0.4, bz * 0.85);
      }
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}
