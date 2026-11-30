/**
 * Recorded Filipino voice lines and anchor artwork per active character.
 *
 * Flow: LETRA <X> at the first touch → MAHUSAY! at the halfway point →
 * the character's anchor word on finish → anchor image reveal.
 */
export const PRAISE_SOUND = require('../assets/sounds/voice/MAHUSAY!.m4a');

export type VoiceLine = {
  intro?: number;
  start?: number;
  finish?: number;
  image?: number;
};

export const VOICE_LINES: Record<string, VoiceLine> = {
  A: {
    intro: require('../assets/sounds/voice/paliwanag A.mp3'),
    start: require('../assets/sounds/voice/LETRA A.m4a'),
    finish: require('../assets/sounds/voice/ARAW.m4a'),
    image: require('../assets/images/araw.png'),
  },
  B: {
    start: require('../assets/sounds/voice/LETRA B.m4a'),
    finish: require('../assets/sounds/voice/BASO.m4a'),
    image: require('../assets/images/baso.png'),
  },
  C: {
    start: require('../assets/sounds/voice/LETRA C.m4a'),
    finish: require('../assets/sounds/voice/CAKE.m4a'),
    image: require('../assets/images/cake.png'),
  },
  D: {
    start: require('../assets/sounds/voice/LETRA D.m4a'),
    finish: require('../assets/sounds/voice/DAHON.m4a'),
    image: require('../assets/images/dahon.png'),
  },
  E: {
    start: require('../assets/sounds/voice/LETRA E.m4a'),
    finish: require('../assets/sounds/voice/ELEPANTE.m4a'),
    image: require('../assets/images/elepante.png'),
  },
  F: {
    start: require('../assets/sounds/voice/LETRA F.m4a'),
    finish: require('../assets/sounds/voice/FRENCH FRIES.m4a'),
    image: require('../assets/images/french fries.png'),
  },
  G: {
    start: require('../assets/sounds/voice/LETRA G.m4a'),
    finish: require('../assets/sounds/voice/GATAS.m4a'),
    image: require('../assets/images/gatas.png'),
  },
  H: {
    start: require('../assets/sounds/voice/LETRA H.m4a'),
    finish: require('../assets/sounds/voice/HARI.m4a'),
    image: require('../assets/images/hari.png'),
  },
};
