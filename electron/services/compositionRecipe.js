const modes = {
  imageSlideshow: ['image-sequence-optional-audio-bed', 'Image sequence with optional narration, background music, and sound effects'],
  videoSequence: ['video-sequence-optional-audio-bed', 'Video sequence with optional narration, background music, and sound effects'],
  singleVideoMix: ['single-video-audio-mix', 'Single video with optional narration, background music, and sound effects'],
};
module.exports = function compositionRecipe(spec) {
  const mode = String(spec.compositionMode || '').trim();
  const [id,label] = Object.hasOwn(modes,mode) ? modes[mode] : modes.imageSlideshow;
  return {
    recipeId: String(spec.recipeId || '').trim() || id,
    recipeLabel: String(spec.recipeLabel || '').trim() || label,
  };
};
