import type { Difficulty } from "./types.ts";
export const DT = 1 / 60;
export const PITCH = {
  halfLength: 52.5,
  halfWidth: 34,
  boxDepth: 16.5,
  boxHalfWidth: 20.16,
  smallBoxDepth: 5.5,
  smallBoxHalfWidth: 9.16,
  penaltySpot: 11,
  circle: 9.15,
} as const;
export const GOAL = { halfWidth: 3.66, height: 2.44, depth: 2.2, postRadius: 0.06 } as const;
export const BALL = { radius: 0.11, mass: 0.43 } as const;
export const PLAYER = { radius: 0.35, height: 1.82 } as const;
/** Teto físico, igual para humano e IA em qualquer dificuldade (m/s). */
export const SPEED = { jog: 5.2, sprintMin: 7.0, sprintMax: 8.9 } as const;
export const DIFFICULTY_LEVEL: Record<Difficulty, number> = {
  facil: 0.25,
  normal: 0.5,
  dificil: 0.75,
  lenda: 1,
};
