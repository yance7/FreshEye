export const PHOTO_EXAMPLE_STATES = ['clear', 'blur', 'glare'] as const

export type PhotoExampleState = typeof PHOTO_EXAMPLE_STATES[number]

export function photoExampleHash(state: PhotoExampleState): `#photo-${PhotoExampleState}` {
  return `#photo-${state}`
}

export function photoExampleFromHash(hash: string): PhotoExampleState | undefined {
  return PHOTO_EXAMPLE_STATES.find((state) => photoExampleHash(state) === hash)
}
