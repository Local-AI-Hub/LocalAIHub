const fs=require('fs-extra'),path=require('path'),os=require('os'),assert=require('node:assert/strict');
const {validateArguments}=require('../electron/agent/contracts.cjs');
async function test(dir){
  const paths={configRoot:dir,runtimesRoot:dir,toolsRoot:path.join(dir,'tools')};
  require('../electron/services/configService').getAppPaths=()=>paths;
  const {setup,configure}=require('../electron/services/captureRuntime');
  const settings=path.join(dir,'studio-capture.json');
  assert.throws(()=>validateArguments('hub_capture_setup',{action:'select',python:'arbitrary.exe'}),/Unknown argument/);
  await assert.rejects(setup({action:'select',environment:'not-a-path'}),/discovered/);
  await assert.rejects(setup({action:'install',variant:'untrusted'}),/lite/);
  const {LOCALAIHUB_CAPTURE_PYTHON:python,LOCALAIHUB_HAND_TASK:hand,LOCALAIHUB_FACE_TASK:face,LOCALAIHUB_POSE_TASK:body}=process.env;
  if(!python||!body||!face||!hand){console.log('Set local capture environment variables for tracker integration checks.');return;}
  configure('python',python);
  configure('face',face);
  configure('hand',hand);
  configure('body',body);
  const discovery=await setup({action:'discover'});
  assert(discovery.pythonReady&&discovery.bodyReady&&discovery.faceReady);
  const selected=await setup({action:'select',environment:'default'});
  assert.equal(selected.environment,'default');
  const urls=[];
  global.fetch=async url=>{
    urls.push(url);
    const source=url.includes('/face_landmarker/')?face:url.includes('/hand_landmarker/')?hand:body;
    return new Response(await fs.readFile(source));
  };
  async function wait(){
    for(let i=0;i<600;i++){
      const {job}=await setup({action:'status'});
      if(job.state!=='running')return job;
      await new Promise(r=>setTimeout(r,250));
    }
    throw Error('Setup timeout');
  }
  await setup({action:'models',variant:'heavy'});
  await assert.rejects(setup({action:'repair'}),/already running/);
  const completed=await wait();
  assert.equal(completed.state,'completed',completed.message);
  const ready=await setup({action:'check'});
  assert(ready.bodyReady&&ready.faceReady&&ready.handReady&&ready.variant==='heavy');
  assert.equal(urls.length,3);
  assert(urls.every(u=>u.startsWith('https://storage.googleapis.com/mediapipe-models/')));
  const before=await fs.readFile(settings,'utf8');
  global.fetch=async()=>new Response('broken');
  await setup({action:'models',variant:'full'});
  assert.equal((await wait()).state,'failed');
  assert.equal(await fs.readFile(settings,'utf8'),before);
  console.log('Runtime discovery, interpreter selection, real model validation, concurrent job rejection and rollback passed.');
}
(async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-capture-check-'));try{await test(dir);}finally{await fs.remove(dir);}})().catch(e=>{console.error(e);process.exitCode=1;});
