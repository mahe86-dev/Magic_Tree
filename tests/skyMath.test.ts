import { describe, expect, it } from 'vitest';
import { averageAzimuth } from '../src/environment/skyMath';

const mean = (...azimuths: number[]): number => averageAzimuth(azimuths.map((azimuth) => ({ azimuth })));

describe('averageAzimuth', () => {
  it('mittelt vor dem Baum wie ein normaler Durchschnitt', () => {
    expect(mean(-0.2, 0, 0.5)).toBeCloseTo(0.1, 2);
  });

  it('bleibt auch hinter dem Baum (±180°) hinten', () => {
    expect(Math.abs(mean(3.0, 3.1, -3.1, -3.0))).toBeCloseTo(Math.PI, 3);
    expect(mean(2.9, -3.1)).toBeCloseTo(3.0416, 3);
  });
});
