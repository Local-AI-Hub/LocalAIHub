const {execFile}=require('child_process');
const fs=require('fs');
const {check,seconds,last,frame}=require('../shared/performance.cjs');
const {world}=require('./characterService');

// Only the local operator configures executables. Projects and agents supply no commands.
const worker=`
import sys, json, subprocess
import numpy as np
import mediapipe as mp
from mediapipe.tasks.python import vision, BaseOptions
p=json.load(sys.stdin)
face=p['face']
hand=p['hand']
cls=vision.HandLandmarker if hand else vision.FaceLandmarker if face else vision.PoseLandmarker
options=vision.HandLandmarkerOptions if hand else vision.FaceLandmarkerOptions if face else vision.PoseLandmarkerOptions
opts=options(base_options=BaseOptions(model_asset_path=p['model'],delegate=BaseOptions.Delegate.CPU),
    running_mode=vision.RunningMode.VIDEO,**({'num_hands':2} if hand else {'output_face_blendshapes':True,'output_facial_transformation_matrixes':True} if face else {}))
rows=[]
with cls.create_from_options(opts) as tracker, subprocess.Popen(p['decoder'],stdout=subprocess.PIPE,stdin=subprocess.DEVNULL) as decoder:
    for i in range(p['count']):
        buf=decoder.stdout.read(768*768*3)
        if len(buf)!=768*768*3: break
        im=mp.Image(image_format=mp.ImageFormat.SRGB,data=np.frombuffer(buf,dtype=np.uint8).reshape(768,768,3))
        r=tracker.detect_for_video(im,round(i*1000/p['fps']))
        if hand:
            row=[dict(side=h[0].category_name.lower(),confidence=h[0].score,points=[[v.x,v.z,-v.y] for v in pts]) for h,pts in zip(r.handedness,r.hand_world_landmarks)]
        elif face:
            row={b.category_name:round(b.score,4) for b in r.face_blendshapes[0] if b.category_name!='_neutral'} if r.face_blendshapes else {}
            if row and r.facial_transformation_matrixes:
                m=np.asarray(r.facial_transformation_matrixes[0])
                row['headYaw']=float(np.arctan2(m[0,2],m[2,2]))
                row['headPitch']=float(np.arctan2(m[1,2],np.hypot(m[0,2],m[2,2])))
        else:
            row=[[round(v,5) for v in (l.x,l.z,-l.y,min(l.visibility,l.presence))] for l in r.pose_world_landmarks[0]] if r.pose_world_landmarks else []
            if row and p.get('calibrated'):
                row=dict(world=row,image=[[round(l.x,6),round(l.y,6),round(min(l.visibility,l.presence),4)] for l in r.pose_landmarks[0]])
        rows.append(row)
if decoder.returncode: sys.exit(2)
print(json.dumps(rows,allow_nan=False))
`;
const {configure,resolve}=require('./captureRuntime');
let busy=false;
async function detect(reference,start,count,fps,face,crop,hand=false,calibrated=false){
  const {python,face:faceTask,body,hand:handTask}=resolve();
  const model=hand?handTask:face?faceTask:body;
  check(fs.existsSync(python)&&fs.existsSync(model),'Open Local MediaPipe setup and verify the interpreter and selected model.');
  check(!busy,'Another performance capture is running.');
  let region='';
  if(crop!=null){
    check(Array.isArray(crop)&&crop.length===4&&crop.every(v=>Number.isFinite(v)&&v>=0&&v<=1)&&crop[2]>=.05&&crop[3]>=.05&&crop[0]+crop[2]<=1&&crop[1]+crop[3]<=1,'Use a normalized crop [left, top, width, height] inside the picture.');
    region='crop=iw*'+crop[2]+':ih*'+crop[3]+':iw*'+crop[0]+':ih*'+crop[1]+',';
  }
  const resources=require('./workerResources');
  const decoder=[require('./mediaCompositionService').resolveFfmpegPath(),'-v','error','-threads','1','-filter_threads','1','-protocol_whitelist','file',
    '-format_whitelist','mov,matroska,webm,avi','-ss',seconds(reference,start,fps).toFixed(6),'-noaccurate_seek','-i',reference.filePath,
    '-an','-vf','fps='+fps+':start_time=0:round=up:eof_action=pass,'+(reference.mirror?'hflip,':'')+region+
    'scale=768:768:force_original_aspect_ratio=decrease,pad=768:768:(ow-iw)/2:(oh-ih)/2','-frames:v',String(count),'-threads','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'];
  busy=true;
  try{
    return await resources.shared.schedule({exclusive:true,blender:false},()=>new Promise((resolve,reject)=>{
      const child=execFile(python,['-I','-c',worker],{env:resources.env(process.env,Math.max(1,resources.threads()-1)),windowsHide:true,maxBuffer:4*1024*1024},(err,data)=>{
        try{if(!err)return resolve(JSON.parse(data));}catch{}
        reject(Error('Capture failed. Check MediaPipe, the task model and the video, or try a shorter range.'));
      });
      resources.monitor(child,null,210000);
      child.stdin.on('error',()=>{});
      child.stdin.end(JSON.stringify({model,face,hand,count,fps,decoder,calibrated}));
    }));
  }finally{busy=false;}
}
const pairs=[['hips','spine',33,34]];
for(const [side,i] of [['left',0],['right',1]]){
  pairs.push([side+'Arm',side+'Forearm',11+i,13+i],[side+'Forearm',side+'Hand',13+i,15+i],
    [side+'Thigh',side+'Shin',23+i,25+i],[side+'Shin',side+'Foot',25+i,27+i]);
}

function draft(rows,scene,o,solver,rig,{frame:start,end,mode,expressionMap={},smoothing=.35}){
  check(expressionMap&&typeof expressionMap==='object'&&!Array.isArray(expressionMap),'Supply expression mapping as a JSON object.');
  const keys=[],missing=[],partial=[],prior=new Map(),angles=new Map();
  const face=mode==='face',map=rig.map||{};
  const driver=face&&require('../shared/faceControls.cjs').controls(solver,{...rig.faceControls,...expressionMap},map);
  const channels=pairs.filter(([a,b])=>map[a]!=null&&map[b]!=null);
  check(face||channels.length,'Map the character limbs before capture.');
  function filter(id,v){
    const prev=prior.get(id);
    const value=prev?v.map((x,i)=>x*(1-smoothing)+prev[i]*smoothing):v;
    prior.set(id,value);
    return value;
  }
  for(let f=start;f<=end;f++){
    const row=rows[f-start];
    if(!row||!Object.keys(row).length){missing.push(f);continue;}
    if(face){
      const values=Object.fromEntries(Object.entries(row).filter(([n])=>!['headYaw','headPitch'].includes(n)).map(([n,score])=>[n,filter(n,[score])[0]]));
      const key=driver.key(f,require('../shared/faceCalibration.cjs').apply(values,rig.faceCalibration));
      check(key.weights||key.rotations,'Map the captured expressions to morph targets or facial bones.');
      keys.push(key);
    }else{
      // Midpoints for the pelvis and shoulders, with confidence from the weaker landmark.
      for(const i of [23,11])row.push(row[i].map((x,j)=>j===3?Math.min(x,row[i+1][j]):(x+row[i+1][j])/2));
      const aims=[];
      for(const [a,b,i,j] of channels){
        if(Math.min(row[i][3],row[j][3])<.55)continue;
        const vector=row[j].slice(0,3).map((x,k)=>x-row[i][k]);
        if(Math.hypot(...vector)>.015)aims.push([a,b,filter(a,vector)]);
      }
      if(!aims.length){missing.push(f);continue;}
      if(aims.length<channels.length)partial.push(f);
      const pose=solver.solve({map,limits:rig.limits},f,o.curve,world(scene,o,f),aims).solvedPose;
      const rotations={};
      for(const [a] of aims){
        const id=map[a],prev=angles.get(id);
        const v=(pose.rotations[id]||[0,0,0]).map((x,i)=>+(prev?x+360*Math.round((prev[i]-x)/360):x).toFixed(3));
        rotations[id]=v;angles.set(id,v);
      }
      keys.push({frame:f,rotations});
    }
  }
  check(keys.length,'No confident tracking samples. Check framing, lighting and the selected range.');
  return {revision:scene.revision,missing,partial,plan:{name:face?'Face capture':'Body capture',curve:'linear',start:keys[0].frame,end:keys.at(-1).frame,keys}};
}
async function capture(scene,o,solver,rig,args){
  const {frame:start,end,mode,smoothing=.35}=args,r=scene.reference;
  check(['face','body'].includes(mode)&&Number.isFinite(smoothing)&&smoothing>=0&&smoothing<=.95,'Choose body or face capture and smoothing from 0 to 0.95.');
  check(r&&frame(start)&&frame(end)&&end>=start&&end-start<600&&start>=r.start&&end<=last(r,scene.fps),'Select 1 to 600 frames inside the recording.');
  const rows=await detect(r,start,end-start+1,scene.fps,mode==='face',args.crop);
  return draft(rows,scene,o,solver,rig,args);
}
module.exports={configure,capture,detect,draft};
