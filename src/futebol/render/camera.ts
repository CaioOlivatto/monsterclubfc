// Câmera de transmissão (lado z+), aproximação na comemoração e ângulos do replay.
import * as THREE from "three";
import { PITCH } from "../sim/constants.ts";

export type Shot = "live" | "celebrate" | "duel" | "replaySide" | "replayGoal";
/** Os dois lutadores vistos pela câmera. */
export interface Bout {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** true: o primeiro fica sempre à esquerda da tela, nem que a câmera vá para o outro lado do campo */
  lock: boolean;
  /** altura para onde olha; null = a do duelo (m) */ look: number | null;
  /** 0..1 aperta mais o quadro no especial. */ punch: number;
  /** folga além dos pés de cada um: maior com alguém deitado (m) */ room: number;
}
const WIDE: Shot[] = ["live", "celebrate", "duel"];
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
  private duel = new Spring(0);
  private punch = new Spring(0);
  private dx = new Spring(0);
  private dz = new Spring(0);
  private angle = 0;
  private want = 0;
  private turn = 0.55;
  private wide = new Spring(1.75);
  private lift = new Spring(0.8);
  private bout = false;
  private trauma = 0;
  private clock = 0;

  /** Tremida curta: v entre 0 e 1. */
  shake(v: number) {
    this.trauma = Math.min(1, Math.max(this.trauma, v));
  }
  /** 0..1 quanto a câmera já fechou na briga. */
  get closeness() {
    return this.duel.x;
  }

  /** direção da câmera na briga, para o controle seguir a tela; null fora dela. */
  get yaw(): number | null {
    return this.bout ? this.angle : null;
  }

  /** próximo quadro fechado começa do zero: corte seco para outro assunto */
  cut() {
    this.bout = false;
    this.duel.snap(1);
  }

  /** tela larga e baixa, de celular deitado */
  get short() {
    return this.aspect > 1.95;
  }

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

  update(
    shot: Shot,
    ball: Focus,
    subject: Focus | null,
    tight: boolean,
    dt: number,
    bout: Bout | null = null,
  ) {
    const cam = this.camera,
      cut = this.last !== shot && !(this.last && WIDE.includes(this.last) && WIDE.includes(shot));
    this.last = shot;
    this.clock += dt;
    if (WIDE.includes(shot)) {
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
      let fov = this.fov(26);
      if (cut) this.duel.snap(0);
      const inDuel = shot === "duel" && bout !== null;
      if (inDuel) {
        const mx = (bout.ax + bout.bx) / 2,
          mz = (bout.az + bout.bz) / 2;
        // de lado para os dois, com o primeiro à esquerda
        let a = Math.atan2(bout.bx - bout.ax, -(bout.bz - bout.az));
        if (!bout.lock && Math.sin(a) < 0) a += Math.PI;
        if (!this.bout) {
          this.angle = this.want = a;
          this.dx.snap(mx);
          this.dz.snap(mz);
          // do outro lado do campo a câmera corta, em vez de atravessar os dois
          if (Math.sin(a) < 0.3) this.duel.snap(1);
        }
        // a câmera fica parada; só gira, devagar, se eles saírem muito de lado
        const sep = Math.hypot(bout.bx - bout.ax, bout.bz - bout.az);
        const turn = (x: number, y: number) => Math.atan2(Math.sin(y - x), Math.cos(y - x));
        if (sep > 0.5 && Math.abs(turn(this.want, a)) > 0.62) this.want = a;
        const e = turn(this.angle, this.want);
        // passaram um pelo outro: volta depressa para o lado certo
        const rush = Math.abs(e) > 1.3 ? 2.6 : 0.55;
        this.turn += (rush - this.turn) * Math.min(1, dt * 5);
        this.angle += clamp(e * 1.6, -this.turn, this.turn) * dt;
        this.wide.to(sep / 2 + bout.room, 0.45, dt);
        this.dx.to(mx, 0.35, dt);
        this.dz.to(mz, 0.35, dt);
        this.punch.to(bout.punch, 0.22, dt);
      }
      if (this.bout && !inDuel && Math.sin(this.angle) < 0.3) this.duel.snap(0);
      this.bout = inDuel;
      const d = this.duel.to(inDuel ? 1 : 0, inDuel ? 0.55 : 0.95, dt);
      if (d > 0.002) {
        const k = clamp(d * d * (3 - 2 * d), 0, 1),
          view = 30,
          half = Math.tan(THREE.MathUtils.degToRad(view) / 2),
          // celular em pé: afasta até caberem os dois
          far =
            Math.max(5.9, this.wide.x / (half * this.aspect)) *
            (this.aspect > 1.95 ? 1.2 : 1) *
            (1 - 0.09 * this.punch.x),
          a = this.angle;
        px += (this.dx.x + Math.cos(a) * far - px) * k;
        py += (1.75 + far * 0.06 - py) * k;
        const cz = this.dz.x + Math.sin(a) * far;
        pz += (cz - pz) * k;
        // perto da lateral sobe para olhar por cima das placas
        py += Math.max(0, Math.abs(cz) - 34) * 0.45 * k;
        lx += (this.dx.x - lx) * k;
        // tela baixa (celular deitado): desce os lutadores para fora do painel
        this.lift.to(
          inDuel && bout.look !== null ? bout.look : this.aspect > 1.95 ? 1.2 : 0.8,
          0.3,
          dt,
        );
        ly += (this.lift.x - ly) * k;
        lz += (this.dz.x - lz) * k;
        fov += (view - fov) * k;
      }
      if (this.trauma > 0.01) {
        const t = this.trauma * this.trauma,
          far = Math.hypot(px - lx, pz - lz) * 0.016,
          q = this.clock * 47;
        px += Math.sin(q) * t * far;
        py += Math.sin(q * 1.31 + 2) * t * far;
        lx += Math.sin(q * 1.13 + 1) * t * far;
        ly += Math.sin(q * 0.87 + 4) * t * far;
        this.trauma *= Math.exp(-dt / 0.13);
      }
      cam.position.set(px, py, pz);
      cam.fov = fov;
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
