// src/lib/spring.ts
export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass?: number;
}

/** The shelf's own default. Damping ratio ≈ 0.77: quick, one small overshoot. */
export const HOUSE: SpringConfig = { stiffness: 170, damping: 20 };
/** Presses and toggles. ≈ 0.89. */
export const SNAPPY: SpringConfig = { stiffness: 320, damping: 32 };
/** Large surfaces and slow follows. ≈ 0.95. */
export const SOFT: SpringConfig = { stiffness: 90, damping: 18 };
/** Playful pieces that should visibly bounce. ≈ 0.34. */
export const WOBBLY: SpringConfig = { stiffness: 220, damping: 10 };

/** 1 settles without overshoot; below 1 overshoots; above 1 creeps in. */
export const dampingRatio = ({ stiffness, damping, mass = 1 }: SpringConfig) =>
  damping / (2 * Math.sqrt(stiffness * mass));

/**
 * A spring from how it should feel: roughly how long one swing takes (seconds) and how much it
 * bounces (0 = none, 0.5 = lively). Useful when a designer gives you "300 ms, a little bounce".
 */
export function springFromFeel(duration: number, bounce = 0, mass = 1): SpringConfig {
  const omega = (2 * Math.PI) / duration;
  return { stiffness: omega * omega * mass, damping: (4 * Math.PI * (1 - bounce) * mass) / duration, mass };
}

const SUBSTEP = 1 / 240;

/** One animated number. Set target; call step(dt) each frame; read value. */
export class Spring {
  value: number;
  target: number;
  velocity = 0;
  config: SpringConfig;
  /** Settled when both the distance and the speed are under this. Use ~0.01 for px or degrees. */
  precision: number;

  constructor(value: number, config: SpringConfig = HOUSE, precision = 0.01) {
    this.value = value;
    this.target = value;
    this.config = config;
    this.precision = precision;
  }

  /** Advances dt seconds in fixed sub-steps, so it behaves the same at 30, 60 or 144 Hz. True while moving. */
  step(dt: number): boolean {
    const { stiffness: k, damping: c, mass: m = 1 } = this.config;
    let left = dt;
    while (left > 1e-9) {
      const h = Math.min(SUBSTEP, left);
      const force = -k * (this.value - this.target) - c * this.velocity;
      this.velocity += (force / m) * h;
      this.value += this.velocity * h;
      left -= h;
    }
    if (Math.abs(this.velocity) < this.precision && Math.abs(this.target - this.value) < this.precision) {
      this.value = this.target;
      this.velocity = 0;
      return false;
    }
    return true;
  }

  /** Skip the motion: reduced motion, or the first paint. */
  jump(to = this.target) {
    this.value = this.target = to;
    this.velocity = 0;
  }
}
