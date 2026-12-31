const assert=require('assert/strict'),net=require('net');
const {create,random,hash}=require('../electron/companion/server');
const https=require('https'),tls=require('tls');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function live(baseline){
  const secret=random(),device=baseline.devices[0].device;
  baseline.devices[0].proof=hash(secret);
  const options={host:address,port,ca:baseline.identity.cert};
  function request(route='status',args={}){
    return new Promise((resolve,reject)=>{
      const body=JSON.stringify(args);
      const req=https.request({...options,agent:false,method:'POST',path:'/v1/'+route,headers:{
        'content-length':Buffer.byteLength(body),'content-type':'application/json','x-device':device,authorization:'Bearer '+secret
      }},res=>{
        let raw='';res.on('data',b=>raw+=b);
        res.on('error',reject);res.on('end',()=>resolve({code:res.statusCode,...JSON.parse(raw)}));
      });
      req.on('error',reject);req.setTimeout(8000,()=>req.destroy(Error('timeout')));req.end(body);
    });
  }
  for(const mode of ['public','other-private','unreadable','hung','expired','opt-in']){
    let calls=0,finish,unblock,enter,renew,stale=false,guardRejected=false;
    const entered=new Promise(resolve=>enter=resolve);
    saved=structuredClone(baseline);
    const pc=create({storage,interfaces:()=>[{...adapter}],allowed:ip=>ip===address,now:()=>date,
      profile:async()=>{
        calls++;
        if(!stale)return 'private-1';
        if(mode==='hung')return new Promise(resolve=>renew=resolve);
        if(mode==='unreadable')throw Error('unavailable');
        return mode==='other-private'?'private-2':null;
      },
      api:{async call(route,args,d,guard,begin){
        if(route==='files'){
          enter();await new Promise(resolve=>unblock=resolve);
          try{guard();}catch(error){guardRejected=true;throw error;}
          return {};
        }
        if(route==='download')return {offset:args.offset};
        if(route==='status'&&!finish)finish=begin('pipeline','accepted');
        return {online:true};
      }}});
    let socket;
    try{
      if(mode==='opt-in'){
        await pc.control('enable',{address,port});
        await pc.control('resume',{enabled:true});
      }else await pc.restore();
      assert((await request()).online);
      if(mode==='public'){
        const before=calls;
        for(let i=0;i<12;i++)assert.equal((await request('download',{id:random(),offset:i})).offset,i);
        assert.equal(calls,before,'no per-chunk probes');
        await sleep(3200);assert(calls>=3);assert((await request()).online);
        await pc.control('resume',{enabled:false});
      }
      socket=tls.connect(options);
      await new Promise((ok,no)=>{socket.once('secureConnect',ok);socket.on('error',no);});
      socket.write('POST /v1/status HTTP/1.1\r\nHost: '+address+':'+port+'\r\n');
      const closed=new Promise(resolve=>socket.once('close',resolve));
      const blocked=assert.rejects(request('files',{id:random()}),e=>e.code==='ECONNRESET');
      await entered;
      stale=true;
      if(mode==='expired'){
        date+=6000;
        await assert.rejects(request());
      }
      const deadline=Date.now()+(mode==='hung'?6500:3400);
      while((await pc.control()).endpoint&&Date.now()<deadline)await sleep(50);
      const state=await pc.control();
      assert(!state.endpoint,mode);assert.match(state.reason,/Private network/);
      await Promise.all([closed,blocked]);unblock();
      await sleep(10);assert(guardRejected,'pending handler must lose authorization');
      await assert.rejects(request());
      assert.deepEqual(saved.identity,baseline.identity);
      assert.equal(saved.devices[0].proof,hash(secret));
      assert.deepEqual(saved.devices[0].scopes,baseline.devices[0].scopes);
      assert.equal(saved.devices[0].journal.items[0].status,'running');
      finish('completed');
      assert.equal(saved.devices[0].journal.items[0].status,'completed');
      stale=false;
      assert(!(await pc.control()).endpoint);
      if(mode==='hung'){
        assert(renew);assert.equal(calls,2);
        await pc.control('enable',{address,port});
        renew('private-2');await sleep(50);
        assert((await request()).online,'late completion must not stop new manual listener');
        assert.equal(calls,2);
      }
    }finally{socket?.destroy();unblock?.();pc.stop();}
  }
  console.log('Live trust refresh, request gating, partial TLS and pending sockets, timeout, stale callbacks, job and credential retention passed');
}
const address='127.0.0.1',port=28406;
const adapter={address,name:'fixture',cidr:address+'/8',mac:'fixture'};
let saved={devices:[]},network='private-1',selected=adapter,date=Date.now(),locked=false;
const storage={read(){if(locked)throw Error();return structuredClone(saved);},write:v=>{if(network==='readonly')throw Error();saved=structuredClone(v);}};
function boot(){
  return create({storage,api:{},interfaces:()=>[selected],allowed:ip=>ip===address,now:()=>date,
    profile:async()=>{if(network==='denied')throw Error();return network==='readonly'?'private-1':network;}});
}
async function main(){
  let pc=boot(),busy;
  try{
    await pc.restore();assert(!(await pc.control()).endpoint);
    await pc.control('enable',{address,port});assert(!saved.resume);
    network=null;await assert.rejects(pc.control('resume',{enabled:true}),/Private/);
    network='private-1';await pc.control('resume',{enabled:true});
    const entry={device:random(),proof:hash(random()),scopes:['read','media'],seq:42};
    saved.devices.push(entry);pc.stop();
    const baseline=structuredClone(saved);
    for(const mode of ['public','denied','readonly','network','adapter','address','subnet','expired','port','pin','busy','same']){
      saved=structuredClone(baseline);selected={...adapter};network='private-1';date=Date.now();
      if(mode==='public')network=null;
      if(['denied','readonly'].includes(mode))network=mode;
      if(mode==='network')network='private-2';
      if(mode==='adapter')selected.mac='changed';
      if(mode==='address')selected.address='127.0.0.2';
      if(mode==='subnet')selected.cidr=address+'/16';
      if(mode==='expired')date+=400*86400000;
      if(mode==='port')saved.resume.port++;
      if(mode==='pin')saved.resume.match='different';
      if(mode==='busy'){
        busy=net.createServer();
        await new Promise((ok,no)=>busy.once('error',no).listen(port,address,ok));
      }
      pc=boot();await pc.restore();
      const state=await pc.control();
      assert.equal(!!state.endpoint,mode==='same',mode);
      assert.deepEqual(saved.devices,[entry]);assert.deepEqual(saved.identity,baseline.identity);
      if(mode!=='same')assert(state.reason);
      if(mode==='same'){
        assert.equal(state.endpoint,'https://'+address+':'+port);
        await pc.control('resume',{enabled:false});assert(!saved.resume);
        assert((await pc.control()).endpoint);
        await pc.control('resume',{enabled:true});await pc.control('disable');assert(!saved.resume);
      }
      pc.stop();if(busy){busy.close();busy=null;}
    }
    pc=boot();await pc.restore();assert(!(await pc.control()).endpoint);
    await live(baseline);
    locked=true;assert.throws(boot,/unlock/);
    console.log('Loopback restore, opt-in/out, disable, identity, profile, busy port, certificate, scopes and locked vault passed');
  }finally{pc.stop();busy?.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
