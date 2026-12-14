// The same budget applies to the full-resolution renderer and layout controls.
const maxSide=16384,maxPixels=50331648,maxLayers=256,maxPoints=32000;
function fits(w,h){
  return Number.isInteger(w)&&Number.isInteger(h)&&w>0&&h>0&&
    w<=maxSide&&h<=maxSide&&w*h<=maxPixels;
}
module.exports={maxSide,maxPixels,maxLayers,maxPoints,fits};
