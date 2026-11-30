import { describe, expect, it } from 'vitest'
import { PUPIL_LIMIT, relativeTiltOffset } from '@/composables/useEyeTilt'

describe('tilt in screen coordinates', () => {
  const neutral = { beta: 30, gamma: 4 }

  it('ignores the resting angle and two degrees of hand jitter', () => {
    expect(relativeTiltOffset(neutral, neutral, 0)).toEqual({ x: 0, y: 0 })
    expect(relativeTiltOffset(neutral, { beta: 30, gamma: 6 }, 0)).toEqual({ x: 0, y: 0 })
  })

  it.each([
    [0, 30, 22],
    [90, 48, 4],
    [180, 30, -14],
    [270, 12, 4],
  ])('uses screen-right for a rightward tilt at %d degrees', (angle, beta, gamma) => {
    const point = relativeTiltOffset(neutral, { beta, gamma }, angle)
    expect(point.x).toBe(PUPIL_LIMIT)
    expect(Math.abs(point.y)).toBe(0)
  })

  it('caps a diagonal at fourteen units and takes the short path across beta wrap', () => {
    const diagonal = relativeTiltOffset(neutral, { beta: 72, gamma: 45 }, 0)
    expect(Math.hypot(diagonal.x, diagonal.y)).toBeCloseTo(PUPIL_LIMIT, 10)
    expect(relativeTiltOffset({ beta: 179, gamma: 0 }, { beta: -178, gamma: 0 }, 0))
      .toEqual({ x: 0, y: 0.875 })
  })
})
