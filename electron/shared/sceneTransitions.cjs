const MEDIA_COMPOSITION_TRANSITION_CATEGORIES = Object.freeze([
  { id: 'fades', label: 'Fades / dissolves', transitions: Object.freeze(['fade', 'fadeblack', 'fadewhite', 'fadegrays', 'dissolve', 'fadefast', 'fadeslow']) },
  { id: 'wipes', label: 'Wipes', transitions: Object.freeze(['wipeleft', 'wiperight', 'wipeup', 'wipedown', 'wipetl', 'wipetr', 'wipebl', 'wipebr']) },
  { id: 'slides', label: 'Slides', transitions: Object.freeze(['slideleft', 'slideright', 'slideup', 'slidedown']) },
  { id: 'smoothWipes', label: 'Smooth wipes', transitions: Object.freeze(['smoothleft', 'smoothright', 'smoothup', 'smoothdown']) },
  { id: 'shapesCrops', label: 'Shapes / crops', transitions: Object.freeze(['circlecrop', 'rectcrop', 'circleopen', 'circleclose']) },
  { id: 'opensCloses', label: 'Opens / closes', transitions: Object.freeze(['vertopen', 'vertclose', 'horzopen', 'horzclose']) },
  { id: 'diagonal', label: 'Diagonal', transitions: Object.freeze(['diagtl', 'diagtr', 'diagbl', 'diagbr']) },
  { id: 'slices', label: 'Slices', transitions: Object.freeze(['hlslice', 'hrslice', 'vuslice', 'vdslice']) },
  { id: 'blurPixel', label: 'Blur / pixel', transitions: Object.freeze(['hblur', 'pixelize']) },
  { id: 'squeezeZoom', label: 'Squeeze / zoom', transitions: Object.freeze(['squeezeh', 'squeezev', 'zoomin']) },
  { id: 'wind', label: 'Wind', transitions: Object.freeze(['hlwind', 'hrwind', 'vuwind', 'vdwind']) },
  { id: 'cover', label: 'Cover', transitions: Object.freeze(['coverleft', 'coverright', 'coverup', 'coverdown']) },
  { id: 'reveal', label: 'Reveal', transitions: Object.freeze(['revealleft', 'revealright', 'revealup', 'revealdown']) },
  { id: 'distanceRadial', label: 'Distance / radial', transitions: Object.freeze(['distance', 'radial']) },
]);
const MEDIA_COMPOSITION_XFADE_TRANSITIONS = Object.freeze(MEDIA_COMPOSITION_TRANSITION_CATEGORIES.flatMap((category) => category.transitions));
const MEDIA_COMPOSITION_UNSTABLE_XFADE_TRANSITIONS = Object.freeze(['squeezeh', 'squeezev']);
module.exports={MEDIA_COMPOSITION_TRANSITION_CATEGORIES,MEDIA_COMPOSITION_XFADE_TRANSITIONS,MEDIA_COMPOSITION_UNSTABLE_XFADE_TRANSITIONS};
