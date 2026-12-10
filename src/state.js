/**
 * Per-element state shared between play(), choreography and triggers.
 */
export const stopGen = new WeakMap();   // el -> generation, bumped by stop(); sequences watch it

export const managed = new WeakSet();   // elements whose cloak register() controls

// The last resolved intent per element — the substrate reverse() mirrors.
export const lastPlayed = new WeakMap();
