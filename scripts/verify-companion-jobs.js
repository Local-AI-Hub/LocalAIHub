const assert=require('node:assert/strict');
const https=require('node:https'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {create,hash,random}=require('../electron/companion/server');
const {createDashboard}=require('../electron/companion/dashboard');
const {managedTools}=require('../electron/companion/toolInstall');

async function verify(){
  const address='127.0.0.1',port=28396;
  let saved={devices:[]},host,seq=0,run,terminal,installed,fail=false,low=false,blocked=false,resolveModel,rejectModel;
  const storage={read:()=>structuredClone(saved),write:v=>saved=structuredClone(v)};
  const hardware=async()=>({systemRamMb:8192,gpuModel:'Test'});
  const managed=managedTools({hardware,paths:()=>({}),arch:'x64',platform:'win32',
    disk:async()=>({availableBytes:1e10,requiresConfirmation:low,blocked}),
    installer:{resolvePreferredInstallRoot:async()=>'private-path',installBlender:async(root,progress,fresh)=>{
      assert(fresh);progress({percent:48,message:'private-path'});return installed={exe:'private-path'};
    },installGodot:async(...args)=>{
      assert.deepEqual(args,['private-path',args[1],false,true]);
      return installed={exe:'private-path',version:'4.5.1'};
    }},
    blender:{discover:async()=>installed,check:async()=>({version:'5.2.1'})},
    godot:{discover:async()=>installed,local:()=>true,check:async()=>({ready:true,version:fail?'4.1':'4.5.1'})}});
  const execution={
    getActiveRunSnapshot:()=>run,analyzeWithCurrentContext:async()=>({analysis:{executable:true}}),
    runPipeline:async(p,accept)=>{
      run={runId:require('crypto').randomUUID(),status:'running',pipelineName:'sk-private'};
      terminal=accept?.(run.runId);
      return run;
    },
    withIdlePipelineForToolAction:async fn=>fn()
  };
  const manager={search:async()=>({items:[{selectionId:'test',choices:[]}]}),preflight:async()=>({}),
    resolveSelection:async()=>({tool:{id:'demo'}}),install:async()=>new Promise((yes,no)=>{resolveModel=yes;rejectModel=no;}),
    cancel:async()=>rejectModel(Object.assign(Error(),{code:'MODEL_DOWNLOAD_CANCELLED'}))};
  async function boot(){
    const api=createDashboard({execution,hardware,managed,media:{close(){}},manager,store:{getPipeline:async id=>({id,nodes:[]})}});
    host=create({storage,interfaces:()=>[{address}],allowed:ip=>ip===address,api});
    await host.control('enable',{address,port});
  }
  const phone=()=>({device:random(),secret:random()}),a=phone(),b=phone();
  function post(route,body={},p=a,expected=200){
    const payload=JSON.stringify(body);
    return new Promise((resolve,reject)=>{
      const req=https.request({host:address,port,path:'/v1/'+route,method:'POST',agent:false,ca:saved.identity.cert,
        headers:{'content-type':'application/json','content-length':Buffer.byteLength(payload),'x-device':p.device,authorization:'Bearer '+p.secret}},res=>{
        let data='';res.on('data',v=>data+=v);res.on('end',()=>{
          if(res.statusCode!==expected)return reject(Error(route+' returned '+res.statusCode+' expected '+expected));
          resolve(JSON.parse(data));
        });
      });
      req.on('error',reject);req.end(payload);
    });
  }
  async function pair(p){
    const challenge=(await host.control('invite')).invite.split('|')[3];
    await post('pair',{challenge,device:p.device,proof:hash(p.secret),name:'Test'},p,202);
    await host.control('approve',{device:p.device,run:true,models:true});
  }
  const grant=enabled=>host.control('toolInstall',{device:a.device,enabled});
  const jobs=async(p=a)=>(await post('status',{},p)).jobs;
  const start=async(p=a)=>post('start',{id:'demo',revision:(await post('validate',{id:'demo'},p)).revision,confirm:true,seq:p===a?++seq:1},p);
  const tool={toolId:'godot'};
  const model=async()=>{
    await post('search',{toolId:'demo',source:'demo',query:'demo'});
    const choice={selectionId:'test',choiceIndex:-1};
    await post('check',choice);
    return post('install',{...choice,seq:++seq,confirm:true,lowDiskConfirmed:false});
  };
  try{
    await boot();await pair(a);await pair(b);
    await post('status',{}, {...a,secret:random()},403);
    await execution.runPipeline({});assert.deepEqual(await jobs(),[]);
    const other=await start(b);
    await post('cancel',{id:other.id,seq:++seq},a,422);
    terminal('completed');assert.deepEqual(await jobs(),[]);
    await post('toolCheck',tool,a,403);await grant(true);
    await post('toolCheck',{toolId:'unsupported'},a,422);
    await post('toolCheck',{...tool,path:'private-path'},a,400);
    blocked=true;assert((await post('toolCheck',tool)).reason);blocked=false;
    const stale=await post('toolCheck',tool);
    await grant(false);await post('toolInstall',{...tool,revision:stale.revision,seq:++seq,confirm:true},a,403);
    await grant(true);await post('toolInstall',{...tool,revision:stale.revision,seq:++seq,confirm:true},a,422);
    for(const status of ['completed','failed']){
      fail=low=status==='failed';
      const result=await start();
      assert.equal((await jobs())[0].status,'running');
      terminal(status);terminal('failed');
      assert.equal((await jobs())[0].id,result.id);
      installed=null;
      const check=await post('toolCheck',tool);
      assert.equal(check.low,low);assert(!JSON.stringify(check).includes('private-path'));
      const form={...tool,revision:check.revision,seq:++seq,confirm:true};
      await post('toolInstall',form); // discard response and recover via status
      await post('toolInstall',form,a,409);
      assert.equal((await jobs())[0].status,status);
      const m=await model();
      assert.equal((await jobs())[0].status,'running');
      await host.control('disable');await assert.rejects(post('status'));
      if(fail)rejectModel(Error('sk-private'));else resolveModel();
      await host.control('enable',{address,port});
      assert.equal((await jobs())[0].id,m.id);
      assert.equal((await jobs())[0].status,status);
    }
    const list=await jobs();
    assert.deepEqual(list,await jobs());
    assert.equal(list.length,6);assert.equal((await jobs(b)).length,1);
    assert(!JSON.stringify(list).includes('private'));
    assert.deepEqual(list.map(j=>j.eventId),[6,5,4,3,2,1]);
    assert.equal(list.find(j=>j.kind==='tool'&&j.status==='completed').version,'4.5.1');
    verifyJava(list);
    await post('ack',{cursor:6,seq:++seq});
    const cancel=await model();
    await post('stopDownload',{id:cancel.id,seq:++seq});
    assert.equal((await jobs())[0].status,'canceled');
    await start();host.stop();await boot();
    assert.equal((await jobs())[0].status,'interrupted');
    assert.equal((await post('status')).ack,6);
    assert.deepEqual((await jobs()).slice(2),list);
    await start();await host.control('revoke',{device:a.device});terminal('completed');
    await post('status',{},a,403);await pair(a);assert.deepEqual(await jobs(),[]);
    assert.equal((await post('status')).run.cancel,false);
    installed=null;
    const blender={toolId:'blender'};
    await post('toolCheck',blender,a,403);
    await host.control('blenderInstall',{device:a.device,enabled:true});
    const offer=await post('toolCheck',blender);
    await post('toolInstall',{...blender,revision:offer.revision,seq:1,confirm:true});
    const [job]=await jobs();assert.equal(job.version,'5.2.1');assert.equal(job.percent,48);assert(!JSON.stringify(job).includes('private-path'));
    console.log('Six outcomes, authenticated origins, low disk, permissions, replay, outage, cancellation, restart, revocation and privacy passed');
  }finally{host?.stop();}
}
function verifyJava(list){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'phone-alerts-'));
  try{
    fs.writeFileSync(path.join(tmp,'Test.java'),'package hub.phone; class Test {public static void main(String[] args){long cursor=0;int alerts=0;for(int pass=0;pass<2;pass++){for(String row:args){String[] v=row.split(",");long id=Long.parseLong(v[0]);if(Delivery.alert(cursor,id,v[1],v[2],false))throw new Error();if(Delivery.alert(cursor,id,v[1],v[2],true))alerts++;}cursor=6;}if(alerts!=6||Delivery.alert(6,7,"model","canceled",true)||Delivery.alert(6,8,"pipeline","interrupted",true)||Delivery.alert(6,9,"desktop","completed",true)||Delivery.retry(32000)!=60000)throw new Error();}}');
    execFileSync('javac',['-d',tmp,'companion/app/src/main/java/hub/phone/Delivery.java',path.join(tmp,'Test.java')]);
    execFileSync('java',['-cp',tmp,'hub.phone.Test',...list.map(j=>[j.eventId,j.kind,j.status].join(','))]);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
verify().catch(e=>{console.error(e);process.exitCode=1;});
