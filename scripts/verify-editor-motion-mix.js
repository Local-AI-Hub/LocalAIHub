const assert=require('node:assert/strict');
const fs=require('fs-extra');
const os=require('node:os'),path=require('node:path');
const {randomUUID:id}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {ffmpegPath}=require('ffmpeg-ffprobe-static');
const {renderSequence}=require('../electron/services/editorSequenceRender');
const {probeVideoFile}=require('../electron/services/mediaCompositionService');
const {validate,positions}=require('../electron/shared/editorTimeline.cjs');
const ff=args=>execFileSync(ffmpegPath,['-v','error',...args],{windowsHide:true,maxBuffer:20e6});
async function main(){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-motion-'));
  try{
    const file=n=>path.join(dir,n);
    for(const color of ['red','blue','lime'])ff(['-f','lavfi','-i','color='+color+':s=160x96','-frames:v','1',file(color+'.png')]);
    for(const freq of [330,880,1600])ff(['-f','lavfi','-i','sine=frequency='+freq+':duration=0.5:sample_rate=48000',file(freq+'.wav')]);
    const clip=(name,frames,extra)=>({id:id(),filePath:name?file(name):null,inFrame:0,frames,...extra});
    const track=(kind,clips,opts)=>({id:id(),kind,clips,...opts});
    const key=(frame,x,scale,opacity)=>({frame,x,y:.5,scale,opacity,ease:'smooth'});
    const visuals=[clip(null,24,{keys:[key(0,.5,1,1),key(12,.25,1.25,.5),key(23,.75,1.1,1)]}),clip('blue.png',48,{transition:{type:'fade',frames:8}})];
    const t=validate({id:id(),settings:{width:160,height:96,fps:24},tracks:[track('visual',visuals),
      track('narration',[clip('880.wav',12,{at:12})]),track('music',[clip('330.wav',72,{at:0,loop:true,fadeIn:3,fadeOut:4})],{duck:true}),
      track('overlay',[clip('lime.png',12,{at:12,keys:[key(0,.25,.15,.8),key(6,.5,.3,1),key(11,.75,.2,1)]})]),
      track('title',[clip(null,10,{text:'Title',at:40,fontSize:.25,keys:[key(0,.4,.5,1),key(9,.6,1,1)]})]),
      track('effects',[clip('1600.wav',6,{cutId:visuals[1].id,offset:0})])]});
    const source={filePath:file('red.png'),kind:'image'},probe=await probeVideoFile(source.filePath);
    const render=async(seq,name,options={})=>{const out=file(name);await renderSequence(seq,source,probe,out,options);return out;};
    const movie=await render(t,'movie.mp4'),meta=await probeVideoFile(movie);
    assert.equal(meta.frameCount,72);assert.equal(meta.fps,24);assert(meta.audioPresent);
    const rgb=ff(['-i',movie,'-f','rawvideo','-pix_fmt','rgb24','pipe:1']);
    const pixel=(frame,x,y)=>[...rgb.subarray(3*(frame*160*96+y*160+x),3*(frame*160*96+y*160+x)+3)];
    assert(pixel(0,3,3)[0]>200&&pixel(12,3,3)[0]<160);
    assert(pixel(18,80,48)[1]>180,'Overlay should cross the center at the spoken cue.');
    function visibleWidth(frame, matches){
      const columns=[];
      for(let x=0;x<160;x++){
        for(let y=0;y<96;y++)if(matches(pixel(frame,x,y))){columns.push(x);break;}
      }
      return columns.length?columns.at(-1)-columns[0]+1:0;
    }
    const green=([r,g,b])=>g>150&&g>r+60&&g>b+60;
    for(const [frame,width] of [[12,24],[18,48],[23,32]]){
      const actual=visibleWidth(frame,green);
      assert(Math.abs(actual-width)<=2,`Overlay at frame ${frame}: expected ${width}px, got ${actual}px`);
    }
    const glyph=channels=>Math.min(...channels)>70;
    const small=visibleWidth(40,glyph),large=visibleWidth(49,glyph);
    assert(small>5&&Math.abs(large-2*small)<=4,`Title width should double: ${small}px to ${large}px`);
    assert(pixel(27,3,3)[0]>60&&pixel(27,3,3)[2]>60,'Cut should show a blended frame.');
    assert(pixel(33,3,3)[2]>200);
    let white=0;for(let y=25;y<70;y++)for(let x=20;x<140;x++)if(Math.min(...pixel(44,x,y))>160)white++;
    assert(white>30,'Title should produce visible glyphs.');
    const preview=await render(t,'frame.png',{time:18/24});
    const still=ff(['-i',preview,'-f','rawvideo','-pix_fmt','rgb24','pipe:1']);
    assert(still[(48*160+80)*3+1]>180);
    const audio=movie=>ff(['-i',movie,'-vn','-ac','1','-ar','48000','-f','f32le','pipe:1']);
    function level(samples,time,hz){
      let re=0,im=0;for(let i=0;i<2400;i++){const value=samples.readFloatLE(4*(Math.round(time*48000)+i)),angle=i*2*Math.PI*hz/48000;re+=value*Math.cos(angle);im+=value*Math.sin(angle);}
      return Math.hypot(re,im)/1200;
    }
    const pcm=audio(movie);
    assert(level(pcm,.8,330)<level(pcm,.3,330)*.8,'Music should duck under speech.');
    assert(level(pcm,.01,330)<level(pcm,.3,330)*.6&&level(pcm,2.94,330)<level(pcm,2.4,330)*.6,'Music fades must change the decoded level.');
    assert(level(pcm,2.4,330)>.03,'Short music should loop.');
    assert(level(pcm,1.05,1600)>.03);
    t.tracks[0].clips[0].frames+=12;t.tracks[5].solo=true;
    assert.equal(positions(t.tracks[5],t)[0].at,36);
    const shifted=audio(await render(validate(t),'moved.mp4'));
    assert(level(shifted,1.05,1600)<.005&&level(shifted,1.55,1600)>.03,'Sound should move with the cut.');
    assert(level(shifted,1.55,330)<.005,'Solo should silence music.');
    t.tracks[5].mute=true;t.tracks[5].solo=false;
    t.tracks[2].volume=.5;
    const muted=audio(await render(validate(t),'muted.mp4'));
    assert(level(muted,1.55,1600)<.005,'Muted effect must be silent.');
    const ratio=level(muted,2.4,330)/level(pcm,2.4,330);
    assert(ratio>.45&&ratio<.55,'Track volume should halve the decoded level.');
    const locked=structuredClone(t);
    locked.tracks[5].locked=true;
    const changed=structuredClone(locked);changed.tracks[0].clips[0].frames+=6;
    assert.throws(()=>require('../electron/shared/editorTimeline.cjs').keepLockedCuts(locked,changed),/unlock/i);
    console.log('Verified motion keys, transition pixels, overlay, title, preview, loop, ducking, solo and cut-linked sound timing.');
  }finally{await fs.remove(dir);}
}
main().catch(e=>{console.error(e.stderr||e);process.exitCode=1;});

