// Only two thumbnail luminance planes are retained, never full camera frames.
function monitor(){
 let empty,previous,lastChange,last,frames=0,rate=0;
 return function sample(rgba,time,count,calibrate=false){
  const lum=new Uint8Array(96*72);
  let sum=0,diff=0,pixels=0,top=72,bottom=-1,left=96,right=-1;
  for(let i=0;i<lum.length;i++){
   const v=lum[i]=(rgba[i*4]*3+rgba[i*4+1]*6+rgba[i*4+2])/10;
   sum+=v;
   if(previous)diff+=Math.abs(previous[i]-v);
   if(empty&&Math.abs(empty[i]-v)>32){
    const x=i%96,y=Math.floor(i/96);
    pixels++;top=Math.min(top,y);bottom=Math.max(bottom,y);left=Math.min(left,x);right=Math.max(right,x);
   }
  }
  if(last==null||time-last>=1500){
   if(last!=null)rate=(count-frames)*1000/(time-last);
   last=time;frames=count;
  }
  if(!previous||diff>lum.length*.12)lastChange=time;
  previous=lum;
  if(calibrate)empty=lum;
  const notes=[],light=sum/lum.length;
  if(light<46)notes.push('Low light. Add front lighting.');
  if(time-lastChange>2500)notes.push('Image unchanged. Move to check for frozen video.');
  if(rate&&rate<19)notes.push('Low frame rate. Improve lighting or reduce capture resolution.');
  const coverage=pixels/lum.length;
  const reliable=empty&&!calibrate&&light>=46&&coverage>.035&&coverage<.52&&bottom-top>29&&right-left<86;
  if(reliable){
   if(top<=3)notes.push('Head may be clipped. Leave space above.');
   if(bottom>=68)notes.push('Feet may be clipped. Step back.');
  }
  return {rate,notes,framing:!empty?'Set an empty background first':!reliable?'Uncertain silhouette. Stand alone against a contrasting background.':'Silhouette estimate only. Check head and feet visually.'};
 };
}
module.exports={monitor};
