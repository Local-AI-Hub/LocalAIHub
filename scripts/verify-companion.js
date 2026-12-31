const assert=require('assert/strict');
const fs=require('fs-extra'),path=require('path'),os=require('os'),https=require('https');
const {create,hash,random,local,privateIP}=require('../electron/companion/server');
const {createDashboard}=require('../electron/companion/dashboard');
const {createMedia}=require('../electron/companion/media');
const {promisify}=require('util');
const exec=promisify(require('child_process').execFile);
const service=n=>'../electron/services/'+n;
function stub(n,exports){const id=require.resolve(service(n));require.cache[id]={id,loaded:true,exports};}
async function main(){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'phone-'));
  const paths=()=>({configRoot:root,runtimesRoot:root,recordingsRoot:path.join(root,'recordings'),root});
  stub('configService',{getAppPaths:paths,ensureStorage:async()=>paths(),readConfig:async()=>({promptStyles:[]})});
  stub('toolStateService',{buildMergedToolStateList:async()=>[]});
  stub('toolRegistry',{getToolCatalog:()=>[]});
  stub('providerRegistry',{initializeProviderRegistry:async()=>{}});
  stub('providerService',{listProviderConnections:async()=>[]});
  const execution=require(service('pipelineExecutionService'));
  const store=require(service('pipelineStoreService'));
  const {createNode,createEdge}=require('../electron/shared/pipelineSchema.cjs');
  const pipeline=await store.savePipeline({name:'Offline test',nodes:[createNode('textInput',{id:'a',config:{text:'phone test'}}),createNode('textOutput',{id:'b'})],edges:[createEdge('a','text','b','text')]});
  const recordings=require(service('recordingService')).listRecentRecordings;
  const outputs=require(service('pipelineOutputStoreService')).listPipelineOutputs;
  const media=createMedia({paths,recordings,outputs});
  let installs=0;
  const manager={search:async()=>({items:[{name:'Demo',selectionId:'demo',choices:[],license:'MIT',url:'secret'}]}),
    preflight:async()=>({requiresConfirmation:true,requiredBytes:128,availableBytes:140,targetDirectory:'secret'}),
    resolveSelection:async()=>({tool:{id:'demo'}}),install:async()=>{installs++;}};
  const make=()=>require('../electron/companion/capture').createCapture({paths,execution,recorder:{getActiveRecording:()=>({mode:'webcamMic',status:'recording',id:'recording-20261230151200-12345678',startedAt:new Date().toISOString()})}});
  let instance=make();
  const capture={clock:d=>instance.clock(d),call:(...args)=>instance.call(...args)};
  const api=createDashboard({paths,execution,media,store,manager,capture,hardware:async()=>({gpuModel:'GPU',secret:'x'})});
  let time=Date.now(),saved={devices:[]};
  const address='127.0.0.1',port=27856;
  const host=create({storage:{read:()=>saved,write:v=>saved=v},interfaces:()=>[{address}],allowed:ip=>ip===address,now:()=>time,api});
  const control=host.control;
  const device=random(),secret=random(),proof=hash(secret);
  async function request(route,body={},dev=device,method='POST'){
    const bytes=JSON.stringify(body);
    return new Promise((resolve,reject)=>{
      const r=https.request({host:address,port,method,path:'/v1/'+route,ca:saved.identity.cert,agent:false,
        headers:{'content-type':'application/json','content-length':Buffer.byteLength(bytes),'x-device':dev,authorization:'Bearer '+secret}},res=>{
        let raw='';res.on('data',b=>raw+=b);res.on('end',()=>resolve({code:res.statusCode,...JSON.parse(raw)}));
      });
      r.on('error',reject);r.end(bytes);
    });
  }
  try{
    assert(!privateIP('8.8.8.8'));assert(local('192.168.1.2',{cidr:'192.168.1.1/24',address:'192.168.1.1'}));
    assert(!local('192.168.2.2',{cidr:'192.168.1.1/24',address:'192.168.1.1'}));
    assert(!(await control()).endpoint);
    await control('enable',{address,port});
    const invite=async()=> (await control('invite')).invite;
    const pair=async v=>request('pair',{device,proof,name:'Test',challenge:v.split('|')[3]});
    const old=await invite();time+=120001;
    assert.equal((await pair(old)).code,403);
    const v=await invite();
    const QR=require('../electron/companion/qr');
    const qr=new QR(-1,1);qr.addData(v);qr.make();assert(qr.modules.length>=21);
    assert(!v.includes(secret));assert(!v.includes(device));
    assert.equal((await pair(v)).code,202);assert.equal((await pair(v)).code,403);
    assert.equal((await request('status')).code,403);
    assert.equal((await control()).pending.code,proof.slice(0,8));
    await control('approve',{device,media:true,run:true,models:true});
    assert.equal((await request('status',{},random())).code,403);
    assert.equal((await request('status',{},device,'GET')).code,400);
    for(const [route,args] of [['ipc',{}],['mcp',{}],['download',{path:'../'}],['search',{query:'https://x',source:'x',toolId:'x'}],['status',{a:'x'.repeat(4100)}]])assert.equal((await request(route,args)).code,400);
    const status=await request('status');assert.equal(status.gpu,'GPU');assert(!status.secret);
    if(process.env.JAVA_HOME){
      const bin=path.join(process.env.JAVA_HOME,'bin');
      // Only widen the Android endpoint parser for the isolated loopback test.
      const java=await fs.readFile('companion/app/src/main/java/hub/phone/Pinned.java','utf8');
      await fs.writeFile(path.join(root,'Pinned.java'),java.replace('https://(10','https://(127|10'));
      await fs.writeFile(path.join(root,'Probe.java'),'package hub.phone; class Probe {public static void main(String[] a)throws Exception { var in=new java.io.BufferedReader(new java.io.InputStreamReader(System.in));String v=in.readLine(),d=in.readLine(),s=in.readLine();System.out.println(new Pinned(v).post("status","{}",d,s));try{new Pinned(v.replace(v.split("[|]")[2],Pinned.random())).post("status","{}",d,s);throw new Error();}catch(javax.net.ssl.SSLException expected){System.out.println("pin rejected");}}}');
      await exec(path.join(bin,'javac.exe'),['-d',root,'Pinned.java','Probe.java'],{cwd:root});
      const proc=exec(path.join(bin,'java.exe'),['-cp',root,'hub.phone.Probe']);
      proc.child.stdin.end([v,device,secret,''].join('\n'));
      assert.match((await proc).stdout,/GPU.*\r?\npin rejected/);
      console.log('Java TLS positive and negative checks passed');
    }
    const {items}=await request('pipelines',{offset:0,query:'Offline'});
    const id=items[0].id;assert.equal(id,pipeline.id);
    const check=await request('validate',{id});
    assert(check.ready,JSON.stringify(check));
    assert.equal((await request('start',{id,revision:check.revision,seq:1,confirm:false})).code,400);
    assert.equal((await request('cancel',{id:'someone-else',seq:0})).code,400);
    const start={id,revision:check.revision,seq:1,confirm:true};
    assert.equal((await request('start',start)).code,200);
    assert.equal((await request('start',start)).code,409);
    for(let i=0;i<100&&execution.getActiveRunSnapshot().status==='running';i++)await new Promise(r=>setTimeout(r,50));
    const run=execution.getActiveRunSnapshot();
    assert.equal(run.status,'completed',run.message);
    const [completed]=(await request('status')).jobs;
    assert.equal(completed.id,run.runId);
    assert.equal(completed.status,'completed');
    assert.equal(completed.kind,'pipeline');
    const out=await request('outputs',{offset:0});
    assert(out.items.length,JSON.stringify(out));
    const file=await request('files',{id:out.items[0].id});
    const part=await request('download',{id:file.files[0].id,offset:0});
    assert.match(Buffer.from(part.data,'base64').toString(),/phone test/);
    const bundle=path.join(root,'pipeline-runs',run.runId,'outputs','hair-blender');
    const cache=Buffer.alloc(44);cache.write('POINTCACHE2');
    for(const n of [12,16,28])cache.writeInt32LE(1,n);
    for(const n of [20,24])cache.writeFloatLE(1,n);
    const digest=b=>require('crypto').createHash('sha256').update(b).digest('hex');
    for(const n of ['motion.pc2','layer0.pc2'])await fs.outputFile(path.join(bundle,n),cache);
    await fs.outputFile(path.join(bundle,'scene.blend'),'fixture');
    await fs.outputFile(path.join(bundle,'private.txt'),'never export');
    await fs.outputJson(path.join(bundle,'manifest.json'),{version:1,spec:{engine:'hair',points:1,start:1,end:1,cacheBytes:44},
      scene:'scene.blend',sceneHash:digest('fixture'),cache:'//motion.pc2',sha256:digest(cache),layers:{'layer0.pc2':digest(cache)}});
    const hair=(await request('outputs',{offset:0})).items.find(x=>x.name==='hair-blender.zip');
    assert(hair);
    const archive=await request('files',{id:hair.id});
    assert.deepEqual(archive.files.map(x=>x.name).sort(),['layer0.pc2','manifest.json','motion.pc2','scene.blend']);
    for(const f of archive.files)assert.equal(digest(Buffer.from((await request('download',{id:f.id,offset:0})).data,'base64')),f.sha256);
    await fs.remove(path.join(bundle,'layer0.pc2'));
    assert.equal((await request('files',{id:hair.id})).code,422);
    const rec='phone-test-123456';
    const wav=Buffer.alloc(1644);wav.write('RIFF');wav.writeUInt32LE(1636,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(1600,40);
    await fs.outputFile(path.join(paths().recordingsRoot,rec+'.wav'),wav);
    await fs.outputJson(path.join(paths().recordingsRoot,rec+'.recording.json'),{id:rec,outputRelativePath:rec+'.wav',status:'completed'});
    const audio=await request('recordings',{offset:0});
    const af=await request('files',{id:audio.items[0].id});
    const read=()=>request('download',{id:af.files[0].id,offset:34});
    assert.deepEqual(Buffer.from((await read()).data,'base64'),wav.subarray(34));
    await fs.remove(path.join(paths().recordingsRoot,rec+'.wav'));
    assert.equal((await read()).code,422);
    const search=await request('search',{toolId:'demo',source:'demo',query:'demo'});
    assert(!JSON.stringify(search).includes('secret'));
    const selection={selectionId:'demo',choiceIndex:-1};
    assert((await request('check',selection)).low);
    const install={...selection,confirm:true,lowDiskConfirmed:false,seq:2};
    assert.equal((await request('install',install)).code,422);
    install.lowDiskConfirmed=true;install.seq++;
    assert.equal((await request('install',install)).code,200);
    assert.equal((await request('install',install)).code,409);assert.equal(installs,1);
    await control('disable');await assert.rejects(request('status'));
    await control('enable',{address,port});assert.equal((await request('status')).seq,3);
    await require('./companion-capture-checks')({request,root,paths,store,execution,reset:()=>instance=make(),device,control});
    await require('./companion-input-checks')({request,root,store,execution,device,control,proof});
    await control('revoke',{device});assert.equal((await request('status')).code,403);
    assert.equal((await pair(await invite())).code,202);
    await control('approve',{device});
    assert.equal((await request('status')).code,200);
    for(const [route,args] of [['outputs',{offset:0}],['recordings',{offset:0}],['files',{id:hair.id}],
      ['validate',{id}],['start',start],['search',{toolId:'demo',query:'demo',source:'demo'}],
      ['cancel',{id:run.runId,seq:4}],['install',install]]){
      assert.equal((await request(route,args)).code,403,route);
    }
    assert.equal((await request('unpair',{seq:1})).code,200);
    assert.equal((await request('status')).code,403);
    time+=61000;
    for(let i=0;i<10;i++)assert.equal((await pair(old)).code,403);
    assert.equal((await pair(old)).code,429);
    console.log('Companion security, local execution, delivery, recording and model policy passed');
  }finally{host.stop();await fs.remove(root);}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
